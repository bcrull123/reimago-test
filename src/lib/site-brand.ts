/**
 * Round 18 — the brand the app chrome shows. On the master (and any standalone install) it is the house brand from
 * brand.ts, exactly as before. On a keyless reseller site it comes from that site's record on the master
 * (admin → Sites) and carries no master branding at all.
 */
import { BRAND } from "./brand.ts";

export type SiteBrand = {
  /** true on a reseller site: hide the house story, phone, address, legal entity and "Try it on …". */
  reseller: boolean;
  name: string;
  color: string;
  logoUrl: string;
  contactEmail: string;
  legalName: string;
  tagline: string;
};

export const HOUSE_BRAND: SiteBrand = {
  reseller: false,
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
  name: "Website Redesign",
  color: "#2563eb",
  logoUrl: "",
  contactEmail: "",
  legalName: "",
  tagline: "",
};
