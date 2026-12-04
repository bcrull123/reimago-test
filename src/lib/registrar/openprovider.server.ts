/**
 * Round 42 — Openprovider, a wholesale domain registrar (REST API, https://developer.openprovider.com).
 *
 * READ-ONLY today: this only asks "is this name free?". Nothing here registers, renews, transfers or buys a
 * domain; registration is added behind a paid checkout, never before.
 *
 * Settings (set on the server by Bob, never in a chat or in code):
 *   OPENPROVIDER_USERNAME, OPENPROVIDER_PASSWORD   the API contact person's login
 *   OPENPROVIDER_API_URL                           optional, default https://api.openprovider.eu/v1beta
 * Log lines are `[domain] …`: counts, status codes and timing; never the login or the token.
 */
import { env } from "../env.server.ts";
import type { DomainOffer, DomainState } from "../logicboxes-types.ts";

const DEFAULT_API = "https://api.openprovider.eu/v1beta";
/** Openprovider says a token lasts 48 hours; ask for a fresh one well before that. */
const TOKEN_MS = 24 * 60 * 60 * 1000;
/** Names per check call (kept small so one slow ending cannot hold up a whole batch). */
const CHUNK = 15;

type Envelope = { code?: number; desc?: string; data?: unknown };

let cached: { token: string; at: number; user: string } | undefined;

export function openproviderConfigured(): boolean {
  return Boolean(env("OPENPROVIDER_USERNAME") && env("OPENPROVIDER_PASSWORD"));
}

function apiBase(): string {
  const raw = env("OPENPROVIDER_API_URL");
  return raw && /^https:\/\//i.test(raw) ? raw.replace(/\/+$/, "") : DEFAULT_API;
}

/** "bright-kettle.co.uk" -> { name: "bright-kettle", extension: "co.uk" }. Undefined when it is not a domain. */
export function splitForOpenprovider(domain: string): { name: string; extension: string; domain: string } | undefined {
  const clean = domain.trim().toLowerCase();
  const dot = clean.indexOf(".");
  if (dot < 1 || dot === clean.length - 1) return undefined;
  const name = clean.slice(0, dot);
  const extension = clean.slice(dot + 1);
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name) || !/^[a-z0-9]+(\.[a-z0-9]+)*$/.test(extension)) return undefined;
  return { name, extension, domain: clean };
}

/** One row of the check answer -> our four states. A premium name is "premium" (never offered), not "available". */
export function classifyOpenprovider(row: unknown): DomainState {
  if (!row || typeof row !== "object") return "unknown";
  const r = row as { status?: unknown; is_premium?: unknown };
  const status = typeof r.status === "string" ? r.status.toLowerCase() : "";
  if (status === "free") return r.is_premium === true ? "premium" : "available";
  if (status === "active" || status === "taken" || status === "reserved") return "taken";
  return "unknown";
}

async function post(path: string, body: unknown, token: string | undefined, timeoutMs: number): Promise<{ status: number; json: Envelope | null }> {
  const response = await fetch(`${apiBase()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await response.json().catch(() => null)) as Envelope | null;
  return { status: response.status, json };
}

async function login(timeoutMs: number): Promise<string> {
  const username = env("OPENPROVIDER_USERNAME");
  const password = env("OPENPROVIDER_PASSWORD");
  if (!username || !password) throw new Error("not configured (the registrar login is not set on this app)");
  if (cached && cached.user === username && Date.now() - cached.at < TOKEN_MS) return cached.token;
  const { status, json } = await post("/auth/login", { username, password }, undefined, timeoutMs);
  const token = json?.data && typeof json.data === "object" ? (json.data as { token?: unknown }).token : undefined;
  console.info(`[domain] registrar sign-in: HTTP ${status}${typeof token === "string" ? "" : " (no token)"}`);
  if (typeof token !== "string" || !token) {
    cached = undefined;
    throw new Error(status === 401 || status === 403 || status === 400 ? "The registrar refused the sign-in." : "The registrar did not answer.");
  }
  cached = { token, at: Date.now(), user: username };
  return token;
}

/** Tests only: forget the stored token. */
export function resetOpenproviderToken(): void {
  cached = undefined;
}

async function checkChunk(pairs: { name: string; extension: string; domain: string }[], timeoutMs: number): Promise<Map<string, DomainState>> {
  const body = { domains: pairs.map((p) => ({ name: p.name, extension: p.extension })) };
  let token = await login(timeoutMs);
  let answer = await post("/domains/check", body, token, timeoutMs);
  if (answer.status === 401) {
    // The stored token ran out early: sign in once more and repeat the read-only check.
    cached = undefined;
    token = await login(timeoutMs);
    answer = await post("/domains/check", body, token, timeoutMs);
  }
  console.info(`[domain] registrar check of ${pairs.length} name(s): HTTP ${answer.status}`);
  if (answer.status === 401 || answer.status === 403) throw new Error("The domain check was refused.");
  const results = answer.json?.data && typeof answer.json.data === "object" ? (answer.json.data as { results?: unknown }).results : undefined;
  if (answer.status >= 400 || !Array.isArray(results)) throw new Error("The domain check did not answer.");
  const out = new Map<string, DomainState>();
  for (const row of results) {
    const domain = row && typeof row === "object" && typeof (row as { domain?: unknown }).domain === "string" ? (row as { domain: string }).domain.toLowerCase() : "";
    if (domain) out.set(domain, classifyOpenprovider(row));
  }
  return out;
}

/**
 * Availability for specific names, in the order given. Throws an Error whose message is the plain reason when
 * the registrar is not configured or does not answer (the pop-up then says availability could not be checked).
 */
export async function openproviderCheckList(domains: string[], options: { timeoutMs?: number } = {}): Promise<DomainOffer[]> {
  if (!openproviderConfigured()) throw new Error("not configured (the registrar login is not set on this app)");
  const pairs = domains.map(splitForOpenprovider).filter((p): p is NonNullable<typeof p> => Boolean(p));
  if (!pairs.length) return [];
  const timeoutMs = options.timeoutMs ?? 12_000;
  const t0 = Date.now();
  const chunks: (typeof pairs)[] = [];
  for (let i = 0; i < pairs.length; i += CHUNK) chunks.push(pairs.slice(i, i + CHUNK));
  // Sign in once before the chunks go out together, so they share one token.
  await login(timeoutMs);
  const maps = await Promise.all(chunks.map((chunk) => checkChunk(chunk, timeoutMs)));
  const offers = pairs.map((p) => ({ domain: p.domain, state: maps.map((m) => m.get(p.domain)).find(Boolean) ?? ("unknown" as DomainState) }));
  const count = (s: DomainState) => offers.filter((o) => o.state === s).length;
  console.info(`[domain] registrar checked ${offers.length} name(s) in ${Date.now() - t0}ms: ${count("available")} available, ${count("taken")} taken, ${count("premium")} premium (hidden), ${count("unknown")} unknown`);
  return offers;
}
