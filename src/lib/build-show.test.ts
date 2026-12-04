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
  });
});
