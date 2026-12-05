/**
 * Round 58 (Bob, 4 Dec 2026: "put their finished website on the same server as bob.me"; the goal is three levels:
 * a customer's site, a reseller's storefront, and a whole hosting business someone can spin up).
 *
 * An install hosts its customers' finished sites itself. A site that is "put live" is written out as plain files
 * (the same export the portal sends to outside hosting) into one folder per domain, and the web server in front
 * (Caddy) serves that folder on the customer's domain with its own HTTPS certificate. The engine is only asked
 * one thing by the web server: "is this domain one of ours?" (`/hosting/ask`).
 *
 * This file is the part with no I/O, so it can be tested.
 */

/** "https://WWW.Example.com/page" -> "example.com". Empty string when it is not a plain domain name. */
export function cleanDomain(input: unknown): string {
  const raw = String(input ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "")
    .replace(/^www\./, "");
  if (raw.length < 4 || raw.length > 253) return "";
  // Labels of letters, digits and inner hyphens, at least two of them, the last one letters only.
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(raw)) return "";
  return raw;
}

/** The domain a web request's Host header stands for ("www." is the same site). */
export function hostToDomain(host: unknown): string {
  return cleanDomain(host);
}

/** A path inside a site's folder is safe to write: relative, no "..", only the characters the export uses. */
export function safeFilePath(path: string): boolean {
  return /^[a-z0-9][a-z0-9._/-]{0,180}$/i.test(path) && !path.includes("..") && !path.includes("//") && !path.endsWith("/");
}

/** The DNS records a customer's domain needs to reach this install. */
export function dnsRecordsFor(domain: string, serverIp: string): { type: "A"; name: string; value: string }[] {
  if (!cleanDomain(domain) || !/^\d{1,3}(\.\d{1,3}){3}$/.test(serverIp)) return [];
  return [
    { type: "A", name: "@", value: serverIp },
    { type: "A", name: "www", value: serverIp },
  ];
}
