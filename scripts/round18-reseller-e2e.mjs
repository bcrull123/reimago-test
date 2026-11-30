#!/usr/bin/env node
/**
 * Round 18 E2E — keyless reseller mode, master + reseller on two local ports.
 *
 *   master:   PREVIEW_MOCK=1 ADMIN_PATH=… ADMIN_PASSWORD=… REPLY_WEBHOOK_URL=http://localhost:9998/hook REPLY_WEBHOOK_KEY=…  (port 8091)
 *   reseller: REIMAGO_MASTER_URL=http://localhost:8091 REIMAGO_SITE_KEY=<code from admin → Sites>, nothing else      (port 8092)
 *
 * Checks: reseller shows only the site's brand; a full redesign runs through the master; previews load on the
 * reseller's own domain; Choose → lead stored on the master tagged with the site, webhook payload carries the
 * reseller's links and site name; reseller has no admin / setup; master's own home page is unchanged; pause works.
 *
 *   MASTER_URL=http://localhost:8091 RESELLER_URL=http://localhost:8092 ADMIN_PATH=… ADMIN_PASSWORD=… node scripts/round18-reseller-e2e.mjs https://www.cafe501.com/ live-preview-shots/round18
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const target = process.argv[2] ?? "https://www.cafe501.com/";
const outDir = process.argv[3] ?? "live-preview-shots/round18";
const master = process.env.MASTER_URL ?? "http://localhost:8091";
const reseller = process.env.RESELLER_URL ?? "http://localhost:8092";
const adminPath = process.env.ADMIN_PATH ?? "cp-local-test";
const adminPassword = process.env.ADMIN_PASSWORD ?? "";
const hookLog = process.env.MOCK_WEBHOOK_LOG ?? "/tmp/r18-hook.jsonl";
const deliveryLog = process.env.MOCK_DELIVERY_LOG ?? "/tmp/r18-delivery.jsonl";
const resellerStore = process.env.RESELLER_STORE ?? "/tmp/r18-reseller-store";
mkdirSync(outDir, { recursive: true });
const results = {};
const check = (name, ok, detail = "") => {
  results[name] = { ok: Boolean(ok), detail };
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
const page = await ctx.newPage();
// r17a: Formcarry + the owner copy are posted by the MASTER (FORMCARRY_ENDPOINT / LEAD_NOTIFY_ENDPOINT → local mock
// scripts/mock-lead-delivery.mjs). The browser must never post a lead itself.
const browserFormPosts = [];
await ctx.route(/formcarry\.com|formsubmit\.co/, async (route) => {
  browserFormPosts.push(route.request().url());
  await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
});
const deliveries = () => (existsSync(deliveryLog) ? readFileSync(deliveryLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const deliveriesBefore = deliveries().length;
const masterCalls = [];
page.on("request", (r) => {
  if (r.url().startsWith(master)) masterCalls.push(r.url());
});

// 1. Reseller home: the site's brand only.
await page.goto(reseller, { waitUntil: "networkidle" });
const homeText = await page.locator("body").innerText();
await page.screenshot({ path: join(outDir, "01-reseller-home.png"), fullPage: true });
check("reseller title is the site name", (await page.title()) === "SiteSucker", await page.title());
// The platform's share-card tags (og:title / apple-mobile-web-app-title from src/lib/og/site.json) are baked by Grok
// Build at build time; they're reported separately (see RESELLER_SETUP.md), not part of the visible page.
const html = (await page.content()).replace(/<meta (property="og:[^"]*"|name="(twitter|apple-mobile-web-app)[^"]*") content="[^"]*">/g, "");
const leak = (homeText + html).match(/.{0,40}(reimago|catalog\.com|quail springs|753-5300).{0,40}/i);
check("reseller page has no Reimago branding", !leak, leak ? leak[0] : "");
const og = (await page.content()).match(/property="og:title" content="([^"]*)"/)?.[1] ?? "";
results["info: platform share-card og:title"] = { ok: true, detail: og };
check("reseller footer shows its contact", /hello@sitesucker\.com/.test(homeText));

// Usage before (the master's admin API).
await ctx.request.post(`${master}/${adminPath}/api/login`, { headers: { "x-rmg-admin": "1" }, data: { password: adminPassword } });
const usageNow = async () => ((await (await ctx.request.get(`${master}/${adminPath}/api/sites`)).json()).sites ?? []).find((x) => x.name === "SiteSucker")?.usage ?? {};
const before = await usageNow();

// 2. Full redesign through the master.
const started = Date.now();
await page.locator('[data-mode="reimagine"]').click();
await page.locator("#site-url").fill(target);
await page.locator("#site-email").fill("e2e-reseller@example.com");
await page.locator("#site-notes").fill("Keep the black brand, show the food, and make a clear menu button.");
await page.locator('input[type="checkbox"]').filter({ hasNot: page.locator("[name]") }).last().check();
await page.getByRole("button", { name: /Reimagine (my site|& Build)/i }).click();
await page.locator("[data-look]").nth(2).waitFor({ timeout: 400_000 });
await page.locator('[role="status"]').waitFor({ state: "detached", timeout: 200_000 }).catch(() => undefined);
await page.waitForTimeout(4000);
const seconds = Math.round((Date.now() - started) / 1000);
await page.screenshot({ path: join(outDir, "02-reseller-looks.png") });
check("3 looks came back through the master", (await page.locator("[data-look]").count()) >= 3, `${seconds}s`);
check("browser never called the master directly", masterCalls.length === 0, `${masterCalls.length} calls`);
const frameSrcs = await page.locator("iframe").evaluateAll((els) => els.map((e) => e.getAttribute("src") ?? ""));
check("preview iframes are on the reseller's domain", frameSrcs.length > 0 && frameSrcs.every((s) => s.startsWith("/") || s.startsWith(reseller)), frameSrcs.slice(0, 3).join(" | "));

// 3. Choose a look → lead + webhook.
const card = page.locator("[data-look]").first();
const lookId = await card.getAttribute("data-look");
await card.getByRole("button", { name: /^(Chosen|Choose this look)$/ }).first().click();
await page.getByText(/check your email|inbox|on its way|email you shortly/i).first().waitFor({ timeout: 300_000 });
await page.waitForTimeout(6000);
await page.screenshot({ path: join(outDir, "03-reseller-chosen.png") });
const newDeliveries = deliveries().slice(deliveriesBefore);
const fc = newDeliveries.filter((d) => d.path.startsWith("/fc")).at(-1)?.fields ?? {};
const ownerCopy = newDeliveries.filter((d) => d.path.startsWith("/notify")).at(-1)?.fields ?? {};
check("browser never posted the lead itself", browserFormPosts.length === 0, `${browserFormPosts.length} posts`);
check("master posted Formcarry naming the reseller site", fc.site_name === "SiteSucker" && fc.site_url === reseller && String(fc.preview_url ?? "").startsWith(`${reseller}/made/`), JSON.stringify({ site_name: fc.site_name, site_url: fc.site_url, preview_url: fc.preview_url }));
check("master sent the owner copy naming the site", ownerCopy.site_name === "SiteSucker", String(ownerCopy._subject ?? ""));
const posts = existsSync(hookLog) ? readFileSync(hookLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const payload = posts.at(-1)?.payload ?? {};
check("webhook sent by the master with its key", posts.at(-1)?.authOk === true, `status ${posts.at(-1)?.status}`);
check("webhook payload carries the site", payload.site_name === "SiteSucker" && payload.site_lead_email === "bob@example.com", `${payload.site_name} / ${payload.site_id}`);
check("emailed preview link is on the reseller's domain", String(payload.preview_url ?? "").startsWith(`${reseller}/made/`), payload.preview_url);

// 4. The emailed link opens on the reseller (proxied from the master) with the reseller byline.
const preview = await ctx.newPage();
const resp = await preview.goto(String(payload.preview_url || `${reseller}/made/${lookId}`), { waitUntil: "networkidle" });
const previewHtml = await preview.content();
await preview.screenshot({ path: join(outDir, "04-reseller-preview-page.png") });
check("preview page opens on the reseller", resp?.status() === 200, `HTTP ${resp?.status()}`);
check("preview page never says Reimago", !/Reimago/.test(previewHtml), /Preview by SiteSucker/.test(previewHtml) ? "Preview by SiteSucker" : "");
const img = await preview.locator("img").first().getAttribute("src").catch(() => null);
if (img) {
  const r = await ctx.request.get(new URL(img, preview.url()).href);
  check("preview images load through the reseller", r.status() === 200, `${img.slice(0, 60)} → ${r.status()}`);
}

// 5. Reseller has no admin or setup; nothing stored on the reseller.
const setup = await ctx.request.get(`${reseller}/setup`);
const cp = await ctx.request.get(`${reseller}/${adminPath}`);
check("reseller /setup is not found", setup.status() === 404, `HTTP ${setup.status()}`);
check("reseller has no control panel", cp.status() === 404, `HTTP ${cp.status()}`);
const stored = existsSync(resellerStore) ? readdirSync(resellerStore) : [];
check("reseller stored nothing itself", stored.length === 0, `${stored.length} files`);

// 6. Master admin: Sites usage + lead tagged with the site.
const admin = await ctx.newPage();
await admin.goto(`${master}/${adminPath}`, { waitUntil: "networkidle" });
if (await admin.locator("#admin-password").count()) {
  await admin.locator("#admin-password").fill(adminPassword);
  await admin.getByRole("button", { name: /Sign in/ }).click();
}
await admin.locator("[data-lead-row]").first().waitFor({ timeout: 30_000 });
const leadText = await admin.locator("[data-lead-site]").first().innerText().catch(() => "");
check("lead on the master is tagged with the site", /SiteSucker/.test(leadText), leadText);
await admin.screenshot({ path: join(outDir, "05-master-leads.png") });
await admin.locator('[data-admin-nav-item="sites"]').first().click();
await admin.locator("[data-site-row]").first().waitFor({ timeout: 15_000 });
const siteRow = admin.locator("[data-site-row]").filter({ hasText: "SiteSucker" }).first();
const usage = await siteRow.locator("[data-site-usage]").innerText();
const after = await usageNow();
check("site usage counted (+1 redesign, +1 lead)", after.redesigns - before.redesigns === 1 && after.leads - before.leads === 1 && after.calls > before.calls, `${usage} (before ${JSON.stringify(before)})`);
await admin.screenshot({ path: join(outDir, "06-master-sites.png"), fullPage: true });

// 7. Pause → the reseller says so; resume.
await siteRow.locator("[data-site-pause]").click();
await admin.waitForTimeout(1500);
// The key cache on the master is 30 s; status changes clear it, so the next relayed call sees "paused".
await page.reload({ waitUntil: "networkidle" });
await page.locator('[data-mode="reimagine"]').click().catch(() => undefined);
await page.locator("#site-url").fill("https://example.com/");
await page.locator("#site-email").fill("e2e-reseller@example.com");
await page.locator('input[type="checkbox"]').filter({ hasNot: page.locator("[name]") }).last().check().catch(() => undefined);
await page.getByRole("button", { name: /Reimagine (my site|& Build)/i }).click();
const pausedMsg = await page.getByText(/paused/i).first().waitFor({ timeout: 60_000 }).then(() => true).catch(() => false);
await page.screenshot({ path: join(outDir, "07-reseller-paused.png") });
check("paused site tells the visitor", pausedMsg);
await siteRow.getByRole("button", { name: "Resume" }).click();
await admin.waitForTimeout(1000);

// 8. The master's own home page is unchanged (house brand).
const home = await ctx.newPage();
await home.goto(master, { waitUntil: "networkidle" });
await home.screenshot({ path: join(outDir, "08-master-home.png") });
check("master home keeps the house brand", (await home.title()) === "Reimago" && /sales@reimago\.ai/.test(await home.content()), await home.title());

await browser.close();
const failed = Object.entries(results).filter(([, r]) => !r.ok).map(([k]) => k);
writeFileSync(join(outDir, "summary.json"), JSON.stringify({ target, seconds, results, failed }, null, 2));
console.log(failed.length ? `FAILED: ${failed.join(", ")}` : "ALL PASS");
process.exit(failed.length ? 1 : 0);
