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

/** Names never handed out as a customer's subdomain (they are, or could become, the install's own). */
const RESERVED = new Set(["www", "mail", "email", "send", "rsend", "smtp", "imap", "pop", "mx", "ns", "ns1", "ns2", "dns", "ftp", "sftp", "ssh", "api", "app", "admin", "cp", "panel", "portal", "login", "account", "accounts", "billing", "pay", "checkout", "cart", "shop", "store", "support", "help", "status", "blog", "docs", "dev", "test", "staging", "demo", "static", "assets", "cdn", "img", "media", "files", "setup", "hosting", "made", "engine", "root", "bob", "resend", "autodiscover", "autoconfig", "webmail", "cpanel", "whm"]);

/**
 * r60: the free address a chosen site gets on the install's own domain: "Girly Girl Nurses Training" ->
 * "girly-girl-nurses-training", "cafe501.com" -> "cafe501". Empty when nothing usable is left.
 */
export function subdomainLabel(name: unknown): string {
  const raw = String(name ?? "")
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "")
    // A web address keeps its name without the ending: cafe501.com -> cafe501.
    .replace(/\.(com|net|org|biz|info|co|io|us|me|shop|store|site|online|app|dev|ai)(\.[a-z]{2})?$/, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  if (raw.length < 3 || RESERVED.has(raw)) return "";
  return raw;
}

/** The first free name: the label itself, then label-2, label-3 … (`taken` holds full domains already in use by another site). */
export function freeSubdomain(label: string, base: string, taken: (domain: string) => boolean): string {
  const root = cleanDomain(base);
  if (!label || !root) return "";
  for (let n = 1; n <= 50; n += 1) {
    const candidate = `${n === 1 ? label : `${label}-${n}`}.${root}`;
    if (cleanDomain(candidate) && !taken(candidate)) return candidate;
  }
  return "";
}

/**
 * r71 — the holding page a name shows when it was bought with hosting but no site yet ("Domain and Hosting,
 * build later"). One plain file, no scripts, nothing loaded from elsewhere.
 */
export function holdingPage(domain: string, host: { name: string; url: string }): string {
  const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const d = esc(domain);
  const link = /^https:\/\/[a-z0-9.-]+\/?$/i.test(host.url) ? `<a href="${esc(host.url)}">${esc(host.name)}</a>` : esc(host.name);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${d}</title>
<style>
html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;background:#f6f5f1;color:#141414;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;text-align:center;padding:24px;box-sizing:border-box}
h1{font-size:clamp(28px,6vw,56px);margin:0 0 12px;letter-spacing:-0.02em;overflow-wrap:anywhere}
p{font-size:18px;line-height:1.5;margin:0 0 8px;color:#444}
small{display:block;margin-top:28px;font-size:14px;color:#777}
a{color:inherit}
</style>
</head>
<body>
<main>
<h1>${d}</h1>
<p>A new website is on its way.</p>
<small>Domain and hosting by ${link}</small>
</main>
</body>
</html>
`;
}

/**
 * r73: what a portal site's "host" says when the site lives on this install's own server (no SFTP login). The
 * portal then writes changes straight into the site's folder.
 */
export const OWN_HOST = "this-server";
