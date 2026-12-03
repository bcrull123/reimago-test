import assert from "node:assert/strict";
import { test } from "node:test";
import jpeg from "jpeg-js";
import { fileSha256 } from "./crypto.ts";
import {
  addNavLink,
  applyFileChange,
  requestedPage,
  visibleText,
  guardUnrelatedMain,
} from "./change-html.ts";
import type { PortalFile } from "./types.ts";

const file = (path: string, html: string): PortalFile => {
  const bytes = Buffer.from(html);
  return { path, type: "text/html; charset=utf-8", bytes, sha256: fileSha256(bytes) };
};

const homeHtml = `<!doctype html><html><head><title>Home | Rocket Salsa</title></head>
<body>
<header class="site-header"><div class="wrap bar">
  <a class="brand" href="./">Rocket Salsa</a>
  <nav class="site-nav" aria-label="Main"><a href="./" aria-current="page">Home</a><a href="about/">About</a><a href="salsa/">The Salsa</a><a href="contact/">Contact</a></nav>
  <a class="btn primary header-cta" href="contact/">Get the salsa</a>
  <details class="menu"><summary>Menu</summary><div class="menu-list"><a href="./" aria-current="page">Home</a><a href="about/">About</a><a href="salsa/">The Salsa</a><a href="contact/">Contact</a></div></details>
</div></header>
<main id="main">
  <section class="sec s-hero-photo"><div class="hero-copy"><span class="eyebrow">Edmond, Oklahoma</span><h1>Rocket Salsa: pure fire in every jar</h1><p class="lead">All-fresh jalapeños from Edmond, Oklahoma.</p></div></section>
</main>
<footer class="site-footer"><div class="wrap"><h4>Pages</h4><ul><li><a href="./">Home</a></li><li><a href="about/">About</a></li><li><a href="salsa/">The Salsa</a></li><li><a href="contact/">Contact</a></li></ul></div></footer>
</body></html>`;

const aboutHtml = `<!doctype html><html><head><title>About | Rocket Salsa</title></head>
<body>
<header class="site-header"><div class="wrap bar">
  <a class="brand" href="../">Rocket Salsa</a>
  <nav class="site-nav" aria-label="Main"><a href="../">Home</a><a href="../about/" aria-current="page">About</a><a href="../salsa/">The Salsa</a><a href="../contact/">Contact</a></nav>
  <details class="menu"><summary>Menu</summary><div class="menu-list"><a href="../">Home</a><a href="../about/">About</a><a href="../salsa/">The Salsa</a><a href="../contact/">Contact</a></div></details>
</div></header>
<main id="main"><section><h1>About</h1><p>Based in Edmond, Oklahoma.</p></section></main>
<footer class="site-footer"><div class="wrap"><h4>Pages</h4><ul><li><a href="../">Home</a></li><li><a href="../about/">About</a></li><li><a href="../salsa/">The Salsa</a></li><li><a href="../contact/">Contact</a></li></ul></div></footer>
</body></html>`;

function jpegBytes(): Buffer {
  const width = 400, height = 300;
  const data = Buffer.alloc(width * height * 4, 180);
  for (let i = 0; i < data.length; i += 4) data[i + 3] = 255;
  return Buffer.from(jpeg.encode({ data, width, height }, 80).data);
}

test("requestedPage reads Bob's products-page wording", () => {
  assert.deepEqual(requestedPage("Add this jar to a products page."), { slug: "products", label: "Products" });
  assert.equal(requestedPage("Make the headline shorter"), undefined);
});

test("addNavLink puts Products before Contact and does not duplicate", () => {
  const once = addNavLink(homeHtml, "home", "products", "Products");
  assert.match(once, /<nav class="site-nav"[^>]*>[\s\S]*<a href="products\/">Products<\/a><a href="contact\/">Contact<\/a>/);
  assert.match(once, /<h4>Pages<\/h4><ul>[\s\S]*<li><a href="products\/">Products<\/a><\/li><li><a href="contact\/">Contact<\/a>/);
  const twice = addNavLink(once, "home", "products", "Products");
  assert.equal((twice.match(/href="products\/"/g) || []).length, (once.match(/href="products\/"/g) || []).length);
});

test("adding a jar to a products page creates products/index.html, media/, and nav; leaves Edmond copy alone", () => {
  const start = [file("index.html", homeHtml), file("about/index.html", aboutHtml)];
  const result = applyFileChange({
    files: start,
    wish: "Add this jar to a products page.",
    images: [{ name: "rocketsalsa-jar.jpg", type: "image/jpeg", bytes: jpegBytes() }],
  });
  assert.ok(result.changed.includes("products/index.html"));
  assert.ok(result.changed.some((p) => p.startsWith("media/") && p.endsWith(".jpg")));
  assert.equal(result.previewPath, "products/index.html");
  const products = result.files.find((f) => f.path === "products/index.html")!.bytes.toString("utf8");
  assert.match(products, /<title>Products \| Rocket Salsa<\/title>/);
  assert.match(products, /src="\.\.\/media\/rocketsalsa-jar\.jpg"/);
  assert.match(products, /<h1>Products<\/h1>/);
  const home = result.files.find((f) => f.path === "index.html")!.bytes.toString("utf8");
  assert.match(home, /href="products\/">Products</);
  assert.match(home, /Edmond, Oklahoma/);
  assert.match(home, /Rocket Salsa: pure fire in every jar/);
  assert.doesNotMatch(home, /Launch a message/);
  const about = result.files.find((f) => f.path === "about/index.html")!.bytes.toString("utf8");
  assert.match(about, /href="\.\.\/products\/">Products</);
  assert.match(about, /Based in Edmond, Oklahoma/);
  assert.match(result.summary, /products/i);
});

test("the city guard restores main copy the owner did not ask to change", () => {
  const original = file("index.html", homeHtml);
  const rewritten = homeHtml.replace("Edmond, Oklahoma", "Tulsa, Oklahoma").replace("pure fire in every jar", "Launch a message");
  const guarded = guardUnrelatedMain(original, rewritten, "Add this jar to a products page.");
  assert.equal(guarded.reverted, true);
  assert.match(guarded.html, /Edmond, Oklahoma/);
  assert.match(guarded.html, /pure fire in every jar/);
  assert.doesNotMatch(guarded.html, /Launch a message/);
  assert.doesNotMatch(visibleText(guarded.html), /Tulsa/);
});
