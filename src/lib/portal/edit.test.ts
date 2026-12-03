import assert from "node:assert/strict";
import { test } from "node:test";
import jpeg from "jpeg-js";
import { credKeyFrom, encryptSecret, fileSha256 } from "./crypto.ts";
import { applyChange } from "./edit.server.ts";
import { createCustomer, listSites, parseCustomerInput, portalSql, saveRequest, saveRequestImage, saveVersion, getRequest, loadFiles } from "./db.server.ts";
import type { PortalFile } from "./types.ts";

const file = (path: string, html: string): PortalFile => {
  const bytes = Buffer.from(html);
  return { path, type: "text/html; charset=utf-8", bytes, sha256: fileSha256(bytes) };
};

const home = `<!doctype html><html><head><title>Home | Rocket Salsa</title></head>
<body>
<header><nav class="site-nav" aria-label="Main"><a href="./">Home</a><a href="about/">About</a><a href="contact/">Contact</a></nav></header>
<main id="main"><span class="eyebrow">Edmond, Oklahoma</span><h1>Rocket Salsa: pure fire in every jar</h1></main>
<footer><h4>Pages</h4><ul><li><a href="./">Home</a></li><li><a href="about/">About</a></li><li><a href="contact/">Contact</a></li></ul></footer>
</body></html>`;

const about = `<!doctype html><html><head><title>About | Rocket Salsa</title></head>
<body>
<header><nav class="site-nav"><a href="../">Home</a><a href="../about/">About</a><a href="../contact/">Contact</a></nav></header>
<main id="main"><h1>About</h1><p>Pauls Valley, Oklahoma is where we work.</p></main>
<footer><h4>Pages</h4><ul><li><a href="../">Home</a></li><li><a href="../about/">About</a></li><li><a href="../contact/">Contact</a></li></ul></footer>
</body></html>`;

async function seeded() {
  await portalSql();
  const parsed = parseCustomerInput({
    name: "Rocket Salsa Test",
    email: `edit-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error(parsed.error);
  const cipher = encryptSecret("test-only-password", credKeyFrom(process.env.SITE_CRED_KEY)!);
  const customer = await createCustomer(parsed.data, cipher);
  const sites = await listSites(customer.id);
  assert.ok(sites[0]);
  return { customer, site: sites[0]! };
}

function jar(): Buffer {
  const width = 600, height = 400;
  const data = Buffer.alloc(width * height * 4, 160);
  for (let i = 0; i < data.length; i += 4) data[i + 3] = 255;
  return Buffer.from(jpeg.encode({ data, width, height }, 80).data);
}

test("applyChange adds a products page and jar photo from the current export, and does not rewrite homepage copy", async () => {
  const { customer, site } = await seeded();
  await saveVersion(customer.id, "published", "live export", [file("index.html", home), file("about/index.html", about)], undefined, site.id);
  const rec = await saveRequest(customer.id, "Add this jar to a products page.", site.id);
  await saveRequestImage(rec.id, "rocketsalsa-jar.jpg", "image/jpeg", jar());
  const result = await applyChange(customer.id, rec.id, "Add this jar to a products page.", site.id);
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error(result.error);
  assert.equal(result.previewPath, "products/index.html");
  assert.ok(result.changed.includes("products/index.html"));
  assert.ok(result.changed.some((p) => p.startsWith("media/")));
  const updated = await getRequest(rec.id);
  assert.equal(updated?.preview_path, "products/index.html");
  assert.equal(updated?.status, "preview");
  const files = await loadFiles(result.previewId);
  const products = files.find((f) => f.path === "products/index.html")!.bytes.toString("utf8");
  assert.match(products, /src="\.\.\/media\/rocketsalsa-jar\.jpg"/);
  const homeAfter = files.find((f) => f.path === "index.html")!.bytes.toString("utf8");
  assert.match(homeAfter, /Edmond, Oklahoma/);
  assert.match(homeAfter, /Rocket Salsa: pure fire in every jar/);
  assert.doesNotMatch(homeAfter, /Launch a message/);
});
