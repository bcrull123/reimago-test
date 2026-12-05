/**
 * Round 85 — builder tokens: the ledger behind a login's balance (see tokens.ts). Append-only: nothing is ever
 * changed or removed, the balance is the sum.
 */
import { portalSql } from "./db.server.ts";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chargeFor, GAS_PASS_MS, gasPayload, readGasPass, cleanAutoFill, DEFAULT_AUTOFILL, dollarsToMillis, shouldAutoFill, type AutoFill, type LedgerKind } from "./tokens.ts";

let ready: Promise<void> | null = null;
async function table() {
  const sql = await portalSql();
  ready ??= (async () => {
    await sql.query(`create table if not exists portal_ledger (
      id text primary key,
      account_id text not null,
      kind text not null,
      millis bigint not null,
      note text not null default '',
      request_id text not null default '',
      cost_millis bigint not null default 0,
      created_at timestamptz not null default now()
    )`);
    await sql.query(`create index if not exists portal_ledger_account on portal_ledger (account_id, created_at desc)`);
    // One free amount per login, whatever happens.
    await sql.query(`create unique index if not exists portal_ledger_welcome on portal_ledger (account_id) where kind = 'welcome'`);
    await sql.query(`create table if not exists portal_token_settings (account_id text primary key, autofill text not null default '{}', updated_at timestamptz not null default now())`);
  })();
  await ready;
  return sql;
}
/** Tests start from an empty store each time. */
export function forgetLedgerTable(): void {
  ready = null;
}

const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function add(accountId: string, kind: LedgerKind, millis: number, note: string, requestId = "", costMillis = 0): Promise<void> {
  const sql = await table();
  await sql.query(`insert into portal_ledger (id, account_id, kind, millis, note, request_id, cost_millis) values ($1,$2,$3,$4,$5,$6,$7)`, [newId(), accountId, kind, Math.round(millis), note.slice(0, 200), requestId, Math.round(costMillis)]);
}

export async function balanceOf(accountId: string): Promise<number> {
  if (!accountId) return 0;
  const sql = await table();
  const rows = (await sql.query(`select coalesce(sum(millis), 0)::bigint as total from portal_ledger where account_id = $1`, [accountId])) as { total: unknown }[];
  return Number(rows[0]?.total ?? 0);
}

async function prices() {
  try {
    return await (await import("@/lib/shop/shop.server")).getPrices();
  } catch {
    return (await import("@/lib/shop/pricing")).DEFAULT_PRICES;
  }
}

/** The free amount for a login whose email is confirmed. Given once; calling it again does nothing. */
export async function grantWelcome(accountId: string): Promise<boolean> {
  if (!accountId) return false;
  const amount = dollarsToMillis((await prices()).freeTokens);
  if (amount <= 0) return false;
  try {
    const sql = await table();
    const have = await sql.query(`select 1 from portal_ledger where account_id = $1 and kind = 'welcome' limit 1`, [accountId]);
    if (have.length) return false;
    await add(accountId, "welcome", amount, "Free to start");
    return true;
  } catch {
    return false; // the unique index caught a second grant racing the first
  }
}

/** Take a finished piece of AI work off the balance. Returns what was charged, in millis. */
export async function chargeUse(accountId: string, costMillis: number, note: string, requestId: string): Promise<number> {
  if (!accountId) return 0;
  const charge = chargeFor(costMillis, (await prices()).aiMarkup);
  if (!charge) return 0;
  await add(accountId, "use", -charge, note, requestId, costMillis);
  await autoFillIfLow(accountId).catch(() => undefined);
  return charge;
}

export async function addDeposit(accountId: string, dollars: number, note: string): Promise<void> {
  await add(accountId, "deposit", dollarsToMillis(dollars), note);
}

/** What each of these requests cost the customer (request id → millis charged). */
export async function chargesFor(accountId: string, requestIds: string[]): Promise<Record<string, number>> {
  if (!accountId || !requestIds.length) return {};
  const sql = await table();
  const ids = requestIds.slice(0, 200);
  const rows = (await sql.query(`select request_id, sum(-millis)::bigint as spent from portal_ledger where account_id = $1 and kind = 'use' and request_id in (${ids.map((_, i) => `$${i + 2}`).join(",")}) group by request_id`, [accountId, ...ids])) as { request_id: string; spent: unknown }[];
  return Object.fromEntries(rows.map((r) => [String(r.request_id), Number(r.spent)]));
}

export async function recentLedger(accountId: string, limit = 30): Promise<{ kind: LedgerKind; millis: number; note: string; at: string }[]> {
  if (!accountId) return [];
  const sql = await table();
  // r89: the many small charges of one design-builder run (they share a request id) show as one line.
  const rows = (await sql.query(
    `select min(kind) as kind, sum(millis)::bigint as millis, max(note) as note, max(created_at) as created_at
       from portal_ledger where account_id = $1
      group by case when kind = 'use' and (request_id like 'design:%' or request_id like 'restyle:%') then request_id else id end
      order by max(created_at) desc limit $2`,
    [accountId, limit],
  )) as Record<string, unknown>[];
  return rows.map((r) => ({ kind: r.kind as LedgerKind, millis: Number(r.millis), note: String(r.note ?? ""), at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at) }));
}

/** What the tank held right after its last fill-up (free amount or deposit): the gauge's "full". */
export async function fullMark(accountId: string): Promise<number> {
  if (!accountId) return 0;
  const sql = await table();
  const rows = (await sql.query(
    `select coalesce(sum(millis), 0)::bigint as total from portal_ledger where account_id = $1 and created_at <= (select max(created_at) from portal_ledger where account_id = $1 and millis > 0)`,
    [accountId],
  )) as { total: unknown }[];
  return Number(rows[0]?.total ?? 0);
}

export async function getAutoFill(accountId: string): Promise<AutoFill> {
  if (!accountId) return DEFAULT_AUTOFILL;
  const sql = await table();
  const rows = (await sql.query(`select autofill from portal_token_settings where account_id = $1`, [accountId])) as { autofill: unknown }[];
  try {
    return rows[0] ? cleanAutoFill(JSON.parse(String(rows[0].autofill || "{}"))) : DEFAULT_AUTOFILL;
  } catch {
    return DEFAULT_AUTOFILL;
  }
}

export async function setAutoFill(accountId: string, input: unknown): Promise<AutoFill> {
  const next = cleanAutoFill(input, await getAutoFill(accountId));
  const sql = await table();
  await sql.query(`insert into portal_token_settings (account_id, autofill) values ($1, $2) on conflict (account_id) do update set autofill = excluded.autofill, updated_at = now()`, [accountId, JSON.stringify(next)]);
  return next;
}

/**
 * Auto fill-up. In practice mode the top-up is practice money, added at once. With a real card processor this is
 * where the card on file is charged; until then nothing real can be taken, so outside practice mode it does nothing.
 */
async function autoFillIfLow(accountId: string): Promise<void> {
  const auto = await getAutoFill(accountId);
  if (!shouldAutoFill(auto, await balanceOf(accountId))) return;
  const { paymentModeOf } = await import("@/lib/shop/pricing");
  if (paymentModeOf(process.env.PAYMENT_MODE) !== "test") return;
  await add(accountId, "deposit", dollarsToMillis(auto.add), "Auto fill-up (practice)");
}

function gasKey(): string | undefined {
  const key = (process.env.PORTAL_SESSION_SECRET ?? "").trim();
  return key.length >= 16 ? key : undefined;
}
const sign = (payload: string, key: string) => createHmac("sha256", `gas-pass:${key}`).update(payload).digest("hex");

/** A pass for this login to run the design builder against its balance. Undefined when the server has no key. */
export function issueGasPass(accountId: string, now = Date.now()): string | undefined {
  const key = gasKey();
  if (!key || !accountId) return undefined;
  const payload = gasPayload(accountId, now + GAS_PASS_MS, randomBytes(8).toString("hex"));
  return `${payload}.${sign(payload, key)}`;
}

/** Whose balance this pass draws on, when it is genuine and not expired. */
export function checkGasPass(pass: string, now = Date.now()): { accountId: string; run: string } | undefined {
  const key = gasKey();
  const got = readGasPass(pass);
  if (!key || !got || got.expiresAt < now) return undefined;
  const want = Buffer.from(sign(got.payload, key), "hex");
  const have = Buffer.from(got.signature, "hex");
  if (want.length !== have.length || !timingSafeEqual(want, have)) return undefined;
  return { accountId: got.accountId, run: `design:${got.nonce}` };
}

/**
 * What one run of the design builder costs a customer, in millis: the average of the runs so far on this install,
 * or a first guess until there has been one. (Guess: about $1.05 of AI for one design at the r36 measurement
 * ($0.27 to design, $0.76 to write the chosen pages), times 3, rounded up.)
 */
export const DESIGN_GUESS_MILLIS = 3500; // r92: one design, not two
export async function designEstimate(): Promise<number> {
  try {
    const sql = await table();
    const rows = (await sql.query(
      `select avg(spent)::bigint as average, count(*)::int as runs from (select sum(-millis) as spent from portal_ledger where kind = 'use' and request_id like 'design:%' group by request_id having sum(-millis) >= 500) t`,
    )) as { average: unknown; runs: unknown }[];
    const runs = Number(rows[0]?.runs ?? 0);
    const average = Number(rows[0]?.average ?? 0);
    return runs >= 1 && average > 0 ? Math.ceil(average / 500) * 500 : DESIGN_GUESS_MILLIS;
  } catch {
    return DESIGN_GUESS_MILLIS;
  }
}
