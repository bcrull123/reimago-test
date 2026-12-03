/**
 * Mailing list persistence. One row per unique lowercased email. Older leads
 * without a consent column are "unknown". Unsubscribed emails stay unsubscribed
 * until they tick the box again on a later form (explicit re-consent).
 * Never logs the raw unsubscribe token.
 */
import type { Sql } from "@/lib/db";
import { env } from "@/lib/env.server";
import { hmacCheck, hmacSign, normalizeEmail, EMAIL_RE } from "@/lib/portal/crypto.ts";
import { chicagoIso, csvCell } from "@/lib/leads";
import {
  cleanMailingFilters,
  MAILING_CSV_COLUMNS,
  type ConsentStatus,
  type MailingListRow,
} from "@/lib/mailing-list.ts";

const SCHEMA = `
create table if not exists mailing_list (
  email text primary key,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  consent text not null default 'unknown',
  consent_at timestamptz,
  consent_text text not null default '',
  consent_version text not null default '',
  verified_at timestamptz,
  unsubscribed_at timestamptz,
  unsubscribed_by text not null default ''
);
create index if not exists mailing_list_last_seen on mailing_list (last_seen desc);
`;

let ready: Promise<Sql> | null = null;

export function mailingStoreProblem(): string | null {
  if (env("DATABASE_URL")) return null;
  if (env("GROK_PROJECT_ID") || env("VERCEL")) {
    return "The mailing list needs DATABASE_URL (Postgres). Add it in the published environment and republish.";
  }
  if (env("PORTAL_TEST_STORE") === "pglite") return null;
  return "The mailing list needs DATABASE_URL (Postgres). Add it in the published environment and republish.";
}

async function mailingSql(): Promise<Sql> {
  const problem = mailingStoreProblem();
  if (problem) throw new Error(problem);
  ready ??= (async () => {
    const useTest = env("PORTAL_TEST_STORE") === "pglite" && !env("DATABASE_URL") && !env("GROK_PROJECT_ID") && !env("VERCEL");
    let sql: Sql;
    if (useTest) {
      const { PGlite } = await import("@electric-sql/pglite");
      const pg = new PGlite();
      await pg.waitReady;
      sql = (async () => {
        throw new Error("mailing list sql is query-only in the test store");
      }) as unknown as Sql;
      sql.query = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows;
    } else {
      sql = await (await import("@/lib/db")).getSql();
    }
    for (const stmt of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) await sql.query(stmt);
    // Lead consent columns (older rows stay NULL = unknown). The leads table may
    // not exist yet in a bare test store — that's fine.
    try {
      await sql.query(`create table if not exists leads (
        id text primary key,
        created_at timestamptz not null default now(),
        email text not null default '',
        mode text not null default '',
        attribution jsonb not null default '{}'::jsonb
      )`);
      await sql.query(`alter table leads add column if not exists marketing_consent boolean`);
      await sql.query(`alter table leads add column if not exists marketing_consent_at timestamptz`);
      await sql.query(`alter table leads add column if not exists marketing_consent_text text not null default ''`);
      await sql.query(`alter table leads add column if not exists marketing_consent_version text not null default ''`);
    } catch {
      /* production leads.server also adds these columns */
    }
    return sql;
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

/** Reset the memoized connection (tests only). */
export function _resetMailingSql(): void {
  ready = null;
}

function iso(v: unknown): string {
  if (!v) return "";
  if (v instanceof Date) return v.toISOString();
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

export type LeadConsent = {
  marketing_consent: boolean;
  marketing_consent_text: string;
  marketing_consent_version: string;
};

/** Persist consent on a lead row (columns must already exist). */
export async function writeLeadConsent(leadId: string, consent: LeadConsent): Promise<void> {
  const sql = await mailingSql();
  const at = consent.marketing_consent || consent.marketing_consent_text ? new Date().toISOString() : null;
  await sql.query(
    `update leads set marketing_consent=$2, marketing_consent_at=$3, marketing_consent_text=$4, marketing_consent_version=$5 where id=$1`,
    [leadId, consent.marketing_consent, at, consent.marketing_consent_text.slice(0, 300), consent.marketing_consent_version.slice(0, 20)],
  );
}

export async function readLeadConsent(leadId: string): Promise<{ marketing_consent: boolean | null; marketing_consent_at: string; marketing_consent_text: string; marketing_consent_version: string } | undefined> {
  const sql = await mailingSql();
  const rows = await sql.query("select marketing_consent, marketing_consent_at, marketing_consent_text, marketing_consent_version from leads where id=$1", [leadId]);
  const r = rows[0];
  if (!r) return undefined;
  const raw = r.marketing_consent;
  const consent = raw === true || raw === "t" || raw === "true" ? true : raw === false || raw === "f" || raw === "false" ? false : null;
  return {
    marketing_consent: consent,
    marketing_consent_at: iso(r.marketing_consent_at),
    marketing_consent_text: String(r.marketing_consent_text ?? ""),
    marketing_consent_version: String(r.marketing_consent_version ?? ""),
  };
}

export async function upsertMailingList(opts: {
  email: string;
  consented?: boolean;
  consentText?: string;
  consentVersion?: string;
  siteTag?: string;
  at?: Date;
}): Promise<void> {
  const email = normalizeEmail(opts.email);
  if (!EMAIL_RE.test(email)) return;
  const sql = await mailingSql();
  const at = (opts.at ?? new Date()).toISOString();
  const existing = await sql.query<{ consent: string; unsubscribed_at: unknown }>("select consent, unsubscribed_at from mailing_list where email=$1", [email]);
  const wasUnsub = Boolean(existing[0]?.unsubscribed_at) || existing[0]?.consent === "unsubscribed";
  let consent: ConsentStatus = existing[0]?.consent as ConsentStatus || "unknown";
  let consentAt: string | null = null;
  let consentText = "";
  let consentVersion = "";
  let unsubAt: string | null = wasUnsub ? iso(existing[0]?.unsubscribed_at) || at : null;
  let unsubBy = "";
  if (opts.consented === true) {
    consent = "yes";
    consentAt = at;
    consentText = (opts.consentText ?? "").slice(0, 300);
    consentVersion = (opts.consentVersion ?? "").slice(0, 20);
    unsubAt = null; // explicit re-consent
    unsubBy = "";
  } else if (opts.consented === false && !wasUnsub && consent !== "yes") {
    consent = "no";
    consentAt = at;
    consentText = (opts.consentText ?? "").slice(0, 300);
    consentVersion = (opts.consentVersion ?? "").slice(0, 20);
  }
  if (!existing[0]) {
    await sql.query(
      `insert into mailing_list (email, first_seen, last_seen, consent, consent_at, consent_text, consent_version, unsubscribed_at, unsubscribed_by)
       values ($1,$2,$2,$3,$4::timestamptz,$5,$6,$7::timestamptz,$8)
       on conflict (email) do update set last_seen = excluded.last_seen`,
      [email, at, consent, consentAt, consentText, consentVersion, unsubAt, unsubBy],
    );
  } else {
    await sql.query(
      `update mailing_list set last_seen=$2,
         consent=case when $3 = 'yes' then 'yes' when $3 = 'no' and mailing_list.consent not in ('yes','unsubscribed') then 'no' else mailing_list.consent end,
         consent_at=coalesce($4, mailing_list.consent_at),
         consent_text=case when $5 <> '' then $5 else mailing_list.consent_text end,
         consent_version=case when $6 <> '' then $6 else mailing_list.consent_version end,
         unsubscribed_at=$7::timestamptz, unsubscribed_by=case when $7::timestamptz is null then '' else mailing_list.unsubscribed_by end
       where email=$1`,
      [email, at, consent, consentAt, consentText, consentVersion, unsubAt],
    );
  }
  void opts.siteTag;
}

export async function markVerified(email: string, at = new Date()): Promise<void> {
  const addr = normalizeEmail(email);
  if (!EMAIL_RE.test(addr)) return;
  const sql = await mailingSql();
  await sql.query(
    `insert into mailing_list (email, first_seen, last_seen, verified_at) values ($1,$2,$2,$2)
     on conflict (email) do update set verified_at = coalesce(mailing_list.verified_at, excluded.verified_at), last_seen = greatest(mailing_list.last_seen, excluded.last_seen)`,
    [addr, at.toISOString()],
  );
}

export async function markUnsubscribed(email: string, by: "token" | "admin", at = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  const addr = normalizeEmail(email);
  if (!EMAIL_RE.test(addr)) return { ok: false, error: "That unsubscribe link is not valid." };
  const sql = await mailingSql();
  await sql.query(
    `insert into mailing_list (email, first_seen, last_seen, consent, unsubscribed_at, unsubscribed_by)
     values ($1,$2,$2,'unsubscribed',$2,$3)
     on conflict (email) do update set consent='unsubscribed', unsubscribed_at=coalesce(mailing_list.unsubscribed_at, excluded.unsubscribed_at), unsubscribed_by=excluded.unsubscribed_by`,
    [addr, at.toISOString(), by],
  );
  return { ok: true };
}

function unsubscribeSecret(): string | null {
  const a = env("PORTAL_SESSION_SECRET");
  if (a && a.length >= 16) return a;
  const b = env("ADMIN_SESSION_SECRET");
  if (b && b.length >= 16) return b;
  return null;
}

export function unsubscribeSecretProblem(): string | null {
  if (unsubscribeSecret()) return null;
  return "Unsubscribe links need PORTAL_SESSION_SECRET or ADMIN_SESSION_SECRET (16+ characters).";
}

/** Signed token for /unsubscribe?t=… — no expiry (email links should keep working). */
export function issueUnsubscribeToken(email: string): string | { error: string } {
  const secret = unsubscribeSecret();
  if (!secret) return { error: unsubscribeSecretProblem() ?? "missing secret" };
  const addr = normalizeEmail(email);
  if (!EMAIL_RE.test(addr)) return { error: "Enter a valid email address." };
  const payload = Buffer.from(JSON.stringify({ k: "unsub", e: addr, v: 1 })).toString("base64url");
  return `${payload}.${hmacSign(secret, payload)}`;
}

export function verifyUnsubscribeToken(token: string): { ok: true; email: string } | { ok: false; error: string } {
  const secret = unsubscribeSecret();
  if (!secret) return { ok: false, error: unsubscribeSecretProblem() ?? "This link is not available." };
  const [payload, sig, extra] = (token || "").split(".");
  if (!payload || !sig || extra !== undefined) return { ok: false, error: "That unsubscribe link is not valid." };
  if (!hmacCheck(secret, payload, sig)) return { ok: false, error: "That unsubscribe link is not valid." };
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { k?: string; e?: string; v?: number };
    if (data.k !== "unsub" || typeof data.e !== "string" || !EMAIL_RE.test(data.e)) return { ok: false, error: "That unsubscribe link is not valid." };
    return { ok: true, email: data.e };
  } catch {
    return { ok: false, error: "That unsubscribe link is not valid." };
  }
}

function siteTagsOf(attribution: unknown): string[] {
  if (!attribution || typeof attribution !== "object") return [];
  const a = attribution as Record<string, unknown>;
  const name = String(a.site_name || a.site || "").trim();
  return name ? [name] : [];
}

function formTypeOf(mode: string): string {
  return mode === "new_site" ? "new_site" : "reimagine";
}

export async function listMailingList(raw: Record<string, unknown> = {}): Promise<MailingListRow[]> {
  const sql = await mailingSql();
  const f = cleanMailingFilters(raw);
  // Aggregate from leads (counts, tags, form types, first/last) joined with mailing_list status.
  const leads = await sql.query(
    `select lower(email) as email, min(created_at) as first_seen, max(created_at) as last_seen,
            count(*)::int as lead_count, mode, attribution, marketing_consent, marketing_consent_at, marketing_consent_text, marketing_consent_version
     from leads where email <> '' group by lower(email), mode, attribution, marketing_consent, marketing_consent_at, marketing_consent_text, marketing_consent_version`,
  ).catch(async () => {
    // leads table or new columns may not exist yet in a bare test store
    await sql.query(`create table if not exists leads (id text primary key, created_at timestamptz not null default now(), email text not null default '', mode text not null default '', attribution jsonb not null default '{}'::jsonb)`);
    await sql.query(`alter table leads add column if not exists marketing_consent boolean`);
    await sql.query(`alter table leads add column if not exists marketing_consent_at timestamptz`);
    await sql.query(`alter table leads add column if not exists marketing_consent_text text not null default ''`);
    await sql.query(`alter table leads add column if not exists marketing_consent_version text not null default ''`);
    return sql.query(
      `select lower(email) as email, min(created_at) as first_seen, max(created_at) as last_seen,
              count(*)::int as lead_count, mode, attribution, marketing_consent, marketing_consent_at, marketing_consent_text, marketing_consent_version
       from leads where email <> '' group by lower(email), mode, attribution, marketing_consent, marketing_consent_at, marketing_consent_text, marketing_consent_version`,
    );
  });

  const map = new Map<string, MailingListRow>();
  const add = (email: string) => {
    const e = normalizeEmail(email);
    if (!map.has(e)) {
      map.set(e, {
        email: e,
        first_seen: "",
        last_seen: "",
        lead_count: 0,
        form_types: [],
        site_tags: [],
        consent: "unknown",
        consent_at: "",
        consent_text: "",
        consent_version: "",
        verified: false,
        verified_at: "",
        unsubscribed_at: "",
      });
    }
    return map.get(e)!;
  };

  for (const r of leads) {
    const row = add(String(r.email));
    const first = iso(r.first_seen);
    const last = iso(r.last_seen);
    if (first && (!row.first_seen || first < row.first_seen)) row.first_seen = first;
    if (last && (!row.last_seen || last > row.last_seen)) row.last_seen = last;
    row.lead_count += Number(r.lead_count ?? 0);
    const ft = formTypeOf(String(r.mode ?? ""));
    if (!row.form_types.includes(ft)) row.form_types.push(ft);
    for (const t of siteTagsOf(r.attribution)) if (!row.site_tags.includes(t)) row.site_tags.push(t);
    const rawConsent = r.marketing_consent;
    if (rawConsent === true || rawConsent === "t" || rawConsent === "true") {
      if (row.consent !== "unsubscribed") {
        row.consent = "yes";
        const at = iso(r.marketing_consent_at);
        if (at && at >= (row.consent_at || "")) {
          row.consent_at = at;
          row.consent_text = String(r.marketing_consent_text ?? "");
          row.consent_version = String(r.marketing_consent_version ?? "");
        }
      }
    } else if ((rawConsent === false || rawConsent === "f" || rawConsent === "false") && row.consent === "unknown") {
      row.consent = "no";
      row.consent_at = iso(r.marketing_consent_at);
      row.consent_text = String(r.marketing_consent_text ?? "");
      row.consent_version = String(r.marketing_consent_version ?? "");
    }
  }

  const statuses = await sql.query("select * from mailing_list");
  for (const s of statuses) {
    const row = add(String(s.email));
    const first = iso(s.first_seen);
    const last = iso(s.last_seen);
    if (first && (!row.first_seen || first < row.first_seen)) row.first_seen = first;
    if (last && (!row.last_seen || last > row.last_seen)) row.last_seen = last;
    if (s.consent === "unsubscribed" || s.unsubscribed_at) {
      row.consent = "unsubscribed";
      row.unsubscribed_at = iso(s.unsubscribed_at);
    } else if (s.consent === "yes" && row.consent !== "unsubscribed") {
      row.consent = "yes";
      if (!row.consent_at) row.consent_at = iso(s.consent_at);
      if (!row.consent_text) row.consent_text = String(s.consent_text ?? "");
      if (!row.consent_version) row.consent_version = String(s.consent_version ?? "");
    } else if (s.consent === "no" && row.consent === "unknown") {
      row.consent = "no";
      row.consent_at = iso(s.consent_at);
    }
    if (s.verified_at) {
      row.verified = true;
      row.verified_at = iso(s.verified_at);
    }
  }

  let rows = [...map.values()].sort((a, b) => (b.last_seen || "").localeCompare(a.last_seen || ""));
  if (f.q) rows = rows.filter((r) => r.email.includes(f.q));
  if (f.consent) rows = rows.filter((r) => r.consent === f.consent);
  if (f.verified === "yes") rows = rows.filter((r) => r.verified);
  if (f.verified === "no") rows = rows.filter((r) => !r.verified);
  return rows;
}

export function mailingListToCsv(rows: MailingListRow[]): string {
  const body = rows.map((r) =>
    [
      r.email,
      chicagoIso(r.first_seen),
      chicagoIso(r.last_seen),
      r.lead_count,
      r.form_types.join(", "),
      r.site_tags.join(", "),
      r.consent,
      chicagoIso(r.consent_at),
      r.consent_version,
      r.verified ? "yes" : "no",
      chicagoIso(r.unsubscribed_at),
    ].map(csvCell).join(","),
  );
  return [MAILING_CSV_COLUMNS.join(","), ...body].join("\r\n") + "\r\n";
}

/** Consent-only export: opted-in emails that are not unsubscribed. */
export function consentOnly(rows: MailingListRow[]): MailingListRow[] {
  return rows.filter((r) => r.consent === "yes");
}

void MAILING_CSV_COLUMNS;

/** Tests only: insert a lead row so aggregation can be checked. */
export async function _testInsertLead(opts: { id: string; email: string; mode?: string; attribution?: Record<string, string>; created_at?: string; marketing_consent?: boolean | null; marketing_consent_text?: string; marketing_consent_version?: string }): Promise<void> {
  const sql = await mailingSql();
  const at = opts.created_at ?? new Date().toISOString();
  const consent = opts.marketing_consent;
  await sql.query(
    `insert into leads (id, created_at, email, mode, attribution, marketing_consent, marketing_consent_at, marketing_consent_text, marketing_consent_version)
     values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)`,
    [opts.id, at, opts.email, opts.mode ?? "reimagine", JSON.stringify(opts.attribution ?? {}), consent ?? null, consent == null ? null : at, opts.marketing_consent_text ?? "", opts.marketing_consent_version ?? ""],
  );
}
