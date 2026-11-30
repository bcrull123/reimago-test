#!/usr/bin/env node
/**
 * Round 17 e2e (mock AI): Your Site, Improved first; Dark Premium middle;
 * Sunlit Cut (bleed hero, not bland Editorial) last. Cafe 501 keeps its black
 * brand, food up front, a clear menu CTA. Swatches match the look. Blurbs
 * start capitalized and aren't cut mid-sentence. No typography-graphic heroes. Black brand is not horror; Applied lines are clean; no junk country-list copy. Look 1 must not show a Section-library / 'AI is not configured' banner. No whiskey/bourbon/spirits bottle layered on a hero; accents are the site's own photos. Runs without FIRECRAWL_API_KEY so the built-in scraper fallback is used.
 *
 *   APP_URL=http://localhost:8090 CHROME_PATH=/usr/bin/google-chrome \
 *     node scripts/round16-e2e.mjs /workspace/live-preview-shots/round17
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const base = process.env.APP_URL || "http://localhost:8090";
const outDir = process.argv[2] || "/workspace/live-preview-shots/round17";
mkdirSync(outDir, { recursive: true });
const checks = [];
const check = (name, pass, detail = "") => {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const context = await browser.newContext({ viewport: { width: 1400, height: 1100 } });
await context.route("**/formcarry.com/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"code":200}' }));

function headingFont(html) {
  return html.match(/--hf:\s*"([^"]+)"/)?.[1] || html.match(/family=([A-Za-z+\-]+)[:&]/)?.[1]?.replace(/\+/g, " ") || "";
}
function h1Of(html) {
  const m = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  return (m?.[1] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function bgOf(html) {
  return (html.match(/--bg:\s*(#[0-9a-fA-F]{3,8})/)?.[1] || "").toLowerCase();
}
function lum(hex) {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (![r, g, b].every(Number.isFinite)) return 1;
  return (r * 299 + g * 587 + b * 114) / 1000 / 255;
}

async function openMode(mode) {
  const page = await context.newPage();
  await page.goto(base, { waitUntil: "networkidle" });
  if (mode === "reimagine") await page.locator('[data-mode="reimagine"]').first().click();
  else await page.locator('[data-mode="newsite"], [data-mode="new_site"], button:has-text("Build a New Site")').first().click();
  return page;
}

async function waitLooks(page, ms = 180_000) {
  await page.locator("[data-look]").nth(2).waitFor({ timeout: ms });
  await page.locator('[role="status"]').waitFor({ state: "detached", timeout: 60_000 }).catch(() => undefined);
  const modal = page.locator("[data-domain-modal]");
  if (await modal.count()) {
    const close = page.locator("[data-domain-close], [data-domain-modal] button:has-text('Skip for now'), [data-domain-modal] button:has-text('Close')").first();
    if (await close.count()) await close.click();
    else await modal.press("Escape").catch(() => undefined);
    await modal.waitFor({ state: "detached", timeout: 10_000 }).catch(() => undefined);
  }
  await page.waitForTimeout(800);
}

async function fillNewSite(page, { name, city, what, style, email = "e2e-test@example.com" }) {
  await page.locator("#ns-name").fill(name);
  await page.locator("#ns-location").fill(city);
  await page.locator("#ns-what").fill(what);
  if (style) await page.locator("#ns-style").fill(style);
  const get = page.getByText(/Explore Domain, Hosting/i).first();
  if (await get.count()) await get.click();
  await page.locator("#ns-email, input[name='email'][type='email']").first().fill(email);
  const terms = page.locator('input[type="checkbox"]').last();
  if (!(await terms.isChecked())) await terms.check();
}

const lookIds = (page) => page.locator("[data-look]").evaluateAll((els) => els.map((e) => e.getAttribute("data-look")));
const bodyOf = async (id) => (await fetch(`${base}/made/${id}`)).text();

async function cardCopy(page) {
  return page.locator("[data-look]").evaluateAll((els) =>
    els.map((el) => {
      const name = (el.querySelector("[data-look-name]")?.textContent || el.querySelector("h3")?.textContent || "").replace(/\s+/g, " ").trim();
      const ps = [...el.querySelectorAll("p")].map((p) => (p.textContent || "").replace(/\s+/g, " ").trim());
      const mood = ps.find((t) => t.length > 40 && !/What would you change|Only this look|Based on your request|Photo:|Art:|Layout:|Changed:/.test(t)) || ps[0] || "";
      const photos = (el.querySelector("[data-look-photos]")?.textContent || "").replace(/\s+/g, " ").trim();
      const swatches = [...el.querySelectorAll("[aria-label='Palette'] span")].map((s) => (s.getAttribute("title") || "").toLowerCase());
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      const applied = (text.match(/Applied:\s*([^]*?)(?=Couldn't|Photo:|Art:|Layout:|How your|Choose this|$)/i) || [,""])[1].trim();
      return { name, mood, photos, title: name, swatches, text, applied };
    }),
  );
}

function assertOrder(cards, label) {
  const names = cards.map((c) => c.name.split("·")[0].trim());
  check(`${label}: exactly 3 looks`, cards.length === 3, JSON.stringify(names));
  check(`${label}: first look is Your Site, Improved`, /your site,\s*improved/i.test(names[0] || ""), names[0]);
  check(`${label}: middle look is Dark Premium`, /dark premium/i.test(names[1] || ""), names[1]);
  check(`${label}: third look is Sunlit Cut (not bland Editorial)`, /sunlit cut/i.test(names[2] || "") && !/^editorial$/i.test(names[2] || ""), names[2]);
  check(`${label}: no Custom Design card`, !cards.some((c) => /custom design/i.test(c.name)), JSON.stringify(names));
  check(`${label}: Improved has no Section-library / AI-not-configured banner`, !/Section-library|AI is not configured|AI homepage failed/i.test(cards[0]?.text || ""), (cards[0]?.text || "").slice(0, 240));
  check(`${label}: blurbs start with a capital and are not cut mid-sentence`, cards.every((c) => !c.mood || (/^[A-Z“"']/.test(c.mood.trim()) && !/\b(the|a|and|of|to|for|with)$/.test(c.mood.trim()))), JSON.stringify(cards.map((c) => c.mood.slice(0, 80))));
  check(`${label}: no lowercase-starting or cream-letterhead blurbs`, !cards.some((c) => /^[a-z]/.test(c.mood.trim()) || /cream letterhead/i.test(c.mood)), JSON.stringify(cards.map((c) => c.mood.slice(0, 80))));
}

async function screenshotLooks(page, ids, prefix) {
  for (let i = 0; i < ids.length; i++) {
    await page.locator(`[data-look="${ids[i]}"]`).scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(outDir, `${prefix}-look-${i + 1}.png`) });
  }
}

// 1. Cafe 501 (the live site Bob tested)
{
  const page = await openMode("reimagine");
  await page.locator("#site-url").fill("https://www.cafe501.com/");
  await page.locator("#site-email").fill("e2e-test@example.com");
  await page.locator("#site-notes").fill("Keep the black brand, show the food, and make a clear menu button.");
  const terms = page.locator('input[type="checkbox"]').last();
  if (!(await terms.isChecked())) await terms.check();
  await page.getByRole("button", { name: /Reimagine (my site|& Build)/i }).click();
  try {
    await waitLooks(page, 180_000);
    const stamp = (await page.locator("[data-build-stamp]").first().textContent().catch(() => "")) || "";
    check("Footer shows Build r17", /Build r17\b/i.test(stamp), stamp.trim());
    const cards = await cardCopy(page);
    check("Cafe 501 Improved has no Section-library / unconfigured-AI banner", !/Section-library|AI is not configured|AI homepage failed/i.test(cards[0]?.text || ""), (cards[0]?.text || "").slice(0, 240));
    check("No look card leaks an internal AI-config error", cards.every((c) => !/AI is not configured on this server|XAI_API_KEY|REIMAGO_GROK_API_KEY/i.test(c.text || "")), cards.map((c) => c.name).join(", "));
    await page.screenshot({ path: join(outDir, "01-cafe501-cards.png"), fullPage: true });
    assertOrder(cards, "Cafe 501");
    check("Cafe 501 Improved blurb keeps the black brand, food, and a clear CTA", /black brand/i.test(cards[0]?.mood || "") && /food/i.test(cards[0]?.mood || "") && /view menu|menu|call button|clear call/i.test(cards[0]?.mood || ""), cards[0]?.mood.slice(0, 180) || "");
    const ids = await lookIds(page);
    const htmls = [];
    for (const id of ids) htmls.push(await bodyOf(id));
    check("Cafe 501 Improved keeps a dark (black) brand", lum(bgOf(htmls[0] || "")) < 0.28, `bg=${bgOf(htmls[0] || "")} lum=${lum(bgOf(htmls[0] || "")).toFixed(3)}`);
    check("Cafe 501 Improved hero is photo-forward with a View Menu (or menu) CTA", /s-hero-photo/.test(htmls[0] || "") && /v-improved/.test(htmls[0] || "") && /View Menu|Menu/i.test(htmls[0] || ""), (htmls[0] || "").match(/<h1[\s\S]*?<\/a>/i)?.[0]?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180) || "no hero");
    check("Cafe 501 Dark Premium stays cinematic and dark", /v-cinematic|s-hero-photo/.test(htmls[1] || "") && lum(bgOf(htmls[1] || "")) < 0.35, `bg=${bgOf(htmls[1] || "")}`);
    check("Cafe 501 Dark Premium swatches are not icy blue or lime", !cards[1]?.swatches.some((c) => /#8cb4ff|#00ff00|#22c55e|#38b620|#32cd32/i.test(c)), JSON.stringify(cards[1]?.swatches));
    check("Cafe 501 Sunlit Cut uses a bleed hero, not a tall serif stack over a small photo", /s-hero-split[^"]*v-bleed/.test(htmls[2] || ""), `h1=${h1Of(htmls[2] || "")} font=${headingFont(htmls[2] || "")}`);
    check("Cafe 501 Sunlit Cut headline is short (not a boulevard paragraph)", h1Of(htmls[2] || "").split(/\s+/).filter(Boolean).length <= 8, h1Of(htmls[2] || ""));
    const foodHero = htmls.every((h) => /s-hero-photo|v-bleed|s-hero-split/.test(h) && /@img:|class="media|bgimg/.test(h));
    check("Cafe 501 every look shows a photo in the hero", foodHero, htmls.map((h, i) => `${i}:${/bgimg|<img/.test(h)}`).join(" "));
    check("No cropped typography graphic (FES ED) as a hero", !htmls.some((h) => /FES ED|fes ed/.test(h)), "");
    const cafeText = cards.map((c) => `${c.text} ${c.applied} ${c.photos}`).join("\n") + "\n" + htmls.join("\n");
    check("Cafe 501: ‘black brand’ does not trigger a horror lean", !/horror\s*\/\s*macabre|horror\s*·|Applied:[^\n]*horror/i.test(cafeText), cards.map((c) => c.applied || "(no applied)").join(" | "));
    check("Cafe 501 Applied line names black brand, food hero, and a menu button — not a garbled keep-photo note", cards.every((c) => /black brand colors/i.test(c.applied) && /food as the hero/i.test(c.applied) && /view menu/i.test(c.applied)), cards.map((c) => c.applied).join(" | "));
    check("Cafe 501: no garbled ‘Couldn't find a black brand, show the food’ note", !/Couldn't find a black brand/i.test(cafeText) && !/no web or AI black brand/i.test(cafeText), cards.map((c) => c.photos).join(" | "));
    check("Cafe 501: no junk country-list or form-validation copy in heroes or cards", !/British Indian Ocean Territory|United States Minor Outlying Islands|A valid selection must be made|Email addresses should follow|Missing a required question|user@domain\.com/i.test(cafeText), "");
    check("Cafe 501 Improved swatches are not Squarespace tooltip red or neon yellow", !cards[0]?.swatches.some((c) => /#f0523d|#ffff00|#00b2ff|#ff0000|#00ff00/i.test(c)), JSON.stringify(cards[0]?.swatches));
    const heroAlts = htmls.map((h) => [...h.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]).join(" ")).join("\n");
    const tileHtml = htmls[2] || "";
    const tiles = [...tileHtml.matchAll(/class="media tile"[\s\S]*?<img\b[^>]*>/gi)].map((m) => m[0]);
    const sunlitImgs = [...tileHtml.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]).join(" ");
    check("Cafe 501 looks have no whiskey/bourbon/spirits bottle in hero art", !/whiskey|whisky|bourbon|liquor|spirits? bottle/i.test(htmls.join("\n") + "\n" + heroAlts + "\n" + (cards.map((c) => c.text).join(" "))), sunlitImgs.slice(0, 240));
    if (tiles.length) {
      check("Cafe 501 Sunlit Cut layered tile is not a generated feature/stock bottle", tiles.every((tag) => !/feature|whiskey|whisky|bourbon|liquor/i.test(tag)), tiles.join(" | ").slice(0, 240));
    } else {
      check("Cafe 501 Sunlit Cut has no invented bottle cutout on the salmon (tile is a site photo or omitted)", true, "no media tile");
    }
    const heroPhotoSrc = (h) => {
      const section = (h.match(/<section[^>]*s-hero[\s\S]*?<\/section>/i) || [,h])[0];
      const bleed = section.match(/bleed-photo[\s\S]*?<img[^>]*src="([^"]+)"/i);
      if (bleed) return bleed[1];
      const imgs = [...section.matchAll(/<img[^>]*src="([^"]+)"/gi)].map((m) => m[1]).filter((s) => !/\/img\/logo/.test(s));
      return imgs[0] || "";
    };
    const heroImgs = htmls.map((h, i) => `${i}:${heroPhotoSrc(h)}`);
    check("Cafe 501 looks use distinct hero photographs when several site photos exist", new Set(heroImgs.map((s) => s.slice(2))).size >= 2, heroImgs.join(" | "));
    await screenshotLooks(page, ids, "02-cafe501");
  } catch (error) {
    check("Cafe 501 reimagine completed", false, error instanceof Error ? error.message : String(error));
    await page.screenshot({ path: join(outDir, "01-cafe501-failed.png"), fullPage: true }).catch(() => undefined);
  }
  await page.close();
}

// 2. Pauls Valley
{
  const page = await openMode("reimagine");
  await page.locator("#site-url").fill("https://www.paulsvalley.com/");
  await page.locator("#site-email").fill("e2e-test@example.com");
  await page.locator("#site-notes").fill("Use a photo of downtown with the brick streets.");
  const terms = page.locator('input[type="checkbox"]').last();
  if (!(await terms.isChecked())) await terms.check();
  await page.getByRole("button", { name: /Reimagine (my site|& Build)/i }).click();
  try {
    await waitLooks(page, 180_000);
    const cards = await cardCopy(page);
    await page.screenshot({ path: join(outDir, "03-paulsvalley-cards.png"), fullPage: true });
    assertOrder(cards, "Pauls Valley");
    const ids = await lookIds(page);
    const htmls = [];
    for (const id of ids) htmls.push(await bodyOf(id));
    check("Pauls Valley Improved stays a light civic refresh, not forced dark", lum(bgOf(htmls[0] || "")) > 0.5, `bg=${bgOf(htmls[0] || "")}`);
    check("Pauls Valley Dark Premium is dark", lum(bgOf(htmls[1] || "")) < 0.35, `bg=${bgOf(htmls[1] || "")}`);
    check("Pauls Valley Sunlit Cut uses the bleed hero", /(?:s-hero-split|s-hero-type)[^"]*v-bleed/.test(htmls[2] || ""), `font=${headingFont(htmls[2] || "")}`);
    await screenshotLooks(page, ids, "04-paulsvalley");
  } catch (error) {
    check("Pauls Valley reimagine completed", false, error instanceof Error ? error.message : String(error));
    await page.screenshot({ path: join(outDir, "03-paulsvalley-failed.png"), fullPage: true }).catch(() => undefined);
  }
  await page.close();
}

// 3. Freak show (new site, scarry)
{
  const page = await openMode("newsite");
  try {
    await fillNewSite(page, {
      name: "Freak Show Restaurant",
      city: "Oklahoma City, OK",
      what: "A scarry sideshow restaurant that serves eyeballs and brains.",
      style: "scarry",
    });
    await page.getByRole("button", { name: /Build my new site/i }).click();
    await waitLooks(page);
    const cards = await cardCopy(page);
    await page.screenshot({ path: join(outDir, "05-freakshow-cards.png"), fullPage: true });
    assertOrder(cards, "Freak show");
    const ids = await lookIds(page);
    await screenshotLooks(page, ids, "06-freakshow");
    check("Freak show still produced three distinct looks", new Set(cards.map((c) => c.name.split("·")[0].trim())).size === 3, JSON.stringify(cards.map((c) => c.name)));
  } catch (error) {
    check("Freak show new site completed", false, error instanceof Error ? error.message : String(error));
    await page.screenshot({ path: join(outDir, "05-freakshow-failed.png"), fullPage: true }).catch(() => undefined);
  }
  await page.close();
}

// 4. Bakery
{
  const page = await openMode("newsite");
  try {
    await fillNewSite(page, {
      name: "Maple Street Bakery",
      city: "Norman, OK",
      what: "A neighborhood bakery known for sourdough, cinnamon rolls, and coffee.",
      style: "warm and sunny",
    });
    await page.getByRole("button", { name: /Build my new site/i }).click();
    await waitLooks(page);
    const cards = await cardCopy(page);
    await page.screenshot({ path: join(outDir, "07-bakery-cards.png"), fullPage: true });
    assertOrder(cards, "Bakery");
    const ids = await lookIds(page);
    const htmls = [];
    for (const id of ids) htmls.push(await bodyOf(id));
    check("Bakery Sunlit Cut uses a bleed hero", /(?:s-hero-split|s-hero-type)[^"]*v-bleed/.test(htmls[2] || ""), h1Of(htmls[2] || ""));
    await screenshotLooks(page, ids, "08-bakery");
  } catch (error) {
    check("Bakery new site completed", false, error instanceof Error ? error.message : String(error));
    await page.screenshot({ path: join(outDir, "07-bakery-failed.png"), fullPage: true }).catch(() => undefined);
  }
  await page.close();
}

await browser.close();
const passed = checks.filter((c) => c.pass).length;
writeFileSync(join(outDir, "summary.json"), JSON.stringify({ passed, total: checks.length, checks }, null, 2));
console.log(`\n${passed}/${checks.length} checks passed`);
process.exit(passed === checks.length ? 0 : 1);
