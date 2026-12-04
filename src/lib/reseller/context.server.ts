/**
 * Round 18 — on the MASTER, the reseller site a relayed step is running for. Set only by the authenticated
 * /api/site/v1/fn/<name> endpoint (master-api.server.ts) around one server step, so the existing code can ask
 * "whose visitor is this?" without new parameters: rate limits key on the visitor's IP (sent by the reseller),
 * customer links use the reseller's own domain, and leads / emails are tagged with the site.
 * Outside a relayed call there is no site and nothing changes.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type SiteContext = {
  siteId: string;
  slug: string;
  name: string;
  /** The reseller's public origin (e.g. https://www.sitesucker.com) for links in results and email; "" = master's own. */
  publicBase: string;
  visitorIp: string;
  userAgent: string;
  country: string;
  /**
   * Set when the WHOLE request came through a thin storefront (r37): the master renders the pages too, wearing
   * this site's brand. Unset for a single relayed step from a full-code reseller deployment.
   */
  storefront?: { brand: import("./sites.ts").PublicBrand; softCap: number; hardCap: number };
};

const store = new AsyncLocalStorage<SiteContext>();

export function currentSite(): SiteContext | undefined {
  return store.getStore();
}

export function runAsSite<T>(ctx: SiteContext, fn: () => Promise<T>): Promise<T> {
  return store.run(ctx, fn);
}
