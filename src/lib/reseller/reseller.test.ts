import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { capState, cleanDomain, cleanSiteInput, monthKey, publicBrand, slugify, DEFAULT_SOFT_CAP } from "./sites.ts";
import { RELAYED, RELAY_HEADERS, LEGACY_RELAY_HEADERS, isRelayedName, relayHeader, relayInput, usageKinds, STARTS_REDESIGN } from "./relayed-names.ts";
import { parseMasterUrl, resellerConfig, resellerPresence } from "./config.server.ts";
import { hashSiteKey, makeSiteKey, sameHash, KEY_PREFIX } from "./sites.server.ts";

describe("round 18: reseller site records", () => {
  it("defaults the soft cap to 100 and the color to blue", () => {
    const r = cleanSiteInput({ name: "SiteSucker", domains: "https://www.sitesucker.com/, sitesucker.com" });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.value.soft_cap, DEFAULT_SOFT_CAP);
    assert.equal(r.value.soft_cap, 100);
    assert.deepEqual(r.value.domains, ["www.sitesucker.com", "sitesucker.com"]);
    assert.equal(r.value.color, "#2563eb");
  });
  it("rejects bad input in plain words", () => {
    assert.equal(cleanSiteInput({}).ok, false);
    assert.equal(cleanSiteInput({ name: "x", color: "red" }).ok, false);
    assert.equal(cleanSiteInput({ name: "x", logo_url: "http://a.com/l.png" }).ok, false);
    assert.equal(cleanSiteInput({ name: "x", contact_email: "nope" }).ok, false);
    assert.equal(cleanSiteInput({ name: "x", domains: "not a domain" }).ok, false);
  });
  it("strips markup from names and keeps hard cap >= soft cap", () => {
    const r = cleanSiteInput({ name: "<b>Hi</b>", soft_cap: 50, hard_cap: 10 });
    assert.ok(r.ok && !r.value.name.includes("<") && r.value.hard_cap === 50);
  });
  it("edits keep unspecified fields", () => {
    const first = cleanSiteInput({ name: "A", contact_email: "a@b.co", soft_cap: 7 });
    assert.ok(first.ok);
    if (!first.ok) return;
    const next = cleanSiteInput({ name: "B" }, first.value);
    assert.ok(next.ok && next.value.contact_email === "a@b.co" && next.value.soft_cap === 7);
  });
  it("cleans domains and slugs", () => {
    assert.equal(cleanDomain("HTTPS://Www.SiteSucker.com:443/x"), "www.sitesucker.com");
    assert.equal(cleanDomain("localhost"), "");
    assert.equal(slugify("Site Sucker!"), "site-sucker");
    assert.equal(slugify("***"), "site");
  });
  it("public brand never carries lead routing or caps", () => {
    const b = publicBrand({ name: "S", color: "bad", logo_url: "", contact_email: "c@d.co", legal_name: "", tagline: "" }) as Record<string, unknown>;
    assert.equal(b.color, "#2563eb");
    assert.equal(b.legalName, "S");
    assert.equal("lead_email" in b || "soft_cap" in b || "key_hint" in b, false);
  });
  it("cap states", () => {
    assert.equal(capState({ soft_cap: 100, hard_cap: 300 }, 99), "ok");
    assert.equal(capState({ soft_cap: 100, hard_cap: 300 }, 100), "soft");
    assert.equal(capState({ soft_cap: 100, hard_cap: 300 }, 300), "hard");
    assert.equal(capState({ soft_cap: 100, hard_cap: 0 }, 5000), "soft");
  });
  it("months are counted in America/Chicago", () => {
    assert.equal(monthKey(new Date("2026-12-01T03:00:00Z")), "2026-11");
    assert.equal(monthKey(new Date("2026-12-01T07:00:00Z")), "2026-12");
  });
});

describe("round 18: site keys", () => {
  it("are long, prefixed, random, and only stored hashed", () => {
    const a = makeSiteKey();
    const b = makeSiteKey();
    assert.ok(a.startsWith(KEY_PREFIX) && a.length >= 40 && a !== b);
    const h = hashSiteKey(a);
    assert.match(h, /^[0-9a-f]{64}$/);
    assert.ok(!h.includes(a));
    assert.ok(sameHash(h, hashSiteKey(` ${a} `)));
    assert.ok(!sameHash(h, hashSiteKey(b)));
    assert.ok(!sameHash(h, ""));
  });
});

describe("round 18: relay names and input shapes", () => {
  it("counts redesigns, refines and leads", () => {
    assert.deepEqual(usageKinds("previewRead"), ["calls", "redesigns"]);
    assert.deepEqual(usageKinds("previewRefine"), ["calls", "refines"]);
    assert.deepEqual(usageKinds("saveLead"), ["calls", "leads"]);
    assert.deepEqual(usageKinds("previewLook"), ["calls"]);
    assert.ok(STARTS_REDESIGN.has("previewFromBrief") && !STARTS_REDESIGN.has("previewLook"));
  });
  it("only known names relay", () => {
    assert.ok(isRelayedName("saveLead"));
    assert.ok(!isRelayedName("getAdminConfig"));
    assert.ok(!isRelayedName("__proto__"));
    assert.equal(new Set(RELAYED).size, RELAYED.length);
  });
  it("turns validated saveLead / upload data back into input shape", () => {
    assert.deepEqual(relayInput("saveLead", { raw: { email: "a@b.co" }, gotcha: "" }), { email: "a@b.co", gotcha: "" });
    assert.deepEqual(relayInput("previewUploadLogo", { type: "image/png", b64: "AAA" }), { image: "data:image/png;base64,AAA" });
    assert.deepEqual(relayInput("previewUploadPhotos", { images: [{ type: "image/jpeg", b64: "BB" }] }), { images: ["data:image/jpeg;base64,BB"] });
    const same = { url: "https://x.com" };
    assert.equal(relayInput("previewRead", same), same);
  });
});

describe("round 18: reseller settings", () => {
  it("master URL must be https (http only for localhost) with no credentials", () => {
    assert.deepEqual(parseMasterUrl("reimago-test.grok.me"), { origin: "https://reimago-test.grok.me", host: "reimago-test.grok.me" });
    assert.equal(parseMasterUrl("https://reimago-test.grok.me/admin")?.origin, "https://reimago-test.grok.me");
    assert.equal(parseMasterUrl("http://example.com"), undefined);
    assert.equal(parseMasterUrl("http://localhost:8091")?.origin, "http://localhost:8091");
    assert.equal(parseMasterUrl("https://u:p@example.com"), undefined);
    assert.equal(parseMasterUrl(""), undefined);
  });
  it("is off unless both settings are present, and never logs values", () => {
    const names = ["WL_MASTER_URL", "WL_SITE_KEY", "REIMAGO_MASTER_URL", "REIMAGO_SITE_KEY"] as const;
    const keep = names.map((n) => process.env[n]);
    try {
      for (const n of names) delete process.env[n];
      assert.equal(resellerConfig(), undefined);
      assert.equal(resellerPresence(), "RESELLER_MODE=false");
      process.env.WL_MASTER_URL = "https://master.example";
      assert.equal(resellerConfig(), undefined);
      assert.equal(resellerPresence(), "RESELLER_MODE=false (WL_MASTER_URL=true WL_SITE_KEY=false)");
      process.env.WL_SITE_KEY = "rsk_secret-value-xyz";
      assert.equal(resellerConfig()?.masterUrl, "https://master.example");
      const line = resellerPresence();
      assert.equal(line, "RESELLER_MODE=true master=master.example");
      assert.ok(!line.includes("secret-value"));
    } finally {
      names.forEach((n, i) => (keep[i] === undefined ? delete process.env[n] : (process.env[n] = keep[i])));
    }
  });
  it("still accepts the pre-rename setting names, and the neutral name wins when both are set", () => {
    const names = ["WL_MASTER_URL", "WL_SITE_KEY", "REIMAGO_MASTER_URL", "REIMAGO_SITE_KEY"] as const;
    const keep = names.map((n) => process.env[n]);
    try {
      for (const n of names) delete process.env[n];
      process.env.REIMAGO_MASTER_URL = "https://old-master.example";
      process.env.REIMAGO_SITE_KEY = "rsk_old-key";
      assert.equal(resellerConfig()?.masterUrl, "https://old-master.example");
      assert.equal(resellerConfig()?.siteKey, "rsk_old-key");
      process.env.WL_MASTER_URL = "https://new-master.example";
      process.env.WL_SITE_KEY = "rsk_new-key";
      assert.equal(resellerConfig()?.masterUrl, "https://new-master.example");
      assert.equal(resellerConfig()?.siteKey, "rsk_new-key");
      // A mixed pair (new address, old key) is still a complete pair.
      delete process.env.WL_SITE_KEY;
      assert.equal(resellerConfig()?.siteKey, "rsk_old-key");
    } finally {
      names.forEach((n, i) => (keep[i] === undefined ? delete process.env[n] : (process.env[n] = keep[i])));
    }
  });
  it("a site record is plain unless it is given the Reimago look, and its public brand carries the look", () => {
    const plain = cleanSiteInput({ name: "Side Hustle Sites" });
    assert.ok(plain.ok);
    if (!plain.ok) return;
    assert.equal(plain.value.look, "plain");
    assert.equal(publicBrand({ ...plain.value }).look, "plain");
    const reimago = cleanSiteInput({ name: "Reimago", look: "reimago" });
    assert.ok(reimago.ok && reimago.value.look === "reimago");
    const bad = cleanSiteInput({ name: "X", look: "onesite" });
    assert.ok(bad.ok && bad.value.look === "plain", "only the master can wear the pitch look");
    const kept = cleanSiteInput({ tagline: "new line" }, reimago.ok ? reimago.value : undefined);
    assert.ok(kept.ok && kept.value.look === "reimago", "an edit that omits the look keeps it");
  });
  it("each site record carries its own contact phone and address, passed to its public brand", () => {
    const made = cleanSiteInput({ name: "Side Hustle Sites", contact_email: "hi@sidehustle.example", contact_phone: " (918) 555-0100 ", contact_address: "12 Elm St <b>Tulsa</b>, OK" });
    assert.ok(made.ok);
    if (!made.ok) return;
    assert.equal(made.value.contact_phone, "(918) 555-0100");
    assert.ok(!/[<>]/.test(made.value.contact_address));
    const pub = publicBrand({ ...made.value });
    assert.equal(pub.contactPhone, "(918) 555-0100");
    assert.match(pub.contactAddress, /Elm St/);
    const kept = cleanSiteInput({ tagline: "x" }, made.value);
    assert.ok(kept.ok && kept.value.contact_phone === "(918) 555-0100", "an edit that omits the phone keeps it");
    assert.equal(publicBrand({ name: "Old", color: "#2563eb", logo_url: "", contact_email: "", legal_name: "", tagline: "" }).contactPhone, "");
  });
  it("relay headers carry no product brand, and the master reads old and new names", () => {
    for (const name of Object.values(RELAY_HEADERS)) assert.ok(name.startsWith("x-wl-") && !/reimago/i.test(name), name);
    assert.deepEqual(Object.keys(LEGACY_RELAY_HEADERS).sort(), Object.keys(RELAY_HEADERS).sort());
    const fresh = new Headers({ "x-wl-visitor-ip": "203.0.113.7" });
    const older = new Headers({ "x-reimago-visitor-ip": "203.0.113.8" });
    const both = new Headers({ "x-wl-visitor-ip": "203.0.113.7", "x-reimago-visitor-ip": "203.0.113.8" });
    assert.equal(relayHeader(fresh, "visitorIp"), "203.0.113.7");
    assert.equal(relayHeader(older, "visitorIp"), "203.0.113.8");
    assert.equal(relayHeader(both, "visitorIp"), "203.0.113.7");
    assert.equal(relayHeader(new Headers(), "country"), null);
  });
});

describe("r46: a reseller site can use the bold theme", () => {
  it("keeps only bold, and carries it into the public brand", () => {
    const made = cleanSiteInput({ name: "SiteSucker", color: "#FF9E57", theme: "Bold" });
    assert.ok(made.ok);
    if (!made.ok) return;
    assert.equal(made.value.theme, "bold");
    assert.equal(publicBrand({ ...made.value }).theme, "bold");
    const plain = cleanSiteInput({ name: "x", theme: "sparkly" });
    assert.ok(plain.ok && plain.value.theme === "");
    const kept = cleanSiteInput({ name: "y" }, made.value);
    assert.ok(kept.ok && kept.value.theme === "bold", "an edit that does not mention the theme keeps it");
  });
});
