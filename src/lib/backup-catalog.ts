/**
 * Round 26a — the app tables a backup covers, taken from the schema-creating
 * server modules (not guessed from a live database). Order is restore order
 * (parents before children). No schema changes live here; these statements
 * match the current end-state of each table after its in-code alters.
 *
 * The opt-in auth schema under migrations/auth/ is not applied by default
 * and is not part of this backup.
 */
export const BACKUP_FORMAT = "reimago-backup-v1";
/** Per-row inline cap for bytea (preview images are already capped at 6 MB). */
export const MAX_INLINE_BYTES = 8 * 1024 * 1024;
/** Stay under Vercel's 4.5 MiB buffered-response cap. Each download part is planned to stay below this. */
export const MAX_PART_BYTES = 3 * 1024 * 1024;
/** Vercel non-streamed function response limit. A single r26a JSON with inlined images can exceed this. */
export const VERCEL_BUFFERED_RESPONSE_LIMIT = Math.floor(4.5 * 1024 * 1024);

export type BackupTable = {
  name: string;
  /** CREATE TABLE / INDEX statements (idempotent). */
  ddl: string[];
  columns: string[];
  primaryKey: string[];
  /** Column -> reason shown in the manifest. Values are never exported. */
  redact: Record<string, string>;
  binary: string[];
  json: string[];
};

const r = {
  password_hash: "Password hashes are not exported. After restore, set a new password (or use ADMIN_PASSWORD / a portal password reset).",
  session_secret: "The in-app admin session secret is not exported. After restore, set ADMIN_SESSION_SECRET or re-run setup.",
  password_cipher: "SITE_CRED_KEY-encrypted SFTP hosting passwords are not exported. Re-enter each hosting password in admin → Customers after restore.",
  key_hash: "White-label site-key hashes are not exported. Issue a new site code in admin → White-label after restore.",
  code_hash: "One-time sign-in code hashes are not exported. They expire quickly; users can request a new code.",
};

export const BACKUP_TABLES: BackupTable[] = [
  {
    name: "admin_settings",
    ddl: [
      `create table if not exists admin_settings (
        id text primary key,
        owner_email text not null default '',
        password_hash text not null,
        admin_path text not null unique,
        session_secret text not null,
        brand_name text not null default '',
        brand_color text not null default '',
        claimed_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )`,
    ],
    columns: ["id", "owner_email", "password_hash", "admin_path", "session_secret", "brand_name", "brand_color", "claimed_at", "updated_at"],
    primaryKey: ["id"],
    redact: { password_hash: r.password_hash, session_secret: r.session_secret },
    binary: [],
    json: [],
  },
  {
    name: "admin_audit",
    ddl: [
      `create table if not exists admin_audit (
        id text primary key,
        actor text not null default 'admin',
        action text not null,
        detail text not null default '',
        at timestamptz not null default now()
      )`,
      "create index if not exists admin_audit_at on admin_audit (at desc)",
    ],
    columns: ["id", "actor", "action", "detail", "at"],
    primaryKey: ["id"],
    redact: {},
    binary: [],
    json: [],
  },
  {
    name: "leads",
    ddl: [
      `create table if not exists leads (
        id text primary key,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        mode text not null,
        name text not null default '',
        email text not null default '',
        phone text not null default '',
        source text not null default '',
        what text not null default '',
        location text not null default '',
        style text not null default '',
        domain_choice text not null default '',
        chosen_domain text not null default '',
        domain_status text not null default '',
        logo_source text not null default '',
        logo_url text not null default '',
        change_requests jsonb not null default '[]'::jsonb,
        looks jsonb not null default '[]'::jsonb,
        picks jsonb not null default '[]'::jsonb,
        extras jsonb not null default '{}'::jsonb,
        attribution jsonb not null default '{}'::jsonb,
        user_agent text not null default '',
        country text not null default '',
        formcarry_status text not null default '',
        webhook_status text not null default '',
        notify_status text not null default '',
        lead_status text not null default 'new',
        notes jsonb not null default '[]'::jsonb,
        marketing_consent boolean,
        marketing_consent_at timestamptz,
        marketing_consent_text text not null default '',
        marketing_consent_version text not null default ''
      )`,
      "create index if not exists leads_created_idx on leads (created_at desc)",
    ],
    columns: ["id", "created_at", "updated_at", "mode", "name", "email", "phone", "source", "what", "location", "style", "domain_choice", "chosen_domain", "domain_status", "logo_source", "logo_url", "change_requests", "looks", "picks", "extras", "attribution", "user_agent", "country", "formcarry_status", "webhook_status", "notify_status", "lead_status", "notes", "marketing_consent", "marketing_consent_at", "marketing_consent_text", "marketing_consent_version"],
    primaryKey: ["id"],
    redact: {},
    binary: [],
    json: ["change_requests", "looks", "picks", "extras", "attribution", "notes"],
  },
  {
    name: "mailing_list",
    ddl: [
      `create table if not exists mailing_list (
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
      )`,
      "create index if not exists mailing_list_last_seen on mailing_list (last_seen desc)",
    ],
    columns: ["email", "first_seen", "last_seen", "consent", "consent_at", "consent_text", "consent_version", "verified_at", "unsubscribed_at", "unsubscribed_by"],
    primaryKey: ["email"],
    redact: {},
    binary: [],
    json: [],
  },
  {
    name: "preview_sites",
    ddl: [
      "create table if not exists preview_sites (id text primary key, host text not null default '', data jsonb not null, created_at timestamptz not null default now())",
    ],
    columns: ["id", "host", "data", "created_at"],
    primaryKey: ["id"],
    redact: {},
    binary: [],
    json: ["data"],
  },
  {
    name: "preview_images",
    ddl: [
      "create table if not exists preview_images (site_id text not null, name text not null, type text not null, data bytea not null, created_at timestamptz not null default now(), primary key (site_id, name))",
    ],
    columns: ["site_id", "name", "type", "data", "created_at"],
    primaryKey: ["site_id", "name"],
    redact: {},
    binary: ["data"],
    json: [],
  },
  {
    name: "render_times",
    ddl: [
      "create table if not exists render_times (id bigserial primary key, kind text not null, ms integer not null, at timestamptz not null default now())",
    ],
    columns: ["id", "kind", "ms", "at"],
    primaryKey: ["id"],
    redact: {},
    binary: [],
    json: [],
  },
  {
    name: "reseller_sites",
    ddl: [
      `create table if not exists reseller_sites (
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
      )`,
      "create index if not exists reseller_sites_key_idx on reseller_sites (key_hash)",
      // The chrome a tenant wears (plain or reimago). Kept in step with src/lib/reseller/sites.server.ts.
      "alter table reseller_sites add column if not exists look text not null default 'plain'",
      "alter table reseller_sites add column if not exists contact_phone text not null default ''",
      "alter table reseller_sites add column if not exists contact_address text not null default ''",
    ],
    columns: ["id", "slug", "name", "domains", "color", "logo_url", "contact_email", "lead_email", "legal_name", "tagline", "soft_cap", "hard_cap", "status", "key_hash", "key_hint", "created_at", "updated_at", "last_used_at", "look", "contact_phone", "contact_address"],
    primaryKey: ["id"],
    redact: { key_hash: r.key_hash },
    binary: [],
    json: ["domains"],
  },
  {
    name: "reseller_usage",
    ddl: [
      `create table if not exists reseller_usage (
        site_id text not null,
        month text not null,
        kind text not null,
        count integer not null default 0,
        primary key (site_id, month, kind)
      )`,
    ],
    columns: ["site_id", "month", "kind", "count"],
    primaryKey: ["site_id", "month", "kind"],
    redact: {},
    binary: [],
    json: [],
  },
  {
    name: "portal_customers",
    ddl: [
      `create table if not exists portal_customers (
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
      )`,
    ],
    columns: ["id", "name", "email", "phone", "made_site_id", "live_domain", "host", "protocol", "port", "username", "password_cipher", "web_root", "daily_limit", "monthly_limit", "created_at", "updated_at"],
    primaryKey: ["id"],
    redact: { password_cipher: r.password_cipher },
    binary: [],
    json: [],
  },
  {
    name: "portal_sites",
    ddl: [
      `create table if not exists portal_sites (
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
      )`,
      "create index if not exists portal_sites_customer on portal_sites (customer_id, created_at)",
    ],
    columns: ["id", "customer_id", "made_site_id", "live_domain", "host", "protocol", "port", "username", "password_cipher", "web_root", "daily_limit", "monthly_limit", "created_at", "updated_at"],
    primaryKey: ["id"],
    redact: { password_cipher: r.password_cipher },
    binary: [],
    json: [],
  },
  {
    name: "portal_accounts",
    ddl: [
      `create table if not exists portal_accounts (
        id text primary key,
        name text not null default '',
        email text not null unique,
        password_hash text not null,
        customer_id text,
        disabled_at timestamptz,
        must_change_password boolean not null default false,
        created_at timestamptz not null default now(),
        last_login_at timestamptz,
        phone text not null default ''
      )`,
      "create index if not exists portal_accounts_email on portal_accounts (email)",
      "create index if not exists portal_accounts_customer on portal_accounts (customer_id)",
    ],
    columns: ["id", "name", "email", "password_hash", "customer_id", "disabled_at", "must_change_password", "created_at", "last_login_at", "phone"],
    primaryKey: ["id"],
    redact: { password_hash: r.password_hash },
    binary: [],
    json: [],
  },
  {
    name: "portal_login_codes",
    ddl: [
      `create table if not exists portal_login_codes (
        id text primary key,
        customer_id text not null references portal_customers(id) on delete cascade,
        channel text not null,
        code_hash text not null,
        expires_at timestamptz not null,
        used_at timestamptz,
        attempts integer not null default 0,
        created_at timestamptz not null default now()
      )`,
      "create index if not exists portal_login_codes_customer on portal_login_codes (customer_id, created_at desc)",
    ],
    columns: ["id", "customer_id", "channel", "code_hash", "expires_at", "used_at", "attempts", "created_at"],
    primaryKey: ["id"],
    redact: { code_hash: r.code_hash },
    binary: [],
    json: [],
  },
  {
    name: "portal_versions",
    ddl: [
      `create table if not exists portal_versions (
        id text primary key,
        customer_id text not null references portal_customers(id) on delete cascade,
        n integer not null,
        kind text not null,
        summary text not null default '',
        site_json jsonb,
        created_at timestamptz not null default now(),
        site_id text not null default ''
      )`,
      "create unique index if not exists portal_versions_site_id_n_key on portal_versions (site_id, n)",
    ],
    columns: ["id", "customer_id", "n", "kind", "summary", "site_json", "created_at", "site_id"],
    primaryKey: ["id"],
    redact: {},
    binary: [],
    json: ["site_json"],
  },
  {
    name: "portal_files",
    ddl: [
      `create table if not exists portal_files (
        version_id text not null references portal_versions(id) on delete cascade,
        path text not null,
        type text not null,
        data bytea not null,
        sha256 text not null,
        primary key (version_id, path)
      )`,
    ],
    columns: ["version_id", "path", "type", "data", "sha256"],
    primaryKey: ["version_id", "path"],
    redact: {},
    binary: ["data"],
    json: [],
  },
  {
    name: "portal_requests",
    ddl: [
      `create table if not exists portal_requests (
        id text primary key,
        customer_id text not null references portal_customers(id) on delete cascade,
        text text not null,
        status text not null,
        summary text not null default '',
        preview_version_id text not null default '',
        published_version_id text not null default '',
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        preview_path text not null default '',
        site_id text not null default ''
      )`,
    ],
    columns: ["id", "customer_id", "text", "status", "summary", "preview_version_id", "published_version_id", "created_at", "updated_at", "preview_path", "site_id"],
    primaryKey: ["id"],
    redact: {},
    binary: [],
    json: [],
  },
  {
    name: "portal_request_images",
    ddl: [
      `create table if not exists portal_request_images (
        request_id text not null references portal_requests(id) on delete cascade,
        name text not null,
        type text not null,
        data bytea not null,
        primary key (request_id, name)
      )`,
    ],
    columns: ["request_id", "name", "type", "data"],
    primaryKey: ["request_id", "name"],
    redact: {},
    binary: ["data"],
    json: [],
  },
  {
    name: "portal_audit",
    ddl: [
      `create table if not exists portal_audit (
        id text primary key,
        customer_id text not null default '',
        actor text not null,
        action text not null,
        detail text not null default '',
        ip_hash text not null default '',
        at timestamptz not null default now(),
        site_id text not null default ''
      )`,
      "create index if not exists portal_audit_customer on portal_audit (customer_id, at desc)",
    ],
    columns: ["id", "customer_id", "actor", "action", "detail", "ip_hash", "at", "site_id"],
    primaryKey: ["id"],
    redact: {},
    binary: [],
    json: [],
  },
  {
    name: "portal_billing_consent",
    ddl: [
      `create table if not exists portal_billing_consent (
        account_id text primary key,
        renewal_terms text not null default '',
        consented boolean not null default false,
        consented_at timestamptz
      )`,
    ],
    columns: ["account_id", "renewal_terms", "consented", "consented_at"],
    primaryKey: ["account_id"],
    redact: {},
    binary: [],
    json: [],
  },
];


/** How to freeze a table to the index cutoff. Tables omitted here are snapshotted by primary key in the index plan. */
export type BackupSnapshotRule =
  | { at: string }
  | { parent: string; parentAt: string; parentKey: string; childKey: string };

export const BACKUP_SNAPSHOT: Record<string, BackupSnapshotRule> = {
  admin_settings: { at: "claimed_at" },
  admin_audit: { at: "at" },
  leads: { at: "created_at" },
  mailing_list: { at: "first_seen" },
  preview_sites: { at: "created_at" },
  preview_images: { at: "created_at" },
  render_times: { at: "at" },
  reseller_sites: { at: "created_at" },
  portal_customers: { at: "created_at" },
  portal_sites: { at: "created_at" },
  portal_accounts: { at: "created_at" },
  portal_login_codes: { at: "created_at" },
  portal_versions: { at: "created_at" },
  portal_files: { parent: "portal_versions", parentAt: "created_at", parentKey: "id", childKey: "version_id" },
  portal_requests: { at: "created_at" },
  portal_request_images: { parent: "portal_requests", parentAt: "created_at", parentKey: "id", childKey: "request_id" },
  portal_audit: { at: "at" },
  portal_billing_consent: { parent: "portal_accounts", parentAt: "created_at", parentKey: "id", childKey: "account_id" },
};

export const BACKUP_TABLE_NAMES = BACKUP_TABLES.map((t) => t.name);

export function backupTable(name: string): BackupTable | undefined {
  return BACKUP_TABLES.find((t) => t.name === name);
}

export const REDACT_REASONS: { table: string; column: string; reason: string }[] = BACKUP_TABLES.flatMap((t) =>
  Object.entries(t.redact).map(([column, reason]) => ({ table: t.name, column, reason })),
);
