/**
 * Round 20 — customer portal types (pure). A customer who bought domain+hosting
 * signs in and manages one live site. Hosting passwords never appear here.
 */

export const PORTAL_COOKIE = "rmg_portal";
export const PORTAL_PATH = "/portal";
export const CODE_TTL_MS = 10 * 60_000;
export const CODE_LENGTH = 6;
export const CODE_MAX_ATTEMPTS = 5;
export const SESSION_DAYS = 7;
export const REQUEST_MAX_CHARS = 800;
export const REQUEST_MAX_IMAGE_BYTES = 3_500_000;
export const DEFAULT_DAILY_LIMIT = 10;
export const DEFAULT_MONTHLY_LIMIT = 50;
export const FORBIDDEN_REMOTE = [".htaccess", "cgi-bin", ".htpasswd"];

export type PortalChannel = "email" | "sms" | "admin";
export type RequestStatus = "received" | "preview" | "approved" | "published" | "discarded" | "failed";
export type VersionKind = "baseline" | "preview" | "published" | "backup" | "import";

export type CustomerPublic = {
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
};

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
