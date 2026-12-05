/**
 * Round 85 — what one piece of work cost in AI calls. Work wrapped in `metered` collects the estimated cost of
 * every AI call made inside it (the usage meter reports each one here), so a customer's builder change can be
 * charged to their balance. Server only: Node's AsyncLocalStorage must never reach the browser bundle.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const store = new AsyncLocalStorage<{ millis: number; calls: number }>();

/** Called by the usage meter for every priced AI call. Thousandths of a dollar. */
export function addCost(millis: number): void {
  const s = store.getStore();
  if (!s || !Number.isFinite(millis) || millis <= 0) return;
  s.millis += millis;
  s.calls += 1;
}

export async function metered<T>(work: () => Promise<T>): Promise<{ result: T; millis: number; calls: number }> {
  const tally = { millis: 0, calls: 0 };
  const result = await store.run(tally, work);
  return { result, millis: Math.round(tally.millis), calls: tally.calls };
}
