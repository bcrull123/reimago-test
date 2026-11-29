/**
 * Round 16d — for a real business (reimagine), hero, accent, and cutout photos
 * must come from the site's own scrape unless the visitor asks for new art.
 * Never invent liquor / spirits bottles as generated or stock accents.
 */
import { isFoodSite, type GuardFacts } from "./copy-guard.ts";
import { FOOD_PHOTO, PLACE_PHOTO } from "./hero-pick.ts";
import type { Section, SiteFacts, StoredImage } from "./types.ts";

/** Bottles of liquor / spirits — not wine, and not a site's own drink-with-food photo. */
export const SPIRITS_BOTTLE =
  /\b(whiskey|whisky|bourbon|scotch|vodka|gin|tequila|mezcal|rum|brandy|cognac|liquor|liqueurs?|moonshine|spirits?)\b/i;

/** Wine or a drink served with food — allowed when it is the site's own photo. */
export const WINE_OR_TABLE_DRINK =
  /\b(wine|ros[eé]|prosecco|champagne|cava|lambrusco|pinot|chardonnay|merlot|sauvignon|vino|sommelier|wineglass|wine glass|wine bottles?)\b/i;

function labelOf(img: StoredImage): string {
  const raw = [img.alt, img.shows, img.sourceUrl, img.credit?.title, img.credit?.sourceUrl, img.name].filter(Boolean).join(" ");
  return `${raw} ${raw.replace(/[+_\-]+/g, " ")}`;
}

/** Stock-agency or third-party retail/product photography that happened to be on the website. */
export const STOCK_VENDOR =
  /AdobeStock[_-]?\d+|\b(?:shutterstock|istock(?:photo)?|getty(?:images)?|dreamstime|alamy|vecteezy|freepik|unsplash|pexels|depositphotos|stocksy)\b/i;

const RETAIL_OR_EDITORIAL =
  /\b(?:750\s?ml|thebarreltap|barrel\s*tap|wine-recommendations|best-italian-wine|prosecco-hills|veneto-region|product-bundle|cdn\.shopify)\b/i;

const LOOKBOOK = /\b(?:family[_-]?portfolio|lookbook|moodboard|wine[_-]?catalog)\b/i;

/** True when the filename/URL is a stock, vendor, or retail product shot — not the business's own photography. */
export function isStockOrVendorPhoto(text: string | undefined): boolean {
  if (!text) return false;
  const spaced = text.replace(/[+\-_]/g, " ");
  return STOCK_VENDOR.test(text) || STOCK_VENDOR.test(spaced) || RETAIL_OR_EDITORIAL.test(text) || RETAIL_OR_EDITORIAL.test(spaced) || LOOKBOOK.test(text) || LOOKBOOK.test(spaced);
}


/** Filename / last path segment, with punctuation turned into spaces. */
export function photoFilenameWords(url: string | undefined): string {
  if (!url) return "";
  const last = (url.split("?")[0].split("/").pop() ?? url);
  try {
    return decodeURIComponent(last).replace(/[+_\-]+/g, " ");
  } catch {
    return last.replace(/[+_\-]+/g, " ");
  }
}

const CAMERA_FILE = /\b(?:IMG[_ ]?\d+|DSC[_ ]?\d+|P\d{6,}|\d{10,}_[no])\b/i;

/** Event-listing promo art (a winery catalog or stock graphic on a "Wine Dinner" page), not a plated dish. */
export function isEventPromoArt(opts: { text?: string; url?: string }): boolean {
  const text = `${opts.text ?? ""} ${opts.url ?? ""}`;
  if (!/eventlist|wine dinner|bourbon dinner|eventbrite/i.test(text)) return false;
  const file = photoFilenameWords(opts.url);
  if (CAMERA_FILE.test(file) || CAMERA_FILE.test(opts.url ?? "")) return false;
  if (FOOD_PHOTO.test(file)) return false;
  return true;
}

/** Tall unlabeled portraits (staff headshots) should not lead a restaurant hero when food photos exist. */
export function isLikelyHeadshot(opts: { text?: string; width?: number; height?: number }): boolean {
  const text = opts.text ?? "";
  if (FOOD_PHOTO.test(text) || WINE_OR_TABLE_DRINK.test(text)) return false;
  if (/\b(?:headshot|portrait|staff photo|team photo|our (?:team|staff|chef|owner))\b/i.test(text)) return true;
  const w = opts.width ?? 0;
  const h = opts.height ?? 0;
  if (w >= 400 && h >= 400 && h / w >= 1.45) return true;
  return false;
}

/** A site-hosted photo that is actually usable as a hero or accent (not stock, vendor, or spirits). */
export function isUsableBusinessPhoto(img: StoredImage | undefined): boolean {
  if (!isSiteOwnPhoto(img) || !img) return false;
  const label = labelOf(img);
  if (isStockOrVendorPhoto(label) || isSpiritsImagery(label) || isEventPromoArt({ text: label, url: img.sourceUrl })) return false;
  return true;
}

export function isSpiritsImagery(text: string | undefined): boolean {
  if (!text) return false;
  // Wine is not spirits; "spirit of the kitchen" is not a bottle.
  if (WINE_OR_TABLE_DRINK.test(text) && !SPIRITS_BOTTLE.test(text)) return false;
  return SPIRITS_BOTTLE.test(text);
}

/** True when this stored image was scraped from the business's own site. */
export function isSiteOwnPhoto(img: StoredImage | undefined): boolean {
  if (!img) return false;
  if (img.source !== "photo") return false;
  if (img.temporary) return false;
  if (img.imagine || img.source === ("generated" as string)) return false;
  // Signature cutouts / kept art are the site's, but not a photographic accent.
  if (img.signature && img.cutout) return false;
  return img.credit?.provider === "your site" || Boolean(img.sourceUrl) || img.name.startsWith("photo-");
}

export type AccentFacts = Pick<SiteFacts, "industry" | "name" | "mode">;

function rankAccent(img: StoredImage, facts: AccentFacts): number {
  const label = labelOf(img);
  if (isSpiritsImagery(label)) return -100;
  let n = 0;
  if (isFoodSite(facts as GuardFacts) && FOOD_PHOTO.test(label)) n += 8;
  if (WINE_OR_TABLE_DRINK.test(label)) n += 6;
  if (PLACE_PHOTO.test(label)) n += 2;
  if ((img.width ?? 0) >= 800) n += 1;
  return n;
}

/**
 * Pick a secondary / accent image for a layered hero (Sunlit Cut bleed tile, collage).
 * Only the site's own photos; restaurants prefer food, then wine/drink-with-food.
 * Never a generated or stock image, and never a spirits-bottle picture.
 */
export function pickSiteAccent(
  images: Record<string, StoredImage>,
  used: Iterable<string>,
  facts: AccentFacts,
): string | undefined {
  const skip = new Set([...used].filter(Boolean));
  const usedUrls = new Set(
    [...skip].map((n) => images[n]?.sourceUrl || images[n]?.credit?.sourceUrl).filter((u): u is string => Boolean(u)),
  );
  const cands = Object.entries(images).filter(([name, img]) => {
    if (skip.has(name) || name === "feature" || name === "logo" || name.startsWith("service-")) return false;
    if (!isUsableBusinessPhoto(img)) return false;
    if (img.sourceUrl && usedUrls.has(img.sourceUrl)) return false;
    return true;
  });
  const notHead = cands.filter(([, img]) => !isLikelyHeadshot({ text: labelOf(img), width: img.width, height: img.height }));
  const pool = notHead.length ? notHead : cands;
  pool.sort((a, b) => rankAccent(b[1], facts) - rankAccent(a[1], facts) || a[0].localeCompare(b[0], undefined, { numeric: true }));
  return pool[0]?.[0];
}

const LAYERED = new Set(["bleed", "collage"]);

/** Put a site-photo accent on a layered hero, or drop the tile if none exists. */
export function applySiteAccent(section: Section, images: Record<string, StoredImage>, facts: AccentFacts): Section {
  if (!LAYERED.has(section.variant ?? "")) return section;
  const used = [section.image, "hero"].filter((n): n is string => Boolean(n));
  const accent = pickSiteAccent(images, used, facts);
  if (!accent) {
    const items = (section.items ?? []).filter((it) => !it.image);
    return { ...section, items: items.length ? items : undefined };
  }
  const rest = (section.items ?? []).slice(1);
  return { ...section, items: [{ title: "", text: "", image: accent }, ...rest] };
}

/**
 * For a reimagine, replace generated / web / spirits images in the hero (and its
 * accent tile) with the site's own photos. Visitor-requested new art is left alone
 * when `allowGeneratedHero` is true; accents stay site-only either way.
 */
export function enforceSiteHeroImages(
  sections: Section[],
  images: Record<string, StoredImage>,
  facts: AccentFacts,
  opts: { allowGeneratedHero?: boolean } = {},
): Section[] {
  if (!sections.length) return sections;
  return sections.map((section, i) => {
    if (i !== 0 || !section.type.startsWith("hero-")) return section;
    let next = section;
    if (!opts.allowGeneratedHero && next.image) {
      const img = images[next.image];
      if (img && !isSiteOwnPhoto(img)) {
        const swap = pickSiteAccent(images, [], facts);
        next = { ...next, image: swap };
      }
    }
    if (LAYERED.has(next.variant ?? "")) next = applySiteAccent(next, images, facts);
    else if (next.items?.some((it) => it.image && !isSiteOwnPhoto(images[it.image!]))) {
      next = applySiteAccent({ ...next, variant: next.variant ?? "bleed" }, images, facts);
    }
    return next;
  });
}

/** Block spirits-bottle requests in an image prompt unless the owner named that drink. */
export function withoutInventedSpirits(prompt: string, ownerAskedForSpirits: boolean): string {
  if (ownerAskedForSpirits) return prompt;
  const ban =
    "Do not depict liquor, whiskey, whisky, bourbon, scotch, vodka, gin, tequila, rum, or other spirits bottles, and do not add a bottle as a prop or cutout. Wine already photographed on the business's own site is fine only when using those photos.";
  return /do not depict liquor/i.test(prompt) ? prompt : `${prompt} ${ban}`;
}

export function ownerAskedForSpirits(text: string | undefined): boolean {
  return isSpiritsImagery(text);
}
