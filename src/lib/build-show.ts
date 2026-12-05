/** Round 48: which of a site's photos and words may drift across the build screen (see components/build-show.tsx). */
import type { SiteFacts } from "./preview/types.ts";

const MAX_PHOTOS = 14;
const MAX_WORDS = 16;

/** Photo addresses worth showing: https, not an obvious logo, icon, sprite or tracking pixel, no repeats. */
export function showPhotos(facts: Pick<SiteFacts, "images" | "logo"> | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of facts?.images ?? []) {
    const url = String(raw ?? "").trim();
    // https from their site, or a path on this site (photos they uploaded for a new site). Never http or data:.
    if (!/^(https:\/\/|\/(?!\/))/i.test(url) || url.length > 600) continue;
    if (url === facts?.logo) continue;
    if (/\.svg(\?|$)|logo|icon|favicon|sprite|pixel|badge|avatar|banner|header|placeholder|blank|spacer|map(s|-|_|\.|$)|staticmap/i.test(url)) continue;
    const key = url.split("?")[0]!;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
    if (out.length >= MAX_PHOTOS) break;
  }
  return out;
}

/** Short words from the site to drift along the bottom: its services, then its page titles. */
export function showWords(facts: Pick<SiteFacts, "services" | "pages" | "name"> | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: unknown) => {
    // r52: a menu line loses its price ("Coyote Chicken Sandwich 16"); page furniture is not a word about them.
    const whole = String(raw ?? "").replace(/\s+/g, " ").split(/\s[|–—-]\s/)[0]!.trim();
    if (whole.toLowerCase() === (facts?.name ?? "").toLowerCase()) return;
    const text = whole.replace(/\s*\$?\d+([.,]\d{1,2})?\s*$/, "").trim();
    if (text.length < 3 || text.length > 34) return;
    if (/captcha|cookie|privacy|terms|log ?in|sign ?in|sign ?up|cart|checkout|skip to|404|not found/i.test(text)) return;
    const key = text.toLowerCase();
    if (seen.has(key) || key === (facts?.name ?? "").toLowerCase()) return;
    seen.add(key);
    out.push(text);
  };
  for (const s of facts?.services ?? []) add(s);
  for (const p of facts?.pages ?? []) add(p.title);
  return out.slice(0, MAX_WORDS);
}
