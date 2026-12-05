import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { acceptNewPage, applyEdits, newPagePath, pageIndex, pageLabel, relHref, unsafeAddition, uploadName } from "./claude-edit.ts";

const page = `<!doctype html><html><head><title>Ann's Bakery</title></head><body><nav><a href="./">Home</a></nav><main><h1>Fresh bread daily</h1><p>Open 7 to 3.</p><img src="media/a.jpg" alt=""></main><footer>Ann's</footer></body></html>`;
const file = (path: string, html: string) => ({ path, type: "text/html", bytes: Buffer.from(html), sha256: "" });

describe("r74: the site builder's checks", () => {
  it("lists pages with the home page first and names them for people", () => {
    const idx = pageIndex([file("menu/index.html", page), file("index.html", page), { path: "media/a.jpg", type: "image/jpeg", bytes: Buffer.from("x"), sha256: "" }]);
    assert.deepEqual(idx.map((p) => p.path), ["index.html", "menu/index.html"]);
    assert.equal(idx[0]!.title, "Ann's Bakery");
    assert.equal(pageLabel("index.html"), "Home");
    assert.equal(pageLabel("lunch-menu/index.html"), "Lunch Menu");
    assert.equal(relHref("index.html", "media/uploads/a.jpg"), "media/uploads/a.jpg");
    assert.equal(relHref("menu/index.html", "media/uploads/a.jpg"), "../media/uploads/a.jpg");
    assert.equal(uploadName("My Photo (1).JPG", "jpg"), "my-photo-1.jpg");
  });
  it("applies an exact edit and reports one it cannot place", () => {
    const r = applyEdits(page, [{ find: "<h1>Fresh bread daily</h1>", replace: "<h1>Fresh bread and pies daily</h1>" }, { find: "<h1>Not there</h1>", replace: "x" }, { find: "Ann's", replace: "Anne's" }]);
    assert.equal(r.applied, 1);
    assert.match(r.html, /bread and pies/);
    assert.equal(r.failed.length, 2, "missing text, and text that appears twice");
    assert.doesNotMatch(r.html, /Anne's/);
  });
  it("refuses an edit that adds a script, a handler, a frame or a file from another site", () => {
    for (const bad of ['<h1>x</h1><script>alert(1)</script>', '<h1 onclick="x()">x</h1>', '<h1>x</h1><iframe src="https://e.com"></iframe>', '<h1>x</h1><img src="https://evil.example/p.gif">', '<a href="javascript:x()">x</a>']) {
      const r = applyEdits(page, [{ find: "<h1>Fresh bread daily</h1>", replace: bad }]);
      assert.equal(r.applied, 0, bad);
      assert.ok(r.refused, bad);
      assert.equal(r.html, page);
    }
    assert.equal(unsafeAddition(page, page.replace("media/a.jpg", "media/uploads/new.jpg")), undefined, "a local picture is fine");
    assert.equal(unsafeAddition(`<img src="https://cdn.example/a.jpg">`, `<img src="https://cdn.example/a.jpg"><p>hi</p>`), undefined, "what was already there may stay");
  });
  it("keeps a whole new page only when it is a complete, safe page", () => {
    assert.equal(acceptNewPage(page.replace("Fresh bread daily", "Our menu" + " lorem".repeat(80)), page).ok, true);
    assert.equal(acceptNewPage("<h1>hi</h1>", page).ok, false);
    assert.equal(acceptNewPage(page.replace("</main>", "<script>x</script>" + " lorem".repeat(80) + "</main>"), page).ok, false);
    assert.equal(newPagePath("Lunch Menu", ["index.html"]), "lunch-menu/index.html");
    assert.equal(newPagePath("Lunch Menu", ["lunch-menu/index.html"]), undefined);
    assert.equal(newPagePath("!!!", []), undefined);
    assert.equal(newPagePath("media", []), undefined);
  });
});
