/**
 * Round 94 — the step after the free design (pure parts).
 *
 * Bob (5 Dec 2026): "the first design is still free but we will ask them to put in a hosting charge and deposit of
 * say $20 for Bob Builder Tokens." Later the same day, for the order form: "$99 hosting… includes $20 of gas for
 * website development". So: a site built for free sits on a free address; to keep it, its owner starts hosting (a
 * year, Bob's hosting price) and that price includes the deposit, which goes into their gas tank. A name bought
 * with hosting already paid; a name bought alone ("domain only") is asked the same way.
 */
/** `deposit` dollars of gas come inside the hosting price (Bob: "$99 hosting… includes $20 of gas"), not on top. */
export type PlanOffer = { hosting: number; deposit: number; total: number };

const cents = (n: number) => Math.round(n * 100) / 100;

export function planOffer(prices: { hostingYear: number; deposit: number }): PlanOffer {
  const hosting = cents(Math.max(0, prices.hostingYear));
  return { hosting, deposit: cents(Math.max(0, Math.min(prices.deposit, hosting))), total: hosting };
}

/** Is this a site on our own hosting, at a free address under the install's own domain? */
export function onFreeAddress(site: { host: string; live_domain: string; made_site_id: string }, ownHost: string, base: string): boolean {
  return Boolean(base) && site.host === ownHost && Boolean(site.made_site_id) && site.live_domain.endsWith(`.${base}`);
}

/** A year from the later of today and the day the current plan ends, so paying early never loses days. */
export function nextPaidUntil(now: Date, current?: Date): Date {
  const from = current && current.getTime() > now.getTime() ? current : now;
  const out = new Date(from.getTime());
  out.setUTCFullYear(out.getUTCFullYear() + 1);
  return out;
}

export function planLabel(untilIso: string): string {
  const d = new Date(untilIso);
  if (!untilIso || Number.isNaN(d.getTime())) return "";
  return `Hosting paid until ${d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Chicago" })}`;
}

/* ───────── taking a site off the list (r94) ───────── */

export type RemoveKind = "outside" | "free" | "own-name" | "name-only";

export function removeKind(site: { host: string; live_domain: string; made_site_id: string }, ownHost: string, base: string): RemoveKind {
  if (site.host !== ownHost) return "outside";
  if (onFreeAddress(site, ownHost, base)) return "free";
  return site.made_site_id ? "own-name" : "name-only";
}

/** What the owner is told before they confirm. Plain, and true for each kind of site. */
export function removeWarning(kind: RemoveKind, domain: string): string {
  const name = domain || "this site";
  if (kind === "outside") return `${name} comes off your list here. Nothing on its own server is touched: the site stays exactly as it is. The server login you saved here is erased.`;
  if (kind === "free") return `${name} goes offline and comes off your list. We keep a copy of its files in case you change your mind.`;
  return `${name} goes offline and comes off your list. The name itself stays registered to you. We keep a copy of the site's files in case you change your mind.`;
}
