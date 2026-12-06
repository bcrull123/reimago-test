/**
 * Round 94 — hosting plans for sites on a free address, and taking a site off a customer's list.
 * See hosting-plan.ts for what and why. Practice money only until a card processor is connected.
 */
import { portalSql } from "./db.server.ts";
import { nextPaidUntil } from "./hosting-plan.ts";

let ready: Promise<void> | null = null;
async function table() {
  const sql = await portalSql();
  ready ??= (async () => {
    await sql.query(`create table if not exists portal_hosting (
      site_id text primary key,
      account_id text not null default '',
      paid_until timestamptz not null,
      dollars numeric not null default 0,
      practice boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`);
  })();
  await ready;
  return sql;
}
/** Tests start from an empty store each time. */
export function forgetHostingTable(): void {
  ready = null;
}

/** site id → the day its hosting is paid until (ISO), for the sites given. */
export async function plansFor(siteIds: string[]): Promise<Record<string, string>> {
  if (!siteIds.length) return {};
  const sql = await table();
  const rows = await sql.query(`select site_id, paid_until from portal_hosting where site_id = any($1::text[])`, [siteIds]);
  return Object.fromEntries(rows.map((r) => [String(r.site_id), new Date(String(r.paid_until)).toISOString()]));
}

/** Record a year of hosting for this site (added to any time already paid). Returns the new paid-until day. */
export async function startPlan(siteId: string, accountId: string, dollars: number, practice: boolean, now = new Date()): Promise<string> {
  const sql = await table();
  const have = (await plansFor([siteId]))[siteId];
  const until = nextPaidUntil(now, have ? new Date(have) : undefined).toISOString();
  await sql.query(
    `insert into portal_hosting (site_id, account_id, paid_until, dollars, practice) values ($1,$2,$3,$4,$5)
     on conflict (site_id) do update set paid_until = excluded.paid_until, dollars = portal_hosting.dollars + excluded.dollars, account_id = excluded.account_id, practice = excluded.practice, updated_at = now()`,
    [siteId, accountId, until, dollars, practice],
  );
  return until;
}
