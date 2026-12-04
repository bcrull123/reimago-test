/**
 * App-wide request middleware. One job (r37): a request that arrives through a thin storefront runs entirely
 * "as" that reseller's site (src/lib/reseller/storefront.server.ts). Every other request is untouched.
 */
import { createMiddleware, createStart } from "@tanstack/react-start";

const storefront = createMiddleware().server(async ({ next, request }) => {
  if (!request.headers.get("x-wl-site-key")) return next();
  const { storefrontFor } = await import("@/lib/reseller/storefront.server");
  const found = await storefrontFor(request);
  if (!found) return next();
  if ("response" in found) throw found.response;
  const { runAsSite } = await import("@/lib/reseller/context.server");
  return runAsSite(found.ctx, async () => next());
});

export const startInstance = createStart(() => ({ requestMiddleware: [storefront] }));
