/**
 * Short-lived step-up (password re-entry) for Manage DNS.
 * The flag is an httpOnly, signed cookie — not a client-only flag.
 */
import { env } from "@/lib/env.server";
import { hmacCheck, hmacSign, hashIp } from "@/lib/portal/crypto.ts";
import { PORTAL_PATH } from "@/lib/portal/types.ts";

export const STEPUP_COOKIE = "rmg_portal_stepup";
export const STEPUP_TTL_MS = 10 * 60_000;
export const STEPUP_MAX_ATTEMPTS = 5;
export const STEPUP_WINDOW_MS = 15 * 60_000;

type Payload = { k: "stepup"; sub: string; exp: number };

export function issueStepupToken(accountId: string, now = Date.now()): string {
  const secret = env("PORTAL_SESSION_SECRET") ?? "";
  const payload = Buffer.from(JSON.stringify({ k: "stepup", sub: accountId, exp: now + STEPUP_TTL_MS } satisfies Payload)).toString("base64url");
  return `${payload}.${hmacSign(secret, payload)}`;
}

export function verifyStepupToken(token: string | undefined, accountId: string, now = Date.now()): boolean {
  if (!token) return false;
  const secret = env("PORTAL_SESSION_SECRET") ?? "";
  if (secret.length < 16) return false;
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return false;
  if (!hmacCheck(secret, payload, sig)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Payload;
    return data.k === "stepup" && data.sub === accountId && typeof data.exp === "number" && data.exp > now;
  } catch {
    return false;
  }
}

export function stepupCookie(token: string, secure: boolean): string {
  const maxAge = Math.ceil(STEPUP_TTL_MS / 1000);
  return `${STEPUP_COOKIE}=${token}; Path=${PORTAL_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function clearedStepupCookie(secure: boolean): string {
  return `${STEPUP_COOKIE}=; Path=${PORTAL_PATH}; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

const buckets = new Map<string, number[]>();

/** True when this key is over the limit (the attempt should be rejected). */
export function stepupRateLimited(key: string, max = STEPUP_MAX_ATTEMPTS, windowMs = STEPUP_WINDOW_MS, now = Date.now()): boolean {
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    buckets.set(key, recent);
    return true;
  }
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 4000) buckets.clear();
  return false;
}

export function stepupRateKey(accountId: string, ip: string): string {
  return `stepup:${accountId}:${hashIp(ip)}`;
}

export function _resetStepupLimits(): void {
  buckets.clear();
}
