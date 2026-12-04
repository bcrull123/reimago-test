/**
 * The brand the app chrome shows, and which LOOK that chrome wears.
 *
 * Two separate questions used to be one flag ("reseller"):
 *   reseller  does this deployment relay its work to a master? (true on a tenant, false on the master)
 *   look      which chrome does a visitor see?
 *               "reimago"  the Reimago design: the R mark, the blue night home, the 20-year story, the Reimago footer
 *               "plain"    a neutral storefront: the site's own name, color, logo, contact and legal name only
 *               "onesite"  the plain chrome plus the reseller pitch around the working form (the master's front)
 * Any deployment can wear any look. The master reads its brand and look from settings (houseBrandFromEnv); a tenant
 * gets them from its Sites record on the master. With no settings the master is Reimago exactly as before.
 */
import { BRAND } from "./brand.ts";

export type SiteLook = "reimago" | "plain" | "onesite";
export const SITE_LOOKS: readonly SiteLook[] = ["reimago", "plain", "onesite"];

export type SiteBrand = {
  /** true on a tenant deployment (it relays to a master). Says nothing about what the site looks like. */
  reseller: boolean;
  /** Which chrome to show. Optional only so an older cached brand still reads; use lookOf(). */
  look?: SiteLook;
  name: string;
  color: string;
  logoUrl: string;
  contactEmail: string;
  /** Shown on the Contact page. Optional so an older cached brand still reads. */
  contactPhone?: string;
  contactAddress?: string;
  legalName: string;
  tagline: string;
};

export const HOUSE_BRAND: SiteBrand = {
  reseller: false,
  look: "reimago",
  name: BRAND.name,
  color: BRAND.color,
  logoUrl: BRAND.logoUrl,
  contactEmail: "sales@reimago.ai",
  legalName: "REIMAGO, Inc.",
  tagline: "",
};

/** A reseller whose master can't be reached yet: plain and unbranded, never the house brand. */
export const NEUTRAL_RESELLER_BRAND: SiteBrand = {
  reseller: true,
  look: "plain",
  name: "Website Redesign",
  color: "#2563eb",
  logoUrl: "",
  contactEmail: "",
  legalName: "",
  tagline: "",
};

export const isSiteLook = (v: unknown): v is SiteLook => typeof v === "string" && (SITE_LOOKS as readonly string[]).includes(v);

/** The look a brand wears. A brand saved before looks existed: a tenant was plain, the master was Reimago. */
export function lookOf(brand: Pick<SiteBrand, "reseller" | "look">): SiteLook {
  return isSiteLook(brand.look) ? brand.look : brand.reseller ? "plain" : "reimago";
}

/** True when the chrome is the Reimago design (mark, story, phone, address, legal entity, "Try it on …"). */
export const isReimagoLook = (brand: Pick<SiteBrand, "reseller" | "look">): boolean => lookOf(brand) === "reimago";

/** True when the home page carries the reseller pitch around the working form. */
export const isPitchLook = (brand: Pick<SiteBrand, "reseller" | "look">): boolean => lookOf(brand) === "onesite";

const HEX = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// eslint-disable-next-line no-control-regex -- strip control characters from settings text
const clean = (v: string | undefined, max: number) => (v ?? "").replace(/[\u0000-\u001f<>]+/g, " ").trim().slice(0, max);

/** Defaults for the master when HOUSE_LOOK=onesite and nothing else is set. */
/** ONEsite's own details, as published in the footer of onesite.com. Each can be replaced by a HOUSE_* setting. */
export const ONESITE_DEFAULTS = {
  name: "ONEsite",
  color: "#1a5fe8",
  phone: "(405) 753-5300",
  address: "14000 Quail Springs Parkway, Suite 3600, Oklahoma City, OK 73134",
} as const;

/**
 * The master's own brand, from settings. Unset (or HOUSE_LOOK=reimago) returns HOUSE_BRAND untouched.
 *   HOUSE_LOOK           reimago (default) | onesite | plain
 *   HOUSE_NAME           shown in the header, title and footer
 *   HOUSE_COLOR          #rrggbb
 *   HOUSE_LOGO_URL       https:// image for the header (optional)
 *   HOUSE_CONTACT_EMAIL  Contact link, footer and "become a reseller" replies (optional)
 *   HOUSE_CONTACT_PHONE  phone number on the Contact page (ONEsite's own by default on the onesite look)
 *   HOUSE_CONTACT_ADDRESS  street address on the Contact page (same default)
 *   HOUSE_LEGAL_NAME     company name for the © line and legal pages (defaults to the name)
 *   HOUSE_TAGLINE        one sentence under the name in the footer (optional)
 * A bad value is ignored, never an error: a typo in a setting must not take the site down.
 */
export function houseBrandFromEnv(env: Record<string, string | undefined>): SiteBrand {
  const look = clean(env.HOUSE_LOOK, 20).toLowerCase();
  if (!isSiteLook(look) || look === "reimago") return HOUSE_BRAND;
  const name = clean(env.HOUSE_NAME, 80) || (look === "onesite" ? ONESITE_DEFAULTS.name : "Website Redesign");
  const color = clean(env.HOUSE_COLOR, 7);
  const logo = clean(env.HOUSE_LOGO_URL, 500);
  const contact = clean(env.HOUSE_CONTACT_EMAIL, 200);
  return {
    reseller: false,
    look,
    name,
    color: HEX.test(color) ? color.toLowerCase() : ONESITE_DEFAULTS.color,
    logoUrl: /^https:\/\/[^\s"'<>]+$/.test(logo) ? logo : "",
    contactEmail: EMAIL.test(contact) ? contact : "",
    contactPhone: clean(env.HOUSE_CONTACT_PHONE, 40) || (look === "onesite" ? ONESITE_DEFAULTS.phone : ""),
    contactAddress: clean(env.HOUSE_CONTACT_ADDRESS, 240) || (look === "onesite" ? ONESITE_DEFAULTS.address : ""),
    legalName: clean(env.HOUSE_LEGAL_NAME, 120) || name,
    tagline: clean(env.HOUSE_TAGLINE, 200),
  };
}

/** True when the site has anything to put on a Contact page. */
export function hasContact(brand: Pick<SiteBrand, "contactEmail" | "contactPhone" | "contactAddress">): boolean {
  return Boolean(brand.contactEmail || brand.contactPhone || brand.contactAddress);
}
