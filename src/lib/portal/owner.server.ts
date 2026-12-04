/**
 * r41 — who a portal customer belongs to.
 *
 * Every portal customer and login belongs to one owner: a reseller's site id, or HOUSE for the engine's own
 * storefront. A request that arrives through a reseller's storefront only ever sees that reseller's customers;
 * the same email address can be a customer of two resellers without the two meeting.
 */
export const HOUSE = "house";

/** The owner for the request being served: the storefront's site id, else HOUSE. */
export async function portalOwner(): Promise<string> {
  try {
    const { currentSite } = await import("../reseller/context.server.ts");
    const site = currentSite();
    return site?.storefront ? site.siteId : HOUSE;
  } catch {
    return HOUSE;
  }
}

/** The address visitors use for this request (a reseller's own domain through a storefront), or "" to use the request's. */
export async function storefrontOrigin(): Promise<string> {
  try {
    const { currentSite } = await import("../reseller/context.server.ts");
    const site = currentSite();
    return site?.storefront ? site.publicBase : "";
  } catch {
    return "";
  }
}

/** The reseller's name for messages sent on its behalf, or "" on the engine's own site. */
export async function storefrontName(): Promise<string> {
  try {
    const { currentSite } = await import("../reseller/context.server.ts");
    const site = currentSite();
    return site?.storefront ? site.name : "";
  } catch {
    return "";
  }
}
