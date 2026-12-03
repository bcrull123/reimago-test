/**
 * Portal sessions and one-time codes. Cookie rmg_portal is httpOnly, Secure
 * (on HTTPS), SameSite=Lax, signed with PORTAL_SESSION_SECRET. A missing secret
 * is a clear error — the rest of the app still starts.
 */
import { env } from "@/lib/env.server";
import { requestIsHttps } from "@/lib/admin-setup.server";
import { PORTAL_COOKIE, PORTAL_PATH, SESSION_DAYS, type PortalChannel } from "./types.ts";
import { equalSecret, hashCode, hashIp, hmacCheck, hmacSign, newId } from "./crypto.ts";
import { LOGIN_GENERIC, RATE_GENERIC, VERIFY_GENERIC, issueCode, redeemCode, type IssuedCode } from "./codes.ts";
import { getCustomer, getCustomerByEmail, loadOpenCodes, saveCode, updateCode, writeAudit } from "./db.server.ts";
import { mailProvider, loginCodeEmail, resendConfigured } from "./mail.ts";
import { smsProvider, loginCodeSms, twilioConfigured } from "./sms.ts";

export function portalSessionProblem(): string | null {
  const s = env("PORTAL_SESSION_SECRET");
  if (!s || s.length < 16) return "The customer portal needs PORTAL_SESSION_SECRET (16+ characters). Add it in the published environment and republish.";
  return null;
}

export function portalSessionSecret(): string {
  const s = env("PORTAL_SESSION_SECRET");
  if (!s || s.length < 16) throw new Error(portalSessionProblem() ?? "missing secret");
  return s;
}

export function credKeyProblem(): string | null {
  const s = env("SITE_CRED_KEY");
  if (!s || s.length < 16) return "Hosting passwords need SITE_CRED_KEY (16+ characters). Add it in the published environment and republish.";
  return null;
}

type SessionPayload = { k: "portal"; sub: string; exp: number; v: 1 };

export function issueSession(customerId: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ k: "portal", sub: customerId, exp: now + SESSION_DAYS * 86_400_000, v: 1 } satisfies SessionPayload)).toString("base64url");
  return `${payload}.${hmacSign(portalSessionSecret(), payload)}`;
}

export function verifySession(token: string | undefined, now = Date.now()): { ok: true; customerId: string } | { ok: false } {
  if (!token || portalSessionProblem()) return { ok: false };
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return { ok: false };
  if (!hmacCheck(portalSessionSecret(), payload, sig)) return { ok: false };
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionPayload;
    if (data.k !== "portal" || typeof data.sub !== "string" || typeof data.exp !== "number" || data.exp <= now) return { ok: false };
    return { ok: true, customerId: data.sub };
  } catch {
    return { ok: false };
  }
}

export function readCookie(header: string | null | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export function sessionFromRequest(request: Request): { ok: true; customerId: string } | { ok: false } {
  return verifySession(readCookie(request.headers.get("cookie"), PORTAL_COOKIE));
}

export function sessionCookie(token: string, secure: boolean): string {
  return `${PORTAL_COOKIE}=${token}; Path=${PORTAL_PATH}; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function clearedSessionCookie(secure: boolean): string {
  return `${PORTAL_COOKIE}=; Path=${PORTAL_PATH}; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function requestSecure(request: Request): boolean {
  return requestIsHttps(request);
}

export function clientIp(request: Request): string {
  return (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || request.headers.get("x-real-ip") || "anonymous";
}

/** CSRF: mutating portal API needs this header plus a same-origin check. */
export function csrfOk(request: Request): boolean {
  if (request.headers.get("x-rmg-portal") !== "1") return false;
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  if (!origin) {
    // same-origin fetch on some browsers omits Origin; require a same-host Referer then
    const ref = request.headers.get("referer") || "";
    try {
      return !ref || new URL(ref).host === host;
    } catch {
      return false;
    }
  }
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// ------- rate limits (in-memory per instance; enough for v1 + tests) -------
type Bucket = number[];
const buckets = new Map<string, Bucket>();
function hit(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    buckets.set(key, recent);
    return true;
  }
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 8000) buckets.clear();
  return false;
}
export const _resetRateLimits = () => buckets.clear();

const HOUR = 60 * 60_000;

export type SendCodeResult = { ok: true; message: string; channel: PortalChannel; adminCode?: string; adminLink?: string } | { ok: false; error: string; status: number };

export async function requestLoginCode(opts: {
  email: string;
  channel?: "email" | "sms";
  ip: string;
  origin: string;
  /** Admin-issued: return the code once. Never tell the public visitor. */
  admin?: boolean;
}): Promise<SendCodeResult> {
  const problem = portalSessionProblem();
  if (problem) return { ok: false, error: problem, status: 503 };
  const email = opts.email.trim().toLowerCase();
  if (hit(`code-ip:${hashIp(opts.ip)}`, opts.admin ? 30 : 10, HOUR) || hit(`code-email:${email}`, opts.admin ? 20 : 5, HOUR)) {
    return { ok: false, error: RATE_GENERIC, status: 429 };
  }
  const customer = await getCustomerByEmail(email).catch(() => undefined);
  if (!customer) {
    if (opts.admin) return { ok: false, error: "No customer with that email.", status: 404 };
    // Same message as a success — no enumeration.
    return { ok: true, message: LOGIN_GENERIC, channel: "email" };
  }
  const wantSms = opts.channel === "sms";
  const channel: PortalChannel = opts.admin ? "admin" : wantSms && customer.phone && twilioConfigured() ? "sms" : "email";
  if (!opts.admin && wantSms && !customer.phone) {
    // Don't reveal; fall back to email path message if they somehow asked.
  }
  const { code, record } = issueCode(portalSessionSecret(), customer.id, channel);
  await saveCode(customer.id, channel, record.hash, new Date(record.expiresAt));
  await writeAudit(customer.id, opts.admin ? "admin" : "system", "code.issued", channel, hashIp(opts.ip));
  if (opts.admin) {
    const link = `${opts.origin}${PORTAL_PATH}?e=${encodeURIComponent(customer.email)}&c=${encodeURIComponent(code)}`;
    return { ok: true, message: "One-time code issued. It expires in 10 minutes and can be used once. Copy it now — it will not be shown again.", channel: "admin", adminCode: code, adminLink: link };
  }
  if (channel === "sms") {
    const sent = await smsProvider().send(customer.phone, loginCodeSms(code, customer.name || "your site"));
    if (!sent.ok && sent.configured) {
      // Fall back to email if possible, still without enumerating.
      if (resendConfigured()) await mailProvider().send({ to: customer.email, subject: "Your sign-in code", text: loginCodeEmail(code, customer.name || "your site") });
    }
  } else if (resendConfigured()) {
    await mailProvider().send({ to: customer.email, subject: "Your sign-in code", text: loginCodeEmail(code, customer.name || "your site") });
  } else {
    // No email provider: still issue the code (admin can send it). Public message stays generic.
    console.info("[portal] login code issued but email is not configured (RESEND_API_KEY missing)");
  }
  return { ok: true, message: LOGIN_GENERIC, channel };
}

export type VerifyResult = { ok: true; customerId: string; cookie: string } | { ok: false; error: string; status: number };

export async function verifyLoginCode(opts: { email: string; code: string; ip: string; secure: boolean }): Promise<VerifyResult> {
  const problem = portalSessionProblem();
  if (problem) return { ok: false, error: problem, status: 503 };
  if (hit(`verify-ip:${hashIp(opts.ip)}`, 20, HOUR)) return { ok: false, error: RATE_GENERIC, status: 429 };
  const customer = await getCustomerByEmail(opts.email).catch(() => undefined);
  if (!customer) {
    await new Promise((r) => setTimeout(r, 200));
    return { ok: false, error: VERIFY_GENERIC, status: 401 };
  }
  const rows = await loadOpenCodes(customer.id);
  const secret = portalSessionSecret();
  let matched: { id: string; result: ReturnType<typeof redeemCode> } | undefined;
  for (const row of rows) {
    const rec: IssuedCode = {
      customerId: String(row.customer_id),
      channel: row.channel as IssuedCode["channel"],
      hash: String(row.code_hash),
      expiresAt: new Date(row.expires_at).getTime(),
      usedAt: row.used_at ? new Date(row.used_at).getTime() : null,
      attempts: Number(row.attempts ?? 0),
    };
    const result = redeemCode(secret, rec, opts.code);
    if (result.ok || result.reason === "mismatch" || result.reason === "locked") {
      matched = { id: String(row.id), result };
      if (result.ok) break;
    }
  }
  if (!matched) return { ok: false, error: VERIFY_GENERIC, status: 401 };
  if (!matched.result.ok) {
    await updateCode(matched.id, { attempts: matched.result.record.attempts });
    return { ok: false, error: VERIFY_GENERIC, status: 401 };
  }
  await updateCode(matched.id, { used_at: new Date(matched.result.record.usedAt!).toISOString(), attempts: matched.result.record.attempts });
  const token = issueSession(customer.id);
  await writeAudit(customer.id, "customer", "login", "code", hashIp(opts.ip));
  return { ok: true, customerId: customer.id, cookie: sessionCookie(token, opts.secure) };
}

export async function assertCustomer(request: Request, customerId: string): Promise<boolean> {
  const session = sessionFromRequest(request);
  if (!session.ok) return false;
  if (!equalSecret(session.customerId, customerId)) return false;
  const row = await getCustomer(customerId);
  return Boolean(row);
}

export function providersStatus() {
  return {
    email: resendConfigured(),
    sms: twilioConfigured(),
    session: !portalSessionProblem(),
    creds: !credKeyProblem(),
  };
}

void getCustomer;
void newId;
