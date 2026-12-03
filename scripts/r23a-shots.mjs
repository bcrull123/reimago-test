#!/usr/bin/env node
/**
 * Round 23a screenshots: Build a New Site with an uploaded Rocket Salsa logo,
 * “I have a domain” rocketsalsa.com, and style notes “Make this site awesome and yummy”.
 * Talks to a sidecar already running at APP_URL. Local test values only.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const outDir = process.argv[2] ?? "/workspace/live-preview-shots/round23a";
const base = process.env.APP_URL ?? "http://127.0.0.1:8093";
const logoPath = process.env.LOGO_PATH ?? "/tmp/r23-compare/made-logo.png";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });

async function shotPair(page, name) {
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.screenshot({ path: join(outDir, `${name}-desktop.png`), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(outDir, `${name}-mobile.png`), fullPage: true });
  await page.setViewportSize({ width: 1400, height: 950 });
  console.log("shot", name);
}

const context = await browser.newContext({ viewport: { width: 1400, height: 950 } });
const page = await context.newPage();
await page.goto(base + "/", { waitUntil: "networkidle" });
await page.locator('[data-mode="newsite"]').click();
await page.locator("#ns-name").waitFor({ timeout: 20_000 });
await page.locator("#ns-name").fill("Rocket Salsa");
await page.locator("#ns-location").fill("Pauls Valley, Oklahoma");
await page.locator("#ns-what").fill("We make the best salsa using all fresh ingredients, jalapenos, tomatoes, onions, garlic, Cheyenne and other wonderful ingredients");
await page.locator("#ns-style").fill("Make this site awesome and yummy");
await page.locator("#ns-logo").setInputFiles({ name: "RocketSalsa-Logo-2-4.png", mimeType: "image/png", buffer: readFileSync(logoPath) });
await page.getByLabel("I have a domain").check();
await page.locator("#ns-domain").fill("rocketsalsa.com");
await page.locator("#ns-email").fill("bob@example.com");
await page.locator("[data-new-site-form] input[type=checkbox]").last().check();
await shotPair(page, "new-site-form");

await page.locator("[data-build-new-site]").click();
await page.locator("[data-look]").nth(2).waitFor({ timeout: 400_000 });
await page.locator('[role="status"]').waitFor({ state: "detached", timeout: 120_000 }).catch(() => undefined);
await page.locator("[data-look]").first().scrollIntoViewIfNeeded();
await shotPair(page, "looks");

// Open the first look preview for a closer look at the header logo and hero.
const previewBtn = page.locator("[data-look]").first().getByRole("button", { name: "Preview", exact: true });
if (await previewBtn.count()) {
  await previewBtn.click();
  const frame = page.frameLocator("iframe").first();
  await frame.locator("header, .site-header, body").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(800);
  await shotPair(page, "look-preview");
}


const looks = page.locator("[data-look]");
const n = await looks.count();
for (let i = 0; i < n; i++) {
  await looks.nth(i).screenshot({ path: join(outDir, `look-${i + 1}-desktop.png`) });
}
const section = page.locator("[data-looks], [data-look-grid]").first();
if (await section.count()) {
  await section.scrollIntoViewIfNeeded();
  await section.screenshot({ path: join(outDir, "looks-section-desktop.png") });
}
await page.setViewportSize({ width: 390, height: 844 });
for (let i = 0; i < n; i++) {
  await looks.nth(i).scrollIntoViewIfNeeded();
  await looks.nth(i).screenshot({ path: join(outDir, `look-${i + 1}-mobile.png`) });
}
await looks.first().scrollIntoViewIfNeeded();
await page.screenshot({ path: join(outDir, "looks-section-mobile.png"), fullPage: false });
await page.setViewportSize({ width: 1400, height: 950 });

await browser.close();
console.log("done", outDir);
