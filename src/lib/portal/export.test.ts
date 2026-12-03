import assert from "node:assert/strict";
import { test } from "node:test";
import { changedPaths, mediaName, relativeMediaHref, relativePageHref, summarizeDiff } from "./export.ts";
import { fileSha256 } from "./crypto.ts";
import type { PortalFile } from "./types.ts";

const file = (path: string, text: string): PortalFile => {
  const bytes = Buffer.from(text);
  return { path, type: "text/html", bytes, sha256: fileSha256(bytes) };
};

test("media lives under /media/ and page links are relative", () => {
  assert.equal(mediaName("hero.png", "image/png"), "hero.png");
  assert.equal(mediaName("hero", "image/jpeg"), "hero.jpg");
  assert.equal(relativePageHref("home", "about"), "about/");
  assert.equal(relativePageHref("about", "home"), "../");
  assert.equal(relativePageHref("about", "salsa"), "../salsa/");
  assert.equal(relativeMediaHref("home", "hero.jpg"), "media/hero.jpg");
  assert.equal(relativeMediaHref("about", "hero.jpg"), "../media/hero.jpg");
});

test("changedPaths never reports deletions, only new or changed files", () => {
  const from = [file("index.html", "a"), file("gone.html", "x")];
  const to = [file("index.html", "b"), file("about/index.html", "n")];
  assert.deepEqual(changedPaths(from, to).sort(), ["about/index.html", "index.html"]);
  assert.equal(summarizeDiff(from, to).includes("gone.html"), false);
});
