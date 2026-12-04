import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assignHeroes, dHash, hamming, heroScore, isMonochrome, isSignLike, isTextGraphicArt, isTextGraphicPixels, moodFit, pixelStats, subjectOf, type HeroCandidate, type PixelStats } from "./hero-pick.ts";
import { cleanImageQueries, defaultImageQueries } from "./photo-queries.ts";
import type { SiteFacts } from "./types.ts";

/** A synthetic RGBA image: fn(x, y) -> [r, g, b]. */
function image(w: number, h: number, fn: (x: number, y: number) => [number, number, number]): Uint8Array {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  return data;
}
// A "street": textured mid-grey buildings over a brick-red road, a strip of sky.
const street = (shift = 0) => image(300, 200, (x, y) => (y < 40 ? [150, 180, 220] : y > 130 ? [140 + ((x * 7 + y * 3) % 40), 70, 50] : [((x + shift) * 13) % 200 + 30, ((x + shift) * 13) % 200 + 30, ((x + shift) * 13) % 200 + 30]));

const good: PixelStats = { mean: 0.45, contrast: 0.26, sky: 0.15, green: 0.05, saturation: 0.15, warm: 0.02, unique: 40, flat: 0.2, edges: 0.12, bimodal: 0.15 };
const c = (id: string, text: string, over: Partial<HeroCandidate> = {}): HeroCandidate => ({ id, source: "google", text, width: 1920, height: 1280, stats: good, relevance: 2, ...over });

describe("pixels: brightness, contrast, sky, grass, perceptual hash", () => {
  it("measures a dim photo as dim and a flat one as flat", () => {
    const dim = pixelStats(image(200, 120, (x) => [20 + (x % 20), 25, 22]), 200, 120);
    assert.ok(dim.mean < 0.15, String(dim.mean));
    assert.ok(dim.contrast < 0.05);
    const s = pixelStats(street(), 300, 200);
    assert.ok(s.mean > 0.3 && s.contrast > 0.15, JSON.stringify(s));
  });
  it("sees a sky-dominated and a grass-dominated frame", () => {
    assert.ok(pixelStats(image(200, 120, () => [120, 170, 235]), 200, 120).sky > 0.9);
    assert.ok(pixelStats(image(200, 120, (x, y) => [60, 140 + ((x + y) % 30), 50]), 200, 120).green > 0.9);
  });
  it("dHash: the same picture at another size is near; a different picture is far", () => {
    // A smooth scene (light from the left, a dark doorway, a red road) and the same scene at half size.
    const scene = (w: number, h: number) => image(w, h, (x, y) => (y > h * 0.7 ? [150, 70, 50] : x > w * 0.4 && x < w * 0.55 && y > h * 0.3 ? [30, 30, 30] : [Math.round(220 - (x / w) * 150), Math.round(200 - (x / w) * 120), Math.round(190 - (y / h) * 60)]));
    const a = dHash(scene(300, 200), 300, 200);
    assert.ok(hamming(a, dHash(scene(150, 100), 150, 100)) <= 10, `${a} vs ${dHash(scene(150, 100), 150, 100)}`);
    const other = dHash(image(300, 200, (x, y) => (x < 150 ? [250, 250, 250] : [10, 10, 10 + (y % 5)])), 300, 200);
    assert.ok(hamming(a, other) > 10);
  });
});

describe("words: signs and subjects", () => {
  it("recognizes welcome signs, city limits, plaques and logos", () => {
    for (const t of ["Welcome to Pauls Valley sign", "Pauls Valley city limits", "entrance sign on Hwy 19", "historical marker", "City seal", "A large white sign with black lettering welcoming visitors"]) assert.ok(isSignLike(t), t);
    for (const t of ["Pauls Valley Historic District", "Downtown Pauls Valley at night", "Santa Fe Depot"]) assert.ok(!isSignLike(t), t);
  });
  it("buckets subjects", () => {
    assert.equal(subjectOf("Pauls Valley Santa Fe Depot"), "depot");
    assert.equal(subjectOf("Downtown Pauls Valley at night"), "night street");
    assert.equal(subjectOf("Brick main street, downtown"), "street");
    assert.equal(subjectOf("Wacker Park"), "park");
  });
});

describe("hero score: what makes a good hero", () => {
  it("a welcome sign ranks below downtown or landmark scenes", () => {
    const sign = heroScore(c("s", "Welcome to Pauls Valley sign", { relevance: 3 }));
    for (const t of ["Downtown Pauls Valley", "Pauls Valley Historic District", "Pauls Valley Santa Fe Depot"]) assert.ok(heroScore(c(t, t, { relevance: 0 })).score > sign.score, t);
    assert.ok(sign.sign && sign.why.some((w) => /sign/.test(w)));
  });
  it("dim, flat, sky- or grass-dominated photos are demoted (pixels, not words)", () => {
    const base = heroScore(c("p", "Wacker Park, Pauls Valley")).score;
    assert.ok(heroScore(c("d", "Wacker Park, Pauls Valley", { stats: { ...good, mean: 0.18 } })).score <= base - 4);
    assert.ok(heroScore(c("f", "Wacker Park, Pauls Valley", { stats: { ...good, contrast: 0.08 } })).score <= base - 3);
    assert.ok(heroScore(c("k", "Wacker Park, Pauls Valley", { stats: { ...good, sky: 0.7 } })).score <= base - 2);
    assert.ok(heroScore(c("g", "Wacker Park, Pauls Valley", { stats: { ...good, green: 0.7 } })).score <= base - 2);
  });
  it("a night street is dark by design (not demoted as dim) and suits a dark look", () => {
    const night = heroScore(c("n", "Downtown Pauls Valley at night", { stats: { ...good, mean: 0.13, contrast: 0.17 } }));
    assert.ok(!night.why.some((w) => /dim/.test(w)));
    assert.ok(moodFit(night, "dark-premium").fit > 0);
    assert.ok(moodFit(night, "editorial").fit < 0);
    assert.ok(moodFit(heroScore(c("h", "Pauls Valley Historic District")), "editorial").fit > 0);
  });
});

describe("assignHeroes: three looks, three different subjects", () => {
  // Bob's round 1: three versions of the welcome sign (Google x2 + the site's), a dim park, downtown and the depot.
  const signHash = "8496a4a6e44845b3";
  const bob: HeroCandidate[] = [
    c("g1", "Welcome to Pauls Valley sign", { hash: signHash, relevance: 3 }),
    c("g2", "Pauls Valley, Oklahoma - gateway", { hash: "8494a4a6e44865ab", relevance: 2.6 }), // same sign, other size
    c("site1", "A large white sign with black lettering welcoming visitors", { source: "site", relevance: 3 }),
    c("g3", "Pauls Valley welcome sign, Established 1857", { hash: "3960bac7474f0787", relevance: 2.2 }),
    c("park", "Wacker Park, Pauls Valley", { stats: { ...good, mean: 0.19 }, hash: "3b3f3d1f4f5f5337", relevance: 2 }),
    c("hist", "Pauls Valley Historic District", { hash: "32343464e9fd9bba", relevance: 1.6 }),
    c("night", "Downtown Pauls Valley at night", { stats: { ...good, mean: 0.12, contrast: 0.16 }, hash: "474b544a4d57cb6b", relevance: 1.3 }),
    c("depot", "Pauls Valley Santa Fe Depot", { hash: "0f0f210106100a52", relevance: 0.4 }),
  ];
  it("picks three different non-sign scenes, and the dim park loses", () => {
    const picks = assignHeroes(bob, ["editorial", "bold-photo", "dark-premium"]);
    assert.equal(picks.length, 3);
    assert.equal(new Set(picks.map((p) => p.id)).size, 3);
    assert.deepEqual(picks.map((p) => p.id).filter((id) => ["g1", "g2", "g3", "site1", "park"].includes(id)), []);
    assert.equal(picks[2]!.id, "night", "dark premium gets the night street");
    assert.equal(picks[0]!.id, "hist", "editorial gets the daytime historic building");
    assert.ok(picks.every((p) => p.reason.includes("score")));
  });
  it("without archetypes: still three different subjects", () => {
    const picks = assignHeroes(bob, [undefined, undefined, undefined]);
    assert.equal(new Set(picks.map((p) => p.subject)).size, 3);
  });
  it("a sign is used at most once, even when little else is left", () => {
    const picks = assignHeroes([bob[0]!, bob[1]!, bob[2]!, bob[3]!, bob[5]!], [undefined, undefined, undefined]);
    assert.ok(picks.filter((p) => ["g1", "g2", "g3", "site1"].includes(p.id)).length <= 1, "never a sign twice");
    // Fewer good photos than looks: the third look shows a good photo again (its own treatment), never a sign.
    assert.equal(picks.length, 3);
    assert.ok(picks.some((p) => /reused/.test(p.reason)));
  });
  it("near-duplicate pixels count as the same subject (and inherit the sign penalty)", () => {
    const picks = assignHeroes([bob[0]!, bob[1]!, bob[5]!, bob[7]!], [undefined, undefined, undefined]);
    assert.ok(!(picks.some((p) => p.id === "g1") && picks.some((p) => p.id === "g2")));
    assert.ok(!picks.some((p) => p.id === "g2"), "the 'gateway' copy of the sign is demoted like the sign");
  });
  it("a site photo wins only when it beats the Google photos on the same score", () => {
    const strongSite = c("site-court", "Garvin County Courthouse downtown", { source: "site", relevance: 1.5 });
    assert.ok(assignHeroes([...bob, strongSite], [undefined, undefined, undefined]).some((p) => p.id === "site-court"));
    const weakSite = c("site-pipes", "A network of white industrial pipes", { source: "site", relevance: 0.5, stats: { ...good, mean: 0.2 } });
    assert.ok(!assignHeroes([...bob, weakSite], [undefined, undefined, undefined]).some((p) => p.id === "site-pipes"));
  });
});

const town: SiteFacts = {
  mode: "reimagine",
  sourceUrl: "https://www.paulsvalley.com/",
  host: "paulsvalley.com",
  name: "Pauls Valley, Oklahoma",
  tagline: "",
  description: "",
  logo: "",
  colors: [],
  phone: "",
  email: "",
  address: "100 S Walnut St, Pauls Valley, OK 73075",
  hours: [],
  services: [],
  about: "",
  testimonials: [],
  images: [],
  nav: [],
  pages: [],
  social: [],
  industry: "",
  notes: "",
};

describe("proactive queries: the best-looking scenes, not the name", () => {
  it("a town: downtown, historic district, main street", () => {
    assert.deepEqual(defaultImageQueries(town), ["downtown Pauls Valley Oklahoma", "Pauls Valley historic district", "Pauls Valley Oklahoma main street"]);
  });
  it("a business: its work, storefront and team", () => {
    const q = defaultImageQueries({ ...town, name: "Morgan Plumbing", host: "morganplumbingokc.com", industry: "plumbing", services: ["Plumbing repair"], address: "123 Main St, Oklahoma City, OK 73102" });
    assert.ok(q.some((x) => /plumber at work/.test(x)) && q.some((x) => /storefront/.test(x)), q.join(" | "));
  });
  it("drops planner queries that return signs, logos or maps", () => {
    assert.deepEqual(cleanImageQueries(["Welcome to Pauls Valley", "Pauls Valley city limits sign", "Pauls Valley logo", "Pauls Valley Oklahoma main street"]), ["Pauls Valley Oklahoma main street"]);
  });
});

function rgba(width: number, height: number, px: (x: number, y: number) => [number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = px(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

/** Giant white block letters on black — the cropped "CAFE 501 / EDI" typographic banner case. */
function letterBanner(): { data: Uint8Array; width: number; height: number } {
  const width = 640;
  const height = 280;
  const data = rgba(width, height, (x, y) => {
    // Five tall letter-shaped columns with glyph-like counters.
    const col = Math.floor(x / 110);
    const lx = x % 110;
    const inStem = lx >= 18 && lx <= 42 && y >= 30 && y <= 250;
    const inBar = y >= 30 && y <= 58 && lx >= 18 && lx <= 90 && col % 2 === 0;
    const inBar2 = y >= 130 && y <= 154 && lx >= 18 && lx <= 80;
    const letter = inStem || inBar || inBar2;
    return letter ? [245, 240, 230] : [8, 8, 8];
  });
  return { data, width, height };
}

/** A noisy, warm, many-colored "food" photograph stand-in. */
function foodPhoto(): { data: Uint8Array; width: number; height: number } {
  const width = 640;
  const height = 400;
  const data = rgba(width, height, (x, y) => {
    const n = (x * 37 + y * 19) % 97;
    const r = 140 + ((x * 13 + n) % 90);
    const g = 60 + ((y * 11 + n) % 80);
    const b = 30 + ((x * y + n) % 50);
    return [r, g, b];
  });
  return { data, width, height };
}

describe("typographic hero rejection", () => {
  it("detects a high-contrast letter banner by its pixels, and prefers a food photo", () => {
    const banner = letterBanner();
    const food = foodPhoto();
    const bannerStats = pixelStats(banner.data, banner.width, banner.height);
    const foodStats = pixelStats(food.data, food.width, food.height);
    assert.equal(isTextGraphicPixels(bannerStats, banner.width, banner.height), true, JSON.stringify(bannerStats));
    assert.equal(isTextGraphicPixels(foodStats, food.width, food.height), false, JSON.stringify(foodStats));
    assert.equal(
      isTextGraphicArt({ text: "Cafe 501", name: "Cafe 501", stats: bannerStats, width: banner.width, height: banner.height }),
      true,
    );
    assert.equal(
      isTextGraphicArt({ text: "griddle cakes and eggs", name: "Cafe 501", stats: foodStats, width: food.width, height: food.height }),
      false,
    );
    const bannerScore = heroScore({
      id: "banner",
      source: "site",
      text: "Cafe 501",
      width: banner.width,
      height: banner.height,
      stats: bannerStats,
      relevance: 3,
      appeal: 9,
    });
    const foodScore = heroScore({
      id: "food",
      source: "site",
      text: "griddle cakes and eggs",
      width: food.width,
      height: food.height,
      stats: foodStats,
      relevance: 1,
      appeal: 7,
    });
    assert.equal(bannerScore.sign, true);
    assert.ok(foodScore.score > bannerScore.score, `${foodScore.score} vs ${bannerScore.score}`);
  });
});

describe("r30: a business gets its own photos chosen for what they show, not town-style mood (Bob, cafe501.com)", () => {
  const dish = (id: string, text: string, over: Partial<HeroCandidate> = {}): HeroCandidate =>
    c(id, text, { source: "site", appeal: 8, stats: { ...good, mean: 0.5, saturation: 0.3, warm: 0.1 }, ...over });
  // The café's archive picture: dark, contrasty and gray. Vision even called it interesting.
  const archive = c("old", "men standing beside a delivery truck", { source: "site", appeal: 6, stats: { ...good, mean: 0.24, contrast: 0.2, saturation: 0.01 } });
  // The staff photo: bright, people in it.
  const group = c("team", "group of people smiling at an event", { source: "site", appeal: 6, stats: { ...good, mean: 0.5, saturation: 0.16 } });
  const dishes = [dish("pad-thai", "pad thai with vegetables"), dish("scallops", "seared scallops on a plate", { stats: { ...good, mean: 0.34, contrast: 0.22, saturation: 0.24 } }), dish("salmon", "pan seared salmon")];
  const business = { town: false };

  it("a black-and-white photo is marked, penalized and cannot pass the bar for a business", () => {
    const s = heroScore(archive, business);
    assert.equal(s.mono, true);
    assert.ok(s.why.some((w) => w.includes("black-and-white")), s.why.join(" | "));
    assert.equal(moodFit(s, "dark-premium", business).fit, 0, "a gray photo is never 'moody'");
  });

  it("the old town-style scoring would have given that photo the dark look (this is the bug)", () => {
    const s = heroScore(archive);
    assert.equal(moodFit(s, "dark-premium").fit, 5);
  });

  it("with good dishes available, all three looks lead with food", () => {
    const picks = assignHeroes([archive, group, ...dishes], ["warm-craft", "dark-premium", "editorial"], business);
    assert.equal(picks.length, 3);
    for (const p of picks) assert.ok(["pad-thai", "scallops", "salmon"].includes(p.id), `look ${p.index} got ${p.id}: ${p.reason}`);
    assert.equal(new Set(picks.map((p) => p.id)).size, 3, "three different dishes");
  });

  it("the dark look prefers the richest low-key dish, and people are no bonus for the sunlit look", () => {
    const [pad, scallops] = dishes.map((d) => heroScore(d, business));
    assert.ok(moodFit(scallops!, "dark-premium", business).fit > moodFit(pad!, "dark-premium", business).fit);
    const g = heroScore(group, business);
    assert.equal(moodFit(g, "bold-photo", business).fit, 0);
    assert.equal(moodFit(heroScore(group), "bold-photo").fit, 2, "towns keep the lively-people bonus");
  });

  it("an owner who asked for a vintage look may still lead with an old photo", () => {
    assert.equal(heroScore(archive, { town: false, vintageOk: true }).mono, false);
  });

  it("town sites score exactly as before when no context is passed", () => {
    const a = heroScore(c("d", "Downtown Pauls Valley historic main street"));
    const b = heroScore(c("d", "Downtown Pauls Valley historic main street"), { town: true });
    assert.equal(a.score, b.score);
    assert.ok(a.why.some((w) => w.includes("street/building/landmark")));
    assert.ok(!heroScore(c("d", "Downtown Pauls Valley historic main street"), { town: false }).why.some((w) => w.includes("street/building/landmark")));
  });
});

it("a sepia photo counts as black-and-white even though it has color", () => {
  const sepia = { mean: 0.4, contrast: 0.2, sky: 0, green: 0, saturation: 0.09, warm: 0.09, unique: 20, flat: 0.3, edges: 0.05, bimodal: 0.1, spread: 0.04 };
  const food = { ...sepia, saturation: 0.17, spread: 0.15 };
  const amber = { ...sepia, saturation: 0.3, spread: 0.05 };
  assert.equal(isMonochrome(sepia), true);
  assert.equal(isMonochrome(food), false);
  assert.equal(isMonochrome(amber), false, "a richly colored warm room is not an old photo");
  assert.equal(isMonochrome({ ...sepia, spread: undefined }), false, "stats stored before r31 fall back to the gray test only");
});
