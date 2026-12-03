import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { factsFromBrief } from "./scrape.server.ts";
import { briefForFacts, emptyNewSite } from "../new-site.ts";
import { defaultImageQueries } from "./photo-queries.ts";
import { specializeFoodScene } from "./food-product.ts";

describe("round 23a: new-site “I have a domain” is not a scrape source", () => {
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

  it("treats the typed domain as the new site's address only — no live-site photos or logo", () => {
    const facts = factsFromBrief(brief);
    assert.equal(facts.mode, "create");
    assert.equal(facts.host, "rocketsalsa.com");
    assert.equal(facts.sourceUrl, "", "existing_site was empty; domain is not a current-site URL");
    assert.deepEqual(facts.images, []);
    assert.equal(facts.logo, "https://reimago-test.grok.me/made/0123456789abcdef/img/upload-logo");
    assert.match(facts.description, /best salsa/);
  });

  it("still searches for salsa (jalapenos, tomatoes), not steak, when there are no site photos", () => {
    const facts = factsFromBrief(brief);
    assert.deepEqual(facts.images, []);
    const qs = defaultImageQueries(facts).join(" | ").toLowerCase();
    assert.match(qs, /salsa/);
    assert.match(qs, /jalapen|tomato/);
    assert.equal(/steak/.test(qs), false);
    assert.equal(specializeFoodScene("appetizing food", facts), "appetizing salsa");
  });
});
