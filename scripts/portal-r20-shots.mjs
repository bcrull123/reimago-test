#!/usr/bin/env node
/**
 * Round 20 screenshots: login, portal home, preview/approve, history, admin Customers.
 * Talks to a sidecar already running at APP_URL. Local test values only.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const outDir = process.argv[2] ?? "/workspace/live-preview-shots/round20";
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

// ---- Admin: sign in, create customer, issue code
await page.goto(`${base}/${cp}`, { waitUntil: "networkidle" });
await page.locator('input[type="password"]').fill(password);
await page.locator('button[type="submit"]').click();
await page.locator("[data-admin-nav]").waitFor({ timeout: 20_000 });
await page.locator('[data-admin-nav-item="customers"]').click();
await page.locator("[data-admin-customers]").waitFor({ timeout: 15_000 });
await page.locator("[data-customer-new]").click();
await page.locator('[data-customer-field="name"]').fill("Rocket Salsa");
await page.locator('[data-customer-field="email"]').fill("bob@example.com");
await page.locator('[data-customer-field="phone"]').fill("+14055550100");
await page.locator('[data-customer-field="made_site_id"]').fill("3c8477d8060354bd");
await page.locator('[data-customer-field="live_domain"]').fill("rocketsalsa.com");
await page.locator('[data-customer-field="host"]').fill("sftp.example.test");
await page.locator('[data-customer-field="username"]').fill("demo");
await page.locator('[data-customer-field="web_root"]').fill("/public_html");
await page.locator("[data-customer-save]").click();
await page.locator("[data-customer-row]").first().waitFor({ timeout: 15_000 });
await shotPair(page, "admin-customers");
const issue = page.locator("[data-customer-issue]").first();
await issue.click();
await page.locator("[data-customer-code]").waitFor({ timeout: 15_000 });
await shotPair(page, "admin-customers-code");
const code = (await page.locator("[data-customer-code-value]").innerText()).trim();
const link = (await page.locator("[data-customer-code-link]").innerText()).trim();
console.log("issued code length", code.length);

// ---- Portal login
const portal = await context.newPage();
await portal.goto(`${base}/portal`, { waitUntil: "networkidle" });
await portal.locator("[data-portal-login]").waitFor();
await shotPair(portal, "portal-login");
await portal.locator("[data-portal-email]").fill("bob@example.com");
await portal.locator("[data-portal-send]").click();
await portal.locator("[data-portal-code]").waitFor({ timeout: 15_000 });
await shotPair(portal, "portal-code");
await portal.locator("[data-portal-code]").fill(code);
await portal.locator("[data-portal-verify]").click();
await portal.locator("[data-portal-home]").waitFor({ timeout: 30_000 });
await shotPair(portal, "portal-home");

// change request
await portal.locator("[data-portal-change-text]").fill("Change Saturday hours to 11am to 9pm.");
await portal.locator("[data-portal-change-submit]").click();
await portal.locator("[data-portal-preview]").waitFor({ timeout: 60_000 });
await portal.waitForTimeout(500);
await shotPair(portal, "portal-preview");
await portal.locator("text=Back to your site").click();
await portal.locator("[data-portal-history]").waitFor();
await portal.locator("[data-portal-history]").scrollIntoViewIfNeeded();
await shotPair(portal, "portal-history");

await browser.close();
console.log("done", outDir, "link host only", new URL(link || "http://localhost/portal").pathname);
