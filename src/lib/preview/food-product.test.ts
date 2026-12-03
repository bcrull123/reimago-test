import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { foodProduct, specializeFoodScene } from "./food-product.ts";
import { defaultImageQueries } from "./photo-queries.ts";
import type { SiteFacts } from "./types.ts";

const rocket = {
  name: "Rocket Salsa",
  host: "rocketsalsa.com",
  location: "Pauls Valley, Oklahoma",
  description: "We make the best salsa using all fresh ingredients, jalapenos, tomatoes, onions, garlic, Cheyenne and other wonderful ingredients",
  notes: "Make this site awesome and yummy",
};

describe("food product from the business's own words", () => {
  it("reads salsa from Rocket Salsa's name and description", () => {
    assert.equal(foodProduct(rocket), "salsa");
    assert.equal(foodProduct({ name: "Joe's Plumbing" }), undefined);
  });

  it("turns “appetizing food” (from “make it yummy”) into appetizing salsa, not a generic steak-like dish", () => {
    assert.equal(specializeFoodScene("appetizing food", rocket), "appetizing salsa");
    assert.equal(specializeFoodScene("appetizing food", { name: "A studio" }), "appetizing food");
    assert.equal(specializeFoodScene("appetizing food", {}), "appetizing food");
  });
});

describe("default image queries for a salsa maker", () => {
  it("searches for salsa, not an empty downtown or generic food query", () => {
    const facts = {
      mode: "create",
      sourceUrl: "",
      host: "rocketsalsa.com",
      name: "Rocket Salsa",
      tagline: "",
      description: "We make the best salsa using all fresh ingredients, jalapenos, tomatoes, onions, garlic",
      logo: "",
      colors: [],
      phone: "",
      email: "",
      address: "Pauls Valley, Oklahoma",
      hours: [],
      services: [],
      about: "Based in Pauls Valley, Oklahoma.",
      testimonials: [],
      images: [],
      nav: [],
      pages: [],
      social: [],
      industry: "",
      notes: "Make this site awesome and yummy",
    } as SiteFacts;
    const qs = defaultImageQueries(facts).join(" | ").toLowerCase();
    assert.match(qs, /salsa/);
    assert.match(qs, /jalapen|tomato/);
    assert.equal(/steak/.test(qs), false);
    assert.equal(qs.includes("downtown"), false);
  });
});
