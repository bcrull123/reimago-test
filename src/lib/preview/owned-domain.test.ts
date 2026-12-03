import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { factsFromBrief, mergeOwnedDomainFacts } from "./scrape.server.ts";
import { briefForFacts, emptyNewSite } from "../new-site.ts";
import type { SiteFacts } from "./types.ts";

const blankScraped = (over: Partial<SiteFacts> = {}): SiteFacts => ({
  mode: "reimagine",
  sourceUrl: "https://rocketsalsa.com/",
  host: "rocketsalsa.com",
  name: "Rocket Salsa",
  tagline: "pure fire in every jar",
  description: "All-fresh jalapeños, tomatoes, onions, garlic, and cayenne.",
  logo: "https://rocketsalsa.com/media/logo.png",
  colors: ["#cf7225"],
  phone: "",
  email: "",
  address: "Edmond, Oklahoma",
  hours: [],
  services: ["Jalapeños", "Tomatoes"],
  about: "Rocket Salsa is built only from fresh ingredients.",
  testimonials: [],
  images: ["https://rocketsalsa.com/media/hero.jpg", "https://rocketsalsa.com/media/feature.jpg"],
  imageText: { "https://rocketsalsa.com/media/hero.jpg": "Rocket Salsa: logo, reimagined" },
  nav: [],
  pages: [],
  social: [],
  industry: "",
  notes: "",
  ...over,
});

describe("round 23: I have a domain + uploaded logo", () => {
  const brief = briefForFacts(
    {
      ...emptyNewSite(),
      business_name: "Rocket Salsa",
      location: "Pauls Valley, Oklahoma",
      what: "We make the best salsa using all fresh ingredients, jalapenos, tomatoes, onions, garlic, Cheyenne and other wonderful ingredients",
      style: "Make this site awesome and yummy",
      domain_choice: "have",
      domain: "rocketsalsa.com",
    },
    "https://reimago-test.grok.me/made/0123456789abcdef/img/upload-logo",
  );

  it("keeps an uploaded logo even when the URL is a relative /made path", () => {
    const abs = factsFromBrief(brief);
    assert.equal(abs.logo, "https://reimago-test.grok.me/made/0123456789abcdef/img/upload-logo");
    assert.equal(abs.address, "Pauls Valley, Oklahoma");
    const rel = factsFromBrief({ ...brief, logo_url: "/made/0123456789abcdef/img/upload-logo" });
    assert.equal(rel.logo, "/made/0123456789abcdef/img/upload-logo");
  });

  it("folds in photos from the owned domain but never replaces an uploaded logo", () => {
    const typed = factsFromBrief(brief);
    const merged = mergeOwnedDomainFacts(typed, blankScraped());
    assert.equal(merged.logo, typed.logo, "uploaded logo wins");
    assert.ok(merged.images.includes("https://rocketsalsa.com/media/hero.jpg"));
    assert.ok(merged.images.includes("https://rocketsalsa.com/media/feature.jpg"));
    assert.equal(merged.name, "Rocket Salsa");
    assert.match(merged.description, /best salsa/);
  });

  it("uses the scraped logo when the owner did not upload one", () => {
    const typed = factsFromBrief(briefForFacts({
      ...emptyNewSite(),
      business_name: "Rocket Salsa",
      what: "Fresh salsa",
      domain_choice: "have",
      domain: "rocketsalsa.com",
    }));
    assert.equal(typed.logo, "");
    const merged = mergeOwnedDomainFacts(typed, blankScraped());
    assert.equal(merged.logo, "https://rocketsalsa.com/media/logo.png");
  });
});
