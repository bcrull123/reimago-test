/**
 * Round 85 — builder tokens (pure parts).
 *
 * Bob (5 Dec 2026): "give them a few tokens and have them deposit money like Claude and all AI does it… Let's
 * give them $10… Don't call them Claude tokens." A login has a balance in dollars. Confirming the email gives a
 * free amount once; every builder change takes its estimated AI cost times the install's markup; a deposit adds
 * to it. The name is the install's own (`HOUSE_TOKEN_NAME`), so each storefront can call it what it likes, and
 * it never names the AI behind it.
 *
 * Amounts are kept in thousandths of a dollar ("millis"), whole numbers, so nothing drifts.
 */
export type LedgerKind = "welcome" | "deposit" | "use" | "adjust";

export function tokenName(env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {}): string {
  const name = String(env.HOUSE_TOKEN_NAME ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  return name && !/claude|anthropic|grok|openai|gpt/i.test(name) ? name : "Builder Tokens";
}

export const dollarsToMillis = (dollars: number) => Math.round(dollars * 1000);

/** "$9.42", "$0.07", "-$1.20". Always two places: a balance is money. */
export function money(millis: number): string {
  const cents = Math.round(millis / 10);
  return `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

/** What a piece of AI work costs the customer: its estimated cost times the markup, at least one cent when anything was used. */
export function chargeFor(costMillis: number, markup: number): number {
  if (!Number.isFinite(costMillis) || costMillis <= 0) return 0;
  return Math.max(10, Math.ceil((costMillis * Math.max(1, markup)) / 10) * 10);
}

/** May a change start? Any balance above zero lets one more change through (it can dip slightly below). */
export function canSpend(balanceMillis: number): boolean {
  return balanceMillis > 0;
}

export const DEPOSIT_CHOICES = [20, 50, 100] as const;
export function cleanDeposit(input: unknown): number | undefined {
  const n = typeof input === "number" ? input : Number(String(input ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n)) return undefined;
  const whole = Math.round(n * 100) / 100;
  return whole >= 5 && whole <= 500 ? whole : undefined;
}

export function outOfTokens(name: string, verified: boolean): string {
  return verified ? `You have used all your ${name}. Add more to keep building.` : `Confirm your email to get your free ${name} and start building.`;
}

/** r85: how full the tank is, 0 to 1, against what it held after the last fill-up. */
export function tankLevel(balanceMillis: number, fullMillis: number): number {
  if (!(fullMillis > 0) || !(balanceMillis > 0)) return 0;
  return Math.min(1, balanceMillis / fullMillis);
}

/** r85 auto fill-up: "when it drops below $5, add $20". Amounts in dollars; undefined when it makes no sense. */
export type AutoFill = { on: boolean; below: number; add: number };
export const DEFAULT_AUTOFILL: AutoFill = { on: false, below: 5, add: 20 };
export function cleanAutoFill(input: unknown, base: AutoFill = DEFAULT_AUTOFILL): AutoFill {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const below = Number(o.below);
  const add = cleanDeposit(o.add);
  return { on: o.on === true || o.on === "true", below: Number.isFinite(below) && below >= 1 && below <= 100 ? Math.round(below * 100) / 100 : base.below, add: add ?? base.add };
}
export function shouldAutoFill(auto: AutoFill, balanceMillis: number): boolean {
  return auto.on && balanceMillis < dollarsToMillis(auto.below);
}

/**
 * r89 — the gas pass. Bob (5 Dec 2026): "See other designs should work inside the portal and use gas at this
 * point." The design builder runs through the same server calls as the free front page; a signed-in login that
 * starts it from the portal gets a short-lived pass, sends it with each of those calls, and the cost of the AI
 * work done for the call comes off that login's balance. The pass is `account.expiry.nonce.signature`; it names
 * no secret and is useless without the server's key.
 */
export const GAS_HEADER = "x-rmg-gas";
export const GAS_PASS_MS = 3 * 60 * 60_000;
export function gasPayload(accountId: string, expiresAt: number, nonce: string): string {
  return `${accountId}.${Math.floor(expiresAt)}.${nonce}`;
}
export function readGasPass(pass: string): { accountId: string; expiresAt: number; nonce: string; signature: string; payload: string } | undefined {
  const m = /^([a-z0-9_-]{6,64})\.(\d{10,16})\.([a-f0-9]{8,32})\.([a-f0-9]{64})$/i.exec(String(pass ?? "").trim());
  if (!m) return undefined;
  return { accountId: m[1]!, expiresAt: Number(m[2]), nonce: m[3]!, signature: m[4]!.toLowerCase(), payload: `${m[1]}.${m[2]}.${m[3]}` };
}
