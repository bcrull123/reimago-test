/**
 * r37 — MASTER side of the thin storefront.
 *
 * A thin storefront is a tiny app on the reseller's own domain that forwards every request to this engine with
 * its site key in `x-wl-site-key` (storefront/ in this repo). The engine then does everything: it renders the
 * pages wearing that site's brand, runs every step with its own keys, and records the usage against the site.
 * Nothing about the product lives on the storefront, so it never needs updating.
 *
 * `storefrontFor` is called once per request (src/start.ts). No header → undefined → the engine's own site.
 * A wrong, paused or revoked key → a plain refusal. The control panel, setup and the server-to-server API are
 * never reachable through a storefront. The customer portal is, scoped to that storefront's own customers.
 */
import type { SiteContext } from "./context.server.ts";
import { publicBrand } from "./sites.ts";

export const STOREFRONT_KEY_HEADER = "x-wl-site-key";

const text = (body: string, status: number) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });

// eslint-disable-next-line no-control-regex -- strip control characters from untrusted text
const clip = (v: string | null, max: number) => (v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max);

/** A reseller's own https origin, or "" (then links fall back to the engine's address). */
export function cleanStorefrontBase(raw: string | null): string {
  const value = (raw ?? "").trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return "";
    if (/(^|\.)vercel\.(app|com)$/i.test(url.hostname)) return "";
    return `${url.protocol}//${url.host}`;
  } catch {
    return "";
  }
}

/** Paths a storefront visitor can never reach: the engine's control panel, setup and its server-to-server APIs. */
export function blockedForStorefront(pathname: string, adminPath: string | undefined): boolean {
  const first = pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
  if (!first) return false;
  // The customer portal IS served through a storefront since r41: every customer belongs to one owner
  // (src/lib/portal/owner.server.ts), and a storefront request only ever sees its own.
  if (first === "setup" || first === "api") return true;
  const admin = (adminPath ?? "").replace(/^\/+|\/+$/g, "").toLowerCase();
  return Boolean(admin) && first === admin;
}

let adminPathCache: { at: number; path: string } | undefined;
/** The control panel's secret path (from settings or the database), remembered for a minute. */
async function adminPath(): Promise<string> {
  if (adminPathCache && Date.now() - adminPathCache.at < 60_000) return adminPathCache.path;
  let path = "";
  try {
    path = (await (await import("../admin-auth.server.ts")).getAdminConfig())?.path ?? "";
  } catch {
    path = "";
  }
  adminPathCache = { at: Date.now(), path };
  return path;
}

export async function storefrontFor(request: Request): Promise<{ ctx: SiteContext } | { response: Response } | undefined> {
  const key = request.headers.get(STOREFRONT_KEY_HEADER);
  if (!key) return undefined;
  const { siteForKey } = await import("./sites.server.ts");
  let site: Awaited<ReturnType<typeof siteForKey>> = null;
  try {
    site = await siteForKey(key);
  } catch (error) {
    console.error(`[storefront] site lookup failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
    return { response: text("This site is not available right now. Please try again in a minute.", 503) };
  }
  if (!site || site.status === "revoked") {
    console.warn("[storefront] refused: unknown or revoked site key");
    return { response: text("This site is not connected.", 401) };
  }
  if (site.status === "paused") return { response: text(`${site.name} is paused right now.`, 403) };
  const url = new URL(request.url);
  if (blockedForStorefront(url.pathname, await adminPath())) return { response: text("Not found.", 404) };
  const h = request.headers;
  const country = clip(h.get("x-wl-visitor-country"), 4);
  return {
    ctx: {
      siteId: site.id,
      slug: site.slug,
      name: site.name,
      publicBase: cleanStorefrontBase(h.get("x-wl-public-base")),
      visitorIp: clip(h.get("x-wl-visitor-ip"), 80) || "anonymous",
      userAgent: clip(h.get("x-wl-visitor-ua") ?? h.get("user-agent"), 300),
      country: /^[A-Za-z]{2}$/.test(country) ? country : "",
      storefront: { brand: publicBrand(site), softCap: site.soft_cap, hardCap: site.hard_cap },
    },
  };
}
