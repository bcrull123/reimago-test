/**
 * Round 21 — mailing list shapes (pure). Marketing consent is optional and
 * off by default. Service email about the visitor's own preview/site is separate
 * and always allowed. The app never sends marketing email in this round.
 */
export const CONSENT_VERSION = "v1";

/** Exact checkbox label shown on the form (stored with the lead). */
export function consentLabel(brandName: string, reseller: boolean): string {
  const who = reseller && brandName.trim() ? brandName.trim() : "Reimago";
  return `Email me tips and offers from ${who}. Unsubscribe anytime.`;
}

export type ConsentStatus = "yes" | "no" | "unknown" | "unsubscribed";

export type MailingListRow = {
  email: string;
  first_seen: string;
  last_seen: string;
  lead_count: number;
  form_types: string[];
  site_tags: string[];
  consent: ConsentStatus;
  consent_at: string;
  consent_text: string;
  consent_version: string;
  verified: boolean;
  verified_at: string;
  unsubscribed_at: string;
};

export type MailingListFilters = {
  q?: string;
  consent?: "yes" | "no" | "unknown" | "unsubscribed" | "";
  verified?: boolean | "";
};

export const MAILING_CSV_COLUMNS = [
  "email",
  "first_seen_chicago",
  "last_seen_chicago",
  "lead_count",
  "form_types",
  "site_tags",
  "consent",
  "consent_at_chicago",
  "consent_version",
  "verified",
  "unsubscribed_at_chicago",
] as const;

export function cleanMailingFilters(raw: Record<string, unknown>): { q: string; consent: string; verified: "" | "yes" | "no" } {
  const get = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string).trim() : "");
  const consent = get("consent");
  const verified = get("verified");
  return {
    q: get("q").slice(0, 100).toLowerCase(),
    consent: ["yes", "no", "unknown", "unsubscribed"].includes(consent) ? consent : "",
    verified: verified === "yes" || verified === "1" || verified === "true" ? "yes" : verified === "no" || verified === "0" ? "no" : "",
  };
}
