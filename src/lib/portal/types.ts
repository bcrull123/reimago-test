/**
 * Round 20 — customer portal types (pure). A customer who bought domain+hosting
 * signs in and can manage several made sites / domains / hosting targets.
 * Hosting passwords never appear here.
 */

export const PORTAL_COOKIE = "rmg_portal";
export const PORTAL_PATH = "/portal";
export const CODE_TTL_MS = 10 * 60_000;
export const CODE_LENGTH = 6;
export const CODE_MAX_ATTEMPTS = 5;
export const SESSION_DAYS = 7;
export const REQUEST_MAX_CHARS = 800;
export const REQUEST_MAX_IMAGE_BYTES = 3_500_000;
// r79: 10 a day ran out in half an hour of real use (Bob, 5 Dec). A request that could not be done is not counted.
export const DEFAULT_DAILY_LIMIT = 40;
export const DEFAULT_MONTHLY_LIMIT = 300;
export const FORBIDDEN_REMOTE = [".htaccess", "cgi-bin", ".htpasswd"];

/** "password" (default, r22) or "code" to re-enable the r20 email/SMS one-time code UI. */
export type PortalLoginMode = "password" | "code";

export type AccountPublic = {
  /** Who this login belongs to: a reseller's site id, or "house" (the engine's own storefront). */
  owner?: string;
  id: string;
  name: string;
  email: string;
  phone?: string;
  customer_id: string;
  linked: boolean;
  disabled: boolean;
  must_change_password: boolean;
  created_at: string;
  last_login_at: string;
};

export type PortalChannel = "email" | "sms" | "admin";
/** r80: "question" = the builder asked the owner something instead of changing anything; "removed" = taken off the history list by the owner. */
export type RequestStatus = "received" | "preview" | "approved" | "published" | "discarded" | "failed" | "question" | "removed";
export type VersionKind = "baseline" | "preview" | "published" | "backup" | "import";

export type CustomerPublic = {
  /** Who this customer belongs to: a reseller's site id, or "house" (the engine's own storefront). */
  owner?: string;
  id: string;
  name: string;
  email: string;
  phone: string;
  made_site_id: string;
  live_domain: string;
  host: string;
  protocol: "sftp";
  port: number;
  username: string;
  /** True when a hosting password is stored (the value is never returned). */
  has_password: boolean;
  web_root: string;
  daily_limit: number;
  monthly_limit: number;
  created_at: string;
};

export type CustomerAdmin = CustomerPublic & {
  used_today: number;
  used_month: number;
  site_count?: number;
  sites?: SitePublic[];
};

/** One made site / domain / hosting target owned by a customer. */
export type SitePublic = {
  id: string;
  customer_id: string;
  made_site_id: string;
  live_domain: string;
  host: string;
  protocol: "sftp";
  port: number;
  username: string;
  has_password: boolean;
  web_root: string;
  daily_limit: number;
  monthly_limit: number;
  /** True when host or password is missing — preview and history only, no publish. */
  preview_only: boolean;
  created_at: string;
};

export function sitePreviewOnly(s: { host: string; has_password: boolean }): boolean {
  return !s.host.trim() || !s.has_password;
}

export type PortalFile = { path: string; type: string; bytes: Buffer; sha256: string };

export type VersionPublic = {
  id: string;
  n: number;
  kind: VersionKind;
  summary: string;
  created_at: string;
  file_count: number;
};

export type ChangeRequestPublic = {
  id: string;
  text: string;
  status: RequestStatus;
  summary: string;
  preview_version_id: string;
  published_version_id: string;
  /** Path inside the preview version to open first (e.g. products/index.html). */
  preview_path: string;
  /** r80: when status is "question", the short answers the builder suggested. */
  options?: string[];
  created_at: string;
  updated_at: string;
};

export type AuditEvent = {
  id: string;
  customer_id: string;
  actor: "customer" | "admin" | "system";
  action: string;
  detail: string;
  at: string;
};
