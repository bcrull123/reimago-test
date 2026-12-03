import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const outDir = process.argv[2] ?? "/workspace/live-preview-shots/round26a";
mkdirSync(outDir, { recursive: true });
const html = pathToFileURL("/tmp/r26a-shots/admin-settings-backup.html").href;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
await page.goto(html, { waitUntil: "networkidle" });
await page.locator("[data-admin-backup]").waitFor();
await page.screenshot({ path: join(outDir, "admin-settings-backup-desktop.png"), fullPage: true });
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(outDir, "admin-settings-backup-mobile.png"), fullPage: true });
await browser.close();
console.log("wrote", outDir);
