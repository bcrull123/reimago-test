import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanDomain, dnsRecordsFor, freeSubdomain, hostToDomain, safeFilePath, subdomainLabel } from "./hosted.ts";

describe("r58: sites hosted on the install's own server", () => {
  it("reads a domain out of what someone types, and refuses anything that is not one", () => {
    assert.equal(cleanDomain("https://WWW.GirlyNurses.com/about?x=1"), "girlynurses.com");
    assert.equal(cleanDomain("shop.example.co.uk."), "shop.example.co.uk");
    assert.equal(hostToDomain("www.example.com:443"), "example.com");
    for (const bad of ["", "..", "localhost", "exa mple.com", "-bad.com", "bad-.com", "a..com", "../etc", "example.c0m", "137.184.85.40", "x".repeat(300) + ".com"]) assert.equal(cleanDomain(bad), "", bad);
  });
  it("only writes files that stay inside the site's folder", () => {
    for (const ok of ["index.html", "about/index.html", "media/hero.jpg"]) assert.ok(safeFilePath(ok), ok);
    for (const bad of ["../x", "/etc/passwd", "a/../b", "media//x.jpg", "about/", ".env", ""]) assert.ok(!safeFilePath(bad), bad);
  });
  it("r60: gives a chosen site a subdomain from its name, skipping reserved and taken names", () => {
    assert.equal(subdomainLabel("Girly Girl Nurses Training"), "girly-girl-nurses-training");
    assert.equal(subdomainLabel("https://www.cafe501.com/menu"), "cafe501");
    assert.equal(subdomainLabel("Café Niño & Sons, LLC"), "cafe-nino-sons-llc");
    for (const bad of ["", "ab", "www", "Mail", "admin", "!!!"]) assert.equal(subdomainLabel(bad), "", bad);
    assert.equal(freeSubdomain("cafe501", "bob.me", () => false), "cafe501.bob.me");
    assert.equal(freeSubdomain("cafe501", "bob.me", (d) => d === "cafe501.bob.me" || d === "cafe501-2.bob.me"), "cafe501-3.bob.me");
    assert.equal(freeSubdomain("", "bob.me", () => false), "");
    assert.equal(freeSubdomain("cafe501", "", () => false), "");
  });
  it("lists the two DNS records a domain needs", () => {
    assert.deepEqual(dnsRecordsFor("example.com", "137.184.85.40"), [{ type: "A", name: "@", value: "137.184.85.40" }, { type: "A", name: "www", value: "137.184.85.40" }]);
    assert.deepEqual(dnsRecordsFor("nope", "137.184.85.40"), []);
  });
});

import { holdingPage } from "./hosted.ts";
describe("the holding page for a name with no site yet", () => {
  it("shows the name, loads nothing from elsewhere and cannot carry markup in", () => {
    const html = holdingPage("annsbakery.com", { name: "bob.me", url: "https://bob.me" });
    assert.match(html, /<h1>annsbakery\.com<\/h1>/);
    assert.match(html, /<a href="https:\/\/bob\.me">bob\.me<\/a>/);
    assert.doesNotMatch(html, /<script|src=/);
    assert.doesNotMatch(holdingPage("a.com", { name: "<b>x</b>", url: "javascript:alert(1)" }), /<b>|javascript:/);
  });
});
