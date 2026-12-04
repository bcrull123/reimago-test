import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BRAND, brandNameParts } from "./brand.ts";

describe("round 10e: clone brand config", () => {
  it("defaults to reimago.ai text, no header logo, and the current orange", () => {
    assert.equal(BRAND.name, "reimago.ai");
    assert.equal(BRAND.logoUrl, "");
    assert.equal(BRAND.color, "#f89800");
  });
  it("splits a domain-style name so the last part can take the brand color", () => {
    assert.deepEqual(brandNameParts("reimago.ai"), { head: "reimago", mark: ".ai" });
    assert.deepEqual(brandNameParts("Studio"), { head: "Studio", mark: "" });
  });
});

import { brandTabIcon, brandThemeColor, HOUSE_BRAND, houseBrandFromEnv, inkOn, isPitchLook, isReimagoLook, lookOf } from "./site-brand.ts";

describe("looks: the master's brand comes from settings, and the look is separate from being a tenant", () => {
  it("is Reimago, unchanged, when nothing is set or the look is reimago or unknown", () => {
    assert.equal(houseBrandFromEnv({}), HOUSE_BRAND);
    assert.equal(houseBrandFromEnv({ HOUSE_LOOK: "reimago", HOUSE_NAME: "Ignored" }), HOUSE_BRAND);
    assert.equal(houseBrandFromEnv({ HOUSE_LOOK: "nonsense" }), HOUSE_BRAND);
    assert.equal(isReimagoLook(HOUSE_BRAND), true);
  });
  it("becomes ONEsite with the pitch when HOUSE_LOOK=onesite, with safe defaults", () => {
    const b = houseBrandFromEnv({ HOUSE_LOOK: " OneSite " });
    assert.equal(b.reseller, false);
    assert.equal(b.look, "onesite");
    assert.equal(b.name, "ONEsite");
    assert.equal(b.legalName, "ONEsite");
    assert.equal(b.color, "#1a5fe8");
    assert.equal(b.contactEmail, "");
    assert.equal(isPitchLook(b), true);
    assert.equal(isReimagoLook(b), false);
  });
  it("reads each setting and ignores a bad value instead of failing", () => {
    const b = houseBrandFromEnv({
      HOUSE_LOOK: "onesite",
      HOUSE_NAME: "ONEsite <b>Partners</b>",
      HOUSE_COLOR: "#0A7CFF",
      HOUSE_LOGO_URL: "http://insecure.example/logo.png",
      HOUSE_CONTACT_EMAIL: "partners@onesite.com",
      HOUSE_LEGAL_NAME: "ONEsite, Inc.",
      HOUSE_TAGLINE: "The platform behind your brand.",
    });
    assert.ok(b.name.startsWith("ONEsite") && !/[<>]/.test(b.name), b.name);
    assert.equal(b.color, "#0a7cff");
    assert.equal(b.logoUrl, "");
    assert.equal(b.contactEmail, "partners@onesite.com");
    assert.equal(b.legalName, "ONEsite, Inc.");
    assert.equal(b.tagline, "The platform behind your brand.");
    assert.equal(houseBrandFromEnv({ HOUSE_LOOK: "plain", HOUSE_COLOR: "blue", HOUSE_CONTACT_EMAIL: "nope" }).color, "#1a5fe8");
    assert.equal(houseBrandFromEnv({ HOUSE_LOOK: "plain", HOUSE_CONTACT_EMAIL: "nope" }).contactEmail, "");
    assert.equal(houseBrandFromEnv({ HOUSE_LOOK: "plain" }).name, "Website Redesign");
  });
  it("gives a brand saved before looks existed the look it used to have", () => {
    assert.equal(lookOf({ reseller: true }), "plain");
    assert.equal(lookOf({ reseller: false }), "reimago");
    assert.equal(lookOf({ reseller: true, look: "reimago" }), "reimago");
    assert.equal(lookOf({ reseller: false, look: "onesite" }), "onesite");
  });
});

describe("contact details: the master's from settings, a white-label site's from its own record", () => {
  it("ONEsite gets its published phone and address by default, and settings replace them", () => {
    const d = houseBrandFromEnv({ HOUSE_LOOK: "onesite" });
    assert.equal(d.contactPhone, "405-753-5300");
    assert.match(d.contactAddress ?? "", /7725 West Reno Ave/);
    const o = houseBrandFromEnv({ HOUSE_LOOK: "onesite", HOUSE_CONTACT_PHONE: "555 0100", HOUSE_CONTACT_ADDRESS: "1 Main St, Tulsa, OK" });
    assert.equal(o.contactPhone, "555 0100");
    assert.equal(o.contactAddress, "1 Main St, Tulsa, OK");
  });
  it("a plain master has no contact details unless they are set", () => {
    const b = houseBrandFromEnv({ HOUSE_LOOK: "plain" });
    assert.equal(b.contactPhone, "");
    assert.equal(b.contactAddress, "");
  });
});


describe("r43: a tab you can tell apart", () => {
  it("draws the tab icon from the name and color alone", () => {
    const icon = decodeURIComponent(brandTabIcon({ name: "bob.me", color: "#FFC400" }));
    assert.ok(icon.startsWith("data:image/svg+xml,<svg"));
    assert.ok(icon.includes('fill="#ffc400"'));
    assert.ok(icon.includes(">B</text>"));
    assert.ok(icon.includes('fill="#111111"'), "dark letter on a light color");
    const dark = decodeURIComponent(brandTabIcon({ name: "  sitesucker.com", color: "#1a2b6c" }));
    assert.ok(dark.includes(">S</text>") && dark.includes('fill="#ffffff"'));
    assert.ok(decodeURIComponent(brandTabIcon({ name: "<script>", color: "red" })).includes(">S</text>"));
    assert.ok(!brandTabIcon({ name: "x", color: '"/><script>' }).includes("script"));
  });
  it("picks readable ink and a tab color", () => {
    assert.equal(inkOn("#ffffff"), "#111111");
    assert.equal(inkOn("#000000"), "#ffffff");
    assert.equal(brandThemeColor(HOUSE_BRAND), "#ffffff");
    assert.equal(brandThemeColor(houseBrandFromEnv({ HOUSE_LOOK: "plain", HOUSE_NAME: "bob.me", HOUSE_COLOR: "#FFC400" })), "#ffc400");
  });
});

describe("r44: the bold theme is a setting", () => {
  it("is on only when asked for, and never on the Reimago design", () => {
    assert.equal(houseBrandFromEnv({ HOUSE_LOOK: "plain", HOUSE_NAME: "bob.me", HOUSE_COLOR: "#ffc400", HOUSE_THEME: "Bold" }).theme, "bold");
    assert.equal(houseBrandFromEnv({ HOUSE_LOOK: "plain", HOUSE_NAME: "bob.me" }).theme, undefined);
    assert.equal(houseBrandFromEnv({ HOUSE_LOOK: "plain", HOUSE_THEME: "loud" }).theme, undefined);
    assert.equal(houseBrandFromEnv({ HOUSE_THEME: "bold" }), HOUSE_BRAND);
  });
});
