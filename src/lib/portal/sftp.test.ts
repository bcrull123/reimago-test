import assert from "node:assert/strict";
import { test } from "node:test";
import { fileSha256 } from "./crypto.ts";
import { backupBeforePublish, isForbiddenPath, memoryFs, planPublish, uploadChanged } from "./sftp.ts";
import type { PortalFile } from "./types.ts";

const file = (path: string, text: string): PortalFile => {
  const bytes = Buffer.from(text);
  return { path, type: "text/html", bytes, sha256: fileSha256(bytes) };
};

test("protected paths and /img/ are never in a publish plan", () => {
  assert.equal(isForbiddenPath(".htaccess"), true);
  assert.equal(isForbiddenPath("cgi-bin/foo"), true);
  assert.equal(isForbiddenPath("mail/config"), true);
  assert.equal(isForbiddenPath("img/hero.jpg"), true);
  assert.equal(isForbiddenPath("media/hero.jpg"), false);
  assert.equal(isForbiddenPath("index.html"), false);
  const plan = planPublish([file("index.html", "a"), file(".htaccess", "deny"), file("img/x.jpg", "x"), file("media/x.jpg", "x")]);
  assert.deepEqual(plan.upload.map((f) => f.path).sort(), ["index.html", "media/x.jpg"]);
  assert.ok(plan.skipped.some((s) => s.path === ".htaccess"));
  assert.ok(plan.skipped.some((s) => s.path === "img/x.jpg"));
});

test("backup-before-publish copies existing files into a numbered backup and upload does not delete leftovers", async () => {
  const fs = memoryFs({
    "/public_html/index.html": "OLD",
    "/public_html/.htaccess": "KEEP",
    "/public_html/cgi-bin/x": "KEEP2",
    "/public_html/orphan.html": "STAY",
  });
  const plan = planPublish([file("index.html", "NEW"), file("salsa/index.html", "SALSA")]);
  const backup = await backupBeforePublish(fs, "/public_html", plan.backup.map((b) => b.path), 3);
  assert.equal(backup.version, 3);
  assert.equal(backup.files.length, 1);
  assert.equal(backup.files[0]!.path, "index.html");
  assert.equal(fs.store.get("/public_html/.reimago-backup/v3/index.html")?.toString(), "OLD");
  const { uploaded, skipped } = await uploadChanged(fs, "/public_html", plan.upload);
  assert.deepEqual(uploaded.sort(), ["index.html", "salsa/index.html"]);
  assert.equal(skipped.length, 0);
  assert.equal(fs.store.get("/public_html/index.html")?.toString(), "NEW");
  assert.equal(fs.store.get("/public_html/.htaccess")?.toString(), "KEEP");
  assert.equal(fs.store.get("/public_html/cgi-bin/x")?.toString(), "KEEP2");
  assert.equal(fs.store.get("/public_html/orphan.html")?.toString(), "STAY");
});
