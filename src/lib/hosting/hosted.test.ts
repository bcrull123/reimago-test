import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanDomain, dnsRecordsFor, hostToDomain, safeFilePath } from "./hosted.ts";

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
  it("lists the two DNS records a domain needs", () => {
    assert.deepEqual(dnsRecordsFor("example.com", "137.184.85.40"), [{ type: "A", name: "@", value: "137.184.85.40" }, { type: "A", name: "www", value: "137.184.85.40" }]);
    assert.deepEqual(dnsRecordsFor("nope", "137.184.85.40"), []);
  });
});
