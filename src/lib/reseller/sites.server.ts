/**
 * Round 18 — the master's Sites store (Postgres via DATABASE_URL; the embedded PGLite fallback in local dev).
 * Site keys are shown ONCE when created/rotated and stored only as a SHA-256 hash; the record keeps the last 4
 * characters as a hint. Usage is counted per site per month (America/Chicago) for caps and billing.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { capState, cleanSiteInput, monthKey, slugify, type SiteInput, type SiteRecord, type SiteStatus, type SiteUsage } from "./sites.ts";

export const KEY_PREFIX = "rsk_";

export function makeSiteKey(): string {
  return `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function hashSiteKey(key: string): string {
  return createHash("sha256").update(`reimago-site-key:${key.trim()}`).digest("hex");
}

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

let ready: Promise<void> | null = null;
async function table() {
  const { getSql } = await import("../db.ts");
  const sql = await getSql();
  ready ??= (async () => {
    await sql.query(`create table if not exists reseller_sites (
      id text primary key,
      slug text not null,
      name text not null,
      domains jsonb not null default '[]'::jsonb,
      color text not null default '',
      logo_url text not null default '',
      contact_email text not null default '',
      lead_email text not null default '',
      legal_name text not null default '',
      tagline text not null default '',
      soft_cap integer not null default 100,
      hard_cap integer not null default 300,
      status text not null default 'active',
      key_hash text not null default '',
      key_hint text not null default '',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      last_used_at timestamptz
    )`);
    await sql.query("create index if not exists reseller_sites_key_idx on reseller_sites (key_hash)");
    // The chrome a tenant wears ("plain" or "reimago"). Added after round 26; existing rows stay plain.
    await sql.query("alter table reseller_sites add column if not exists look text not null default 'plain'");
    // Contact page details, set per site by its owner. Added in r30.
    await sql.query("alter table reseller_sites add column if not exists contact_phone text not null default ''");
    await sql.query("alter table reseller_sites add column if not exists contact_address text not null default ''");
    // r46: "bold" = the page is the brand color with black type and white cards. '' = the usual dark home.
    await sql.query("alter table reseller_sites add column if not exists theme text not null default ''");
    await sql.query(`create table if not exists reseller_usage (
      site_id text not null,
      month text not null,
      kind text not null,
      count integer not null default 0,
      primary key (site_id, month, kind)
    )`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  await ready;
  return sql;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : typeof v === "string" && v ? new Date(v).toISOString() : "");
const arr = (v: unknown): string[] => {
  const parsed = typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return []; } })() : v;
  return Array.isArray(parsed) ? parsed.map(String) : [];
};

function toSite(row: Record<string, unknown>): SiteRecord & { key_hash: string } {
  const s = (k: string) => String(row[k] ?? "");
  const status = (["active", "paused", "revoked"].includes(s("status")) ? s("status") : "active") as SiteStatus;
  return {
    id: s("id"),
    slug: s("slug"),
    name: s("name"),
    domains: arr(row.domains),
    color: s("color"),
    logo_url: s("logo_url"),
    contact_email: s("contact_email"),
    contact_phone: s("contact_phone"),
    contact_address: s("contact_address"),
    lead_email: s("lead_email"),
    legal_name: s("legal_name"),
    tagline: s("tagline"),
    look: s("look") === "reimago" ? "reimago" : "plain",
    theme: s("theme") === "bold" ? "bold" : "",
    soft_cap: Number(row.soft_cap ?? 100) || 0,
    hard_cap: Number(row.hard_cap ?? 300) || 0,
    status,
    key_hint: s("key_hint"),
    has_key: Boolean(s("key_hash")),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
    last_used_at: iso(row.last_used_at),
    key_hash: s("key_hash"),
  };
}

const strip = ({ key_hash: _hash, ...site }: SiteRecord & { key_hash: string }): SiteRecord => site;

export async function countSites(): Promise<number> {
  const sql = await table();
  const rows = await sql.query<Record<string, unknown>>("select count(*)::int as n from reseller_sites");
  return Number(rows[0]?.n ?? 0);
}

export async function listSites(): Promise<(SiteRecord & { usage: SiteUsage; cap: "ok" | "soft" | "hard" })[]> {
  const sql = await table();
  const rows = await sql.query<Record<string, unknown>>("select * from reseller_sites order by created_at asc");
  const month = monthKey();
  const usageRows = await sql.query<Record<string, unknown>>("select site_id, kind, count from reseller_usage where month = $1", [month]);
  return rows.map((row) => {
    const site = strip(toSite(row));
    const usage: SiteUsage = { month, redesigns: 0, refines: 0, leads: 0, calls: 0, all: {} };
    for (const u of usageRows) {
      if (String(u.site_id) !== site.id) continue;
      const kind = String(u.kind) as keyof Omit<SiteUsage, "month" | "all">;
      usage.all![String(u.kind)] = Number(u.count) || 0;
      if (kind in usage) (usage as Record<string, unknown>)[kind] = Number(u.count) || 0;
    }
    return { ...site, usage, cap: capState(site, usage.redesigns) };
  });
}

export async function getSite(id: string): Promise<SiteRecord | undefined> {
  const sql = await table();
  const rows = await sql.query<Record<string, unknown>>("select * from reseller_sites where id = $1", [id]);
  return rows[0] ? strip(toSite(rows[0])) : undefined;
}

export async function createSite(raw: Record<string, unknown>): Promise<{ ok: true; site: SiteRecord; key: string } | { ok: false; error: string }> {
  const clean = cleanSiteInput(raw);
  if (!clean.ok) return clean;
  const sql = await table();
  const id = randomBytes(6).toString("hex");
  const key = makeSiteKey();
  const v = clean.value;
  const slug = `${slugify(v.name)}-${id.slice(0, 4)}`;
  await sql.query(
    `insert into reseller_sites (id, slug, name, domains, color, logo_url, contact_email, lead_email, legal_name, tagline, soft_cap, hard_cap, status, key_hash, key_hint, look, contact_phone, contact_address, theme)
     values ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12,'active',$13,$14,$15,$16,$17,$18)`,
    [id, slug, v.name, JSON.stringify(v.domains), v.color, v.logo_url, v.contact_email, v.lead_email, v.legal_name, v.tagline, v.soft_cap, v.hard_cap, hashSiteKey(key), key.slice(-4), v.look, v.contact_phone, v.contact_address, v.theme],
  );
  clearKeyCache();
  console.info(`[sites] created site ${slug} (${v.domains.length} domain${v.domains.length === 1 ? "" : "s"})`);
  return { ok: true, site: (await getSite(id))!, key };
}

export async function updateSite(id: string, raw: Record<string, unknown>): Promise<{ ok: true; site: SiteRecord } | { ok: false; error: string }> {
  const existing = await getSite(id);
  if (!existing) return { ok: false, error: "No such site." };
  const clean = cleanSiteInput(raw, existing);
  if (!clean.ok) return clean;
  const v = clean.value;
  const sql = await table();
  await sql.query(
    `update reseller_sites set name=$2, domains=$3::jsonb, color=$4, logo_url=$5, contact_email=$6, lead_email=$7, legal_name=$8, tagline=$9, soft_cap=$10, hard_cap=$11, look=$12, contact_phone=$13, contact_address=$14, theme=$15, updated_at=now() where id=$1`,
    [id, v.name, JSON.stringify(v.domains), v.color, v.logo_url, v.contact_email, v.lead_email, v.legal_name, v.tagline, v.soft_cap, v.hard_cap, v.look, v.contact_phone, v.contact_address, v.theme],
  );
  clearKeyCache();
  return { ok: true, site: (await getSite(id))! };
}

export async function setSiteStatus(id: string, status: SiteStatus): Promise<SiteRecord | undefined> {
  const sql = await table();
  // Revoking also drops the key, so a revoked site can only come back with a new (rotated) key.
  if (status === "revoked") await sql.query("update reseller_sites set status='revoked', key_hash='', key_hint='', updated_at=now() where id=$1", [id]);
  else await sql.query("update reseller_sites set status=$2, updated_at=now() where id=$1", [id, status]);
  clearKeyCache();
  console.info(`[sites] site ${id} → ${status}`);
  return getSite(id);
}

/** New key for a site (the old one stops working at once). Re-activates a revoked site. */
export async function rotateSiteKey(id: string): Promise<{ site: SiteRecord; key: string } | undefined> {
  if (!(await getSite(id))) return undefined;
  const key = makeSiteKey();
  const sql = await table();
  await sql.query("update reseller_sites set key_hash=$2, key_hint=$3, status=case when status='revoked' then 'active' else status end, updated_at=now() where id=$1", [id, hashSiteKey(key), key.slice(-4)]);
  clearKeyCache();
  console.info(`[sites] site ${id}: key rotated`);
  return { site: (await getSite(id))!, key };
}

let keyCache = new Map<string, { at: number; site: SiteRecord | null }>();
function clearKeyCache() {
  keyCache = new Map();
}

/** The site a presented key belongs to (any status), or null. Cached 30 s per key hash. */
export async function siteForKey(key: string): Promise<SiteRecord | null> {
  const k = key.trim();
  if (!k.startsWith(KEY_PREFIX) || k.length < 20 || k.length > 200) return null;
  const hash = hashSiteKey(k);
  const hit = keyCache.get(hash);
  if (hit && Date.now() - hit.at < 30_000) return hit.site;
  const sql = await table();
  const rows = await sql.query<Record<string, unknown>>("select * from reseller_sites where key_hash = $1", [hash]);
  const row = rows[0] ? toSite(rows[0]) : undefined;
  const site = row && sameHash(row.key_hash, hash) ? strip(row) : null;
  if (keyCache.size > 500) clearKeyCache();
  keyCache.set(hash, { at: Date.now(), site });
  return site;
}

export async function bumpUsage(siteId: string, kinds: string[]): Promise<void> {
  if (!kinds.length) return;
  try {
    const sql = await table();
    const month = monthKey();
    for (const kind of kinds) {
      await sql.query(
        "insert into reseller_usage (site_id, month, kind, count) values ($1,$2,$3,1) on conflict (site_id, month, kind) do update set count = reseller_usage.count + 1",
        [siteId, month, kind],
      );
    }
    await sql.query("update reseller_sites set last_used_at = now() where id = $1", [siteId]);
  } catch (error) {
    console.warn(`[sites] usage not recorded for ${siteId}: ${error instanceof Error ? error.message.slice(0, 120) : "error"}`);
  }
}

/** Add amounts (tokens, cost, counted events) to this month's totals for a site. Used by usage-meter.server.ts. */
export async function addUsage(siteId: string, amounts: Record<string, number>): Promise<void> {
  const entries = Object.entries(amounts).filter(([k, v]) => /^[a-z_]{2,40}$/.test(k) && Number.isFinite(v) && v > 0);
  if (!entries.length) return;
  try {
    const sql = await table();
    const month = monthKey();
    for (const [kind, amount] of entries) {
      await sql.query(
        "insert into reseller_usage (site_id, month, kind, count) values ($1,$2,$3,$4) on conflict (site_id, month, kind) do update set count = reseller_usage.count + $4",
        [siteId, month, kind, Math.min(2_000_000_000, Math.round(amount))],
      );
    }
  } catch (error) {
    console.warn(`[sites] usage not recorded for ${siteId}: ${error instanceof Error ? error.message.slice(0, 120) : "error"}`);
  }
}

/** Every counter for one site (or the engine's own, "house") for a month, e.g. { redesigns: 12, ai_cost_millis: 3410 }. */
export async function usageFor(siteId: string, month = monthKey()): Promise<Record<string, number>> {
  const sql = await table();
  const rows = await sql.query<Record<string, unknown>>("select kind, count from reseller_usage where site_id=$1 and month=$2", [siteId, month]);
  return Object.fromEntries(rows.map((r) => [String(r.kind), Number(r.count) || 0]));
}

export async function monthUsage(siteId: string, kind: string): Promise<number> {
  const sql = await table();
  const rows = await sql.query<Record<string, unknown>>("select count from reseller_usage where site_id=$1 and month=$2 and kind=$3", [siteId, monthKey(), kind]);
  return Number(rows[0]?.count ?? 0);
}

export type { SiteInput };
