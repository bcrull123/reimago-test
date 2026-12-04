/**
 * Portal sessions and one-time codes. Cookie rmg_portal is httpOnly, Secure
 * (on HTTPS), SameSite=Lax, signed with PORTAL_SESSION_SECRET. A missing secret
 * is a clear error — the rest of the app still starts.
 */
import { env } from "@/lib/env.server";
import { defaultPublicOriginFrom, isVercelSystemHost } from "@/lib/public-base";
import { requestIsHttps } from "@/lib/admin-setup.server";
import { PORTAL_COOKIE, PORTAL_PATH, SESSION_DAYS, type PortalChannel, type PortalLoginMode } from "./types.ts";
import { equalSecret, hashCode, hashIp, hmacCheck, hmacSign, newId } from "./crypto.ts";
import { LOGIN_GENERIC, RATE_GENERIC, VERIFY_GENERIC, issueCode, redeemCode, type IssuedCode } from "./codes.ts";
import { createAccount, getAccount, getAccountByEmail, getCustomer, getCustomerByEmail, loadOpenCodes, saveCode, touchAccountLogin, updateAccountPassword, updateCode, writeAudit } from "./db.server.ts";
import { mailProvider, loginCodeEmail, resendConfigured } from "./mail.ts";
import { HOUSE, portalOwner, storefrontName } from "./owner.server.ts";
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

export function portalLoginMode(): PortalLoginMode {
  return env("PORTAL_LOGIN_MODE") === "code" ? "code" : "password";
}

export function credKeyProblem(): string | null {
  const s = env("SITE_CRED_KEY");
  if (!s || s.length < 16) return "Hosting passwords need SITE_CRED_KEY (16+ characters). Add it in the published environment and republish.";
  return null;
}

type SessionPayload = { k: "portal"; sub: string; typ?: "account" | "customer"; exp: number; v: 1 | 2 };

export type PortalSession = { ok: true; typ: "account" | "customer"; subjectId: string; accountId?: string; customerId?: string };

export function issueSession(subjectId: string, now = Date.now(), typ: "account" | "customer" = "customer"): string {
  const payload = Buffer.from(JSON.stringify({ k: "portal", sub: subjectId, typ, exp: now + SESSION_DAYS * 86_400_000, v: 2 } satisfies SessionPayload)).toString("base64url");
  return `${payload}.${hmacSign(portalSessionSecret(), payload)}`;
}

export function verifySession(token: string | undefined, now = Date.now()): PortalSession | { ok: false } {
  if (!token || portalSessionProblem()) return { ok: false };
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return { ok: false };
  if (!hmacCheck(portalSessionSecret(), payload, sig)) return { ok: false };
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionPayload;
    if (data.k !== "portal" || typeof data.sub !== "string" || typeof data.exp !== "number" || data.exp <= now) return { ok: false };
    const typ: "account" | "customer" = data.typ === "account" ? "account" : "customer";
    return typ === "account"
      ? { ok: true, typ, subjectId: data.sub, accountId: data.sub }
      : { ok: true, typ, subjectId: data.sub, customerId: data.sub };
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

export function sessionFromRequest(request: Request): PortalSession | { ok: false } {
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

/**
 * Normalize a Host / X-Forwarded-Host / Origin host: first entry if
 * comma-separated, lowercase, default :80/:443 stripped. On Grok Build / Vercel
 * the Host is often rewritten to a *.vercel.app deployment URL, and
 * X-Forwarded-Host may be a list or include :443 — a raw string compare against
 * Origin ("https://reimago-test.grok.me") was rejecting real same-origin posts
 * with a generic "Bad request."
 */
export function normalizeHost(raw: string): string {
  const first = raw.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!first) return "";
  try {
    const u = new URL(first.includes("://") ? first : `http://${first}`);
    const host = u.hostname.toLowerCase();
    const port = u.port;
    if (port && port !== "80" && port !== "443") return `${host}:${port}`;
    return host;
  } catch {
    return first.replace(/:(80|443)$/, "");
  }
}

export function requestHosts(request: Request): Set<string> {
  const out = new Set<string>();
  const add = (raw: string | null | undefined) => {
    if (!raw) return;
    for (const part of raw.split(",")) {
      const h = normalizeHost(part);
      if (h) out.add(h);
    }
  };
  add(request.headers.get("x-forwarded-host"));
  add(request.headers.get("host"));
  try {
    add(new URL(request.url).host);
  } catch {
    /* ignore */
  }
  return out;
}

/** Public hosts this app is known by (env, plus the call-time default origin). */
export function configuredPublicHosts(): Set<string> {
  const out = new Set<string>();
  for (const raw of [env("PUBLIC_ORIGIN"), env("PUBLIC_BASE_URL"), env("VITE_PUBLIC_HOSTNAME"), env("PUBLIC_HOSTNAME")]) {
    if (!raw) continue;
    const h = normalizeHost(raw);
    if (h && !isVercelSystemHost(h)) out.add(h);
  }
  try {
    const fallback = normalizeHost(new URL(defaultPublicOriginFrom({
      PUBLIC_ORIGIN: env("PUBLIC_ORIGIN"),
      PUBLIC_BASE_URL: env("PUBLIC_BASE_URL"),
      VITE_PUBLIC_HOSTNAME: env("VITE_PUBLIC_HOSTNAME"),
    })).host);
    if (fallback && !isVercelSystemHost(fallback)) out.add(fallback);
  } catch {
    /* ignore */
  }
  return out;
}

/** CSRF: mutating portal API needs this header plus a same-origin check. */
export function csrfOk(request: Request): boolean {
  if (request.headers.get("x-rmg-portal") !== "1") return false;
  const source = request.headers.get("origin") || request.headers.get("referer") || "";
  if (!source) {
    // Some same-origin fetches omit both; the custom header is the CSRF token.
    return true;
  }
  let from: string;
  try {
    from = normalizeHost(new URL(source).host);
  } catch {
    return false;
  }
  if (!from) return false;
  if (requestHosts(request).has(from)) return true;
  // Through a reseller's storefront the browser's Origin is the reseller's own domain, which the storefront
  // reports with its site key (x-wl-public-base; a visitor cannot set that header).
  if (request.headers.get("x-wl-site-key")) {
    const base = request.headers.get("x-wl-public-base") ?? "";
    try {
      if (base && normalizeHost(new URL(base).host) === from) return true;
    } catch {
      /* fall through */
    }
  }
  // Host rewritten to *.vercel.app (documented Grok Build / Vercel behavior):
  // still accept the browser Origin if it is this app's public hostname.
  if (configuredPublicHosts().has(from)) return true;
  return false;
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
  /** Admin-issued for a reseller's customer: that customer's owner (the control panel is not on a storefront). */
  owner?: string;
}): Promise<SendCodeResult> {
  const problem = portalSessionProblem();
  if (problem) return { ok: false, error: problem, status: 503 };
  const email = opts.email.trim().toLowerCase();
  if (hit(`code-ip:${hashIp(opts.ip)}`, opts.admin ? 30 : 10, HOUR) || hit(`code-email:${email}`, opts.admin ? 20 : 5, HOUR)) {
    return { ok: false, error: RATE_GENERIC, status: 429 };
  }
  const customer = await getCustomerByEmail(email, opts.owner).catch(() => undefined);
  const fromName = await storefrontName();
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
      if (resendConfigured()) await mailProvider().send({ to: customer.email, subject: "Your sign-in code", text: loginCodeEmail(code, customer.name || "your site"), fromName });
    }
  } else if (resendConfigured()) {
    await mailProvider().send({ to: customer.email, subject: "Your sign-in code", text: loginCodeEmail(code, customer.name || "your site"), fromName });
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
  try {
    const { markVerified } = await import("@/lib/mailing-list.server");
    await markVerified(customer.email);
  } catch {
    /* mailing list is best-effort; sign-in must still succeed */
  }
  return { ok: true, customerId: customer.id, cookie: sessionCookie(token, opts.secure) };
}

export async function resolveActor(session: PortalSession): Promise<{ accountId?: string; customerId?: string; mustChange: boolean; disabled: boolean; email: string; name: string } | undefined> {
  // A sign-in belongs to one owner (a reseller, or the engine's own site) and is only valid on that owner's site.
  const owner = await portalOwner();
  if (session.typ === "account" && session.accountId) {
    const acc = await getAccount(session.accountId);
    if (!acc || (acc.owner ?? HOUSE) !== owner) return undefined;
    const linked = acc.customer_id ? await getCustomer(acc.customer_id) : undefined;
    return {
      accountId: acc.id,
      customerId: linked && (linked.owner ?? HOUSE) === owner ? linked.id : undefined,
      mustChange: acc.must_change_password,
      disabled: acc.disabled,
      email: acc.email,
      name: acc.name,
    };
  }
  if (session.customerId) {
    const row = await getCustomer(session.customerId);
    if (!row || (row.owner ?? HOUSE) !== owner) return undefined;
    return { customerId: row.id, mustChange: false, disabled: false, email: row.email, name: row.name };
  }
  return undefined;
}

export async function assertCustomer(request: Request, customerId: string): Promise<boolean> {
  const session = sessionFromRequest(request);
  if (!session.ok) return false;
  const actor = await resolveActor(session);
  if (!actor || actor.disabled || !actor.customerId) return false;
  if (!equalSecret(actor.customerId, customerId)) return false;
  const row = await getCustomer(customerId);
  return Boolean(row);
}

export type PasswordLoginResult = { ok: true; accountId: string; cookie: string; mustChange: boolean } | { ok: false; error: string; status: number };

/** A dummy verify so a missing account takes about as long as a real one. */
let dummyHash: string | undefined;
async function burnPasswordCheck(password: string): Promise<void> {
  const { hashPassword, verifyPassword } = await import("@/lib/admin-password");
  dummyHash ??= await hashPassword("not-used-dummy-password-xx");
  await verifyPassword(password || "x", dummyHash);
}

export async function registerAccount(opts: {
  name: string;
  email: string;
  password: string;
  confirm: string;
  marketingConsent: boolean;
  marketingConsentText: string;
  marketingConsentVersion: string;
  ip: string;
  secure: boolean;
}): Promise<PasswordLoginResult> {
  const { passwordProblem, passwordsMatch, REGISTER_DUP, PASSWORD_LOGIN_GENERIC } = await import("./password.ts");
  void PASSWORD_LOGIN_GENERIC;
  const problem = portalSessionProblem();
  if (problem) return { ok: false, error: problem, status: 503 };
  if (hit(`register-ip:${hashIp(opts.ip)}`, 10, HOUR) || hit(`register-email:${normalizeEmailSafe(opts.email)}`, 5, HOUR)) {
    return { ok: false, error: RATE_GENERIC, status: 429 };
  }
  const { EMAIL_RE, normalizeEmail } = await import("./crypto.ts");
  const email = normalizeEmail(opts.email);
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email address.", status: 400 };
  if (!passwordsMatch(opts.password, opts.confirm)) return { ok: false, error: "The two passwords do not match.", status: 400 };
  const pw = passwordProblem(opts.password);
  if (pw) return { ok: false, error: pw, status: 400 };
  const existing = await getAccountByEmail(email);
  if (existing) return { ok: false, error: REGISTER_DUP, status: 409 };
  const { hashPassword } = await import("@/lib/admin-password");
  const passwordHash = await hashPassword(opts.password);
  let account;
  try {
    account = await createAccount({ name: opts.name, email, passwordHash });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not create the account.";
    if (/already has an account/i.test(msg)) return { ok: false, error: REGISTER_DUP, status: 409 };
    return { ok: false, error: msg, status: 400 };
  }
  try {
    const mailing = await import("@/lib/mailing-list.server");
    await mailing.upsertMailingList({
      email,
      consented: opts.marketingConsent,
      consentText: opts.marketingConsentText,
      consentVersion: opts.marketingConsentVersion,
    });
    // Registered emails appear on the mailing list as verified=NO — they have not proven the inbox.
  } catch {
    /* best-effort */
  }
  await writeAudit(account.customer_id || "", "customer", "account.register", account.id, hashIp(opts.ip));
  await touchAccountLogin(account.id);
  const token = issueSession(account.id, Date.now(), "account");
  return { ok: true, accountId: account.id, cookie: sessionCookie(token, opts.secure), mustChange: false };
}

export async function passwordLogin(opts: { email: string; password: string; ip: string; secure: boolean }): Promise<PasswordLoginResult> {
  const { PASSWORD_LOGIN_GENERIC, ACCOUNT_DISABLED } = await import("./password.ts");
  const problem = portalSessionProblem();
  if (problem) return { ok: false, error: problem, status: 503 };
  if (hit(`login-ip:${hashIp(opts.ip)}`, 20, HOUR) || hit(`login-email:${normalizeEmailSafe(opts.email)}`, 10, HOUR)) {
    return { ok: false, error: RATE_GENERIC, status: 429 };
  }
  const { verifyPassword } = await import("@/lib/admin-password");
  const account = await getAccountByEmail(opts.email);
  if (!account) {
    await burnPasswordCheck(opts.password);
    return { ok: false, error: PASSWORD_LOGIN_GENERIC, status: 401 };
  }
  const ok = await verifyPassword(opts.password, account.password_hash);
  if (!ok) return { ok: false, error: PASSWORD_LOGIN_GENERIC, status: 401 };
  if (account.disabled) return { ok: false, error: ACCOUNT_DISABLED, status: 403 };
  await touchAccountLogin(account.id);
  await writeAudit(account.customer_id || "", "customer", "login", "password", hashIp(opts.ip), account.customer_id || "");
  const token = issueSession(account.id, Date.now(), "account");
  return { ok: true, accountId: account.id, cookie: sessionCookie(token, opts.secure), mustChange: account.must_change_password };
}

export async function changePassword(opts: {
  accountId: string;
  current: string;
  next: string;
  confirm: string;
}): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const { passwordProblem, passwordsMatch } = await import("./password.ts");
  const account = await getAccount(opts.accountId);
  if (!account) return { ok: false, error: "Sign in required.", status: 401 };
  if (account.disabled) return { ok: false, error: "This account is disabled.", status: 403 };
  const { verifyPassword, hashPassword } = await import("@/lib/admin-password");
  const ok = await verifyPassword(opts.current, account.password_hash);
  if (!ok) return { ok: false, error: "The current password is wrong.", status: 401 };
  if (!passwordsMatch(opts.next, opts.confirm)) return { ok: false, error: "The two passwords do not match.", status: 400 };
  const pw = passwordProblem(opts.next);
  if (pw) return { ok: false, error: pw, status: 400 };
  if (opts.next === opts.current) return { ok: false, error: "Choose a new password that is different from the current one.", status: 400 };
  await updateAccountPassword(account.id, await hashPassword(opts.next), true);
  await writeAudit(account.customer_id || "", "customer", "account.password", account.id);
  return { ok: true };
}

function normalizeEmailSafe(email: string): string {
  return email.trim().toLowerCase();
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
