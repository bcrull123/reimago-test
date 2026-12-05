import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, lstatSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * r73 — a site on its free address moves onto a bought name with its files as they are, and the portal can
 * write changes into a hosted site's folder but nowhere else.
 */
const dir = mkdtempSync(join(tmpdir(), "sites-"));
process.env.HOSTED_SITES_DIR = dir;
process.env.HOSTED_BASE_DOMAIN = "bob.me";
const LOOK = "0123456789abcdef";

describe("r73: our own hosting", () => {
  let hosting: typeof import("./hosted.server.ts");
  before(async () => {
    hosting = await import("./hosted.server.ts");
    const sql = await (await import("../portal/db.server.ts")).portalSql();
    hosting.useSqlForTests(sql);
    await hosting.listHosted(); // makes the table
    await sql.query("insert into hosted_sites (domain, look_id, owner, status, files) values ($1, $2, 'house', 'live', 2)", ["annsbakery.bob.me", LOOK]);
    mkdirSync(join(dir, "annsbakery.bob.me", "about"), { recursive: true });
    writeFileSync(join(dir, "annsbakery.bob.me", "index.html"), "<h1>edited by the customer</h1>");
    writeFileSync(join(dir, "annsbakery.bob.me", "about", "index.html"), "<h1>about</h1>");
  });

  it("finds the free address and moves the site, edits included, leaving the free address showing the same folder", async () => {
    assert.equal(await hosting.freeAddressOf(LOOK), "annsbakery.bob.me");
    const moved = await hosting.moveToDomain({ lookId: LOOK, domain: "annsbakery.com" });
    assert.equal(moved.ok && moved.moved, true);
    assert.equal(readFileSync(join(dir, "annsbakery.com", "index.html"), "utf8"), "<h1>edited by the customer</h1>");
    assert.equal(lstatSync(join(dir, "annsbakery.bob.me")).isSymbolicLink(), true);
    assert.equal(readFileSync(join(dir, "annsbakery.bob.me", "about", "index.html"), "utf8"), "<h1>about</h1>");
    assert.equal(await hosting.isHosted("annsbakery.com"), true);
    assert.equal(await hosting.isHosted("annsbakery.bob.me"), true);
  });

  it("lets the portal write into a live site's folder and nowhere else", async () => {
    const disk = await hosting.diskFsFor("annsbakery.com");
    assert.ok(disk);
    await disk.fs.put(join(disk.root, "menu/index.html"), Buffer.from("menu"));
    assert.equal(readFileSync(join(dir, "annsbakery.com", "menu", "index.html"), "utf8"), "menu");
    assert.equal(readFileSync(join(dir, "annsbakery.bob.me", "menu", "index.html"), "utf8"), "menu", "the free address shows the change too");
    assert.equal((await disk.fs.get(join(disk.root, "index.html")))?.toString(), "<h1>edited by the customer</h1>");
    assert.deepEqual((await disk.fs.list(disk.root)).map((e) => e.name).sort(), ["about", "index.html", "menu"]);
    await assert.rejects(() => disk.fs.put(join(disk.root, "../other.com/index.html"), Buffer.from("x")));
    await assert.rejects(() => disk.fs.put("/etc/engine/env", Buffer.from("x")));
    // The portal's "backup before publish" copy is not written into a public folder.
    await disk.fs.mkdir(join(disk.root, ".reimago-backup/v3"), true);
    await disk.fs.put(join(disk.root, ".reimago-backup/v3/index.html"), Buffer.from("old"));
    assert.equal(existsSync(join(dir, "annsbakery.com", ".reimago-backup")), false);
    assert.equal(await hosting.diskFsFor("not-hosted-here.com"), undefined);
  });

  it("shows a holding page for a name with no site, and never over a real site", async () => {
    const put = await hosting.putHolding({ domain: "later.com", host: { name: "bob.me", url: "https://bob.me" } });
    assert.equal(put.ok, true);
    assert.match(readFileSync(join(dir, "later.com", "index.html"), "utf8"), /A new website is on its way/);
    assert.equal((await hosting.putHolding({ domain: "annsbakery.com", host: { name: "bob.me", url: "https://bob.me" } })).ok, false);
  });
});
