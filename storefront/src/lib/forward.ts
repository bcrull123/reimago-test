/**
 * The whole storefront: send every request to the engine with this site's key, and hand the answer back.
 *
 * Settings (server side):
 *   WL_SITE_KEY    required, secret: the code the engine's control panel shows once for this site.
 *   WL_MASTER_URL  optional: the engine's address. Leave it unset to use DEFAULT_ENGINE.
 *
 * Nothing about the product lives here. Pages, design steps, previews and pictures all come from the engine,
 * wearing this site's name, logo and colors as set in the engine's control panel.
 */
export const DEFAULT_ENGINE = "https://engine.onesite.com";

const env = (name: string): string => (typeof process !== "undefined" ? (process.env[name] ?? "").trim() : "");

/** Headers that describe one network hop and must not be copied to the next. */
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length", "accept-encoding"]);

export function engineOrigin(raw = env("WL_MASTER_URL")): string {
  try {
    const url = new URL(raw || DEFAULT_ENGINE);
    const local = /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
    return url.protocol === "https:" || (url.protocol === "http:" && local) ? `${url.protocol}//${url.host}` : DEFAULT_ENGINE;
  } catch {
    return DEFAULT_ENGINE;
  }
}

function message(text: string, status: number): Response {
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not available</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:18vh auto;padding:0 1.25rem;color:#1c2330"><h1 style="font-size:1.4rem">This site is not available right now</h1><p>${text}</p></body>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

/** This site's own public address, from what the host tells us about the visitor's request. */
export function publicOrigin(request: Request): string {
  const h = request.headers;
  const url = new URL(request.url);
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? url.host).split(",")[0]!.trim();
  const proto = (h.get("x-forwarded-proto") ?? url.protocol.replace(":", "")).split(",")[0]!.trim();
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `${proto === "http" ? "http" : "https"}://${host}` : "";
}

export function outgoingHeaders(request: Request, siteKey: string): Headers {
  const out = new Headers();
  request.headers.forEach((value, name) => {
    const n = name.toLowerCase();
    // Never pass along x-wl-* from a visitor: only this server may speak for the site.
    if (HOP.has(n) || n.startsWith("x-wl-") || n.startsWith("x-vercel-") || n === "x-forwarded-host" || n === "forwarded") return;
    out.set(name, value);
  });
  const h = request.headers;
  out.set("x-wl-site-key", siteKey);
  out.set("x-wl-public-base", publicOrigin(request));
  out.set("x-wl-visitor-ip", (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0]!.trim());
  out.set("x-wl-visitor-ua", h.get("user-agent") ?? "");
  out.set("x-wl-visitor-country", h.get("x-vercel-ip-country") ?? h.get("cf-ipcountry") ?? "");
  return out;
}

export async function forward(request: Request): Promise<Response> {
  const siteKey = env("WL_SITE_KEY");
  if (!siteKey) return message("It has not been connected yet. (The site key is not set.)", 503);
  const engine = engineOrigin();
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await fetch(`${engine}${url.pathname}${url.search}`, {
      method,
      headers: outgoingHeaders(request, siteKey),
      body: hasBody ? request.body : undefined,
      redirect: "manual",
      signal: request.signal,
      // Needed by Node to send a streamed request body.
      ...(hasBody ? { duplex: "half" } : {}),
    } as RequestInit);
  } catch {
    return message("Please try again in a minute.", 502);
  }
  const headers = new Headers();
  upstream.headers.forEach((value, name) => {
    const n = name.toLowerCase();
    // fetch already decoded the body, so its original encoding and length no longer apply.
    if (HOP.has(n) || n === "content-encoding" || n === "set-cookie") return;
    headers.set(name, value);
  });
  for (const cookie of upstream.headers.getSetCookie?.() ?? []) headers.append("set-cookie", cookie);
  // A redirect to the engine's own address becomes a redirect on this site.
  const location = headers.get("location");
  if (location?.startsWith(engine)) headers.set("location", location.slice(engine.length) || "/");
  return new Response(method === "HEAD" || upstream.status === 204 || upstream.status === 304 ? null : upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
}
