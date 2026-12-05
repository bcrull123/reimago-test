import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credKeyFrom, encryptSecret, fileSha256 } from "./crypto.ts";
import type { PortalFile } from "./types.ts";
import { memoryFs } from "./sftp.ts";

/**
 * r84 — a working copy end to end against a stand-in for the customer's server: the old site is copied, the new
 * design goes on top on a temporary address, going live backs the old site up on their server and uploads only
 * what differs, and putting it back restores every old file. Nothing on their server is deleted.
 */
const base = mkdtempSync(join(tmpdir(), "wc-"));
process.env.HOSTED_SITES_DIR = join(base, "sites");
process.env.HOSTED_BASE_DOMAIN = "bob.me";
const LOOK = "0123456789abcdef";
const file = (path: string, text: string, type = "text/html; charset=utf-8"): PortalFile => {
  const bytes = Buffer.from(text);
  return { path, type, bytes, sha256: fileSha256(bytes) };
};

test("r84: copy, apply the design, go live with a backup, put back", async () => {
  const db = await import("./db.server.ts");
  const sql = await db.portalSql();
  const hosting = await import("@/lib/hosting/hosted.server");
  hosting.useSqlForTests(sql);
  await hosting.listHosted();
  const wc = await import("./working-copy.server.ts");
  const cipher = encryptSecret("test-only-password", credKeyFrom(process.env.SITE_CRED_KEY)!);
  const parsed = db.parseCustomerInput({ name: "Salsa", email: `wc-${Date.now()}@example.com`, live_domain: "salsatest.com", host: "203.0.113.9", port: 22, username: "u", web_root: "/public_html" });
  if (!parsed.ok) throw new Error(parsed.error);
  const customer = await db.createCustomer(parsed.data, cipher);
  const target = (await db.listSites(customer.id))[0]!;
  // The design is one of the account's own built sites.
  await db.createSite(customer.id, { made_site_id: LOOK, live_domain: "salsatest.bob.me", host: "this-server", protocol: "sftp", port: 22, username: "", web_root: "/", daily_limit: 40, monthly_limit: 300 }, "own-hosting");

  const server = memoryFs({
    "/public_html/index.html": "<h1>OLD HOME</h1>",
    "/public_html/about.html": "<h1>OLD ABOUT</h1>",
    "/public_html/css/site.css": "body{color:red}",
    "/public_html/media/jar.jpg": "JPEGBYTES",
    "/public_html/.htaccess": "REWRITE",
    "/public_html/form.php": "<?php ?>",
    "/public_html/cgi-bin/x": "CGI",
  });
  const deps = {
    openRemote: async () => ({ fs: server, root: "/public_html", opened: false }),
    lookFiles: async () => [file("index.html", "<!doctype html><h1>NEW HOME</h1>"), file("contact/index.html", "<!doctype html><h1>NEW CONTACT</h1>"), file("media/hero.jpg", "NEWJPEG", "image/jpeg")],
    now: () => new Date(Date.UTC(2026, 11, 5, 15, 45)),
  };

  // A design that is not on the account is refused.
  assert.equal((await wc.startCopy({ customerId: customer.id, targetSiteId: target.id, lookId: "ffffffffffffffff" }, deps)).ok, false);

  const started = await wc.startCopy({ customerId: customer.id, targetSiteId: target.id, lookId: LOOK }, deps);
  assert.equal(started.ok, true);
  if (started.ok) await started.run;
  const copy = (await wc.copyForSite(target.id, customer.id))!;
  assert.equal(copy.status, "ready", copy.note);
  assert.equal(copy.working_domain, "salsatest-new.bob.me");
  assert.deepEqual(copy.kept, ["about.html"]);
  assert.equal(copy.files, 4, "four old files copied: home, about, css, picture (not .htaccess, .php, cgi-bin)");
  const work = join(base, "sites", "salsatest-new.bob.me");
  assert.match(readFileSync(join(work, "index.html"), "utf8"), /NEW HOME/);
  assert.match(readFileSync(join(work, "about.html"), "utf8"), /OLD ABOUT/);
  assert.equal(readFileSync(join(work, "media/jar.jpg"), "utf8"), "JPEGBYTES");
  assert.equal(existsSync(join(work, "form.php")), false);
  assert.equal(await hosting.isHosted("salsatest-new.bob.me"), true);
  assert.match(copy.snapshot_dir, /site-backups/);
  assert.ok(!copy.snapshot_dir.startsWith(join(base, "sites")), "the snapshot is outside every web folder");
  assert.match(readFileSync(join(copy.snapshot_dir, "index.html"), "utf8"), /OLD HOME/);
  // The customer's server has not been touched.
  assert.equal(server.store.get("/public_html/index.html")?.toString(), "<h1>OLD HOME</h1>");
  assert.equal([...server.store.keys()].length, 7);
  // The builder is given the pages and the style sheet, old and new, but not the old picture.
  const working = (await db.listSites(customer.id)).find((s) => s.id === copy.working_site_id)!;
  const baseline = await db.latestVersion(customer.id, "baseline", working.id);
  const given = (await db.loadFiles(baseline!.id)).map((f) => f.path).sort();
  assert.deepEqual(given, ["about.html", "contact/index.html", "css/site.css", "index.html", "media/hero.jpg"]);
  assert.deepEqual(await wc.copiesOf(customer.id), { [working.id]: "salsatest.com" });
  // A second copy of the same site is refused while this one exists.
  assert.equal((await wc.startCopy({ customerId: customer.id, targetSiteId: target.id, lookId: LOOK }, deps)).ok, false);
  // Someone else's account cannot push it.
  assert.equal((await wc.startGoLive("someoneelse", working.id, deps)).ok, false);

  // The owner changes a page in the working copy, then goes live.
  writeFileSync(join(work, "about.html"), "<h1>ABOUT, RESTYLED</h1>");
  const live = await wc.startGoLive(customer.id, working.id, deps);
  assert.equal(live.ok, true);
  if (live.ok) await live.run;
  const after = (await wc.copyForSite(working.id, customer.id))!;
  assert.equal(after.status, "live", after.note);
  assert.equal(after.backup_folder, "_backup-2026-12-05-1545");
  const at = (p: string) => server.store.get(`/public_html/${p}`)?.toString();
  assert.equal(at("_backup-2026-12-05-1545/index.html"), "<h1>OLD HOME</h1>");
  assert.equal(at("_backup-2026-12-05-1545/media/jar.jpg"), "JPEGBYTES");
  assert.match(at("index.html")!, /NEW HOME/);
  assert.match(at("contact/index.html")!, /NEW CONTACT/);
  assert.equal(at("about.html"), "<h1>ABOUT, RESTYLED</h1>");
  assert.equal(at(".htaccess"), "REWRITE");
  assert.equal(at("form.php"), "<?php ?>");
  assert.match(after.note, /4 files were uploaded/, "home, contact, hero picture and the restyled about page; the css and old picture did not change");

  // Going live again after one more change uploads only that file and makes no second backup.
  writeFileSync(join(work, "contact/index.html"), "<!doctype html><h1>CONTACT v2</h1>");
  const again = await wc.startGoLive(customer.id, working.id, deps);
  if (again.ok) await again.run;
  const second = (await wc.copyForSite(working.id, customer.id))!;
  assert.match(second.note, /1 file was uploaded/);
  assert.equal(second.backup_folder, "_backup-2026-12-05-1545");
  assert.match(at("contact/index.html")!, /CONTACT v2/);

  // Putting the old site back restores every old file; the working copy stays.
  const back = await wc.startPutBack(customer.id, working.id, deps);
  assert.equal(back.ok, true);
  if (back.ok) await back.run;
  const restored = (await wc.copyForSite(working.id, customer.id))!;
  assert.equal(restored.status, "ready", restored.note);
  assert.equal(at("index.html"), "<h1>OLD HOME</h1>");
  assert.equal(at("about.html"), "<h1>OLD ABOUT</h1>");
  assert.match(restored.note, /2 files that only the new design has were left/);
  assert.match(readFileSync(join(work, "index.html"), "utf8"), /NEW HOME/);
  // And it can go live again: everything that differs from the old site is sent.
  const third = await wc.startGoLive(customer.id, working.id, deps);
  if (third.ok) await third.run;
  assert.match(at("index.html")!, /NEW HOME/);
  assert.equal(at("about.html"), "<h1>ABOUT, RESTYLED</h1>");
});

test("r84: a WordPress site is turned away before anything is copied", async () => {
  const db = await import("./db.server.ts");
  const wc = await import("./working-copy.server.ts");
  const cipher = encryptSecret("test-only-password", credKeyFrom(process.env.SITE_CRED_KEY)!);
  const parsed = db.parseCustomerInput({ name: "WP", email: `wp-${Date.now()}@example.com`, live_domain: "wptest.com", host: "203.0.113.9", port: 22, username: "u", web_root: "/public_html" });
  if (!parsed.ok) throw new Error(parsed.error);
  const customer = await db.createCustomer(parsed.data, cipher);
  const target = (await db.listSites(customer.id))[0]!;
  await db.createSite(customer.id, { made_site_id: LOOK, live_domain: "wptest.bob.me", host: "this-server", protocol: "sftp", port: 22, username: "", web_root: "/", daily_limit: 40, monthly_limit: 300 }, "own-hosting");
  const server = memoryFs({ "/public_html/index.php": "<?php", "/public_html/wp-config.php": "x", "/public_html/wp-content/a.css": "x" });
  const started = await wc.startCopy({ customerId: customer.id, targetSiteId: target.id, lookId: LOOK }, { openRemote: async () => ({ fs: server, root: "/public_html", opened: false }), lookFiles: async () => [] });
  if (started.ok) await started.run;
  const copy = (await wc.copyForSite(target.id, customer.id))!;
  assert.equal(copy.status, "failed");
  assert.match(copy.note, /WordPress.*move to our hosting/);
  assert.equal(server.store.size, 3);
});

test("r92: the other pages are moved into the new design; one that cannot be is kept", async () => {
  const db = await import("./db.server.ts");
  const wc = await import("./working-copy.server.ts");
  const cipher = encryptSecret("test-only-password", credKeyFrom(process.env.SITE_CRED_KEY)!);
  const parsed = db.parseCustomerInput({ name: "Thorough", email: `th-${Date.now()}@example.com`, live_domain: "thorough.com", host: "203.0.113.9", port: 22, username: "u", web_root: "/public_html" });
  if (!parsed.ok) throw new Error(parsed.error);
  const customer = await db.createCustomer(parsed.data, cipher);
  const target = (await db.listSites(customer.id))[0]!;
  await db.createSite(customer.id, { made_site_id: LOOK, live_domain: "thorough.bob.me", host: "this-server", protocol: "sftp", port: 22, username: "", web_root: "/", daily_limit: 40, monthly_limit: 300 }, "own-hosting");
  const server = memoryFs({ "/public_html/index.html": "<h1>OLD HOME</h1>", "/public_html/about.html": "<h1>OLD ABOUT</h1>", "/public_html/blog/one.html": "<h1>POST ONE</h1>", "/public_html/broken.html": "<h1>BROKEN</h1>" });
  const asked: string[] = [];
  const started = await wc.startCopy(
    { customerId: customer.id, targetSiteId: target.id, lookId: LOOK },
    {
      openRemote: async () => ({ fs: server, root: "/public_html", opened: false }),
      lookFiles: async () => [file("index.html", "<!doctype html><main><h1>NEW HOME</h1></main>"), file("contact/index.html", "<!doctype html><main><h1>NEW CONTACT</h1></main>")],
      restyle: async (old, model) => {
        asked.push(`${old.path} like ${model.path}`);
        return old.path === "broken.html" ? undefined : `<!doctype html><main>RESTYLED ${old.path}</main>`;
      },
    },
  );
  if (started.ok) await started.run;
  const copy = (await wc.copyForSite(target.id, customer.id))!;
  assert.equal(copy.status, "ready", copy.note);
  assert.deepEqual(asked, ["about.html like contact/index.html", "broken.html like contact/index.html", "blog/one.html like contact/index.html"], "a sub-page of the new design is the model, never its home page");
  assert.deepEqual(copy.kept, ["broken.html"]);
  assert.match(copy.note, /2 of your other pages were moved into the new design\. 1 old page was kept as it was\./);
  const work = join(base, "sites", copy.working_domain);
  assert.equal(readFileSync(join(work, "about.html"), "utf8"), "<!doctype html><main>RESTYLED about.html</main>");
  assert.equal(readFileSync(join(work, "blog/one.html"), "utf8"), "<!doctype html><main>RESTYLED blog/one.html</main>");
  assert.equal(readFileSync(join(work, "broken.html"), "utf8"), "<h1>BROKEN</h1>");
  const working = (await db.listSites(customer.id)).find((s) => s.id === copy.working_site_id)!;
  const given = await db.loadFiles((await db.latestVersion(customer.id, "baseline", working.id))!.id);
  assert.match(given.find((f) => f.path === "about.html")!.bytes.toString(), /RESTYLED about\.html/);
  assert.equal(server.store.get("/public_html/about.html")?.toString(), "<h1>OLD ABOUT</h1>", "their server is untouched");
});
