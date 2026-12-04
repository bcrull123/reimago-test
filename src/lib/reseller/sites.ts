/**
 * Round 18 — the reseller Sites record (pure: shared by the master's admin page and server).
 * Branding for a reseller deployment comes from here; nothing about the master's own brand is shown on it.
 */
/** The chrome a tenant site wears: neutral, or the Reimago design (for Reimago's own storefront). */
export type TenantLook = "plain" | "reimago";
export const TENANT_LOOKS: readonly TenantLook[] = ["plain", "reimago"];
const tenantLook = (v: unknown): TenantLook => (v === "reimago" ? "reimago" : "plain");

export type SiteStatus = "active" | "paused" | "revoked";

export type SiteRecord = {
  id: string;
  slug: string;
  name: string;
  domains: string[];
  color: string;
  logo_url: string;
  contact_email: string;
  contact_phone: string;
  contact_address: string;
  lead_email: string;
  legal_name: string;
  tagline: string;
  look: TenantLook;
  /** r46: "bold" = the page is the brand color with black type and white cards; "" = the usual dark home. */
  theme: SiteTheme;
  soft_cap: number;
  hard_cap: number;
  status: SiteStatus;
  key_hint: string;
  has_key: boolean;
  created_at: string;
  updated_at: string;
  last_used_at: string;
};

export type SiteUsage = { month: string; redesigns: number; refines: number; leads: number; calls: number; /** Every counter for the month, including AI tokens and estimated cost (usage-meter.server.ts). */ all?: Record<string, number> };

/** "$1.24 est. AI · 3 chosen · 41k in / 18k out tokens · 6 images · 4 site reads · 9 photo searches" for the admin. */
export function usageSummary(all: Record<string, number> | undefined): string {
  const a = all ?? {};
  const k = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const tokensIn = (a.xai_tokens_in ?? 0) + (a.claude_tokens_in ?? 0) + (a.openai_tokens_in ?? 0);
  const tokensOut = (a.xai_tokens_out ?? 0) + (a.claude_tokens_out ?? 0) + (a.openai_tokens_out ?? 0);
  const dollars = (millis: number) => `$${(millis / 1000).toFixed(2)}`;
  const parts: string[] = [];
  if (a.ai_calls) {
    const split = [a.xai_cost_millis ? `Grok ${dollars(a.xai_cost_millis)}` : "", a.claude_cost_millis ? `Claude ${dollars(a.claude_cost_millis)}` : "", a.openai_cost_millis ? `OpenAI ${dollars(a.openai_cost_millis)}` : ""].filter(Boolean).join(", ");
    parts.push(`${dollars(a.ai_cost_millis ?? 0)} est. AI text${split ? ` (${split})` : ""}${a.ai_unpriced_calls ? `, ${a.ai_unpriced_calls} call${a.ai_unpriced_calls === 1 ? "" : "s"} with no price set` : ""}`);
    parts.push(`${k(tokensIn)} in / ${k(tokensOut)} out tokens`);
  }
  if (a.chosen) parts.push(`${a.chosen} chosen`);
  if (a.images) parts.push(`${a.images} AI image${a.images === 1 ? "" : "s"}`);
  if (a.site_reads) parts.push(`${a.site_reads} site read${a.site_reads === 1 ? "" : "s"}`);
  if (a.photo_searches) parts.push(`${a.photo_searches} photo search${a.photo_searches === 1 ? "" : "es"}`);
  return parts.join(" · ");
}

/** What a reseller deployment may know about itself (no key, no usage, no lead routing). */
export type PublicBrand = {
  reseller: true;
  look: TenantLook;
  /** r46: "bold" = the page is the brand color with black type and white cards; "" = the usual dark home. */
  theme: SiteTheme;
  name: string;
  color: string;
  logoUrl: string;
  contactEmail: string;
  contactPhone: string;
  contactAddress: string;
  legalName: string;
  tagline: string;
};

export const DEFAULT_SOFT_CAP = 100;
export const DEFAULT_HARD_CAP = 300;
export const DEFAULT_SITE_COLOR = "#2563eb";

// eslint-disable-next-line no-control-regex -- strip control characters from untrusted text
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f<>]+/g, " ").trim().slice(0, max) : "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEX = /^#[0-9a-f]{6}$/i;

export function cleanDomain(raw: string): string {
  let d = raw.trim().toLowerCase();
  d = d.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && d.length <= 253 ? d : "";
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "site";
}

export type SiteTheme = "" | "bold";
export const siteTheme = (v: unknown): SiteTheme => (String(v ?? "").trim().toLowerCase() === "bold" ? "bold" : "");

export type SiteInput = Pick<SiteRecord, "name" | "domains" | "color" | "logo_url" | "contact_email" | "contact_phone" | "contact_address" | "lead_email" | "legal_name" | "tagline" | "look" | "theme" | "soft_cap" | "hard_cap">;

/** Validate the admin form. Returns the cleaned input or the first problem in plain words. */
export function cleanSiteInput(raw: Record<string, unknown>, existing?: SiteInput): { ok: true; value: SiteInput } | { ok: false; error: string } {
  const base: SiteInput = existing ?? { name: "", domains: [], color: DEFAULT_SITE_COLOR, logo_url: "", contact_email: "", contact_phone: "", contact_address: "", lead_email: "", legal_name: "", tagline: "", look: "plain", theme: "", soft_cap: DEFAULT_SOFT_CAP, hard_cap: DEFAULT_HARD_CAP };
  const has = (k: string) => Object.prototype.hasOwnProperty.call(raw ?? {}, k);
  const name = has("name") ? str(raw.name, 80) : base.name;
  if (!name) return { ok: false, error: "Give the site a name (what visitors see in the header)." };
  const domainsRaw = has("domains") ? (Array.isArray(raw.domains) ? raw.domains.map(String) : String(raw.domains ?? "").split(/[\s,;]+/)) : base.domains;
  const domains: string[] = [];
  for (const d of domainsRaw) {
    if (!String(d).trim()) continue;
    const clean = cleanDomain(String(d));
    if (!clean) return { ok: false, error: `“${String(d).slice(0, 60)}” is not a domain like www.example.com.` };
    if (!domains.includes(clean)) domains.push(clean);
  }
  const color = has("color") ? str(raw.color, 7) || DEFAULT_SITE_COLOR : base.color;
  if (!HEX.test(color)) return { ok: false, error: "Brand color must look like #2563eb." };
  const logo = has("logo_url") ? str(raw.logo_url, 500) : base.logo_url;
  if (logo && !/^https:\/\/[^\s"'<>]+$/.test(logo)) return { ok: false, error: "Logo URL must start with https://." };
  const contact = has("contact_email") ? str(raw.contact_email, 200) : base.contact_email;
  if (contact && !EMAIL.test(contact)) return { ok: false, error: "Contact email doesn't look right." };
  const lead = has("lead_email") ? str(raw.lead_email, 200) : base.lead_email;
  if (lead && !EMAIL.test(lead)) return { ok: false, error: "Lead email doesn't look right." };
  const num = (k: "soft_cap" | "hard_cap", fallback: number) => {
    if (!has(k)) return fallback;
    const n = Math.floor(Number(raw[k]));
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 100000) : fallback;
  };
  const soft = num("soft_cap", base.soft_cap);
  let hard = num("hard_cap", base.hard_cap);
  if (hard && hard < soft) hard = soft;
  return {
    ok: true,
    value: {
      name,
      domains: domains.slice(0, 10),
      color: color.toLowerCase(),
      logo_url: logo,
      contact_email: contact,
      contact_phone: has("contact_phone") ? str(raw.contact_phone, 40) : (base.contact_phone ?? ""),
      contact_address: has("contact_address") ? str(raw.contact_address, 240) : (base.contact_address ?? ""),
      lead_email: lead,
      legal_name: has("legal_name") ? str(raw.legal_name, 120) : base.legal_name,
      tagline: has("tagline") ? str(raw.tagline, 200) : base.tagline,
      look: has("look") ? tenantLook(raw.look) : tenantLook(base.look),
      theme: has("theme") ? siteTheme(raw.theme) : siteTheme(base.theme),
      soft_cap: soft,
      hard_cap: hard,
    },
  };
}

export function publicBrand(site: Pick<SiteRecord, "name" | "color" | "logo_url" | "contact_email" | "legal_name" | "tagline"> & { look?: TenantLook; theme?: SiteTheme; contact_phone?: string; contact_address?: string }): PublicBrand {
  return {
    reseller: true,
    look: tenantLook(site.look),
    theme: siteTheme(site.theme),
    name: site.name,
    color: HEX.test(site.color) ? site.color : DEFAULT_SITE_COLOR,
    logoUrl: site.logo_url,
    contactEmail: site.contact_email,
    contactPhone: site.contact_phone ?? "",
    contactAddress: site.contact_address ?? "",
    legalName: site.legal_name || site.name,
    tagline: site.tagline,
  };
}

/** Cap state for one month's redesign count. hard_cap 0 = no hard stop. */
export function capState(site: Pick<SiteRecord, "soft_cap" | "hard_cap">, redesigns: number): "ok" | "soft" | "hard" {
  if (site.hard_cap > 0 && redesigns >= site.hard_cap) return "hard";
  if (site.soft_cap > 0 && redesigns >= site.soft_cap) return "soft";
  return "ok";
}

export const monthKey = (date = new Date()): string => {
  const chicago = new Date(date.toLocaleString("en-US", { timeZone: "America/Chicago" }));
  return `${chicago.getFullYear()}-${String(chicago.getMonth() + 1).padStart(2, "0")}`;
};
