/**
 * Round 18 — RESELLER side. When WL_MASTER_URL + WL_SITE_KEY are set, a server function's handler calls
 * `relayToMaster(name, data)` first; it POSTs the already-validated input to the master's
 * /api/site/v1/fn/<name> with the site key and returns the master's answer (or throws the master's error message,
 * exactly like the local function would). Returns undefined when this app is not a reseller → run locally.
 *
 * Time limits: the browser already runs a redesign as short steps (read → directions → 3 looks → finish), each
 * capped well under the host's 300 s, so each relayed call is one step. The reseller gives up at 285 s (before its
 * own 300 s limit) with a friendly "try again"; the visitor's Stop aborts the relay, which stops the master's step.
 */
import { RELAY_HEADERS, relayInput, type RelayedName } from "./relayed-names.ts";
import { resellerConfig } from "./config.server.ts";

export const RELAY_TIMEOUT_MS = 285_000;

export class MasterError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
    this.name = "MasterError";
  }
}

function header(name: string, get?: (n: string) => string | undefined): string {
  try {
    return (get?.(name) ?? "").slice(0, 300);
  } catch {
    return "";
  }
}

async function visitorFacts() {
  try {
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    const { requestIp } = await import("../reimagine.server.ts");
    const { publicBase } = await import("../publish.server.ts");
    let base = "";
    try {
      base = publicBase();
    } catch {
      base = "";
    }
    return {
      ip: requestIp(),
      ua: header("user-agent", getRequestHeader),
      country: header("x-vercel-ip-country", getRequestHeader) || header("cf-ipcountry", getRequestHeader),
      base,
    };
  } catch {
    return { ip: "anonymous", ua: "", country: "", base: "" };
  }
}

async function stopSignal(): Promise<AbortSignal | undefined> {
  try {
    return (await import("../abort.server.ts")).requestSignal();
  } catch {
    return undefined;
  }
}

export async function relayToMaster(name: RelayedName, data: unknown): Promise<{ value: unknown } | undefined> {
  const cfg = resellerConfig();
  if (!cfg) {
    // On the engine: a step called through a thin storefront is counted and capped here, the same way a step
    // relayed by a full-code reseller is in master-api.server.ts. Any other call runs untouched.
    const { meterStorefrontStep } = await import("./storefront-usage.server.ts");
    return meterStorefrontStep(name);
  }
  const facts = await visitorFacts();
  const stop = await stopSignal();
  const timeout = AbortSignal.timeout(RELAY_TIMEOUT_MS);
  const signal = stop ? AbortSignal.any([timeout, stop]) : timeout;
  const started = Date.now();
  let response: Response;
  try {
    response = await fetch(`${cfg.masterUrl}/api/site/v1/fn/${name}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${cfg.siteKey}`,
        "content-type": "application/json",
        accept: "application/json",
        [RELAY_HEADERS.visitorIp]: facts.ip,
        [RELAY_HEADERS.userAgent]: facts.ua,
        [RELAY_HEADERS.country]: facts.country,
        [RELAY_HEADERS.publicBase]: facts.base,
        [RELAY_HEADERS.build]: typeof __BUILD_STAMP__ === "string" ? __BUILD_STAMP__ : "dev",
      },
      body: JSON.stringify({ data: relayInput(name, data) ?? null }),
      signal,
    });
  } catch {
    const ms = Date.now() - started;
    if (stop?.aborted) {
      console.info(`[relay] ${name}: stopped by the visitor after ${ms} ms`);
      throw new MasterError("Stopped.");
    }
    const timedOut = timeout.aborted;
    console.warn(`[relay] ${name}: ${timedOut ? "timed out" : "no answer"} after ${ms} ms (master ${cfg.masterHost})`);
    throw new MasterError(timedOut ? "That step took too long. Please try again." : "The design service did not answer. Please try again in a minute.");
  }
  const body = (await response.json().catch(() => null)) as { ok?: boolean; value?: unknown; error?: string } | null;
  const ms = Date.now() - started;
  if (response.ok && body?.ok === true) {
    console.info(`[relay] ${name}: ok in ${ms} ms`);
    return { value: body.value };
  }
  const status = response.status;
  console.warn(`[relay] ${name}: master answered ${status}${body?.error ? "" : " (no JSON)"} in ${ms} ms`);
  if (status === 401) throw new MasterError("This site is not connected to the design service (its site code was not accepted).", 401);
  if (status === 403) throw new MasterError(body?.error || "This site is paused. Please contact us.", 403);
  if (status === 429) throw new MasterError(body?.error || "Too many requests right now. Please try again shortly.", 429);
  throw new MasterError(body?.error || "The design service had a problem. Please try again.", status);
}

/** GET a JSON resource from the master with the site key (brand). */
export async function masterGet<T>(path: string, timeoutMs = 8000): Promise<T | undefined> {
  const cfg = resellerConfig();
  if (!cfg) return undefined;
  try {
    const response = await fetch(`${cfg.masterUrl}${path}`, {
      headers: { authorization: `Bearer ${cfg.siteKey}`, accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      console.warn(`[relay] GET ${path}: master answered ${response.status}`);
      return undefined;
    }
    return (await response.json()) as T;
  } catch {
    console.warn(`[relay] GET ${path}: no answer from master ${cfg.masterHost}`);
    return undefined;
  }
}

/** Reseller: serve /made/... (preview pages and their images) from the master, on the reseller's own domain. */
export async function proxyMadeFromMaster(request: Request): Promise<Response | undefined> {
  const cfg = resellerConfig();
  if (!cfg) return undefined;
  const url = new URL(request.url);
  if (!/^\/made\//.test(url.pathname)) return new Response("Not found.", { status: 404 });
  try {
    const upstream = await fetch(`${cfg.masterUrl}${url.pathname}${url.search}`, {
      headers: { authorization: `Bearer ${cfg.siteKey}`, accept: request.headers.get("accept") ?? "*/*" },
      signal: AbortSignal.timeout(30_000),
    });
    const headers = new Headers();
    for (const name of ["content-type", "cache-control", "content-security-policy", "x-robots-tag", "x-content-type-options"]) {
      const v = upstream.headers.get(name);
      if (v) headers.set(name, v);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return new Response("That preview could not be loaded right now. Please refresh.", { status: 502, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}
