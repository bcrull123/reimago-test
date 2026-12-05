/**
 * r37 — what each site's visitors cost us in outside services.
 *
 * Every AI call records its token counts (as the provider reports them) and an estimated cost; images, site
 * reads and photo searches are counted. The numbers go to the same monthly per-site table as the build counts
 * (reseller_usage), under the reseller's site when the request came from one, else under HOUSE_SITE_ID (the
 * engine's own storefront). Recording never blocks or fails a build.
 *
 * Prices are list prices per million tokens, in dollars, for an estimate only: the providers' invoices are the
 * truth. Override or add models with AI_PRICES, e.g. {"grok-4.5":[2,6],"claude-haiku-5-5":[0.1,0.5]}.
 */
import { addCost } from "./cost-meter.server.ts";

export const HOUSE_SITE_ID = "house";

/** [input, output] dollars per million tokens. Longest matching prefix wins. */
const LIST_PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  "grok-4.5": [2, 6],
};

export function priceFor(model: string, overrides: string | undefined = typeof process !== "undefined" ? process.env.AI_PRICES : undefined): [number, number] | undefined {
  let table = LIST_PRICES;
  if (overrides) {
    try {
      const extra = JSON.parse(overrides) as Record<string, unknown>;
      const clean: Record<string, [number, number]> = {};
      for (const [k, v] of Object.entries(extra)) if (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && n >= 0 && n < 1000)) clean[k.toLowerCase()] = [v[0] as number, v[1] as number];
      table = { ...LIST_PRICES, ...clean };
    } catch {
      // A bad override is ignored: the built-in list applies.
    }
  }
  const m = model.toLowerCase();
  const hit = Object.keys(table).filter((k) => m.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  return hit ? table[hit] : undefined;
}

/** Estimated cost in thousandths of a dollar (so the table can stay whole numbers). */
export function costMillis(model: string, tokensIn: number, tokensOut: number): number | undefined {
  const price = priceFor(model);
  if (!price) return undefined;
  return Math.round(((tokensIn * price[0] + tokensOut * price[1]) / 1_000_000) * 1000);
}

async function siteId(): Promise<string> {
  try {
    return (await import("./reseller/context.server.ts")).currentSite()?.siteId ?? HOUSE_SITE_ID;
  } catch {
    return HOUSE_SITE_ID;
  }
}

async function add(amounts: Record<string, number>): Promise<void> {
  // Unit tests run pieces of the app without its database: nothing to record there.
  if (typeof process !== "undefined" && process.env.NODE_TEST_CONTEXT) return;
  try {
    // A full-code reseller deployment has no usage table of its own: the engine counts for it.
    if ((await import("./reseller/config.server.ts")).isReseller()) return;
    const id = await siteId();
    await (await import("./reseller/sites.server.ts")).addUsage(id, amounts);
  } catch {
    // Never let bookkeeping break a build.
  }
}

/** One finished AI text call. `provider` is "xai", "openai" or "claude". */
export function recordAiCall(provider: string, model: string, tokensIn: number | undefined, tokensOut: number | undefined): void {
  const i = Number.isFinite(tokensIn) ? Math.max(0, Math.round(tokensIn!)) : 0;
  const o = Number.isFinite(tokensOut) ? Math.max(0, Math.round(tokensOut!)) : 0;
  const cost = costMillis(model, i, o);
  // r85: the piece of work this call belongs to (a customer's builder change) keeps its own running total.
  if (cost) addCost(cost);
  const p = provider === "claude" ? "claude" : provider === "openai" ? "openai" : "xai";
  void add({ ai_calls: 1, [`${p}_tokens_in`]: i, [`${p}_tokens_out`]: o, ...(cost === undefined ? { ai_unpriced_calls: 1 } : { [`${p}_cost_millis`]: cost, ai_cost_millis: cost }) });
}

/** A counted event with no token price here: "images", "site_reads", "photo_searches". */
export function recordEvent(kind: "images" | "site_reads" | "photo_searches", count = 1): void {
  void add({ [kind]: count });
}
