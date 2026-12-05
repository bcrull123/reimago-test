import { test } from "node:test";
import assert from "node:assert/strict";
import { backupFolderName, copyHeadline, designFits, isEditablePath, keptPages, needsItsServer, skipRemote, toUpload, workingLabel } from "./working-copy.ts";

test("r84: the temporary address is the site's name with -new", () => {
  assert.equal(workingLabel("rocketsalsa.com"), "rocketsalsa-new");
  assert.equal(workingLabel("www.Anns-Bakery.co.uk"), "anns-bakery-new");
  assert.equal(workingLabel(""), "");
});

test("r84: what is never copied from the customer's server", () => {
  for (const [name, dir] of [[".htaccess", false], [".well-known", true], ["_backup-2026-12-05-0945", true], ["cgi-bin", true], ["contact.php", false], ["error_log", false], ["dump.sql", false]] as const) assert.equal(skipRemote(name, dir), true, name);
  for (const [name, dir] of [["index.html", false], ["media", true], ["logo.PNG", false], ["menu.pdf", false], ["site.css", false], ["app.js", false]] as const) assert.equal(skipRemote(name, dir), false, name);
});

test("r84: a site made by a program on its server is spotted", () => {
  assert.equal(needsItsServer(["wp-config.php", "wp-content", "index.php"]), "WordPress");
  assert.match(needsItsServer(["index.php", "css"]), /PHP/);
  assert.equal(needsItsServer(["index.html", "contact.php", "media"]), "");
});

test("r84: old pages the new design does not cover are kept and listed", () => {
  assert.deepEqual(keptPages(["index.html", "about.html", "blog/one.html", "media/a.jpg", "Contact/index.html"], ["index.html", "contact/index.html", "media/hero.jpg"]), ["about.html", "blog/one.html"]);
  assert.equal(isEditablePath("css/site.CSS"), true);
  assert.equal(isEditablePath("media/a.jpg"), false);
});

test("r84: the backup folder is dated, and only changed files are uploaded", () => {
  assert.equal(backupFolderName(new Date(Date.UTC(2026, 11, 5, 9, 4))), "_backup-2026-12-05-0904");
  assert.deepEqual(toUpload({ "index.html": "b", "new/index.html": "c", "media/a.jpg": "x" }, { "index.html": "a", "media/a.jpg": "x", "old.html": "o" }), ["index.html", "new/index.html"]);
});

test("r84: one plain sentence per state", () => {
  assert.match(copyHeadline("ready", "rocketsalsa.com"), /has not been touched/);
  assert.match(copyHeadline("live", "rocketsalsa.com"), /is live on rocketsalsa.com/);
});

test("r88: only a design the builder made from this same site may go on it", () => {
  assert.equal(designFits({ mode: "reimagine", sourceUrl: "https://www.rocketsalsa.com/about/", host: "rocketsalsa.com" }, "rocketsalsa.com"), true);
  assert.equal(designFits({ mode: "reimagine", sourceUrl: "http://RocketSalsa.com" }, "www.rocketsalsa.com"), true);
  assert.equal(designFits({ mode: "reimagine", sourceUrl: "https://cafe501.com/", host: "cafe501.com" }, "rocketsalsa.com"), false, "another business's look");
  assert.equal(designFits({ mode: "create", sourceUrl: "", host: "rocketsalsa.com" }, "rocketsalsa.com"), false, "a brand-new site was not made from this one");
  assert.equal(designFits({ mode: "reimagine", sourceUrl: "https://notrocketsalsa.com" }, "rocketsalsa.com"), false);
  assert.equal(designFits({ mode: "reimagine", sourceUrl: "https://rocketsalsa.com" }, ""), false);
});
