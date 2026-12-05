import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { showPhotos, showWords } from "./build-show.ts";

describe("r48: what drifts across the build screen", () => {
  it("shows the site's real photos, never its logo, icons or repeats", () => {
    const photos = showPhotos({
      logo: "https://x.com/brand.png",
      images: ["https://x.com/a.jpg", "https://x.com/a.jpg?w=200", "http://x.com/plain.jpg", "https://x.com/brand.png", "https://x.com/site-logo.png", "https://x.com/i/favicon.png", "https://x.com/b.svg", "https://x.com/dish.webp", "", "javascript:alert(1)", "//evil.example/x.jpg", "/made/abc/img/upload-1"],
    });
    assert.deepEqual(photos, ["https://x.com/a.jpg", "https://x.com/dish.webp", "/made/abc/img/upload-1"]);
    assert.deepEqual(showPhotos(null), []);
    assert.equal(showPhotos({ logo: "", images: Array.from({ length: 40 }, (_, i) => `https://x.com/p${i}.jpg`) }).length, 14);
  });
  it("picks short words from services and page titles", () => {
    const words = showWords({
      name: "Cafe 501",
      services: ["Brunch", "Catering", "brunch", "A very long description of everything we could possibly offer to you"],
      pages: [{ url: "", title: "Menu | Cafe 501", headings: [], text: "" }, { url: "", title: "Cafe 501", headings: [], text: "" }, { url: "", title: "Private Dining — Cafe 501", headings: [], text: "" }],
    });
    assert.deepEqual(words, ["Brunch", "Catering", "Menu", "Private Dining"]);
    assert.deepEqual(showWords(undefined), []);
    // r53: a brand-new site shows the ideas the visitor typed.
    assert.deepEqual(
      showWords({ mode: "create", name: "Nursing Study Builder", services: [], pages: [], address: "edmond, oklahoma", tagline: "We build the best study guides for nursing students and offer video training.", notes: "Style: Primarily a Pink site with cute nursing type stickers that will attract the nursing student that are girls and like girly nursing stuff" }),
      ["Nursing Study Builder", "Edmond, Oklahoma", "Study guides", "Nursing students", "Video training", "Pink", "Cute nursing", "Stickers", "Nursing student", "Girls", "Girly nursing"],
    );
    // r52: prices and page furniture stay out; banners and maps are not photos.
    assert.deepEqual(showWords({ name: "x", services: ["COYOTE CHICKEN SANDWICH 16", "reCAPTCHA", "Privacy Policy", "Latte $4.50"], pages: [] }), ["COYOTE CHICKEN SANDWICH", "Latte"]);
    assert.deepEqual(showPhotos({ logo: "", images: ["https://x.com/top-banner.png", "https://x.com/map.png", "https://x.com/staticmap?c=1", "https://x.com/blank.gif", "https://x.com/maple-pancakes.jpg"] }), ["https://x.com/maple-pancakes.jpg"]);
  });
});
