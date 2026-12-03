#!/usr/bin/env node
/**
 * Round 24 screenshots: portal change request with a jar photo, review opens
 * on the new Products page. Talks to an isolated sidecar (no real publish).
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const outDir = process.argv[2] ?? "/workspace/live-preview-shots/round24";
const base = process.env.APP_URL ?? "http://127.0.0.1:8093";
const email = process.env.PORTAL_SEED_EMAIL || "r24-bob@example.com";
const password = process.env.PORTAL_SEED_PASSWORD || "correct-horse-battery";
const jarPath = process.env.JAR_PATH ?? "/workspace/bob-feedback/rocketsalsa-jar.jpg";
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

const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
await page.goto(`${base}/portal`, { waitUntil: "networkidle" });
await page.locator("[data-portal-login]").waitFor({ timeout: 20_000 });
await page.locator("[data-portal-email]").fill(email);
await page.locator("[data-portal-password]").fill(password);
await page.locator("[data-portal-signin]").click();
await page.locator("[data-portal-home]").waitFor({ timeout: 30_000 });
await page.locator("[data-portal-change-text]").fill("Add this jar to a products page.");
await page.locator("[data-portal-change-image]").setInputFiles(jarPath);
await shotPair(page, "portal-change-form");

await page.locator("[data-portal-change-submit]").click();
await page.locator("[data-portal-preview]").waitFor({ timeout: 60_000 });
await page.locator("[data-portal-preview-frame]").waitFor({ timeout: 20_000 });
await page.waitForTimeout(800);
await shotPair(page, "portal-review");

// Close-up of the products preview (the iframe)
const frame = page.frameLocator("[data-portal-preview-frame]");
await frame.locator("h1, img, body").first().waitFor({ timeout: 15_000 }).catch(() => undefined);
await page.locator("[data-portal-preview-frame]").screenshot({ path: join(outDir, "portal-review-products-desktop.png") });
await page.setViewportSize({ width: 390, height: 844 });
await page.locator("[data-portal-preview-frame]").scrollIntoViewIfNeeded();
await page.screenshot({ path: join(outDir, "portal-review-products-mobile.png"), fullPage: false });

// Also open the preview URL directly if we can read it
const src = await page.locator("[data-portal-preview-frame]").getAttribute("src");
console.log("preview src", src);
if (src) {
  const url = src.startsWith("http") ? src : `${base}${src}`;
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(outDir, "products-page-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(outDir, "products-page-mobile.png"), fullPage: true });
}

await browser.close();
console.log("done", outDir);
