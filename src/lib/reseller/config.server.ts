/**
 * Round 18 — keyless reseller (white-label clone) mode.
 *
 * A reseller deployment sets ONLY two server settings:
 *   REIMAGO_MASTER_URL  the master app's address, e.g. https://reimago-test.grok.me (not secret)
 *   REIMAGO_SITE_KEY    the per-site code the master's admin → Sites page shows once (secret)
 * With both set, every server step (read/scrape, AI looks, refine, photo search, domain checks, lead save, email
 * webhook) is sent to the master over an authenticated server-to-server call, and the master's keys do the work.
 * With either unset the app runs standalone exactly as before (the master itself never sets them).
 * Values are never logged; only presence and the master's host name.
 */
const env = (key: string): string | undefined => {
  const v = typeof process !== "undefined" ? process.env[key]?.trim() : undefined;
  return v || undefined;
};

export type ResellerConfig = { masterUrl: string; masterHost: string; siteKey: string };

export function parseMasterUrl(raw: string | undefined): { origin: string; host: string } | undefined {
  const text = (raw ?? "").trim();
  if (!text) return undefined;
  try {
    const url = new URL(text.includes("://") ? text : `https://${text}`);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return undefined;
    if (url.username || url.password) return undefined;
    return { origin: `${url.protocol}//${url.host}`, host: url.host };
  } catch {
    return undefined;
  }
}

export function resellerConfig(): ResellerConfig | undefined {
  const master = parseMasterUrl(env("REIMAGO_MASTER_URL"));
  const siteKey = env("REIMAGO_SITE_KEY");
  if (!master || !siteKey) return undefined;
  return { masterUrl: master.origin, masterHost: master.host, siteKey };
}

export const isReseller = (): boolean => Boolean(resellerConfig());

/** Names-only fragment for the [env] log line. */
export function resellerPresence(): string {
  const url = env("REIMAGO_MASTER_URL");
  const key = env("REIMAGO_SITE_KEY");
  if (!url && !key) return "RESELLER_MODE=false";
  const master = parseMasterUrl(url);
  if (master && key) return `RESELLER_MODE=true master=${master.host}`;
  return `RESELLER_MODE=false (REIMAGO_MASTER_URL=${url ? (master ? "true" : "invalid") : "false"} REIMAGO_SITE_KEY=${key ? "true" : "false"})`;
}
