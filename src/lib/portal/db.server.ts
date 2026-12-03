/**
 * Portal persistence. DATABASE_URL (Postgres) is required in production.
 * Local tests/screenshots may set PORTAL_TEST_STORE=pglite, which is rejected
 * when GROK_PROJECT_ID or VERCEL is set (published apps).
 */
import type { Sql } from "@/lib/db";
import { env } from "@/lib/env.server";
import type { ChangeRequestPublic, CustomerPublic, PortalFile, RequestStatus, VersionKind, VersionPublic } from "./types.ts";
import { DEFAULT_DAILY_LIMIT, DEFAULT_MONTHLY_LIMIT } from "./types.ts";
import { fileSha256, newId, normalizeEmail, normalizePhone, EMAIL_RE } from "./crypto.ts";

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
  const pg = new PGlite();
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
    return sql;
  })().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

function rowToCustomer(r: Record<string, unknown>): CustomerPublic {
  return {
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

export function parseCustomerInput(body: CustomerInput): { ok: true; data: Omit<CustomerPublic, "id" | "has_password" | "created_at"> & { password?: string } } | { ok: false; error: string } {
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

export async function listCustomers(): Promise<CustomerPublic[]> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_customers order by created_at desc");
  return rows.map(rowToCustomer);
}

export async function getCustomer(id: string): Promise<(CustomerPublic & { password_cipher: string }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_customers where id = $1", [id]);
  const r = rows[0];
  return r ? { ...rowToCustomer(r), password_cipher: String(r.password_cipher ?? "") } : undefined;
}

export async function getCustomerByEmail(email: string): Promise<(CustomerPublic & { password_cipher: string }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query("select * from portal_customers where email = $1", [normalizeEmail(email)]);
  const r = rows[0];
  return r ? { ...rowToCustomer(r), password_cipher: String(r.password_cipher ?? "") } : undefined;
}

export async function createCustomer(data: ReturnType<typeof parseCustomerInput> extends { ok: true; data: infer D } ? D : never, cipher: string): Promise<CustomerPublic> {
  const sql = await portalSql();
  const id = newId(8);
  try {
    await sql.query(
      `insert into portal_customers (id, name, email, phone, made_site_id, live_domain, host, protocol, port, username, password_cipher, web_root, daily_limit, monthly_limit)
       values ($1,$2,$3,$4,$5,$6,$7,'sftp',$8,$9,$10,$11,$12,$13)`,
      [id, data.name, data.email, data.phone, data.made_site_id, data.live_domain, data.host, data.port, data.username, cipher, data.web_root, data.daily_limit, data.monthly_limit],
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/unique|duplicate/i.test(msg)) throw new Error("A customer with that email already exists.");
    throw err;
  }
  const row = await getCustomer(id);
  if (!row) throw new Error("Could not create the customer.");
  return row;
}

export async function updateCustomer(id: string, data: ReturnType<typeof parseCustomerInput> extends { ok: true; data: infer D } ? D : never, cipher: string | undefined): Promise<CustomerPublic | undefined> {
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

export async function writeAudit(customerId: string, actor: "customer" | "admin" | "system", action: string, detail: string, ipHash = ""): Promise<void> {
  const sql = await portalSql();
  await sql.query(`insert into portal_audit (id, customer_id, actor, action, detail, ip_hash) values ($1,$2,$3,$4,$5,$6)`, [
    newId(8),
    customerId,
    actor,
    action.slice(0, 80),
    detail.slice(0, 400),
    ipHash,
  ]);
}

export async function listAudit(customerId: string, limit = 50) {
  const sql = await portalSql();
  return sql.query(`select id, customer_id, actor, action, detail, at from portal_audit where customer_id = $1 order by at desc limit $2`, [customerId, limit]);
}

export async function nextVersionN(customerId: string): Promise<number> {
  const sql = await portalSql();
  const rows = await sql.query<{ n: number }>(`select coalesce(max(n), 0) as n from portal_versions where customer_id = $1`, [customerId]);
  return Number(rows[0]?.n ?? 0) + 1;
}

export async function saveVersion(customerId: string, kind: VersionKind, summary: string, files: PortalFile[], siteJson?: unknown): Promise<VersionPublic> {
  const sql = await portalSql();
  const id = newId(8);
  const n = await nextVersionN(customerId);
  await sql.query(
    `insert into portal_versions (id, customer_id, n, kind, summary, site_json) values ($1,$2,$3,$4,$5,$6)`,
    [id, customerId, n, kind, summary.slice(0, 500), siteJson ? JSON.stringify(siteJson) : null],
  );
  for (const f of files) {
    if (f.bytes.length > 6_000_000) continue;
    await sql.query(`insert into portal_files (version_id, path, type, data, sha256) values ($1,$2,$3,$4,$5)`, [id, f.path, f.type, f.bytes, f.sha256 || fileSha256(f.bytes)]);
  }
  return { id, n, kind, summary: summary.slice(0, 500), created_at: new Date().toISOString(), file_count: files.length };
}

export async function getVersion(id: string): Promise<(VersionPublic & { customer_id: string; site_json?: unknown }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where v.id = $1`, [id]);
  const r = rows[0];
  if (!r) return undefined;
  return {
    id: String(r.id),
    customer_id: String(r.customer_id),
    n: Number(r.n),
    kind: r.kind as VersionKind,
    summary: String(r.summary ?? ""),
    created_at: iso(r.created_at),
    file_count: Number(r.file_count ?? 0),
    site_json: r.site_json,
  };
}

export async function latestVersion(customerId: string, kind?: VersionKind): Promise<VersionPublic | undefined> {
  const sql = await portalSql();
  const rows = kind
    ? await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where customer_id = $1 and kind = $2 order by n desc limit 1`, [customerId, kind])
    : await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where customer_id = $1 order by n desc limit 1`, [customerId]);
  const r = rows[0];
  if (!r) return undefined;
  return { id: String(r.id), n: Number(r.n), kind: r.kind as VersionKind, summary: String(r.summary ?? ""), created_at: iso(r.created_at), file_count: Number(r.file_count ?? 0) };
}

export async function listVersions(customerId: string): Promise<VersionPublic[]> {
  const sql = await portalSql();
  const rows = await sql.query(`select v.*, (select count(*) from portal_files f where f.version_id = v.id) as file_count from portal_versions v where customer_id = $1 order by n desc`, [customerId]);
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

export async function saveRequest(customerId: string, text: string): Promise<ChangeRequestPublic> {
  const sql = await portalSql();
  const id = newId(8);
  await sql.query(`insert into portal_requests (id, customer_id, text, status) values ($1,$2,$3,'received')`, [id, customerId, text]);
  return { id, text, status: "received", summary: "", preview_version_id: "", published_version_id: "", created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
}

export async function getRequest(id: string): Promise<(ChangeRequestPublic & { customer_id: string }) | undefined> {
  const sql = await portalSql();
  const rows = await sql.query(`select * from portal_requests where id = $1`, [id]);
  const r = rows[0];
  if (!r) return undefined;
  return {
    id: String(r.id),
    customer_id: String(r.customer_id),
    text: String(r.text),
    status: r.status as RequestStatus,
    summary: String(r.summary ?? ""),
    preview_version_id: String(r.preview_version_id ?? ""),
    published_version_id: String(r.published_version_id ?? ""),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

export async function updateRequest(id: string, patch: Partial<Pick<ChangeRequestPublic, "status" | "summary" | "preview_version_id" | "published_version_id">>): Promise<void> {
  const sql = await portalSql();
  const cur = await getRequest(id);
  if (!cur) return;
  await sql.query(
    `update portal_requests set status=$2, summary=$3, preview_version_id=$4, published_version_id=$5, updated_at=now() where id=$1`,
    [id, patch.status ?? cur.status, patch.summary ?? cur.summary, patch.preview_version_id ?? cur.preview_version_id, patch.published_version_id ?? cur.published_version_id],
  );
}

export async function listRequests(customerId: string): Promise<ChangeRequestPublic[]> {
  const sql = await portalSql();
  const rows = await sql.query(`select * from portal_requests where customer_id = $1 order by created_at desc`, [customerId]);
  return rows.map((r) => ({
    id: String(r.id),
    text: String(r.text),
    status: r.status as RequestStatus,
    summary: String(r.summary ?? ""),
    preview_version_id: String(r.preview_version_id ?? ""),
    published_version_id: String(r.published_version_id ?? ""),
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

export async function countRequestsSince(customerId: string, sinceIso: string): Promise<number> {
  const sql = await portalSql();
  const rows = await sql.query<{ n: number }>(`select count(*)::int as n from portal_requests where customer_id = $1 and created_at >= $2`, [customerId, sinceIso]);
  return Number(rows[0]?.n ?? 0);
}
