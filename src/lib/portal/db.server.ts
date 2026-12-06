/**
 * Portal persistence. DATABASE_URL (Postgres) is required in production.
 * Local tests/screenshots may set PORTAL_TEST_STORE=pglite, which is rejected
 * when GROK_PROJECT_ID or VERCEL is set (published apps).
 */
import type { Sql } from "@/lib/db";
import { env } from "@/lib/env.server";
import type { AccountPublic, ChangeRequestPublic, CustomerPublic, PortalFile, RequestStatus, SitePublic, VersionKind, VersionPublic } from "./types.ts";
import { DEFAULT_DAILY_LIMIT, DEFAULT_MONTHLY_LIMIT, sitePreviewOnly } from "./types.ts";
import { fileSha256, newId, normalizeEmail, normalizePhone, EMAIL_RE } from "./crypto.ts";
import { HOUSE, portalOwner } from "./owner.server.ts";

export function portalStoreProblem(): string | null {
  if (env("DATABASE_URL")) return null;
  if (env("GROK_PROJECT_ID") || env("VERCEL")) {
    return "The customer portal needs DATABASE_URL (Postgres). Add it in the published environment and republish.";
  }
  if (env("PORTAL_TEST_STORE") === "pglite") return null;
  return "The customer portal needs DATABASE_URL (Postgres). Add it in the published environment and republish.";
}

export function portalStoreOk(): boolean {
  return portalStoreProblem() === null;
}

const SCHEMA = `
create table if not exists portal_customers (
  id text primary key,
  name text not null,
  email text not null unique,
  phone text not null default '',
  made_site_id text not null default '',
  live_domain text not null default '',
  host text not null default '',
  protocol text not null default 'sftp',
  port integer not null default 22,
  username text not null default '',
  password_cipher text not null default '',
  web_root text not null default '/public_html',
  daily_limit integer not null default 10,
  monthly_limit integer not null default 50,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists portal_login_codes (
  id text primary key,
  customer_id text not null references portal_customers(id) on delete cascade,
  channel text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  attempts integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists portal_login_codes_customer on portal_login_codes (customer_id, created_at desc);
create table if not exists portal_versions (
  id text primary key,
  customer_id text not null references portal_customers(id) on delete cascade,
  n integer not null,
  kind text not null,
  summary text not null default '',
  site_json jsonb,
  created_at timestamptz not null default now(),
  unique (customer_id, n)
);
create table if not exists portal_files (
  version_id text not null references portal_versions(id) on delete cascade,
  path text not null,
  type text not null,
  data bytea not null,
  sha256 text not null,
  primary key (version_id, path)
);
create table if not exists portal_requests (
  id text primary key,
  customer_id text not null references portal_customers(id) on delete cascade,
  text text not null,
  status text not null,
  summary text not null default '',
  preview_version_id text not null default '',
  published_version_id text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists portal_request_images (
  request_id text not null references portal_requests(id) on delete cascade,
  name text not null,
  type text not null,
  data bytea not null,
  primary key (request_id, name)
);
create table if not exists portal_audit (
  id text primary key,
  customer_id text not null default '',
  actor text not null,
  action text not null,
  detail text not null default '',
  ip_hash text not null default '',
  at timestamptz not null default now()
);
create index if not exists portal_audit_customer on portal_audit (customer_id, at desc);
`;

let ready: Promise<Sql> | null = null;

async function pgliteSql(): Promise<Sql> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = env("PORTAL_TEST_DIR");
  const pg = dir ? new PGlite(dir) : new PGlite();
  await pg.waitReady;
  const sql = (async () => {
    throw new Error("portal sql is query-only in the test store");
  }) as unknown as Sql;
  sql.query = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => {
    const result = await pg.query<T>(text, params);
    return result.rows;
  };
  return sql;
}

export async function portalSql(): Promise<Sql> {
  const problem = portalStoreProblem();
  if (problem) throw new Error(problem);
  ready ??= (async () => {
    // Isolated PGLite for local tests (PORTAL_TEST_STORE=pglite). Avoids Vite's
    // import.meta.glob migrations, which are not available in node --test.
    const useTest = env("PORTAL_TEST_STORE") === "pglite" && !env("DATABASE_URL") && !env("GROK_PROJECT_ID") && !env("VERCEL");
    const sql = useTest ? await pgliteSql() : await (await import("@/lib/db")).getSql();
    for (const stmt of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) {
      await sql.query(stmt);
    }
    await migrateToSites(sql);
    await migrateAccounts(sql);
    await sql.query(`alter table portal_requests add column if not exists preview_path text not null default ''`);
    await sql.query(`alter table portal_requests add column if not exists options text not null default ''`);
    await migrateOwners(sql);
    // r94: a site taken off a customer's list is kept as a row marked removed (so it is not listed again by itself).
    await sql.query(`alter table portal_sites add column if not exists removed_at timestamptz`);
    return sql;
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

/**
 * r41: every customer and login belongs to an owner (a reseller's site id, or "house"). Existing rows become the
 * engine's own. An email address is unique per owner, not across the whole engine. Idempotent; no data loss.
 */
export async function migrateOwners(sql: Sql): Promise<void> {
  await sql.query(`alter table portal_customers add column if not exists owner text not null default 'house'`);
  await sql.query(`alter table portal_accounts add column if not exists owner text not null default 'house'`);
  await sql.query(`alter table portal_customers drop constraint if exists portal_customers_email_key`);
  await sql.query(`alter table portal_accounts drop constraint if exists portal_accounts_email_key`);
  await sql.query(`create unique index if not exists portal_customers_owner_email on portal_customers (owner, email)`);
  await sql.query(`create unique index if not exists portal_accounts_owner_email on portal_accounts (owner, email)`);
}

function rowToCustomer(r: Record<string, unknown>): CustomerPublic {
  return {
    owner: String(r.owner || HOUSE),
    id: String(r.id),
    name: String(r.name ?? ""),
    email: String(r.email ?? ""),
    phone: String(r.phone ?? ""),
    made_site_id: String(r.made_site_id ?? ""),
    live_domain: String(r.live_domain ?? ""),
    host: String(r.host ?? ""),
    protocol: "sftp",
    port: Number(r.port ?? 22) || 22,
    username: String(r.username ?? ""),
    has_password: Boolean(r.password_cipher),
    web_root: String(r.web_root || "/public_html"),
    daily_limit: Number(r.daily_limit ?? DEFAULT_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT,
    monthly_limit: Number(r.monthly_limit ?? DEFAULT_MONTHLY_LIMIT) || DEFAULT_MONTHLY_LIMIT,
    created_at: iso(r.created_at),
  };
}

function iso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  return String(v ?? "");
}

const SITES_DDL = `
create table if not exists portal_sites (
  id text primary key,
  customer_id text not null references portal_customers(id) on delete cascade,
  made_site_id text not null default '',
  live_domain text not null default '',
  host text not null default '',
  protocol text not null default 'sftp',
  port integer not null default 22,
  username text not null default '',
  password_cipher text not null default '',
  web_root text not null default '/public_html',
  daily_limit integer not null default 10,
  monthly_limit integer not null default 50,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists portal_sites_customer on portal_sites (customer_id, created_at);
`;

/** Idempotent r20 → r21: one portal_sites row per existing customer, site_id on versions/requests/audit. No data loss. */
export async function migrateToSites(sql: Sql): Promise<{ customers: number; sites_created: number }> {
  for (const stmt of SITES_DDL.split(";").map((s) => s.trim()).filter(Boolean)) await sql.query(stmt);
  await sql.query(`alter table portal_versions add column if not exists site_id text not null default ''`);
  await sql.query(`alter table portal_requests add column if not exists site_id text not null default ''`);
  await sql.query(`alter table portal_audit add column if not exists site_id text not null default ''`);
  const orphans = await sql.query(`select * from portal_customers c where not exists (select 1 from portal_sites s where s.customer_id = c.id)`);
  for (const c of orphans) {
    await sql.query(
      `insert into portal_sites (id, customer_id, made_site_id, live_domain, host, protocol, port, username, password_cipher, web_root, daily_limit, monthly_limit, created_at, updated_at)
       values ($1,$2,$3,$4,$5,coalesce($6,'sftp'),$7,$8,$9,$10,$11,$12,coalesce($13, now()), coalesce($14, now()))`,
      [newId(8), String(c.id), String(c.made_site_id ?? ""), String(c.live_domain ?? ""), String(c.host ?? ""), String(c.protocol ?? "sftp"), Number(c.port ?? 22) || 22, String(c.username ?? ""), String(c.password_cipher ?? ""), String(c.web_root || "/public_html"), Number(c.daily_limit ?? DEFAULT_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT, Number(c.monthly_limit ?? DEFAULT_MONTHLY_LIMIT) || DEFAULT_MONTHLY_LIMIT, c.created_at ?? null, c.updated_at ?? null],
    );
  }
  await sql.query(`update portal_versions v set site_id = (select s.id from portal_sites s where s.customer_id = v.customer_id order by s.created_at asc limit 1) where v.site_id = '' or v.site_id is null`);
  await sql.query(`update portal_requests v set site_id = (select s.id from portal_sites s where s.customer_id = v.customer_id order by s.created_at asc limit 1) where v.site_id = '' or v.site_id is null`);
  await sql.query(`update portal_audit v set site_id = coalesce((select s.id from portal_sites s where s.customer_id = v.customer_id order by s.created_at asc limit 1), '') where v.site_id = '' or v.site_id is null`);
  try { await sql.query(`alter table portal_versions drop constraint if exists portal_versions_customer_id_n_key`); } catch { /* already dropped or named differently */ }
  await sql.query(`create unique index if not exists portal_versions_site_id_n_key on portal_versions (site_id, n)`);
  return { customers: orphans.length, sites_created: orphans.length };
}

function rowToSite(r: Record<string, unknown>): SitePublic {
  const has_password = Boolean(r.password_cipher);
  const host = String(r.host ?? "");
  return {
    id: String(r.id),
    customer_id: String(r.customer_id),
    made_site_id: String(r.made_site_id ?? ""),
    live_domain: String(r.live_domain ?? ""),
    host,
    protocol: "sftp",
    port: Number(r.port ?? 22) || 22,
    username: String(r.username ?? ""),
    has_password,
    web_root: String(r.web_root || "/public_html"),
    daily_limit: Number(r.daily_limit ?? DEFAULT_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT,
    monthly_limit: Number(r.monthly_limit ?? DEFAULT_MONTHLY_LIMIT) || DEFAULT_MONTHLY_LIMIT,
    preview_only: sitePreviewOnly({ host, has_password }),
    created_at: iso(r.created_at),
  };
}

function mergeFirstSite(customer: CustomerPublic, site: SitePublic | undefined, cipher = ""): CustomerPublic & { password_cipher: string } {
  if (!site) return { ...customer, password_cipher: cipher };
  return {
    ...customer,
    made_site_id: site.made_site_id,
    live_domain: site.live_domain,
    host: site.host,
    protocol: "sftp",
    port: site.port,
    username: site.username,
    has_password: site.has_password,
    web_root: site.web_root,
    daily_limit: site.daily_limit,
    monthly_limit: site.monthly_limit,
    password_cipher: cipher,
  };
}

export type SiteInput = {
  made_site_id?: unknown;
  live_domain?: unknown;
  host?: unknown;
  port?: unknown;
  username?: unknown;
  password?: unknown;
  web_root?: unknown;
  daily_limit?: unknown;
  monthly_limit?: unknown;
};

export function parseSiteInput(body: SiteInput): { ok: true; data: ParsedSite } | { ok: false; error: string } {
  const made = String(body.made_site_id ?? "").trim().toLowerCase();
  if (made && !/^[a-f0-9]{16}$/.test(made)) return { ok: false, error: "The made site id should be 16 hex characters." };
  const live = String(body.live_domain ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").slice(0, 120);
  const host = String(body.host ?? "").trim().slice(0, 120);
  const port = Math.min(65535, Math.max(1, Number(body.port ?? 22) || 22));
  const username = String(body.username ?? "").trim().slice(0, 80);
  const password = typeof body.password === "string" && body.password ? body.password : undefined;
  const web_root = (String(body.web_root ?? "").trim() || "/public_html").slice(0, 200);
  const daily_limit = Math.min(100, Math.max(1, Number(body.daily_limit ?? DEFAULT_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT));
  const monthly_limit = Math.min(500, Math.max(1, Number(body.monthly_limit ?? DEFAULT_MONTHLY_LIMIT) || DEFAULT_MONTHLY_LIMIT));
  return { ok: true, data: { made_site_id: made, live_domain: live, host, protocol: "sftp" as const, port, username, password, web_root, daily_limit, monthly_limit } };
}

export async function listSites(customerId: string): Promise<SitePublic[]> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_sites where customer_id = $1 and removed_at is null order by created_at asc", [customerId]);
  return rows.map(rowToSite);
}

export async function getSite(id: string): Promise<(SitePublic & { password_cipher: string }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_sites where id = $1 and removed_at is null", [id]);
  const r = rows[0];
  return r ? { ...rowToSite(r), password_cipher: String(r.password_cipher ?? "") } : undefined;
}

/**
 * r94 (Bob: "I can modify or I can delete them"): take a site off its owner's list. The row stays, marked removed,
 * so a site built with this email is not listed again on the next visit; the saved server login is wiped.
 */
export async function removeSite(id: string): Promise<boolean> {
  const sql = await portalSql();
  const rows = await sql.query("update portal_sites set removed_at = now(), password_cipher = '', username = '', updated_at = now() where id = $1 and removed_at is null returning id", [id]);
  return rows.length > 0;
}

/** Designs this customer took off their list: never added back by email. */
export async function removedLooks(customerId: string): Promise<string[]> {
  const sql = await portalSql();
  const rows = await sql.query("select made_site_id from portal_sites where customer_id = $1 and removed_at is not null and made_site_id <> ''", [customerId]);
  return rows.map((r) => String(r.made_site_id));
}

/** First site for a customer (r20 compatibility). */
export async function primarySite(customerId: string): Promise<(SitePublic & { password_cipher: string }) | undefined> {
  const sites = await listSites(customerId);
  if (!sites[0]) return undefined;
  return getSite(sites[0].id);
}

export async function assertSiteOwner(siteId: string, customerId: string): Promise<(SitePublic & { password_cipher: string }) | undefined> {
  const site = await getSite(siteId);
  if (!site || site.customer_id !== customerId) return undefined;
  return site;
}

async function insertSiteRow(customerId: string, data: ParsedSite, cipher: string): Promise<SitePublic> {
  const sql = await portalSql();
  const id = newId(8);
  await sql.query(
    `insert into portal_sites (id, customer_id, made_site_id, live_domain, host, protocol, port, username, password_cipher, web_root, daily_limit, monthly_limit)
     values ($1,$2,$3,$4,$5,'sftp',$6,$7,$8,$9,$10,$11)`,
    [id, customerId, data.made_site_id, data.live_domain, data.host, data.port, data.username, cipher, data.web_root, data.daily_limit, data.monthly_limit],
  );
  const row = await getSite(id);
  if (!row) throw new Error("Could not link the site.");
  return row;
}

export async function createSite(customerId: string, data: ParsedSite, cipher: string): Promise<SitePublic> {
  const owner = await getCustomer(customerId);
  if (!owner) throw new Error("No such customer.");
  return insertSiteRow(customerId, data, cipher);
}

export async function updateSite(id: string, data: ParsedSite, cipher: string | undefined): Promise<SitePublic | undefined> {
  const sql = await portalSql();
  const existing = await getSite(id);
  if (!existing) return undefined;
  const nextCipher = cipher !== undefined ? cipher : existing.password_cipher;
  await sql.query(
    `update portal_sites set made_site_id=$2, live_domain=$3, host=$4, port=$5, username=$6, password_cipher=$7, web_root=$8, daily_limit=$9, monthly_limit=$10, updated_at=now() where id=$1`,
    [id, data.made_site_id, data.live_domain, data.host, data.port, data.username, nextCipher, data.web_root, data.daily_limit, data.monthly_limit],
  );
  return getSite(id);
}


export type ParsedCustomer = Omit<CustomerPublic, "id" | "has_password" | "created_at"> & { password?: string };
export type ParsedSite = Omit<SitePublic, "id" | "customer_id" | "has_password" | "preview_only" | "created_at"> & { password?: string };

export type CustomerInput = {
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  made_site_id?: unknown;
  live_domain?: unknown;
  host?: unknown;
  port?: unknown;
  username?: unknown;
  password?: unknown; // plaintext, only when setting/replacing
  web_root?: unknown;
  daily_limit?: unknown;
  monthly_limit?: unknown;
};

export function parseCustomerInput(body: CustomerInput): { ok: true; data: ParsedCustomer } | { ok: false; error: string } {
  const name = String(body.name ?? "").trim().slice(0, 80);
  const email = normalizeEmail(String(body.email ?? ""));
  const phone = normalizePhone(String(body.phone ?? ""));
  if (!name) return { ok: false, error: "Enter the customer's name." };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email address." };
  if (String(body.phone ?? "").trim() && !phone) return { ok: false, error: "Enter a valid phone number, or leave it blank." };
  const made = String(body.made_site_id ?? "").trim().toLowerCase();
  if (made && !/^[a-f0-9]{16}$/.test(made)) return { ok: false, error: "The made site id should be 16 hex characters." };
  const live = String(body.live_domain ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").slice(0, 120);
  const host = String(body.host ?? "").trim().slice(0, 120);
  const port = Math.min(65535, Math.max(1, Number(body.port ?? 22) || 22));
  const username = String(body.username ?? "").trim().slice(0, 80);
  const password = typeof body.password === "string" && body.password ? body.password : undefined;
  const web_root = (String(body.web_root ?? "").trim() || "/public_html").slice(0, 200);
  const daily_limit = Math.min(100, Math.max(1, Number(body.daily_limit ?? DEFAULT_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT));
  const monthly_limit = Math.min(500, Math.max(1, Number(body.monthly_limit ?? DEFAULT_MONTHLY_LIMIT) || DEFAULT_MONTHLY_LIMIT));
  return { ok: true, data: { name, email, phone, made_site_id: made, live_domain: live, host, protocol: "sftp", port, username, password, web_root, daily_limit, monthly_limit } };
}

export async function listCustomers(): Promise<(CustomerPublic & { site_count: number; sites: SitePublic[] })[]> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_customers order by created_at desc");
  const out: (CustomerPublic & { site_count: number; sites: SitePublic[] })[] = [];
  for (const r of rows) {
    const sites = await listSites(String(r.id));
    const { password_cipher: _drop, ...publicMerged } = mergeFirstSite(rowToCustomer(r), sites[0], "");
    out.push({ ...publicMerged, site_count: sites.length, sites });
  }
  return out;
}

export async function getCustomer(id: string): Promise<(CustomerPublic & { password_cipher: string; site_count: number; sites: SitePublic[] }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_customers where id = $1", [id]);
  const r = rows[0];
  if (!r) return undefined;
  const sites = await listSites(String(r.id));
  const first = sites[0] ? await getSite(sites[0].id) : undefined;
  const merged = mergeFirstSite(rowToCustomer(r), first, first?.password_cipher ?? String(r.password_cipher ?? ""));
  return { ...merged, site_count: sites.length, sites };
}

export async function getCustomerByEmail(email: string, owner?: string): Promise<(CustomerPublic & { password_cipher: string; site_count: number; sites: SitePublic[] }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_customers where email = $1 and owner = $2", [normalizeEmail(email), owner ?? (await portalOwner())]);
  const r = rows[0];
  if (!r) return undefined;
  return getCustomer(String(r.id));
}

export async function createCustomer(data: ParsedCustomer, cipher: string, owner?: string): Promise<CustomerPublic> {
  const sql = await portalSql();
  const id = newId(8);
  try {
    await sql.query(
      `insert into portal_customers (id, name, email, phone, made_site_id, live_domain, host, protocol, port, username, password_cipher, web_root, daily_limit, monthly_limit, owner)
       values ($1,$2,$3,$4,$5,$6,$7,'sftp',$8,$9,$10,$11,$12,$13,$14)`,
      [id, data.name, data.email, data.phone, data.made_site_id, data.live_domain, data.host, data.port, data.username, cipher, data.web_root, data.daily_limit, data.monthly_limit, owner ?? (await portalOwner())],
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/unique|duplicate/i.test(msg)) throw new Error("A customer with that email already exists.");
    throw err;
  }
  await insertSiteRow(id, data, cipher);
  const row = await getCustomer(id);
  if (!row) throw new Error("Could not create the customer.");
  return row;
}

export async function updateCustomer(id: string, data: ParsedCustomer, cipher: string | undefined): Promise<CustomerPublic | undefined> {
  const sql = await portalSql();
  const existing = await getCustomer(id);
  if (!existing) return undefined;
  const nextCipher = cipher !== undefined ? cipher : existing.password_cipher;
  try {
    await sql.query(
      `update portal_customers set name=$2, email=$3, phone=$4, made_site_id=$5, live_domain=$6, host=$7, port=$8, username=$9, password_cipher=$10, web_root=$11, daily_limit=$12, monthly_limit=$13, updated_at=now() where id=$1`,
      [id, data.name, data.email, data.phone, data.made_site_id, data.live_domain, data.host, data.port, data.username, nextCipher, data.web_root, data.daily_limit, data.monthly_limit],
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/unique|duplicate/i.test(msg)) throw new Error("A customer with that email already exists.");
    throw err;
  }
  const first = await primarySite(id);
  if (first) {
    await updateSite(first.id, data, cipher);
  } else {
    await insertSiteRow(id, data, nextCipher);
  }
  return getCustomer(id);
}

export async function saveCode(customerId: string, channel: string, hash: string, expiresAt: Date): Promise<string> {
  const sql = await portalSql();
  const id = newId(8);
  await sql.query(
    `insert into portal_login_codes (id, customer_id, channel, code_hash, expires_at) values ($1,$2,$3,$4,$5)`,
    [id, customerId, channel, hash, expiresAt.toISOString()],
  );
  return id;
}

export async function loadOpenCodes(customerId: string): Promise<{ id: string; customer_id: string; channel: string; code_hash: string; expires_at: string; used_at: string; attempts: number }[]> {
  const sql = await portalSql();
  return sql.query(
    `select * from portal_login_codes where customer_id = $1 and used_at is null order by created_at desc limit 10`,
    [customerId],
  ) as Promise<{ id: string; customer_id: string; channel: string; code_hash: string; expires_at: string; used_at: string; attempts: number }[]>;
}

export async function loadCode(id: string) {
  const sql = await portalSql();
  const rows = await sql.query(`select * from portal_login_codes where id = $1`, [id]);
  return rows[0];
}

export async function updateCode(id: string, patch: { used_at?: string; attempts?: number }): Promise<void> {
  const sql = await portalSql();
  if (patch.used_at) await sql.query(`update portal_login_codes set used_at = $2, attempts = coalesce($3, attempts) where id = $1`, [id, patch.used_at, patch.attempts ?? null]);
  else if (patch.attempts !== undefined) await sql.query(`update portal_login_codes set attempts = $2 where id = $1`, [id, patch.attempts]);
}

export async function writeAudit(customerId: string, actor: "customer" | "admin" | "system", action: string, detail: string, ipHash = "", siteId = ""): Promise<void> {
  const sql = await portalSql();
  await sql.query(`insert into portal_audit (id, customer_id, actor, action, detail, ip_hash, site_id) values ($1,$2,$3,$4,$5,$6,$7)`, [
    newId(8),
    customerId,
    actor,
    action.slice(0, 80),
    detail.slice(0, 400),
    ipHash,
    siteId,
  ]);
}

export async function listAudit(customerId: string, limit = 50) {
  const sql = await portalSql();
  return sql.query(`select id, customer_id, actor, action, detail, at from portal_audit where customer_id = $1 order by at desc limit $2`, [customerId, limit]);
}

export async function nextVersionN(customerIdOrSiteId: string, siteId?: string): Promise<number> {
  const sql = await portalSql();
  const sid = siteId || customerIdOrSiteId;
  const rows = await sql.query<{ n: number }>(`select coalesce(max(n), 0) as n from portal_versions where site_id = $1`, [sid]);
  return Number(rows[0]?.n ?? 0) + 1;
}

export async function saveVersion(customerId: string, kind: VersionKind, summary: string, files: PortalFile[], siteJson?: unknown, siteId?: string): Promise<VersionPublic> {
  const sql = await portalSql();
  const id = newId(8);
  const site = siteId ? await assertSiteOwner(siteId, customerId) : await primarySite(customerId);
  if (!site || site.customer_id !== customerId) throw new Error("That site is not on this account.");
  const n = await nextVersionN(site.id);
  await sql.query(
    `insert into portal_versions (id, customer_id, site_id, n, kind, summary, site_json) values ($1,$2,$3,$4,$5,$6,$7)`,
    [id, customerId, site.id, n, kind, summary.slice(0, 500), siteJson ? JSON.stringify(siteJson) : null],
  );
  for (const f of files) {
    if (f.bytes.length > 6_000_000) continue;
    await sql.query(`insert into portal_files (version_id, path, type, data, sha256) values ($1,$2,$3,$4,$5)`, [id, f.path, f.type, f.bytes, f.sha256 || fileSha256(f.bytes)]);
  }
  return { id, n, kind, summary: summary.slice(0, 500), created_at: new Date().toISOString(), file_count: files.length };
}

export async function getVersion(id: string): Promise<(VersionPublic & { customer_id: string; site_id: string; site_json?: unknown }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where v.id = $1`, [id]);
  const r = rows[0];
  if (!r) return undefined;
  return {
    id: String(r.id),
    customer_id: String(r.customer_id),
    site_id: String(r.site_id ?? ""),
    n: Number(r.n),
    kind: r.kind as VersionKind,
    summary: String(r.summary ?? ""),
    created_at: iso(r.created_at),
    file_count: Number(r.file_count ?? 0),
    site_json: r.site_json,
  };
}

export async function latestVersion(customerId: string, kind?: VersionKind, siteId?: string): Promise<VersionPublic | undefined> {
  const sql = await portalSql();
  const scope = siteId ? `site_id = $1` : `customer_id = $1`;
  const key = siteId || customerId;
  const rows = kind
    ? await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where ${scope} and kind = $2 order by n desc limit 1`, [key, kind])
    : await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where ${scope} order by n desc limit 1`, [key]);
  const r = rows[0];
  if (!r) return undefined;
  return { id: String(r.id), n: Number(r.n), kind: r.kind as VersionKind, summary: String(r.summary ?? ""), created_at: iso(r.created_at), file_count: Number(r.file_count ?? 0) };
}

export async function listVersions(customerId: string, siteId?: string): Promise<VersionPublic[]> {
  const sql = await portalSql();
  const rows = siteId
    ? await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where site_id = $1 order by n desc`, [siteId])
    : await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where customer_id = $1 order by n desc`, [customerId]);
  return rows.map((r) => ({ id: String(r.id), n: Number(r.n), kind: r.kind as VersionKind, summary: String(r.summary ?? ""), created_at: iso(r.created_at), file_count: Number(r.file_count ?? 0) }));
}

export async function loadFiles(versionId: string): Promise<PortalFile[]> {
  const sql = await portalSql();
  const rows = await sql.query<{ path: string; type: string; data: Buffer | Uint8Array; sha256: string }>(`select path, type, data, sha256 from portal_files where version_id = $1`, [versionId]);
  return rows.map((r) => ({ path: r.path, type: r.type, bytes: Buffer.from(r.data), sha256: r.sha256 }));
}

export async function loadFile(versionId: string, path: string): Promise<PortalFile | undefined> {
  const sql = await portalSql();
  const rows = await sql.query<{ path: string; type: string; data: Buffer | Uint8Array; sha256: string }>(`select path, type, data, sha256 from portal_files where version_id = $1 and path = $2`, [versionId, path]);
  const r = rows[0];
  return r ? { path: r.path, type: r.type, bytes: Buffer.from(r.data), sha256: r.sha256 } : undefined;
}

export async function saveRequest(customerId: string, text: string, siteId?: string): Promise<ChangeRequestPublic> {
  const sql = await portalSql();
  const site = siteId ? await assertSiteOwner(siteId, customerId) : await primarySite(customerId);
  if (!site) throw new Error("That site is not on this account.");
  const id = newId(8);
  await sql.query(`insert into portal_requests (id, customer_id, site_id, text, status) values ($1,$2,$3,$4,'received')`, [id, customerId, site.id, text]);
  return { id, text, status: "received", summary: "", preview_version_id: "", published_version_id: "", preview_path: "", created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
}

export async function getRequest(id: string): Promise<(ChangeRequestPublic & { customer_id: string; site_id: string }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query(`select * from portal_requests where id = $1`, [id]);
  const r = rows[0];
  if (!r) return undefined;
  return {
    id: String(r.id),
    customer_id: String(r.customer_id),
    site_id: String(r.site_id ?? ""),
    text: String(r.text),
    status: r.status as RequestStatus,
    summary: String(r.summary ?? ""),
    preview_version_id: String(r.preview_version_id ?? ""),
    published_version_id: String(r.published_version_id ?? ""),
    preview_path: String(r.preview_path ?? ""),
    options: optionList(r.options),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

function optionList(raw: unknown): string[] {
  try {
    const v = JSON.parse(String(raw || "[]"));
    return Array.isArray(v) ? v.map(String).slice(0, 4) : [];
  } catch {
    return [];
  }
}

export async function updateRequest(id: string, patch: Partial<Pick<ChangeRequestPublic, "status" | "summary" | "preview_version_id" | "published_version_id" | "preview_path" | "options">>): Promise<void> {
  const sql = await portalSql();
  const cur = await getRequest(id);
  if (!cur) return;
  await sql.query(
    `update portal_requests set status=$2, summary=$3, preview_version_id=$4, published_version_id=$5, preview_path=$6, options=$7, updated_at=now() where id=$1`,
    [id, patch.status ?? cur.status, patch.summary ?? cur.summary, patch.preview_version_id ?? cur.preview_version_id, patch.published_version_id ?? cur.published_version_id, patch.preview_path ?? cur.preview_path, JSON.stringify(patch.options ?? cur.options ?? [])],
  );
}

export async function listRequests(customerId: string, siteId?: string): Promise<(ChangeRequestPublic & { site_id?: string })[]> {
  const sql = await portalSql();
  const rows = siteId
    ? await sql.query(`select * from portal_requests where site_id = $1 order by created_at desc`, [siteId])
    : await sql.query(`select * from portal_requests where customer_id = $1 order by created_at desc`, [customerId]);
  return rows.map((r) => ({
    id: String(r.id),
    text: String(r.text),
    status: r.status as RequestStatus,
    summary: String(r.summary ?? ""),
    preview_version_id: String(r.preview_version_id ?? ""),
    published_version_id: String(r.published_version_id ?? ""),
    preview_path: String(r.preview_path ?? ""),
    options: optionList(r.options),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  }));
}

export async function saveRequestImage(requestId: string, name: string, type: string, bytes: Buffer): Promise<void> {
  const sql = await portalSql();
  await sql.query(`insert into portal_request_images (request_id, name, type, data) values ($1,$2,$3,$4) on conflict (request_id, name) do update set type = excluded.type, data = excluded.data`, [requestId, name.slice(0, 40), type, bytes]);
}

export async function loadRequestImages(requestId: string): Promise<{ name: string; type: string; bytes: Buffer }[]> {
  const sql = await portalSql();
  const rows = await sql.query<{ name: string; type: string; data: Buffer | Uint8Array }>(`select name, type, data from portal_request_images where request_id = $1`, [requestId]);
  return rows.map((r) => ({ name: r.name, type: r.type, bytes: Buffer.from(r.data) }));
}

export async function countRequestsSince(customerId: string, sinceIso: string, siteId?: string): Promise<number> {
  const sql = await portalSql();
  const rows = siteId
    ? await sql.query<{ n: number }>(`select count(*)::int as n from portal_requests where site_id = $1 and created_at >= $2 and status <> 'failed'`, [siteId, sinceIso])
    : await sql.query<{ n: number }>(`select count(*)::int as n from portal_requests where customer_id = $1 and created_at >= $2 and status <> 'failed'`, [customerId, sinceIso]);
  return Number(rows[0]?.n ?? 0);
}

const ACCOUNTS_DDL = `
create table if not exists portal_accounts (
  id text primary key,
  name text not null default '',
  email text not null unique,
  password_hash text not null,
  customer_id text,
  disabled_at timestamptz,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
create index if not exists portal_accounts_email on portal_accounts (email);
create index if not exists portal_accounts_customer on portal_accounts (customer_id);
`;

/** r22: registered portal accounts are separate from customers. No auto-link, no data loss. */
export async function migrateAccounts(sql: Sql): Promise<void> {
  for (const stmt of ACCOUNTS_DDL.split(";").map((s) => s.trim()).filter(Boolean)) await sql.query(stmt);
  await sql.query(`alter table portal_accounts add column if not exists phone text not null default ''`);
}

function rowToAccount(r: Record<string, unknown>): AccountPublic {
  const customer_id = String(r.customer_id ?? "");
  return {
    owner: String(r.owner || HOUSE),
    id: String(r.id),
    name: String(r.name ?? ""),
    email: String(r.email ?? ""),
    phone: String(r.phone ?? ""),
    customer_id,
    linked: Boolean(customer_id),
    disabled: Boolean(r.disabled_at),
    must_change_password: r.must_change_password === true || r.must_change_password === "t" || r.must_change_password === "true",
    created_at: iso(r.created_at),
    last_login_at: iso(r.last_login_at),
  };
}

export async function listAccounts(): Promise<AccountPublic[]> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_accounts order by created_at desc");
  return rows.map(rowToAccount);
}

export async function getAccount(id: string): Promise<(AccountPublic & { password_hash: string }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_accounts where id = $1", [id]);
  const r = rows[0];
  return r ? { ...rowToAccount(r), password_hash: String(r.password_hash ?? "") } : undefined;
}

export async function getAccountByEmail(email: string, owner?: string): Promise<(AccountPublic & { password_hash: string }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_accounts where email = $1 and owner = $2", [normalizeEmail(email), owner ?? (await portalOwner())]);
  const r = rows[0];
  return r ? { ...rowToAccount(r), password_hash: String(r.password_hash ?? "") } : undefined;
}

export async function getAccountByCustomer(customerId: string): Promise<AccountPublic | undefined> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_accounts where customer_id = $1", [customerId]);
  const r = rows[0];
  return r ? rowToAccount(r) : undefined;
}

export async function createAccount(opts: { name: string; email: string; passwordHash: string; owner?: string }): Promise<AccountPublic> {
  const sql = await portalSql();
  const email = normalizeEmail(opts.email);
  if (!EMAIL_RE.test(email)) throw new Error("Enter a valid email address.");
  const id = newId(8);
  try {
    await sql.query(
      `insert into portal_accounts (id, name, email, password_hash, owner) values ($1,$2,$3,$4,$5)`,
      [id, opts.name.trim().slice(0, 80), email, opts.passwordHash, opts.owner ?? (await portalOwner())],
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/unique|duplicate/i.test(msg)) throw new Error("That email already has an account, sign in instead.");
    throw err;
  }
  const row = await getAccount(id);
  if (!row) throw new Error("Could not create the account.");
  const { password_hash: _drop, ...pub } = row;
  return pub;
}

export async function updateAccountPassword(id: string, passwordHash: string, clearMustChange = true): Promise<void> {
  const sql = await portalSql();
  await sql.query(
    `update portal_accounts set password_hash=$2, must_change_password=$3 where id=$1`,
    [id, passwordHash, !clearMustChange],
  );
}

export async function setAccountMustChange(id: string, must: boolean): Promise<void> {
  const sql = await portalSql();
  await sql.query(`update portal_accounts set must_change_password=$2 where id=$1`, [id, must]);
}

export async function touchAccountLogin(id: string, at = new Date()): Promise<void> {
  const sql = await portalSql();
  await sql.query(`update portal_accounts set last_login_at=$2 where id=$1`, [id, at.toISOString()]);
}

export async function linkAccount(accountId: string, customerId: string): Promise<AccountPublic | undefined> {
  const sql = await portalSql();
  const account = await getAccount(accountId);
  if (!account) return undefined;
  const customer = await getCustomer(customerId);
  if (!customer) throw new Error("No such customer.");
  const taken = await getAccountByCustomer(customerId);
  if (taken && taken.id !== accountId) throw new Error("That customer is already linked to another account. Unlink it first.");
  await sql.query(`update portal_accounts set customer_id=$2 where id=$1`, [accountId, customerId]);
  const next = await getAccount(accountId);
  if (!next) return undefined;
  const { password_hash: _drop, ...pub } = next;
  return pub;
}

export async function unlinkAccount(accountId: string): Promise<AccountPublic | undefined> {
  const sql = await portalSql();
  const account = await getAccount(accountId);
  if (!account) return undefined;
  await sql.query(`update portal_accounts set customer_id=null where id=$1`, [accountId]);
  const next = await getAccount(accountId);
  if (!next) return undefined;
  const { password_hash: _drop, ...pub } = next;
  return pub;
}

export async function setAccountDisabled(accountId: string, disabled: boolean): Promise<AccountPublic | undefined> {
  const sql = await portalSql();
  const account = await getAccount(accountId);
  if (!account) return undefined;
  await sql.query(`update portal_accounts set disabled_at=$2::timestamptz where id=$1`, [accountId, disabled ? new Date().toISOString() : null]);
  const next = await getAccount(accountId);
  if (!next) return undefined;
  const { password_hash: _drop, ...pub } = next;
  return pub;
}

export async function deleteAccount(accountId: string): Promise<boolean> {
  const sql = await portalSql();
  const account = await getAccount(accountId);
  if (!account) return false;
  await sql.query(`delete from portal_accounts where id=$1`, [accountId]);
  return true;
}

export async function updateAccountProfile(id: string, patch: { name?: string; email?: string; phone?: string }): Promise<AccountPublic | undefined> {
  const current = await getAccount(id);
  if (!current) return undefined;
  const sql = await portalSql();
  const name = patch.name !== undefined ? patch.name.trim().slice(0, 80) : current.name;
  const email = patch.email !== undefined ? normalizeEmail(patch.email) : current.email;
  const phone = patch.phone !== undefined ? normalizePhone(String(patch.phone)) : (current.phone || "");
  if (patch.email !== undefined && !EMAIL_RE.test(email)) throw new Error("Enter a valid email address.");
  if (patch.phone !== undefined && String(patch.phone).trim() && !phone) throw new Error("Enter a valid phone number, or leave it blank.");
  if (email !== current.email) {
    const taken = await getAccountByEmail(email, current.owner);
    if (taken && taken.id !== id) throw new Error("That email already has an account.");
  }
  await sql.query(`update portal_accounts set name=$2, email=$3, phone=$4 where id=$1`, [id, name, email, phone]);
  const row = await getAccount(id);
  if (!row) return undefined;
  const { password_hash: _drop, ...pub } = row;
  return pub;
}
