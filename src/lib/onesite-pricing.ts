/**
 * Prices shown on the ONEsite home page (look "onesite"). ONE place to change them.
 *
 * STATUS: PROPOSED, NOT FINAL. Billing is not built yet, so nothing here is charged by the app.
 *
 *  - WHITE_LABEL is Claude's recommendation from a market check on 2026-12-03 (sources in HANDOFF-neutral-master.md):
 *    Duda White Label $149/mo yearly with 4 sites then $17/site; Brizy $159/mo with 10 sites then $8/site;
 *    10Web Agency Core $80/mo yearly for 20 sites; Simvoly white label from $59/mo. Those are priced for agencies.
 *    ONEsite's resellers are people starting out, so the entry plan costs nothing until a customer site is live,
 *    and the per-site price sits inside the market's $8 to $17 range. Bob must confirm before this is advertised.
 *  - HOSTING and DOMAINS are WebHero's published retail prices, read from webhero.com on 2026-12-03.
 *    Confirm with WebHero before launch: they own the price list, and the domain page does not say "per year".
 */
export const PRICING_AS_OF = "December 2026";

export type WhiteLabelPlan = { name: string; price: string; per: string; perSite: string; blurb: string; points: string[]; featured?: boolean };

export const WHITE_LABEL: WhiteLabelPlan[] = [
  {
    name: "Starter",
    price: "$0",
    per: "to start",
    perSite: "$15 a month for each live customer site",
    blurb: "Open your storefront and pay nothing until a customer's site goes live.",
    points: ["Your own storefront on a ONEsite address", "Your name, color and logo", "10 design runs a month", "Customer portal for change requests", "Hosting included for each live site"],
  },
  {
    name: "Pro",
    price: "$49",
    per: "a month",
    perSite: "$10 a month for each live customer site",
    blurb: "For resellers with a few customers who want their own domain and more room.",
    points: ["Everything in Starter", "Your storefront on your own domain", "100 design runs a month", "Lower price for each live site", "Our name removed everywhere"],
    featured: true,
  },
];

/** What a reseller might charge. A guide for the page, not a promise of income. */
export const RESELLER_GUIDE = "You set your own prices. Many web designers charge a setup fee plus a monthly fee for hosting and updates.";

export type HostingPlan = { name: string; price: string; per: string; points: string[]; featured?: boolean };

export const HOSTING: HostingPlan[] = [
  { name: "One site", price: "$99.50", per: "a year", points: ["1 website", "1 email account", "10,000 page views"] },
  { name: "Ten sites", price: "$299.50", per: "a year", points: ["10 websites", "25 email accounts", "Unlimited page views"], featured: true },
  { name: "One hundred sites", price: "$499.50", per: "a year", points: ["100 websites", "500 email accounts", "Unlimited page views"] },
];

export type DomainPrice = { tld: string; price: string };

export const DOMAINS: DomainPrice[] = [
  { tld: ".com", price: "$34.95" },
  { tld: ".net", price: "$34.95" },
  { tld: ".org", price: "$34.95" },
  { tld: ".us", price: "$34.95" },
  { tld: ".me", price: "$39.95" },
  { tld: ".biz", price: "$44.95" },
  { tld: ".info", price: "$49.95" },
  { tld: ".tv", price: "$69.95" },
];

/** Footer links carried over from the footer of onesite.com (read 2026-12-03). */
export const FOOTER_LINKS = {
  navigate: [
    { label: "How it works", href: "/#how-it-works" },
    { label: "White label", href: "/#white-label" },
    { label: "Pricing", href: "/#pricing" },
    { label: "About", href: "https://onesite.com/overview" },
    { label: "Contact", href: "https://www.onesite.com/contact-us" },
  ],
  resources: [
    { label: "Customer sign in", href: "/portal" },
    { label: "Control Panel", href: "https://admin.onesite.com/" },
    { label: "Developers", href: "https://developer.onesite.com/" },
  ],
  social: [
    { label: "Twitter", href: "https://www.twitter.com/onesite" },
    { label: "Facebook", href: "https://www.facebook.com/onesitecom" },
    { label: "LinkedIn", href: "https://www.linkedin.com/company/onesite/" },
  ],
  legal: [
    { label: "Terms of Service", href: "/terms" },
    { label: "Privacy Policy", href: "/privacy" },
    { label: "ICANN Accredited", href: "https://www.webhero.com/" },
    { label: "Safe Harbor", href: "https://www.onesite.com/legal/safe-harbor" },
  ],
} as const;
