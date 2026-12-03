#!/usr/bin/env node
/**
 * Round 22 screenshots: sign-in + create-account (same page, no tabs),
 * empty state, linked site picker, admin registered accounts.
 * Talks to a sidecar already running at APP_URL. Local test values only.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const outDir = process.argv[2] ?? "/workspace/live-preview-shots/round22";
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
const stamp = Date.now();
const accountEmail = `ann-${stamp}@example.com`;
const accountPassword = "correct-horse-battery";
const customerEmail = `sites-${stamp}@example.com`;

// ---- Portal: Sign in card first, Create account directly below, both visible
await page.goto(`${base}/portal`, { waitUntil: "networkidle" });
await page.locator("[data-portal-login]").waitFor({ timeout: 20_000 });
await page.locator("[data-portal-register]").waitFor({ timeout: 10_000 });
await shotPair(page, "portal-sign-in-and-register");

// ---- Create account → empty state
await page.locator("[data-portal-register-name]").fill("Ann Example");
await page.locator("[data-portal-register-email]").fill(accountEmail);
await page.locator("[data-portal-register-password]").fill(accountPassword);
await page.locator("[data-portal-register-confirm]").fill(accountPassword);
await page.locator("[data-portal-register-submit]").click();
await page.locator("[data-portal-empty]").waitFor({ timeout: 30_000 });
await shotPair(page, "portal-empty-state");

// ---- Admin: customer with two sites, then link the registered account
const admin = await context.newPage();
await admin.goto(`${base}/${cp}`, { waitUntil: "networkidle" });
await admin.locator('input[type="password"]').fill(password);
await admin.locator('button[type="submit"]').click();
await admin.locator("[data-admin-nav]").waitFor({ timeout: 20_000 });
await admin.locator('[data-admin-nav-item="customers"]').click();
await admin.locator("[data-admin-customers]").waitFor({ timeout: 15_000 });
await admin.locator("[data-customer-new]").click();
await admin.locator('[data-customer-field="name"]').fill("Rocket Salsa");
await admin.locator('[data-customer-field="email"]').fill(customerEmail);
await admin.locator('[data-customer-field="made_site_id"]').fill("3c8477d8060354bd");
await admin.locator('[data-customer-field="live_domain"]').fill("rocketsalsa.example");
await admin.locator("[data-customer-save]").click();
await admin.locator("[data-customer-row]").first().waitFor({ timeout: 15_000 });
const edit = admin.locator("[data-customer-row]").first().locator("button:visible", { hasText: "Edit" }).first();
await edit.click();
await admin.locator("[data-customer-sites]").waitFor({ timeout: 10_000 });
await admin.locator("[data-site-link-new]").click();
await admin.locator("[data-site-form]").waitFor();
await admin.locator('[data-site-field="made_site_id"]').fill("dddddddddddddddd");
await admin.locator('[data-site-field="live_domain"]').fill("second-preview.example");
await admin.locator("[data-site-save]").click();
await admin.locator("[data-site-row]").nth(1).waitFor({ timeout: 15_000 });

await admin.locator("[data-admin-accounts]").scrollIntoViewIfNeeded();
await admin.locator("[data-admin-account]").first().waitFor({ timeout: 15_000 });
const linkSelect = admin.locator("[data-account-link-customer]").first();
await linkSelect.selectOption({ index: 1 });
await admin.locator("[data-account-link]").first().click();
await admin.locator("[data-admin-accounts]").locator("text=Yes").first().waitFor({ timeout: 15_000 });
const cancel = admin.locator("button", { hasText: "Cancel" }).first();
if (await cancel.count()) await cancel.click();
await admin.locator("[data-admin-accounts]").scrollIntoViewIfNeeded();
await shotPair(admin, "admin-accounts");

// ---- Portal, still signed in: reload should now show the picker
await page.goto(`${base}/portal`, { waitUntil: "networkidle" });
await page.locator("[data-portal-picker]").waitFor({ timeout: 30_000 });
await shotPair(page, "portal-picker");

await browser.close();
console.log("done", outDir);
