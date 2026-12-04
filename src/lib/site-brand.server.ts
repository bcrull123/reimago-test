import { houseBrandFromEnv, NEUTRAL_RESELLER_BRAND, type SiteBrand } from "./site-brand.ts";
import type { PublicBrand } from "./reseller/sites.ts";

let cache: { at: number; ttl: number; brand: SiteBrand } | null = null;

/** The master's brand from its settings (Reimago when unset); the site record's brand (cached 5 min) on a tenant. */
export async function siteBrand(): Promise<SiteBrand> {
  const { isReseller } = await import("./reseller/config.server.ts");
  if (!isReseller()) {
    // A request that came through a thin storefront wears that site's brand (r37); the engine's own otherwise.
    const { currentSite } = await import("./reseller/context.server.ts");
    const b = currentSite()?.storefront?.brand;
    if (b) return { reseller: true, look: b.look === "reimago" ? "reimago" : "plain", name: b.name, color: b.color, logoUrl: b.logoUrl, contactEmail: b.contactEmail, contactPhone: b.contactPhone ?? "", contactAddress: b.contactAddress ?? "", legalName: b.legalName, tagline: b.tagline, ...(b.theme === "bold" ? { theme: "bold" as const } : {}) };
    return houseBrandFromEnv(typeof process !== "undefined" ? process.env : {});
  }
  if (cache && Date.now() - cache.at < cache.ttl) return cache.brand;
  const { masterGet } = await import("./reseller/relay.server.ts");
  const res = await masterGet<{ ok?: boolean; brand?: PublicBrand }>("/api/site/v1/brand", 5000);
  if (res?.ok && res.brand) {
    const b = res.brand;
    const brand: SiteBrand = { reseller: true, look: b.look === "reimago" ? "reimago" : "plain", name: b.name, color: b.color, logoUrl: b.logoUrl, contactEmail: b.contactEmail, contactPhone: b.contactPhone ?? "", contactAddress: b.contactAddress ?? "", legalName: b.legalName, tagline: b.tagline, ...(b.theme === "bold" ? { theme: "bold" as const } : {}) };
    cache = { at: Date.now(), ttl: 5 * 60_000, brand };
    return brand;
  }
  // Master unreachable or key refused: keep the last good brand, else a neutral one; retry soon.
  const brand = cache?.brand ?? NEUTRAL_RESELLER_BRAND;
  cache = { at: Date.now(), ttl: 30_000, brand };
  return brand;
}
