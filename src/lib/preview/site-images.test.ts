import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Section, StoredImage } from "./types.ts";
import {
  applySiteAccent,
  enforceSiteHeroImages,
  isSiteOwnPhoto,
  isEventPromoArt,
  isLikelyHeadshot,
  isSpiritsImagery,
  isStockOrVendorPhoto,
  isUsableBusinessPhoto,
  ownerAskedForSpirits,
  pickSiteAccent,
  withoutInventedSpirits,
} from "./site-images.ts";

const cafe = { industry: "restaurant", name: "Cafe 501", mode: "reimagine" as const };

function img(name: string, partial: Partial<StoredImage> = {}): StoredImage {
  return { name, type: "image/jpeg", source: "photo", alt: name, sourceUrl: `https://www.cafe501.com/${name}.jpg`, ...partial };
}

describe("site accent photos (r16d)", () => {
  it("treats whiskey/bourbon labels as spirits, but not wine or a plated dish", () => {
    assert.equal(isSpiritsImagery("a bourbon bottle on a dark bar"), true);
    assert.equal(isSpiritsImagery("whiskey / whisky cutout"), true);
    assert.equal(isSpiritsImagery("rosé bottles and glasses on a patio table with plates"), false);
    assert.equal(isSpiritsImagery("overhead plated-dishes spread"), false);
    assert.equal(isSpiritsImagery("pan-seared salmon"), false);
    assert.equal(ownerAskedForSpirits("use a whiskey bottle"), true);
    assert.equal(ownerAskedForSpirits("Keep the black brand, show the food, and make a clear menu button."), false);
  });


  it("rejects Adobe Stock, retail whiskey product shots, and tall unlabeled headshots", () => {
    assert.equal(isStockOrVendorPhoto("https://images.squarespace-cdn.com/AdobeStock_273166984.jpg"), true);
    assert.equal(isStockOrVendorPhoto("horse-soldier-bourbon-whiskey-bundle-750ml-the-barrel-tap-www-thebarreltap-com.jpg"), true);
    assert.equal(isStockOrVendorPhoto("249510-1600x1030-best-italian-wine-recommendations.jpg"), true);
    assert.equal(isStockOrVendorPhoto("Prosecco-Hills-Veneto-Region-850x450-1.jpg"), true);
    assert.equal(isEventPromoArt({ text: "Northern Italian Wine Dinner eventlist", url: "https://x.com/Prosecco-Hills-Veneto-Region-850x450-1.jpg" }), true);
    assert.equal(isEventPromoArt({ text: "Sean Minor Wine Dinner eventlist", url: "https://x.com/IMG_3609.jpg" }), false);
    assert.equal(isStockOrVendorPhoto("https://www.cafe501.com/Pan_Seared_Salmon_2500x2500.jpg"), false);
    assert.equal(isSpiritsImagery("horse-soldier-bourbon-whiskey-bundle-750ml"), true);
    assert.equal(isLikelyHeadshot({ text: "DSC08719.jpg", width: 2500, height: 3750 }), true);
    assert.equal(isLikelyHeadshot({ text: "Pan_Seared_Salmon_2500x2500.jpg", width: 2500, height: 2500 }), false);
    const stock = img("feature", { source: "photo", alt: "AdobeStock_273166984", sourceUrl: "https://images.squarespace-cdn.com/AdobeStock_273166984.jpg" });
    const bottle = img("photo-11", { alt: "Cafe 501", sourceUrl: "https://images.squarespace-cdn.com/horse-soldier-bourbon-whiskey-bundle-750ml-the-barrel-tap.jpg" });
    const salmon = img("photo-12", { alt: "Cafe 501", sourceUrl: "https://www.cafe501.com/Pan_Seared_Salmon_2500x2500.jpg" });
    assert.equal(isUsableBusinessPhoto(stock), false);
    assert.equal(isUsableBusinessPhoto(bottle), false);
    assert.equal(isUsableBusinessPhoto(salmon), true);
  });

  it("does not treat generated or stock images as the site's own photos", () => {
    assert.equal(isSiteOwnPhoto(img("photo-1")), true);
    assert.equal(isSiteOwnPhoto(img("feature", { source: "generated", alt: "bourbon bottle", sourceUrl: undefined })), false);
    assert.equal(isSiteOwnPhoto(img("hero", { source: "web", credit: { title: "stock bottle", author: "", license: "", licenseUrl: "", sourceUrl: "https://stock.example/bourbon", provider: "Openverse" } })), false);
  });

  it("picks another of the site's own food or wine photos, never a generated spirits bottle", () => {
    const images: Record<string, StoredImage> = {
      hero: img("hero", { alt: "pan-seared salmon", sourceUrl: "https://www.cafe501.com/salmon.jpg" }),
      feature: img("feature", { source: "generated", alt: "whiskey bourbon bottle cutout", sourceUrl: undefined }),
      "photo-1": img("photo-1", { alt: "pan-seared salmon", sourceUrl: "https://www.cafe501.com/salmon.jpg" }),
      "photo-2": img("photo-2", { alt: "rosé bottles and glasses on a patio table with plates", sourceUrl: "https://www.cafe501.com/122531223_wine.jpg" }),
      "photo-3": img("photo-3", { alt: "overhead plated dishes spread", sourceUrl: "https://www.cafe501.com/spread.jpg" }),
    };
    const accent = pickSiteAccent(images, ["hero", "photo-1"], cafe);
    assert.ok(accent === "photo-2" || accent === "photo-3", accent);
    assert.notEqual(accent, "feature");
    const hero: Section = {
      type: "hero-split",
      tone: "light",
      variant: "bleed",
      image: "hero",
      items: [{ title: "", text: "", image: "feature" }],
    };
    const fixed = applySiteAccent(hero, images, cafe);
    assert.notEqual(fixed.items?.[0]?.image, "feature");
    assert.ok(fixed.items?.[0]?.image === "photo-2" || fixed.items?.[0]?.image === "photo-3");
    assert.equal(isSpiritsImagery(images[fixed.items![0]!.image!]!.alt), false);
  });

  it("drops the layered tile when the only other image is a generated bottle", () => {
    const images: Record<string, StoredImage> = {
      hero: img("hero", { alt: "salmon" }),
      feature: img("feature", { source: "generated", alt: "bourbon bottle", sourceUrl: undefined }),
    };
    const fixed = enforceSiteHeroImages(
      [{ type: "hero-split", tone: "light", variant: "bleed", image: "hero", items: [{ title: "", text: "", image: "feature" }] }],
      images,
      cafe,
    );
    assert.equal(fixed[0]!.items, undefined);
  });

  it("adds a no-spirits line to generated prompts unless the owner asked for that drink", () => {
    const prompt = withoutInventedSpirits("A restaurant still life, natural light.", false);
    assert.match(prompt, /Do not depict liquor/i);
    assert.match(prompt, /whiskey|bourbon/);
    const asked = withoutInventedSpirits("A bourbon bottle, natural light.", true);
    assert.equal(asked.includes("Do not depict liquor"), false);
  });
});
