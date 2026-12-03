#!/usr/bin/env node
/**
 * Round 21 screenshots: home consent, mailing list, portal picker, admin link-another-site.
 * Talks to a sidecar already running at APP_URL. Local test values only.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const outDir = process.argv[2] ?? "/workspace/live-preview-shots/round21";
const base = process.env.APP_URL ?? "http://127.0.0.1:8093";
const cp = process.env.ADMIN_PATH;
const password = process.env.ADMIN_PASSWORD;
if (!cp || !password) {
  console.error("Set ADMIN_PATH and ADMIN_PASSWORD for the sidecar.");
  process.exit(2);
}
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

// ---- Home: Reimagine tab consent line
await page.goto(base + "/", { waitUntil: "networkidle" });
await page.locator("#site-email").waitFor({ timeout: 20_000 });
await page.locator("#site-email").scrollIntoViewIfNeeded();
await page.locator("[data-marketing-consent]").first().waitFor();
await shotPair(page, "home-reimagine-consent");

// ---- Home: Build a New Site tab
const newTab = page.locator("button, [role='tab'], a").filter({ hasText: /build a new site/i }).first();
if (await newTab.count()) {
  await newTab.click();
  await page.locator("#ns-email").waitFor({ timeout: 10_000 });
  await page.locator("#ns-email").scrollIntoViewIfNeeded();
  await page.locator("#ns-marketing-consent").waitFor();
  await shotPair(page, "home-newsite-consent");
}

// ---- Admin: sign in, mailing list, customers + link another site
await page.goto(`${base}/${cp}`, { waitUntil: "networkidle" });
await page.locator('input[type="password"]').fill(password);
await page.locator('button[type="submit"]').click();
await page.locator("[data-admin-nav]").waitFor({ timeout: 20_000 });

await page.locator('[data-admin-nav-item="mailing"]').click();
await page.locator("[data-admin-mailing]").waitFor({ timeout: 15_000 });
await shotPair(page, "admin-mailing-list");

await page.locator('[data-admin-nav-item="customers"]').click();
await page.locator("[data-admin-customers]").waitFor({ timeout: 15_000 });
await page.locator("[data-customer-new]").click();
await page.locator('[data-customer-field="name"]').fill("Bob Crull");
await page.locator('[data-customer-field="email"]').fill("bob@example.com");
await page.locator('[data-customer-field="made_site_id"]').fill("3c8477d8060354bd");
await page.locator('[data-customer-field="live_domain"]').fill("rocketsalsa.com");
const saved = page.locator("[data-customer-row]").first();
await page.locator("[data-customer-save]").click();
try {
  await saved.waitFor({ timeout: 8_000 });
} catch {
  // Email may already exist from a prior shot run — open the first row.
  await page.locator("[data-customer-row]").first().waitFor({ timeout: 15_000 });
}
const edit = page.locator("[data-customer-row]").first().locator("button:visible", { hasText: "Edit" }).first();
await edit.click();
await page.locator("[data-customer-sites]").waitFor({ timeout: 10_000 });
await page.locator("[data-site-link-new]").click();
await page.locator("[data-site-form]").waitFor();
await page.locator('[data-site-field="made_site_id"]').fill("dddddddddddddddd");
await page.locator('[data-site-field="live_domain"]').fill("new-preview.example");
await shotPair(page, "admin-link-another-site");
await page.locator("[data-site-save]").click();
await page.locator("[data-site-row]").nth(1).waitFor({ timeout: 15_000 });

const issue = page.locator("[data-customer-issue]:visible").first();
await issue.click();
await page.locator("[data-customer-code]").waitFor({ timeout: 15_000 });
const code = (await page.locator("[data-customer-code-value]").innerText()).trim();

// ---- Portal picker
const portal = await context.newPage();
await portal.goto(`${base}/portal`, { waitUntil: "networkidle" });
await portal.locator("[data-portal-email]").fill("bob@example.com");
await portal.locator("[data-portal-send]").click();
await portal.locator("[data-portal-code]").waitFor({ timeout: 15_000 });
await portal.locator("[data-portal-code]").fill(code);
await portal.locator("[data-portal-verify]").click();
await portal.locator("[data-portal-picker]").waitFor({ timeout: 30_000 });
await shotPair(portal, "portal-picker");

// mailing list should now show the verified email
await page.locator('[data-admin-nav-item="mailing"]').click();
await page.locator("[data-admin-mailing]").waitFor({ timeout: 15_000 });
await page.waitForTimeout(500);
await shotPair(page, "admin-mailing-list-verified");

await browser.close();
console.log("done", outDir);
