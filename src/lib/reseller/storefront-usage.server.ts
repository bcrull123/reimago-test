/**
 * r37 — counting and capping the steps a thin storefront's visitors run on the engine.
 * Returns undefined to let the step run, or the friendly refusal the step should hand back.
 */
import { currentSite } from "./context.server.ts";
import { STARTS_REDESIGN, usageKinds, type RelayedName } from "./relayed-names.ts";
import { capState } from "./sites.ts";

export const STOREFRONT_CALLS_PER_HOUR = 3000;
export const STOREFRONT_REDESIGNS_PER_HOUR = 60;

export async function meterStorefrontStep(name: RelayedName): Promise<{ value: unknown } | undefined> {
  const site = currentSite();
  if (!site?.storefront) return undefined;
  const { rateLimited } = await import("../reimagine.server.ts");
  if (rateLimited(`site-calls:${site.siteId}`, STOREFRONT_CALLS_PER_HOUR, false)) {
    console.warn(`[storefront] ${site.slug} ${name}: site rate limit`);
    return { value: { ok: false, error: "This site is very busy right now. Please try again shortly." } };
  }
  const { bumpUsage, monthUsage } = await import("./sites.server.ts");
  if (STARTS_REDESIGN.has(name)) {
    const used = await monthUsage(site.siteId, "redesigns").catch(() => 0);
    const cap = capState({ soft_cap: site.storefront.softCap, hard_cap: site.storefront.hardCap }, used);
    if (cap === "hard") {
      console.warn(`[storefront] ${site.slug} ${name}: monthly hard cap reached (${used}/${site.storefront.hardCap})`);
      return { value: { ok: false, error: "This site has reached its redesign limit for this month. Please contact us." } };
    }
    if (cap === "soft") console.warn(`[storefront] ${site.slug}: over the monthly soft cap (${used + 1}/${site.storefront.softCap}); still allowed`);
    if (rateLimited(`site-redesigns:${site.siteId}`, STOREFRONT_REDESIGNS_PER_HOUR, false)) {
      return { value: { ok: false, error: "Too many redesigns on this site in the last hour. Try again shortly." } };
    }
  }
  void bumpUsage(site.siteId, usageKinds(name));
  return undefined;
}
