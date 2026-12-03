/**
 * Renewal-terms consent records for the Account billing section.
 * Stores only the terms text and a yes/no consent stamp — never card data.
 */
import { portalSql } from "@/lib/portal/db.server";
import type { BillingConsent } from "./billing.ts";

async function table() {
  const sql = await portalSql();
  await sql.query(`create table if not exists portal_billing_consent (
    account_id text primary key,
    renewal_terms text not null default '',
    consented boolean not null default false,
    consented_at timestamptz
  )`);
  return sql;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ""));

export async function getBillingConsent(accountId: string): Promise<BillingConsent | undefined> {
  if (!accountId) return undefined;
  const sql = await table();
  const rows = await sql.query<{ account_id: string; renewal_terms: string; consented: unknown; consented_at: unknown }>(
    "select account_id, renewal_terms, consented, consented_at from portal_billing_consent where account_id = $1",
    [accountId],
  );
  const r = rows[0];
  if (!r) return undefined;
  const consented = r.consented === true || r.consented === "t" || r.consented === "true";
  return { account_id: r.account_id, renewal_terms: r.renewal_terms ?? "", consented, consented_at: iso(r.consented_at) };
}

export async function saveBillingConsent(opts: { accountId: string; renewal_terms: string; consented: boolean }): Promise<BillingConsent> {
  const sql = await table();
  const terms = opts.renewal_terms.slice(0, 8000);
  const at = opts.consented ? new Date().toISOString() : null;
  await sql.query(
    `insert into portal_billing_consent (account_id, renewal_terms, consented, consented_at)
     values ($1,$2,$3,$4::timestamptz)
     on conflict (account_id) do update set renewal_terms=excluded.renewal_terms, consented=excluded.consented, consented_at=excluded.consented_at`,
    [opts.accountId, terms, opts.consented, at],
  );
  return (await getBillingConsent(opts.accountId))!;
}
