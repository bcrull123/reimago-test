/**
 * Round 68 (Bob, 4 Dec 2026: "let's start on the domain registration") — registering a customer's domain at
 * Openprovider, in the buyer's own name (his decision), with its DNS pointed at this install's server.
 * This file has no I/O: it turns what the buyer typed into the three request bodies and says what is missing.
 *
 * Shapes are from Openprovider's API guide (openprovider.help, "API integrations": 6 Customers, 13 Domains,
 * 1 Zones): POST /customers -> data.handle; POST /domains with the handle as owner, admin and tech contact and
 * ns_group "dns-openprovider"; POST /dns/zones with the A records.
 */
import { splitForOpenprovider } from "./split.ts";

export type Buyer = { firstName: string; lastName: string; company?: string; street: string; city: string; state: string; zip: string; country: string; phone: string; email: string };

const t = (v: unknown, max = 120) => String(v ?? "").replace(/[\u0000-\u001f<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function cleanBuyer(raw: Record<string, unknown> | null | undefined): Buyer {
  const r = raw ?? {};
  return { firstName: t(r.firstName, 60), lastName: t(r.lastName, 60), company: t(r.company, 100) || undefined, street: t(r.street, 120), city: t(r.city, 80), state: t(r.state, 60), zip: t(r.zip, 20), country: (t(r.country, 2) || "US").toUpperCase(), phone: t(r.phone, 30), email: t(r.email, 200).toLowerCase() };
}

/** "123 N Main St Apt 4" -> number "123", street "N Main St Apt 4". Undefined when there is no house number. */
export function splitStreet(line: string): { number: string; street: string } | undefined {
  const m = /^\s*(\d+[a-z]?(?:[-/]\d+)?)\s+(.{2,})$/i.exec(line) ?? /^(.{2,}?)[,\s]+(\d+[a-z]?)\s*$/i.exec(line);
  if (!m) return undefined;
  const lead = /^\d/.test(m[1]!);
  return { number: (lead ? m[1]! : m[2]!).trim(), street: (lead ? m[2]! : m[1]!).trim() };
}

/** A phone number in the three parts the registrar wants. US and Canada numbers may leave the +1 off. */
export function splitPhone(phone: string, country = "US"): { country_code: string; area_code: string; subscriber_number: string } | undefined {
  const plus = phone.trim().startsWith("+");
  const digits = phone.replace(/\D+/g, "");
  if (["US", "CA"].includes(country.toUpperCase())) {
    const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
    if (ten.length !== 10) return undefined;
    return { country_code: "+1", area_code: ten.slice(0, 3), subscriber_number: ten.slice(3) };
  }
  // Elsewhere the number must start with "+" and its country code; the split after it is a best guess.
  if (!plus || digits.length < 8 || digits.length > 15) return undefined;
  const cc = digits.slice(0, digits.length > 11 ? 3 : 2);
  const rest = digits.slice(cc.length);
  return { country_code: `+${cc}`, area_code: rest.slice(0, 3), subscriber_number: rest.slice(3) };
}

/** What the buyer still has to fix, in plain words. Empty = ready to register. */
export function buyerProblems(b: Buyer): string[] {
  const out: string[] = [];
  if (!b.firstName || !b.lastName) out.push("First and last name are needed.");
  if (!splitStreet(b.street)) out.push("The street address needs a house number and a street name.");
  if (!b.city) out.push("The city is needed.");
  if (b.country === "US" && !/^[A-Za-z]{2}$/.test(b.state)) out.push("The state is needed as two letters, like OK.");
  if (!b.zip) out.push("The ZIP or postal code is needed.");
  if (!/^[A-Z]{2}$/.test(b.country)) out.push("The country is needed as two letters, like US.");
  if (!splitPhone(b.phone, b.country)) out.push(b.country === "US" || b.country === "CA" ? "The phone number needs ten digits." : "The phone number must start with + and the country code.");
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(b.email)) out.push("A working email address is needed.");
  return out;
}

export function customerBody(b: Buyer): Record<string, unknown> {
  const street = splitStreet(b.street)!;
  return {
    name: { first_name: b.firstName, last_name: b.lastName, initials: `${b.firstName[0] ?? ""}${b.lastName[0] ?? ""}`.toUpperCase() },
    ...(b.company ? { company_name: b.company } : {}),
    address: { street: street.street, number: street.number, zipcode: b.zip, city: b.city, state: b.state.toUpperCase(), country: b.country },
    phone: splitPhone(b.phone, b.country)!,
    email: b.email,
  };
}

export function domainBody(domain: string, handle: string, opts: { privacy: boolean; years?: number }): Record<string, unknown> | undefined {
  const parts = splitForOpenprovider(domain);
  if (!parts || !/^[A-Z]{2}\d{6}-[A-Z]{2}$/i.test(handle)) return undefined;
  return {
    domain: { name: parts.name, extension: parts.extension },
    period: Math.min(10, Math.max(1, Math.floor(opts.years ?? 1))),
    owner_handle: handle,
    admin_handle: handle,
    tech_handle: handle,
    billing_handle: handle,
    // Openprovider's own name servers, so we can set the records ourselves.
    ns_group: "dns-openprovider",
    autorenew: "default",
    is_private_whois_enabled: opts.privacy,
  };
}

/** The zone that points the name (and www) at this install's server. */
export function zoneBody(domain: string, serverIp: string): Record<string, unknown> | undefined {
  const parts = splitForOpenprovider(domain);
  if (!parts || !/^\d{1,3}(\.\d{1,3}){3}$/.test(serverIp)) return undefined;
  return {
    domain: { name: parts.name, extension: parts.extension },
    type: "master",
    records: [
      { type: "A", name: "", value: serverIp, ttl: 900 },
      { type: "A", name: "www", value: serverIp, ttl: 900 },
    ],
  };
}

/** A price as the buyer reads it. */
export function priceLabel(price: number | undefined, currency: string | undefined): string {
  if (typeof price !== "number" || !Number.isFinite(price)) return "price not known";
  return `${currency === "EUR" ? "€" : currency === "USD" || !currency ? "$" : `${currency} `}${price.toFixed(2)}`;
}

/** The registrar's reason as a person can read it: its message without the help link, plus the registry's own text. */
export function reasonText(desc: unknown, data: unknown): string {
  const main = String(typeof desc === "string" ? desc : "").replace(/\s*For more information please check\s+\S+/i, "").trim();
  const extra = typeof data === "string" ? data.trim() : "";
  const text = [main, extra].filter(Boolean).join(" ").replace(/\s+/g, " ").slice(0, 300);
  return text || "no reason given";
}

/** True when a refusal is about the privacy service alone, so the same name can be tried without it. */
export function privacyRefused(code: unknown, text: string): boolean {
  if (code === 19010) return true;
  return /\bwpp\b|whois privacy|private whois|could not get openprovider customer/i.test(text);
}

/** "Example.COM" as the zone's name ("example.com"), or "" when it is not a domain we can split. */
export function cleanZoneName(domain: string): string {
  const parts = splitForOpenprovider(domain);
  return parts ? `${parts.name}.${parts.extension}` : "";
}

/**
 * What to change on an existing zone so the name and its www point at `serverIp`: other A records on those two
 * names are removed, missing ones added. Undefined when the zone already says exactly that.
 */
export function zoneChange(zone: string, records: { name?: unknown; type?: unknown; value?: unknown; ttl?: unknown }[], serverIp: string): Record<string, unknown> | undefined {
  const mine = records.filter((r) => String(r.type).toUpperCase() === "A" && [zone, `www.${zone}`].includes(String(r.name).toLowerCase()));
  const short = (full: string) => (full.toLowerCase() === zone ? "" : "www");
  const remove = mine.filter((r) => String(r.value) !== serverIp).map((r) => ({ type: "A", name: short(String(r.name)), value: String(r.value), ttl: Number(r.ttl) || 900 }));
  const add = ["", "www"].filter((n) => !mine.some((r) => short(String(r.name)) === n && String(r.value) === serverIp)).map((name) => ({ type: "A", name, value: serverIp, ttl: 900 }));
  if (!add.length && !remove.length) return undefined;
  return { name: zone, records: { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) } };
}
