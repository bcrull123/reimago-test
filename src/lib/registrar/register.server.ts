/**
 * Round 68 — registering a domain at Openprovider for a buyer (see register.ts for the request shapes).
 *
 * Money safety. Registration is OFF unless OPENPROVIDER_REGISTER says otherwise:
 *   OPENPROVIDER_REGISTER=sandbox   Openprovider's practice system (https://api.sandbox.openprovider.nl): a separate
 *                                   account, nothing is charged, names are not really registered.
 *                                   Login: OPENPROVIDER_SANDBOX_USERNAME / OPENPROVIDER_SANDBOX_PASSWORD.
 *   OPENPROVIDER_REGISTER=live      the real account (OPENPROVIDER_USERNAME / OPENPROVIDER_PASSWORD): every
 *                                   registration is paid from its balance.
 * The availability check elsewhere always asks the real system; only registering follows this switch.
 * Log lines are `[register] …`: the domain, the step and status codes. Never a login, a token or the buyer's details.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { env } from "../env.server.ts";
import { buyerProblems, cleanZoneName, customerBody, domainBody, privacyRefused, reasonText, zoneBody, zoneChange, type Buyer } from "./register.ts";
import { splitForOpenprovider } from "./split.ts";

export type RegisterMode = "off" | "sandbox" | "live";
export type RegisterStep = { step: "buyer" | "price" | "customer" | "domain" | "dns"; ok: boolean; note: string };

const LIVE = "https://api.openprovider.eu/v1beta";
const SANDBOX = "https://api.sandbox.openprovider.nl/v1beta";

/**
 * r85 — real registrations for named testers while everyone else stays in practice (Bob, 5 Dec 2026: "make actual
 * domain registrations free for now. It will only be me and the people I choose to test."). The server's own
 * switch stays on sandbox; a request from a signed-in login whose confirmed email is listed in
 * OPENPROVIDER_LIVE_EMAILS runs "as live": the real account registers the name and its balance pays. Payment
 * stays practice, so nobody else may ever reach this: the test card's number is public.
 */
const asLive = new AsyncLocalStorage<{ live: true }>();
export function liveTesters(): string[] {
  return (env("OPENPROVIDER_LIVE_EMAILS") ?? "").toLowerCase().split(/[\s,;]+/).map((e) => e.trim()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)).slice(0, 50);
}
export function isLiveTester(email: string): boolean {
  return Boolean(email) && liveTesters().includes(email.trim().toLowerCase()) && Boolean(account("live"));
}
/** Run this piece of work against the real registrar. Only ever called for a listed tester, or to finish their order. */
export function runAsLive<T>(work: () => Promise<T>): Promise<T> {
  return asLive.run({ live: true }, work);
}
export const runningAsLive = () => Boolean(asLive.getStore()?.live);

export function registerMode(): RegisterMode {
  if (runningAsLive()) return "live";
  const raw = (env("OPENPROVIDER_REGISTER") ?? "").trim().toLowerCase();
  return raw === "live" || raw === "sandbox" ? raw : "off";
}

function account(mode: RegisterMode): { base: string; username: string; password: string } | undefined {
  if (mode === "off") return undefined;
  const username = env(mode === "sandbox" ? "OPENPROVIDER_SANDBOX_USERNAME" : "OPENPROVIDER_USERNAME") ?? "";
  const password = env(mode === "sandbox" ? "OPENPROVIDER_SANDBOX_PASSWORD" : "OPENPROVIDER_PASSWORD") ?? "";
  // For tests on a developer's own machine only: the practice system may be swapped for a stand-in on 127.0.0.1.
  const standIn = mode === "sandbox" ? (env("OPENPROVIDER_SANDBOX_BASE") ?? "") : "";
  const base = mode === "sandbox" ? (/^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(standIn) ? standIn.replace(/\/+$/, "") : SANDBOX) : LIVE;
  return username && password ? { base, username, password } : undefined;
}

export function registerReady(): { mode: RegisterMode; ready: boolean; why: string } {
  const mode = registerMode();
  if (mode === "off") return { mode, ready: false, why: "Domain registration is switched off on this server (OPENPROVIDER_REGISTER)." };
  if (!account(mode)) return { mode, ready: false, why: mode === "sandbox" ? "The Openprovider practice login is not on this server yet." : "The Openprovider login is not on this server." };
  return { mode, ready: true, why: "" };
}

type Envelope = { code?: number; desc?: string; data?: Record<string, any> };
const tokens = new Map<string, { token: string; at: number }>();

async function call(mode: RegisterMode, method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<{ ok: boolean; status: number; json: Envelope }> {
  const acct = account(mode);
  if (!acct) return { ok: false, status: 0, json: { desc: "no login" } };
  const send = async (token?: string) => {
    const res = await fetch(`${acct.base}${path}`, {
      method,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    return { status: res.status, json: ((await res.json().catch(() => ({}))) ?? {}) as Envelope };
  };
  try {
    let held = tokens.get(mode);
    if (!held || Date.now() - held.at > 20 * 60 * 60 * 1000) {
      const res = await fetch(`${acct.base}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ username: acct.username, password: acct.password }), signal: AbortSignal.timeout(20_000) });
      const json = ((await res.json().catch(() => ({}))) ?? {}) as Envelope;
      const token = typeof json.data?.token === "string" ? json.data.token : "";
      if (!token) return { ok: false, status: res.status, json: { code: json.code, desc: json.desc || "The registrar refused our sign-in." } };
      held = { token, at: Date.now() };
      tokens.set(mode, held);
    }
    const out = await send(held.token);
    if (out.status === 401) tokens.delete(mode);
    return { ok: out.status >= 200 && out.status < 300 && (out.json.code ?? 0) === 0, ...out };
  } catch (error) {
    return { ok: false, status: 0, json: { desc: error instanceof Error ? error.message.slice(0, 120) : "no answer" } };
  }
}

const why = (r: { status: number; json: Envelope }) => `${reasonText(r.json.desc, r.json.data)} (HTTP ${r.status}${r.json.code ? `, code ${r.json.code}` : ""})`;

/** What registering this name for a year costs us right now, as the registrar quotes it. */
export async function domainPrice(domain: string): Promise<{ ok: true; price: number; currency: string; premium: boolean; mode: RegisterMode } | { ok: false; error: string; mode: RegisterMode }> {
  const mode = registerMode();
  const parts = splitForOpenprovider(domain);
  if (!parts) return { ok: false, error: "That is not a domain name.", mode };
  const ready = registerReady();
  if (!ready.ready) return { ok: false, error: ready.why, mode };
  const res = await call(mode, "GET", `/domains/prices?domain.name=${encodeURIComponent(parts.name)}&domain.extension=${encodeURIComponent(parts.extension)}&operation=create&period=1`);
  const price = (res.json.data?.price as { reseller?: { price?: unknown; currency?: unknown } } | undefined)?.reseller;
  if (!res.ok || typeof price?.price !== "number") return { ok: false, error: `The registrar gave no price: ${why(res)}`, mode };
  return { ok: true, price: price.price, currency: typeof price.currency === "string" ? price.currency : "USD", premium: res.json.data?.is_premium === true, mode };
}

/** Is the name free to register, asked of the same system (practice or real) that would register it. */
export async function domainAvailable(domain: string): Promise<{ ok: true; free: boolean; premium: boolean; reason: string } | { ok: false; error: string }> {
  const mode = registerMode();
  const parts = splitForOpenprovider(domain);
  if (!parts) return { ok: false, error: "That is not a domain name." };
  const res = await call(mode, "POST", "/domains/check", { domains: [{ name: parts.name, extension: parts.extension }], with_price: false });
  const row = (Array.isArray(res.json.data?.results) ? res.json.data.results[0] : undefined) as { status?: unknown; reason?: unknown; is_premium?: unknown } | undefined;
  if (!res.ok || !row) return { ok: false, error: why(res) };
  const status = String(row.status ?? "").toLowerCase();
  return { ok: true, free: status === "free", premium: row.is_premium === true, reason: status === "free" ? "" : "That name is already taken." };
}

/**
 * Register `domain` to `buyer` and point it at `serverIp`. Each step is reported; the first failure stops the
 * rest. A premium (specially priced) name is refused. Nothing here decides whether the buyer has paid: the
 * caller does that before calling.
 */
export async function registerDomainFor(input: { domain: string; buyer: Buyer; serverIp: string; privacy?: boolean; handle?: string }): Promise<{ ok: boolean; mode: RegisterMode; steps: RegisterStep[]; handle?: string; registered?: boolean }> {
  const mode = registerMode();
  const steps: RegisterStep[] = [];
  const fail = (step: RegisterStep["step"], note: string) => {
    steps.push({ step, ok: false, note });
    console.info(`[register] ${input.domain} (${mode}): stopped at ${step}: ${note.slice(0, 160)}`);
    return { ok: false, mode, steps };
  };
  const ready = registerReady();
  if (!ready.ready) return fail("buyer", ready.why);
  const problems = buyerProblems(input.buyer);
  if (problems.length) return fail("buyer", problems.join(" "));
  steps.push({ step: "buyer", ok: true, note: "The buyer's details are complete." });

  const price = await domainPrice(input.domain);
  if (!price.ok) return fail("price", price.error);
  if (price.premium) return fail("price", "This is a specially priced (premium) name. It is not registered automatically.");
  steps.push({ step: "price", ok: true, note: `${price.currency} ${price.price.toFixed(2)} for the first year.` });

  // A handle from an earlier try for the same order is used again, so a retry does not add a second record.
  let handle = /^[A-Z]{2}\d{6}-[A-Z]{2}$/i.test(input.handle ?? "") ? input.handle! : "";
  if (!handle) {
    const customer = await call(mode, "POST", "/customers", customerBody(input.buyer));
    handle = typeof customer.json.data?.handle === "string" ? customer.json.data.handle : "";
    if (!customer.ok || !handle) return fail("customer", `The registrar did not accept the buyer's details: ${why(customer)}`);
  }
  steps.push({ step: "customer", ok: true, note: `The buyer is on file at the registrar (${handle}).` });

  const body = domainBody(input.domain, handle, { privacy: input.privacy !== false });
  if (!body) return fail("domain", "The domain or the buyer's handle is not in a usable form.");
  let reg = await call(mode, "POST", "/domains", body);
  let privacyNote = "";
  // Round 69: the registrar can refuse privacy alone (contract not signed, or no privacy contact for that ending).
  // The name is then registered without it and the screen says so, rather than losing the sale.
  if (!reg.ok && body.is_private_whois_enabled === true && privacyRefused(reg.json.code, `${String(reg.json.desc ?? "")} ${typeof reg.json.data === "string" ? reg.json.data : ""}`)) {
    const firstWhy = why(reg);
    console.info(`[register] ${input.domain} (${mode}): privacy refused, trying without: ${firstWhy.slice(0, 160)}`);
    const plain = await call(mode, "POST", "/domains", { ...body, is_private_whois_enabled: false });
    if (plain.ok) privacyNote = ` Privacy was refused for this name, so it is registered WITHOUT privacy (${firstWhy}).`;
    reg = plain.ok ? plain : reg;
  }
  if (!reg.ok) return { ...fail("domain", `The name was not registered: ${why(reg)}`), handle };
  const status = String((reg.json.data as Record<string, unknown> | undefined)?.status ?? "");
  steps.push({ step: "domain", ok: true, note: `Registered${privacyNote ? "" : body.is_private_whois_enabled === true ? " with privacy" : ""}${status ? ` (status ${status}${status === "REQ" ? ": requested, the registry is still working on it" : ""})` : ""}${mode === "sandbox" ? ". Practice system: no real name, no charge." : "."}${privacyNote}` });
  console.info(`[register] ${input.domain} (${mode}): registered, status ${status || "?"}`);

  const dns = await pointDomain(input.domain, input.serverIp);
  if (!dns.ok) return { ...fail("dns", `The name is registered but was not pointed at this server: ${dns.error}`), handle, registered: true };
  steps.push({ step: "dns", ok: true, note: `The name and www point at ${input.serverIp}.` });
  return { ok: true, mode, steps, handle, registered: true };
}

/**
 * Point a name we registered (and its www) at `serverIp`. Registering with Openprovider's name servers already
 * makes an empty zone (seen in practice, r70: creating one answers "A zone already exists", code 805), so the
 * records are added to that zone; a zone is only created when there is none. Safe to run again.
 */
export async function pointDomain(domain: string, serverIp: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const mode = registerMode();
  const zone = zoneBody(domain, serverIp);
  const clean = cleanZoneName(domain);
  if (!zone || !clean) return { ok: false, error: "This server's address is not set (HOSTED_SERVER_IP)." };
  const have = await call(mode, "GET", `/dns/zones/${encodeURIComponent(clean)}?with_records=true`);
  if (have.ok) {
    const records = (Array.isArray(have.json.data?.records) ? have.json.data.records : []) as { name?: unknown; type?: unknown; value?: unknown; ttl?: unknown }[];
    const change = zoneChange(clean, records, serverIp);
    if (!change) return { ok: true };
    const put = await call(mode, "PUT", `/dns/zones/${encodeURIComponent(clean)}`, change);
    if (put.ok) console.info(`[register] ${clean} (${mode}): records set on the existing zone`);
    return put.ok ? { ok: true } : { ok: false, error: why(put) };
  }
  const made = await call(mode, "POST", "/dns/zones", zone);
  if (made.ok) return { ok: true };
  return { ok: false, error: why(made) };
}
