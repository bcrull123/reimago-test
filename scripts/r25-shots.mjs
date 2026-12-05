#!/usr/bin/env node
/**
 * Round 25 screenshots: portal shell (Account, Manage sites, Manage DNS),
 * DNS step-up modal, and admin Leads / White-label. Isolated sidecar only.
 * Mock data. Never talks to a real host or payment provider.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const outDir = process.argv[2] ?? "/workspace/live-preview-shots/round25";
const base = process.env.APP_URL ?? "http://127.0.0.1:8093";
const email = process.env.PORTAL_SEED_EMAIL || "r25-bob@example.com";
const password = process.env.PORTAL_SEED_PASSWORD || "correct-horse-battery";
const cp = process.env.ADMIN_PATH;
const adminPassword = process.env.ADMIN_PASSWORD;
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });

async function shotPair(name) {
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.screenshot({ path: join(outDir, `${name}-desktop.png`), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(outDir, `${name}-mobile.png`), fullPage: true });
  await page.setViewportSize({ width: 1400, height: 950 });
  console.log("shot", name);
}

// ---- Portal
await page.goto(`${base}/portal`, { waitUntil: "networkidle" });
await page.locator("[data-portal-login]").waitFor({ timeout: 20_000 });
await page.locator("[data-portal-email]").fill(email);
await page.locator("[data-portal-password]").fill(password);
await page.locator("[data-portal-signin]").click();
await page.locator("[data-portal-home], [data-portal-picker], [data-portal-empty]").first().waitFor({ timeout: 30_000 });
await page.locator("[data-portal-shell]").waitFor({ timeout: 10_000 });
await shotPair("portal-manage-sites");

await page.setViewportSize({ width: 390, height: 844 });
await page.locator("[data-portal-nav-toggle]").click();
await page.locator("[data-portal-nav-drawer]").waitFor({ timeout: 5_000 });
await page.screenshot({ path: join(outDir, "portal-menu-mobile.png"), fullPage: true });
await page.setViewportSize({ width: 1400, height: 950 });
console.log("shot portal-menu-mobile");

await page.locator("[data-portal-nav-aside] [data-portal-nav-account]").click();
await page.locator("[data-portal-account]").waitFor({ timeout: 15_000 });
await shotPair("portal-account");

await page.locator("[data-portal-nav-aside] [data-portal-nav-account]").click();
await page.locator("[data-portal-dns-modal]").waitFor({ timeout: 15_000 });
await shotPair("portal-dns-modal");

await page.locator("[data-portal-dns-password]").fill(password);
await page.locator("[data-portal-dns-confirm]").click();
await page.locator("[data-portal-dns-status]").waitFor({ timeout: 15_000 });
await page.waitForTimeout(400);
await shotPair("portal-dns");

const mxDelete = page.locator("[data-dns-delete]").first();
if (await mxDelete.count()) {
  await mxDelete.click();
  const sensitive = page.locator("[data-portal-dns-sensitive]");
  await sensitive.waitFor({ timeout: 5_000 }).catch(() => undefined);
  if (await sensitive.count()) {
    await shotPair("portal-dns-sensitive-confirm");
    await page.getByRole("button", { name: "Cancel" }).click();
  }
}

// ---- Admin
if (!cp || !adminPassword) {
  console.log("skip admin shots (ADMIN_PATH / ADMIN_PASSWORD not set on this sidecar)");
} else {
  await page.goto(`${base}/${cp}`, { waitUntil: "networkidle" });
  await page.locator("#admin-password").waitFor({ timeout: 20_000 });
  await page.locator("#admin-password").fill(adminPassword);
  await page.locator("[data-admin-login] button[type=submit]").click();
  await page.locator("[data-admin-nav]").waitFor({ timeout: 20_000 });
  const seed = await page.evaluate(async (path) => {
    const res = await fetch(`/${path}/api/leads/demo-seed`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "x-rmg-admin": "1", "content-type": "application/json" },
      body: "{}",
    });
    return { ok: res.ok, status: res.status, body: await res.text() };
  }, cp);
  console.log("admin seed", seed.status, seed.body.slice(0, 200));
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("[data-admin-dedupe]").waitFor({ timeout: 15_000 });
  await shotPair("admin-leads");

  await page.locator("[data-admin-dedupe]").click();
  await page.locator('[data-dialog="admin-dedupe-confirm"]').waitFor({ timeout: 10_000 });
  await shotPair("admin-leads-dedupe-confirm");
  await page.locator("[data-dialog-confirm]").click();
  await page.locator('[data-dialog="admin-dedupe-result"]').waitFor({ timeout: 10_000 });
  await shotPair("admin-leads-dedupe-result");
  await page.locator("[data-dialog-cancel]").click();

  const del = page.locator("[data-lead-delete]").first();
  if (await del.count()) {
    await del.click();
    await page.locator('[data-dialog="admin-lead-delete-confirm"]').waitFor({ timeout: 10_000 });
    await shotPair("admin-leads-delete-confirm");
    await page.locator("[data-dialog-cancel]").click();
  }

  await page.getByRole("button", { name: "White-label" }).click();
  await page.locator("[data-admin-sites]").waitFor({ timeout: 15_000 });
  await shotPair("admin-white-label");
}

await browser.close();
console.log("done", outDir);
