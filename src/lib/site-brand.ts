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
  /** r61: the browser-tab picture, when the install has its own (bob.me: cartoon Bob on yellow). */
  iconUrl?: string;
  /** r61: the picture shown when the site's address is shared (a full https address, 1200 x 630). */
  shareImageUrl?: string;
  /** r62: an install's own words on the home page (bob.me speaks as Bob). Anything unset keeps the stock wording. */
  copy?: { headline?: string; says?: string; steps?: string[]; pitch?: string };
  /**
   * r44: "bold" turns the page itself into the brand color with black type and white cards (bob.me: yellow
   * page, black and white on top). Unset = the usual dark home with the color as an accent.
   */
  theme?: "bold";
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
/** ONEsite's own details, as given by Bob on 2026-12-03. Each can be replaced by a HOUSE_* setting. */
export const ONESITE_DEFAULTS = {
  name: "ONEsite",
  color: "#1a5fe8",
  phone: "405-753-5300",
  address: "7725 West Reno Ave, Oklahoma City, OK 73127",
} as const;

/**
 * The master's own brand, from settings. Unset (or HOUSE_LOOK=reimago) returns HOUSE_BRAND untouched.
 *   HOUSE_LOOK           reimago (default) | onesite | plain
 *   HOUSE_NAME           shown in the header, title and footer
 *   HOUSE_COLOR          #rrggbb
 *   HOUSE_LOGO_URL       image for the header: https://… or a file of this site such as /bob-badge.svg (optional)
 *   HOUSE_HEADLINE       the home page's headline, in the install's own words (optional)
 *   HOUSE_SAYS           one line under it, shown with the tab picture as a small icon ("Bob says: …") (optional)
 *   HOUSE_STEPS          the three step names, separated by | (optional; all three or none)
 *   HOUSE_PITCH          r74: the line in the middle of the header that links to /business, and after a | the
 *                        smaller line under it ("Be your own Bob. Get a business like this.|You are in business
 *                        in 5 minutes."). It replaces the two header links, which move to the footer (optional)
 *   HOUSE_SHARE_IMAGE_URL  full https:// address of the picture shown when the site is shared (1200 x 630; optional)
 *   HOUSE_ICON_URL       image for the browser tab, same rule (optional; else a square with the name's first letter)
 *   HOUSE_CONTACT_EMAIL  Contact link, footer and "become a reseller" replies (optional)
 *   HOUSE_CONTACT_PHONE  phone number on the Contact page (ONEsite's own by default on the onesite look)
 *   HOUSE_CONTACT_ADDRESS  street address on the Contact page (same default)
 *   HOUSE_LEGAL_NAME     company name for the © line and legal pages (defaults to the name)
 *   HOUSE_TAGLINE        one sentence under the name in the footer (optional)
 *   HOUSE_THEME          bold = the page is the brand color, with black type and white cards (optional)
 * A bad value is ignored, never an error: a typo in a setting must not take the site down.
 */
/** An https:// address, or a file of this site itself ("/bob-badge.svg"). Never http, data: or "//host". */
const OWN_OR_HTTPS = /^(https:\/\/[^\s"'<>]+|\/(?!\/)[a-z0-9._/-]{1,200})$/i;

export function houseBrandFromEnv(env: Record<string, string | undefined>): SiteBrand {
  const look = clean(env.HOUSE_LOOK, 20).toLowerCase();
  if (!isSiteLook(look) || look === "reimago") return HOUSE_BRAND;
  const name = clean(env.HOUSE_NAME, 80) || (look === "onesite" ? ONESITE_DEFAULTS.name : "Website Redesign");
  const color = clean(env.HOUSE_COLOR, 7);
  const logo = clean(env.HOUSE_LOGO_URL, 500);
  const icon = clean(env.HOUSE_ICON_URL, 500);
  const share = clean(env.HOUSE_SHARE_IMAGE_URL, 500);
  const headline = clean(env.HOUSE_HEADLINE, 120);
  const says = clean(env.HOUSE_SAYS, 160);
  const steps = clean(env.HOUSE_STEPS, 200).split("|").map((t) => t.trim()).filter(Boolean).slice(0, 3);
  const pitch = clean(env.HOUSE_PITCH, 160);
  const copy = headline || says || pitch || steps.length === 3 ? { ...(headline ? { headline } : {}), ...(says ? { says } : {}), ...(pitch ? { pitch } : {}), ...(steps.length === 3 ? { steps } : {}) } : undefined;
  const contact = clean(env.HOUSE_CONTACT_EMAIL, 200);
  return {
    reseller: false,
    look,
    name,
    color: HEX.test(color) ? color.toLowerCase() : ONESITE_DEFAULTS.color,
    logoUrl: OWN_OR_HTTPS.test(logo) ? logo : "",
    ...(OWN_OR_HTTPS.test(icon) ? { iconUrl: icon } : {}),
    ...(/^https:\/\/[^\s"'<>]+$/.test(share) ? { shareImageUrl: share } : {}),
    ...(copy ? { copy } : {}),
    contactEmail: EMAIL.test(contact) ? contact : "",
    contactPhone: clean(env.HOUSE_CONTACT_PHONE, 40) || (look === "onesite" ? ONESITE_DEFAULTS.phone : ""),
    contactAddress: clean(env.HOUSE_CONTACT_ADDRESS, 240) || (look === "onesite" ? ONESITE_DEFAULTS.address : ""),
    legalName: clean(env.HOUSE_LEGAL_NAME, 120) || name,
    tagline: clean(env.HOUSE_TAGLINE, 200),
    ...(clean(env.HOUSE_THEME, 20).toLowerCase() === "bold" ? { theme: "bold" as const } : {}),
  };
}

/** True when the site has anything to put on a Contact page. */
export function hasContact(brand: Pick<SiteBrand, "contactEmail" | "contactPhone" | "contactAddress">): boolean {
  return Boolean(brand.contactEmail || brand.contactPhone || brand.contactAddress);
}

/** Black or white, whichever reads better on this color. */
export function inkOn(color: string): "#111111" | "#ffffff" {
  if (!HEX.test(color)) return "#ffffff";
  const n = parseInt(color.slice(1), 16);
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return lum > 0.4 ? "#111111" : "#ffffff";
}

/**
 * Round 43: the browser-tab icon for a site with no icon of its own: a rounded square in the brand color with
 * the first letter of the name. Every install and every storefront gets a different-looking tab from its two
 * settings alone (Bob runs several side by side and must tell them apart). Returned as a data: address, so
 * there is no file to upload and nothing to serve.
 */
export function brandTabIcon(brand: Pick<SiteBrand, "name" | "color">): string {
  const color = HEX.test(brand.color) ? brand.color.toLowerCase() : NEUTRAL_RESELLER_BRAND.color;
  const letter = (brand.name.match(/[a-z0-9]/i)?.[0] ?? "w").toUpperCase();
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${color}"/>` +
    `<text x="32" y="45" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="700" fill="${inkOn(color)}">${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The color a browser may tint its tab strip or address bar with: white for the Reimago design, else the brand's. */
export function brandThemeColor(brand: Pick<SiteBrand, "reseller" | "look" | "color">): string {
  return isReimagoLook(brand) || !HEX.test(brand.color) ? "#ffffff" : brand.color.toLowerCase();
}
