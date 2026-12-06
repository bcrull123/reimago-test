/**
 * Round 70 — what this install charges (pure: no network, no database).
 *
 * Bob (4 Dec 2026): a domain is sold at twice what the registrar charges us, hosting is $99 a year, and AI work
 * on a customer's site is charged at three times its estimated token cost against that $99 as a credit. All
 * three numbers are his to change in the control panel (Orders and prices).
 */
export type ShopPrices = {
  /** Selling price of a domain = the registrar's price times this. */
  domainMarkup: number;
  /** Hosting for one year, in dollars. Also the yearly AI credit. */
  hostingYear: number;
  /** AI work is charged at its estimated cost times this. */
  aiMarkup: number;
  /** r85: dollars of builder tokens a new login gets, once, when its email is confirmed. */
  freeTokens: number;
  /** r85: the deposit suggested when someone adds tokens, in dollars. */
  deposit: number;
};

export const DEFAULT_PRICES: ShopPrices = { domainMarkup: 2, hostingYear: 99, aiMarkup: 3, freeTokens: 10, deposit: 20 };

const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** Whatever is stored or typed, as three sane numbers. A domain is never sold below cost. */
export function cleanPrices(input: unknown, base: ShopPrices = DEFAULT_PRICES): ShopPrices {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const pick = (v: unknown, fallback: number, min: number, max: number) => {
    const n = num(v);
    return n === undefined ? fallback : Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
  };
  return {
    domainMarkup: pick(o.domainMarkup ?? o.domain_markup, base.domainMarkup, 1, 20),
    hostingYear: pick(o.hostingYear ?? o.hosting_year, base.hostingYear, 0, 10_000),
    aiMarkup: pick(o.aiMarkup ?? o.ai_markup, base.aiMarkup, 1, 50),
    freeTokens: pick(o.freeTokens ?? o.free_tokens, base.freeTokens, 0, 1000),
    deposit: pick(o.deposit, base.deposit, 1, 10_000),
  };
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** What the buyer pays for a name that costs us `cost`. */
export function sellPrice(cost: number, markup: number): number {
  if (!Number.isFinite(cost) || cost <= 0) return 0;
  return cents(cost * Math.max(1, markup));
}

/**
 * r94 (Bob, 5 Dec: "a domain only box they can check and a $99 hosting box… it should say includes $20 of gas for
 * website development"): `hosting` false = the name alone. With hosting, `gas` dollars of builder tokens come
 * inside the hosting price (not on top). Orders stored before r94 have neither field: they had hosting, no gas.
 */
export type OrderMoney = { domainCost: number; domainPrice: number; hostingPrice: number; total: number; hosting?: boolean; gas?: number };

export function orderMoney(domainCost: number, prices: ShopPrices, hosting = true): OrderMoney {
  const domainPrice = sellPrice(domainCost, prices.domainMarkup);
  const hostingPrice = hosting ? cents(prices.hostingYear) : 0;
  const gas = hosting ? cents(Math.min(prices.deposit, prices.hostingYear)) : 0;
  return { domainCost: cents(domainCost), domainPrice, hostingPrice, total: cents(domainPrice + hostingPrice), hosting, gas };
}

export const dollars = (n: number) => `$${(Number.isFinite(n) ? n : 0).toFixed(2)}`;

/** What AI work is charged to the customer's credit, from its estimated cost in thousandths of a dollar (see usage-meter). */
export function aiCharge(costMillis: number, markup: number): number {
  if (!Number.isFinite(costMillis) || costMillis <= 0) return 0;
  return Math.ceil(Math.round(costMillis * Math.max(1, markup) * 100) / 1000) / 100;
}

/**
 * Test payments. Until a card processor is connected the checkout accepts exactly one made-up card number and
 * nothing else. The browser never sends the number: it sends its SHA-256, and this compares it with the SHA-256
 * of the known test number, so a real card typed by mistake never reaches this server.
 */
export const TEST_CARD_DISPLAY = "1234 5678 4321 8765";
export const TEST_CARD_SHA256 = "5c394c82731ecefcc7c2b616277e47ec0e697f61154777de4cd3ff87086ccca6";
export const cardDigits = (typed: string) => String(typed ?? "").replace(/\D+/g, "");
export function testCardOk(digest: unknown): boolean {
  return typeof digest === "string" && digest.toLowerCase() === TEST_CARD_SHA256;
}

export type PaymentMode = "off" | "test";
export function paymentModeOf(value: string | undefined): PaymentMode {
  return String(value ?? "").trim().toLowerCase() === "test" ? "test" : "off";
}

/** A password for the customer's control panel is good enough to store. */
export function orderProblems(input: { domain: string; lookId: string; password: string; confirm: string; agree: boolean }): string[] {
  const out: string[] = [];
  if (!input.domain) out.push("Choose a domain name.");
  // No look = "Domain and Hosting, build later" (r71): the name gets a holding page until a site is built.
  if (input.lookId && !/^[a-f0-9]{16}$/.test(input.lookId)) out.push("We could not tell which site this is for. Open the link from your email again.");
  if (input.password.length < 10) out.push("Choose a password of at least 10 characters for your control panel.");
  else if (input.password !== input.confirm) out.push("The two passwords do not match.");
  if (!input.agree) out.push("Tick the box to agree to the terms.");
  return out;
}

/** The endings this install sells. Bob signed the registrar's contracts for these (4 Dec 2026). SHOP_ENDINGS changes the list. */
export const DEFAULT_ENDINGS = ["com", "net", "org", "me", "co", "io", "info", "biz"];
export function sellEndings(setting: string | undefined): string[] {
  const typed = String(setting ?? "").toLowerCase().split(/[\s,]+/).map((e) => e.replace(/^\./, "")).filter((e) => /^[a-z]{2,12}$/.test(e));
  return typed.length ? [...new Set(typed)] : DEFAULT_ENDINGS;
}
export function endingSold(domain: string, endings: string[]): boolean {
  const parts = domain.toLowerCase().split(".");
  return parts.length === 2 && endings.includes(parts[1]!);
}

/** r72: what the card boxes show as someone types: "1234 5678 4321 8765" and "MM/YY". Digits only, nothing stored. */
export function formatCard(typed: string): string {
  return cardDigits(typed).slice(0, 19).replace(/(\d{4})(?=\d)/g, "$1 ");
}
export function formatExpiry(typed: string): string {
  let d = cardDigits(typed).slice(0, 4);
  // "4" can only be April: show "04" so the slash lands in the right place.
  if (d.length === 1 && Number(d) > 1) d = `0${d}`;
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d.length === 2 && /\/$/.test(typed.trim()) ? `${d}/` : d;
}
/** What to say under the second password box while they type. Empty until there is something to compare. */
export function passwordMatch(password: string, confirm: string): "" | "match" | "differ" {
  if (!confirm) return "";
  return password === confirm ? "match" : "differ";
}

/**
 * r73 (Bob: "start with a 1+ and then space the number appropriately"): a US or Canadian phone number as it is
 * typed, "+1 405 555 0123". A leading 1 is the country code (no area code starts with 1). Other countries are
 * left as typed, since their numbers are grouped differently.
 */
export function formatPhone(typed: string, country = "US"): string {
  if (!["US", "CA", ""].includes(country.trim().toUpperCase())) return typed;
  let d = String(typed ?? "").replace(/\D+/g, "");
  if (!d) return "";
  if (d.startsWith("1")) d = d.slice(1);
  d = d.slice(0, 10);
  return ["+1", d.slice(0, 3), d.slice(3, 6), d.slice(6)].filter(Boolean).join(" ");
}
