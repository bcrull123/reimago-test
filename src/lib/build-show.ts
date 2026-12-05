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
export function showWords(facts: (Pick<SiteFacts, "services" | "pages" | "name"> & Partial<Pick<SiteFacts, "mode" | "tagline" | "notes" | "address">>) | null | undefined): string[] {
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
  // r53: a brand-new site has no pages to read, so its ideas come from what the visitor just typed:
  // the name, the place, and the short phrases in "what the business does" and the style notes.
  if (facts?.mode === "create") {
    if (facts.name && facts.name !== "New site") {
      seen.delete(facts.name.toLowerCase());
      out.unshift(facts.name.slice(0, 34));
      seen.add(facts.name.toLowerCase());
    }
    add(facts.address?.replace(/\b[a-z]/g, (c) => c.toUpperCase()));
    for (const phrase of ideaPhrases(`${facts.tagline ?? ""}. ${facts.notes ?? ""}`)) add(phrase);
  }
  return out.slice(0, MAX_WORDS);
}

const FILLER = /\b(?:and|or|but|with|that|who|which|for|to|of|in|on|at|by|from|as|will|would|can|should|are|is|be|we|i|you|they|it|our|my|your|their|a|an|the|this|these|some|all|also|very|really|primarily|mostly|mainly|best|like|likes|offer|offers|build|builds|make|makes|have|has|want|wants|need|needs|attract|attracts|type|kind|stuff|things?|style|site|website)\b/gi;

/** Short phrases worth showing from free text: what is left between the filler words ("study guides", "nursing students"). */
export function ideaPhrases(text: string): string[] {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .replace(FILLER, "|")
    .split(/[|.,;:!?()"\n]+/)
    .map((part) => part.trim().replace(/^[-–—\s]+|[-–—\s]+$/g, ""))
    .filter((part) => part.length >= 4 && part.split(" ").length <= 4)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1));
}
