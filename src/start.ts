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

/**
 * r89 — gas. A server call that carries a gas pass (the design builder started from inside the portal) is paid
 * for by that login: the estimated cost of the AI calls made while answering it, times the install's markup,
 * comes off the balance. No pass, no change: the free front page works exactly as before.
 */
const gas = createMiddleware().server(async ({ next, request }) => {
  const pass = request.headers.get("x-rmg-gas");
  if (!pass) return next();
  const tokens = await import("@/lib/portal/tokens.server");
  const who = tokens.checkGasPass(pass);
  if (!who) throw new Response(JSON.stringify({ error: "Your session in the design builder has ended. Close it and open it again." }), { status: 401, headers: { "content-type": "application/json" } });
  const { canSpend, tokenName } = await import("@/lib/portal/tokens");
  if (!canSpend(await tokens.balanceOf(who.accountId))) {
    throw new Response(JSON.stringify({ error: `You have used all your ${tokenName()}. Fill up to keep going.`, tokens_needed: true }), { status: 402, headers: { "content-type": "application/json" } });
  }
  const { metered } = await import("@/lib/cost-meter.server");
  const { result, millis } = await metered(async () => next());
  if (millis > 0) await tokens.chargeUse(who.accountId, millis, (request.headers.get("x-rmg-gas-for") ?? "").replace(/[^\w .:-]/g, "").slice(0, 80) || "Design builder", who.run).catch(() => 0);
  return result;
});

export const startInstance = createStart(() => ({ requestMiddleware: [storefront, gas] }));
