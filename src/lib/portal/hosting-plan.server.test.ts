import { test } from "node:test";
import assert from "node:assert/strict";

/** r94 — a hosting plan per site, and a site taken off its owner's list. */
test("r94: a year of hosting is recorded once and extended, not shortened", async () => {
  const db = await import("./db.server.ts");
  await db.portalSql();
  const plan = await import("./hosting-plan.server.ts");
  const now = new Date("2026-12-05T12:00:00Z");
  assert.deepEqual(await plan.plansFor(["site0001"]), {});
  assert.equal((await plan.startPlan("site0001", "acct1", 99, true, now)).slice(0, 10), "2027-12-05");
  assert.equal((await plan.startPlan("site0001", "acct1", 99, true, now)).slice(0, 10), "2028-12-05");
  assert.deepEqual(Object.keys(await plan.plansFor(["site0001", "site0002"])), ["site0001"]);
  assert.deepEqual(await plan.plansFor([]), {});
});

test("r94: a removed site leaves the list, loses its saved login, and its design is remembered", async () => {
  const db = await import("./db.server.ts");
  await db.portalSql();
  const email = `gone-${Date.now()}@example.com`;
  const look = "ab".repeat(8);
  await db.createCustomer({ name: "Ann", email, phone: "", made_site_id: look, live_domain: "ann.bob.me", host: "this-server", protocol: "sftp", port: 22, username: "", web_root: "/", daily_limit: 40, monthly_limit: 300 }, "own-hosting", "house");
  const customer = (await db.getCustomerByEmail(email, "house"))!;
  const outside = await db.createSite(customer.id, { made_site_id: "", live_domain: "annsbakery.com", host: "sftp.example.com", protocol: "sftp", port: 22, username: "ann", web_root: "/public_html", daily_limit: 40, monthly_limit: 300 }, "cipher-text");
  assert.equal((await db.listSites(customer.id)).length, 2);
  assert.equal(await db.removeSite(outside.id), true);
  assert.equal(await db.removeSite(outside.id), false, "only once");
  assert.equal(await db.getSite(outside.id), undefined);
  assert.equal(await db.assertSiteOwner(outside.id, customer.id), undefined);
  const raw = await (await db.portalSql()).query("select username, password_cipher from portal_sites where id = $1", [outside.id]);
  assert.deepEqual([raw[0]!.username, raw[0]!.password_cipher], ["", ""], "the server login is wiped");
  assert.deepEqual(await db.removedLooks(customer.id), []);
  const first = (await db.listSites(customer.id))[0]!;
  await db.removeSite(first.id);
  assert.deepEqual(await db.listSites(customer.id), []);
  assert.deepEqual(await db.removedLooks(customer.id), [look]);
  assert.equal((await db.getCustomer(customer.id))!.site_count, 0);
});

test("r94: a site we host goes off the air with its files kept beside the sites folder", async () => {
  const { mkdtemp, mkdir, writeFile, readFile, stat } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const root = await mkdtemp(join(tmpdir(), "r94-"));
  process.env.HOSTED_SITES_DIR = join(root, "sites");
  await mkdir(join(root, "sites", "ann.bob.me"), { recursive: true });
  await writeFile(join(root, "sites", "ann.bob.me", "index.html"), "<h1>Ann</h1>");
  const hosted = await import("../hosting/hosted.server.ts");
  hosted.useSqlForTests(await (await import("./db.server.ts")).portalSql());
  const done = await hosted.shelve("ann.bob.me");
  assert.equal(done.ok, true);
  assert.ok(done.kept.startsWith(join(root, "site-backups", "_removed", "ann.bob.me-")), done.kept);
  assert.equal(await readFile(join(done.kept, "index.html"), "utf8"), "<h1>Ann</h1>");
  assert.equal(await stat(join(root, "sites", "ann.bob.me")).catch(() => undefined), undefined);
  assert.deepEqual(await hosted.shelve("never-here.bob.me"), { ok: true, kept: "" });
  hosted.useSqlForTests(null);
});
