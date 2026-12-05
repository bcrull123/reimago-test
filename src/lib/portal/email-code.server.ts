/**
 * Round 75 — six-digit email codes for portal logins (see email-code.ts): send one, check one.
 * A code is stored only as a keyed hash, works once, for 15 minutes, and is dead after 5 wrong tries.
 * Log lines never contain a code or an email address.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { portalSql } from "./db.server.ts";
import { CODE_MAX_TRIES, CODE_MINUTES, cleanCode, codeMail, type CodePurpose } from "./email-code.ts";

let ready: Promise<void> | null = null;
async function table() {
  const sql = await portalSql();
  ready ??= (async () => {
    await sql.query(`create table if not exists portal_email_codes (
      id text primary key,
      account_id text not null,
      purpose text not null,
      code_hash text not null,
      expires_at timestamptz not null,
      used_at timestamptz,
      attempts integer not null default 0,
      created_at timestamptz not null default now()
    )`);
    await sql.query(`create index if not exists portal_email_codes_account on portal_email_codes (account_id, purpose, created_at desc)`);
    await sql.query(`alter table portal_accounts add column if not exists email_verified_at timestamptz`);
  })();
  await ready;
  return sql;
}

const secret = () => process.env.PORTAL_SESSION_SECRET || "";
const hashOf = (accountId: string, purpose: string, code: string) => createHmac("sha256", secret()).update(`${accountId}:${purpose}:${code}`).digest("hex");

export async function emailVerified(accountId: string): Promise<boolean> {
  if (!accountId) return false;
  const sql = await table();
  const rows = (await sql.query("select email_verified_at from portal_accounts where id = $1", [accountId])) as { email_verified_at: unknown }[];
  return Boolean(rows[0]?.email_verified_at);
}

export async function markVerified(accountId: string): Promise<void> {
  const sql = await table();
  await sql.query("update portal_accounts set email_verified_at = coalesce(email_verified_at, now()) where id = $1", [accountId]);
}

/** Email a fresh code. At most 4 in 15 minutes per login and purpose; earlier unused codes for it stop working. */
export async function sendCode(opts: { accountId: string; email: string; purpose: CodePurpose; send?: (mail: { to: string; subject: string; text: string; html: string }) => Promise<boolean> }): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!secret()) return { ok: false, error: "Codes are not set up on this site yet." };
  const sql = await table();
  const recent = (await sql.query("select count(*)::int as n from portal_email_codes where account_id = $1 and purpose = $2 and created_at > now() - interval '15 minutes'", [opts.accountId, opts.purpose])) as { n: number }[];
  if (Number(recent[0]?.n ?? 0) >= 4) return { ok: false, error: "We have sent a few codes already. Use the newest one, or wait a few minutes and ask again." };
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await sql.query("update portal_email_codes set used_at = now() where account_id = $1 and purpose = $2 and used_at is null", [opts.accountId, opts.purpose]);
  await sql.query("insert into portal_email_codes (id, account_id, purpose, code_hash, expires_at) values ($1,$2,$3,$4, now() + ($5 || ' minutes')::interval)", [randomBytes(8).toString("hex"), opts.accountId, opts.purpose, hashOf(opts.accountId, opts.purpose, code), String(CODE_MINUTES)]);
  let sent = false;
  try {
    if (opts.send) {
      const { siteBrandName } = await brand();
      sent = await opts.send({ to: opts.email, ...codeMail({ brandName: siteBrandName, code, purpose: opts.purpose }) });
    } else {
      const { resendProvider, resendFrom, resendConfigured } = await import("./mail.ts");
      if (resendConfigured()) {
        const { siteBrandName } = await brand();
        const mail = codeMail({ brandName: siteBrandName, code, purpose: opts.purpose });
        const replyTo = /<([^>]+)>/.exec(resendFrom())?.[1] ?? resendFrom().trim();
        sent = (await resendProvider.send({ to: opts.email, subject: mail.subject, text: mail.text, html: mail.html, fromName: siteBrandName, replyTo })).ok;
      }
    }
  } catch {
    sent = false;
  }
  console.info(`[code] ${opts.purpose} code ${sent ? "sent" : "NOT sent"}`);
  return sent ? { ok: true } : { ok: false, error: "We could not send the email just now. Try again in a minute." };
}

async function brand(): Promise<{ siteBrandName: string }> {
  try {
    return { siteBrandName: (await (await import("@/lib/site-brand.server")).siteBrand()).name || "your account" };
  } catch {
    return { siteBrandName: "your account" };
  }
}

/** Is this the newest unused code for this login and purpose? A right code is used up; a wrong one counts against it. */
export async function checkCode(opts: { accountId: string; purpose: CodePurpose; code: unknown }): Promise<{ ok: true } | { ok: false; error: string }> {
  const code = cleanCode(opts.code);
  if (!code) return { ok: false, error: "The code is six numbers." };
  const sql = await table();
  const rows = (await sql.query("select id, code_hash, attempts, expires_at from portal_email_codes where account_id = $1 and purpose = $2 and used_at is null order by created_at desc limit 1", [opts.accountId, opts.purpose])) as { id: string; code_hash: string; attempts: number; expires_at: string }[];
  const row = rows[0];
  if (!row || new Date(row.expires_at).getTime() < Date.now()) return { ok: false, error: "That code has run out. Ask for a new one." };
  if (Number(row.attempts) >= CODE_MAX_TRIES) return { ok: false, error: "Too many wrong tries. Ask for a new code." };
  const a = Buffer.from(String(row.code_hash), "hex");
  const b = Buffer.from(hashOf(opts.accountId, opts.purpose, code), "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await sql.query("update portal_email_codes set attempts = attempts + 1 where id = $1", [row.id]);
    return { ok: false, error: "That is not the code we sent. Check the newest email and try again." };
  }
  await sql.query("update portal_email_codes set used_at = now() where id = $1", [row.id]);
  return { ok: true };
}
