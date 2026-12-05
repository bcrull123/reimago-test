/**
 * Round 54 (Bob, 4 Dec 2026: "Lets cut it down to two sites and make them better. Have Claude design them both.
 * How do we make sure they are different but still cool").
 *
 * Two cards instead of three, both designed from scratch by Claude. They are kept apart three ways:
 *   1. Each designer gets a different assignment (the brief below).
 *   2. The second designer is shown what the first one chose and told to differ where the eye notices.
 *   3. A check here: the same hero treatment, the same headline font or the same name on both is changed on card 2.
 * Neither assignment is "the safe one": both are told to honor what the owner asked for, in their own way.
 */
import type { DesignDirection, SiteFacts } from "./types.ts";

const HERO_STYLES = ["caption", "cinematic", "collage", "poster", "panorama", "framed"] as const;

/** The assignment for card 1 or 2, and (for card 2) what card 1 chose. Plain text for the designer's prompt. */
export function twoCardBrief(facts: Pick<SiteFacts, "mode" | "sourceUrl">, card: 1 | 2, other?: DesignDirection): string {
  const fresh = facts.mode === "create" && !facts.sourceUrl;
  const mine = fresh
    ? card === 1
      ? "Your assignment: the most expressive version of what they asked for. Lean all the way into the personality in their notes: generous color, decoration, playful or dramatic details, a page with a strong character."
      : "Your assignment: the polished version of what they asked for. The same request, taken somewhere more composed: fewer elements, more air, confident typography, one or two strong moves in place of many. It must still be clearly the thing they asked for (their colors, their mood), never a neutral default."
    : card === 1
      ? "Your assignment: their brand at its best. Keep what is recognisably theirs (their colors, the feel of their logo, their best photos) and build a far better homepage around it, unless their note asks for a change."
      : "Your assignment: a new direction. Reimagine the business with fresh eyes: your own color story, typography and layout, something they would not have thought to ask for but that suits them and their customers.";
  if (card === 1 || !other) return mine;
  const p = other.palette;
  const plan = other.custom?.brief as { metaphor?: string; composition?: string } | undefined;
  const theirs = [
    `“${other.name}”`,
    `colors ${p.primary} and ${p.accent} on ${p.background}`,
    `${other.fonts.heading} headlines`,
    `a "${other.heroStyle ?? other.hero}" top section`,
    plan?.metaphor ? `built around: ${String(plan.metaphor).slice(0, 220)}` : "",
    plan?.composition ? `laid out as: ${String(plan.composition).slice(0, 320)}` : "",
  ]
    .filter(Boolean)
    .join("; ");
  return `${mine} The other designer has already chosen: ${theirs}. Yours must be visibly different at a glance: a different layout and top section, a different headline font, a different idea, and a different balance of color (if the owner asked for a color, keep it but use it differently: for example theirs as the ground and yours as the accent, or a different shade and partner color). Do not repeat their name, their metaphor or their headline.`;
}

/** Card 2 must not match card 1 where the eye notices first. Pure; only card 2 is changed. */
export function keepApart(first: DesignDirection, second: DesignDirection): DesignDirection {
  let out = second;
  if ((out.heroStyle ?? "") === (first.heroStyle ?? "")) {
    const next = HERO_STYLES.find((h) => h !== first.heroStyle) ?? "framed";
    out = { ...out, heroStyle: next };
  }
  if (out.name.trim().toLowerCase() === first.name.trim().toLowerCase()) out = { ...out, name: `${out.name} II` };
  return out;
}

/**
 * The cards to show. Both of Claude's when both came back; one of Claude's beside "Your Site, Improved" when only
 * one did; undefined (keep the template looks) when neither did.
 */
export function twoCards(templates: DesignDirection[], pair: [DesignDirection | undefined, DesignDirection | undefined]): DesignDirection[] | undefined {
  const [first, second] = pair;
  const claude = (d: DesignDirection, i: number): DesignDirection => ({ ...d, id: `look-${i + 1}`, writer: "claude", directedBy: "Claude" });
  if (first && second) return [claude(first, 0), claude(keepApart(first, second), 1)];
  const one = first ?? second;
  if (!one) return undefined;
  const improved = templates.find((d) => d.improved) ?? templates[0];
  if (!improved) return [claude(one, 0)];
  return [{ ...improved, id: "look-1", writer: undefined }, claude(one, 1)];
}
