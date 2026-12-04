/**
 * Round 17 — optional Firecrawl v2 pass before the built-in scraper.
 *
 * When FIRECRAWL_API_KEY is set, map the site and scrape the homepage plus the
 * top ranked inner pages (JS-rendered, with branding and images). On a missing
 * key, 402, 429, timeout, or any other error, fall back to scrapeSite() unchanged.
 * Never log the API key. Uses /v2 scrape + map only — not the deprecated /extract API.
 */
import { env } from "@/lib/env.server";
import {
  assembleSiteFacts,
  rankCandidateUrls,
  scrapeSite,
  type ScrapeOptions,
  type ScrapedDoc,
} from "@/lib/preview/scrape.server";
import type { SiteFacts, Testimonial } from "@/lib/preview/types";

export const FIRECRAWL_BUDGET_MS = 25_000;
export const FIRECRAWL_PAGE_TIMEOUT_MS = 15_000;
export const FIRECRAWL_MAP_TIMEOUT_MS = 8_000;
export const FIRECRAWL_CONCURRENCY = 2;
export const FIRECRAWL_MAX_INNER = 12;

export function getFirecrawlKey(): string | undefined {
  return env("FIRECRAWL_API_KEY");
}

export function firecrawlKeyPresence(): string {
  return `FIRECRAWL_API_KEY=${getFirecrawlKey() ? "true" : "false"}`;
}

export function firecrawlJsonHomeEnabled(): boolean {
  return env("FIRECRAWL_HOME_JSON") === "1";
}

export type FirecrawlBranding = {
  colorScheme?: string;
  logo?: string;
  colors?: Record<string, string | undefined>;
  fonts?: Array<string | { family?: string; name?: string }>;
  typography?: { fontFamilies?: { primary?: string; heading?: string } };
  images?: { logo?: string; favicon?: string; ogImage?: string };
};

export type FirecrawlDoc = {
  markdown?: string;
  html?: string;
  rawHtml?: string;
  links?: string[];
  images?: Array<string | { url?: string; src?: string; alt?: string }>;
  branding?: FirecrawlBranding;
  json?: Record<string, unknown>;
  metadata?: { sourceURL?: string; title?: string; statusCode?: number };
};

export type FirecrawlMapResult = {
  links?: Array<string | { url?: string; title?: string; description?: string }>;
};

export type FirecrawlScrapeOptions = {
  formats?: Array<string | { type: string; prompt?: string; schema?: object }>;
  onlyMainContent?: boolean;
  timeout?: number;
  blockAds?: boolean;
};

export type FirecrawlClient = {
  map(url: string, opts?: { limit?: number; includeSubdomains?: boolean; ignoreQueryParameters?: boolean; timeout?: number }): Promise<FirecrawlMapResult>;
  scrape(url: string, opts?: FirecrawlScrapeOptions): Promise<FirecrawlDoc>;
};

export type ReadSiteDeps = {
  client?: FirecrawlClient;
  key?: string | null;
  now?: () => number;
  jsonHome?: boolean;
  log?: (line: string) => void;
  /** Tests only: replace the built-in scraper fallback. */
  fallback?: (rawUrl: string, notes: string, options?: ScrapeOptions) => Promise<SiteFacts> | SiteFacts;
};

const HOME_JSON_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    tagline: { type: "string" },
    description: { type: "string" },
    phone: { type: "string" },
    email: { type: "string" },
    address: { type: "string" },
    hours: { type: "array", items: { type: "string" } },
    services: { type: "array", items: { type: "string" } },
    menuItems: { type: "array", items: { type: "string" } },
    testimonials: {
      type: "array",
      items: {
        type: "object",
        properties: { quote: { type: "string" }, author: { type: "string" } },
      },
    },
  },
};

const HOME_JSON_PROMPT =
  "Extract the business name, tagline, description, phone, email, address, opening hours, services or menu items, and testimonials. Use only text present on the page. Leave fields empty when they are not stated.";

/** 1 credit for a map call, 1 per scraped page, +4 if homepage JSON extract ran. */
export function estimateCredits(opts: { mapped: boolean; pages: number; jsonHome: boolean }): number {
  return (opts.mapped ? 1 : 0) + Math.max(0, opts.pages) + (opts.jsonHome ? 4 : 0);
}

/** Strip secrets from an error or log fragment. Never returns the API key. */
export function sanitizeFirecrawlError(err: unknown, key?: string): string {
  let msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const status = statusOf(err);
  if (status) msg = `${status} ${msg}`;
  msg = msg.replace(/fc-[a-zA-Z0-9_-]+/g, "[redacted]");
  msg = msg.replace(/Bearer\s+\S+/gi, "Bearer [redacted]");
  if (key && key.length > 3) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    msg = msg.replace(new RegExp(escaped, "g"), "[redacted]");
  }
  return msg.replace(/\s+/g, " ").trim().slice(0, 200);
}

export function homepageScrapeOptions(opts: { timeoutMs: number; jsonHome: boolean }): FirecrawlScrapeOptions {
  const formats: FirecrawlScrapeOptions["formats"] = ["markdown", "html", "links", "images", "branding"];
  if (opts.jsonHome) {
    formats.push({ type: "json", prompt: HOME_JSON_PROMPT, schema: HOME_JSON_SCHEMA });
  }
  return {
    formats,
    onlyMainContent: false,
    timeout: Math.max(1000, Math.min(FIRECRAWL_PAGE_TIMEOUT_MS, opts.timeoutMs)),
    blockAds: true,
  };
}

export function innerScrapeOptions(timeoutMs: number): FirecrawlScrapeOptions {
  return {
    formats: ["markdown", "html", "images"],
    onlyMainContent: false,
    timeout: Math.max(1000, Math.min(FIRECRAWL_PAGE_TIMEOUT_MS, timeoutMs)),
    blockAds: true,
  };
}

export function mapLinkUrls(result: FirecrawlMapResult | undefined): string[] {
  const out: string[] = [];
  for (const item of result?.links ?? []) {
    if (typeof item === "string") {
      if (item) out.push(item);
      continue;
    }
    if (item?.url) out.push(item.url);
  }
  return out;
}

export function pageHtml(doc: FirecrawlDoc): string {
  const raw = (doc.rawHtml || doc.html || "").trim();
  if (raw) return raw;
  const md = (doc.markdown || "").trim();
  if (!md) return "";
  const paras = md
    .split(/\n{2,}/)
    .map((block) => block.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((block) => `<p>${escapeHtml(block)}</p>`);
  return `<!doctype html><html><body>${paras.join("\n")}</body></html>`;
}

export function imageEntries(doc: FirecrawlDoc): { url: string; alt: string }[] {
  const out: { url: string; alt: string }[] = [];
  for (const item of doc.images ?? []) {
    if (typeof item === "string") {
      if (/^https?:\/\//i.test(item)) out.push({ url: item, alt: "" });
      continue;
    }
    const url = item?.url || item?.src || "";
    if (/^https?:\/\//i.test(url)) out.push({ url, alt: (item.alt ?? "").trim().slice(0, 160) });
  }
  return out;
}

/**
 * Read a visitor's site: Firecrawl when a key (or injected client) is available,
 * otherwise the built-in scraper. Always returns SiteFacts or throws the same
 * errors scrapeSite would throw (e.g. ThinSiteError).
 */
export async function readSite(rawUrl: string, notes: string, options: ScrapeOptions = {}, deps: ReadSiteDeps = {}): Promise<SiteFacts> {
  const log = deps.log ?? ((line: string) => console.info(line));
  const key = deps.key === undefined ? getFirecrawlKey() : deps.key || undefined;
  const jsonHome = deps.jsonHome ?? firecrawlJsonHomeEnabled();
  const fallback = deps.fallback ?? scrapeSite;
  if (!key && !deps.client) {
    log("[firecrawl] fallback reason=no key · using built-in scraper");
    return fallback(rawUrl, notes, options);
  }
  // Counted per site for the usage report (only real Firecrawl reads; tests pass their own client).
  if (key && !deps.client) void import("../usage-meter.server.ts").then((m) => m.recordEvent("site_reads")).catch(() => undefined);
  try {
    const facts = await scrapeWithFirecrawl(rawUrl, notes, options, { ...deps, key: key ?? "test", jsonHome, log });
    if (facts) return facts;
    log("[firecrawl] fallback reason=no pages · using built-in scraper");
  } catch (error) {
    const reason = fallbackReason(error, key);
    log(`[firecrawl] fallback reason=${reason} · using built-in scraper`);
  }
  return fallback(rawUrl, notes, options);
}

export async function createFirecrawlClient(apiKey: string): Promise<FirecrawlClient> {
  const { Firecrawl } = await import("firecrawl");
  const app = new Firecrawl({ apiKey });
  return {
    map: (url, opts) => app.map(url, opts),
    scrape: (url, opts) => app.scrape(url, opts),
  };
}

async function scrapeWithFirecrawl(
  rawUrl: string,
  notes: string,
  options: ScrapeOptions,
  deps: ReadSiteDeps & { key: string; jsonHome: boolean; log: (line: string) => void },
): Promise<SiteFacts | undefined> {
  const now = deps.now ?? Date.now;
  const started = now();
  const deadline = started + FIRECRAWL_BUDGET_MS;
  const client = deps.client ?? (await createFirecrawlClient(deps.key));
  const homeUrl = normalizeHttpUrl(rawUrl);
  if (!homeUrl) throw new Error("invalid url");

  let mapped = false;
  let mapUrls: string[] = [];
  const mapMs = Math.max(1000, Math.min(FIRECRAWL_MAP_TIMEOUT_MS, deadline - now() - 16_000));
  if (deadline - now() > 6_000 && mapMs >= 1000) {
    try {
      const mappedResult = await withTimeout(client.map(homeUrl, {
        limit: 80,
        includeSubdomains: false,
        ignoreQueryParameters: true,
        timeout: mapMs,
      }), mapMs + 500, "map timeout");
      mapUrls = mapLinkUrls(mappedResult);
      mapped = true;
    } catch (error) {
      const reason = fallbackReason(error, deps.key);
      // A map failure is not fatal: we still scrape the homepage and follow its links.
      if (isHardFail(error)) throw error;
      deps.log(`[firecrawl] map skipped (${reason})`);
    }
  }

  const remainingHome = deadline - now();
  if (remainingHome < 2_000) throw new Error("timeout");
  const jsonHome = deps.jsonHome && remainingHome >= 10_000;
  const homeDoc = await withTimeout(
    client.scrape(homeUrl, homepageScrapeOptions({ timeoutMs: remainingHome, jsonHome })),
    Math.min(FIRECRAWL_PAGE_TIMEOUT_MS, remainingHome) + 500,
    "timeout",
  );
  const homeHtml = pageHtml(homeDoc);
  if (!homeHtml) throw new Error("no pages");
  const resolvedHome = homeDoc.metadata?.sourceURL || homeUrl;
  const home: ScrapedDoc = { url: resolvedHome, html: homeHtml };
  const docs: ScrapedDoc[] = [home];
  const collected = new Set([pathKeySafe(resolvedHome)]);
  let usedJson = Boolean(jsonHome && homeDoc.json && typeof homeDoc.json === "object");

  const fromMap = rankCandidateUrls(mapUrls, new URL(resolvedHome), FIRECRAWL_MAX_INNER);
  const fromHome = rankCandidateUrls([...(homeDoc.links ?? []), ...hrefsOf(homeHtml, resolvedHome)], new URL(resolvedHome), FIRECRAWL_MAX_INNER);
  const inner = uniqueUrls([...fromMap, ...fromHome], collected).slice(0, FIRECRAWL_MAX_INNER);

  const innerResults = await mapPool(inner, FIRECRAWL_CONCURRENCY, async (url) => {
    const remaining = deadline - now();
    if (remaining < 1_500) return undefined;
    try {
      const doc = await withTimeout(
        client.scrape(url.toString(), innerScrapeOptions(remaining)),
        Math.min(FIRECRAWL_PAGE_TIMEOUT_MS, remaining) + 500,
        "timeout",
      );
      const html = pageHtml(doc);
      if (!html) return undefined;
      return { url: doc.metadata?.sourceURL || url.toString(), html, doc } as { url: string; html: string; doc: FirecrawlDoc };
    } catch (error) {
      if (isHardFail(error) && statusOf(error) !== 404) {
        // 402/429 mid-batch: stop adding pages but keep what we have unless we have nothing but home and it's a 402/429 on first inner? Keep home.
        if (statusOf(error) === 402 || statusOf(error) === 429) return { stop: true as const, error };
      }
      return undefined;
    }
  }, () => deadline - now() < 1_500);

  for (const item of innerResults) {
    if (!item) continue;
    if ("stop" in item && item.stop) {
      // Keep already-scraped pages; don't fail the whole run after a successful homepage.
      deps.log(`[firecrawl] inner scrape stopped (${fallbackReason(item.error, deps.key)})`);
      break;
    }
    if ("html" in item && item.html) {
      const key = pathKeySafe(item.url);
      if (collected.has(key)) continue;
      collected.add(key);
      docs.push({ url: item.url, html: item.html });
    }
  }

  const remainingCss = deadline - now();
  const facts = await assembleSiteFacts({
    home,
    docs,
    notes,
    options,
    deadline: remainingCss > 800 ? now() + Math.min(4_000, remainingCss) : now() - 1,
    startHostname: new URL(resolvedHome).hostname,
  });

  const allDocs = [homeDoc, ...innerResults.flatMap((item) => (item && "doc" in item ? [item.doc] : []))];
  const merged = applyFirecrawlExtras(facts, allDocs, usedJson ? homeDoc.json : undefined);
  const ms = now() - started;
  const pages = docs.length;
  const credits = estimateCredits({ mapped, pages, jsonHome: usedJson });
  deps.log(`[firecrawl] success host=${new URL(resolvedHome).hostname.replace(/^www\./, "")} pages=${pages} credits~${credits} ms=${ms}`);
  return merged;
}

export function applyFirecrawlExtras(facts: SiteFacts, docs: FirecrawlDoc[], json?: Record<string, unknown>): SiteFacts {
  const next = { ...facts };
  const labels = { ...(next.imageText ?? {}) };
  const images = [...(next.images ?? [])];
  for (const doc of docs) {
    for (const img of imageEntries(doc)) {
      if (!images.includes(img.url)) images.push(img.url);
      if (img.alt && !labels[img.url]) labels[img.url] = img.alt;
    }
    const branding = doc.branding;
    if (branding) applyBranding(next, branding);
  }
  next.images = uniqueKeep(images, 24);
  next.imageText = labels;
  if (json) applyJsonExtract(next, json);
  return next;
}

export function applyBranding(facts: SiteFacts, branding: FirecrawlBranding): void {
  const logo = branding.logo || branding.images?.logo || "";
  if (logo.startsWith("https://") && !facts.logo) facts.logo = logo;
  const hexes: string[] = [];
  for (const value of Object.values(branding.colors ?? {})) {
    if (typeof value === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value.trim())) {
      hexes.push(value.trim());
    }
  }
  if (hexes.length) facts.colors = uniqueKeep([...hexes, ...(facts.colors ?? [])], 8);
  const fonts: string[] = [];
  if (Array.isArray(branding.fonts)) {
    for (const font of branding.fonts) {
      if (typeof font === "string" && font.trim()) fonts.push(font.trim());
      else if (font && typeof font === "object") {
        const name = (font.family || font.name || "").trim();
        if (name) fonts.push(name);
      }
    }
  }
  const families = branding.typography?.fontFamilies;
  if (families?.heading) fonts.push(families.heading);
  if (families?.primary) fonts.push(families.primary);
  if (fonts.length) facts.fonts = uniqueKeep([...fonts, ...(facts.fonts ?? [])], 6);
  if (/^dark$/i.test(branding.colorScheme ?? "") && facts.darkBrand === undefined) facts.darkBrand = true;
  const og = branding.images?.ogImage;
  if (og && og.startsWith("https://") && !facts.images.includes(og) && og !== facts.logo) {
    facts.images = uniqueKeep([og, ...facts.images], 24);
  }
}

function applyJsonExtract(facts: SiteFacts, json: Record<string, unknown>): void {
  const str = (key: string) => (typeof json[key] === "string" ? json[key].replace(/\s+/g, " ").trim() : "");
  if (!facts.name && str("name")) facts.name = str("name").slice(0, 60);
  if (!facts.tagline && str("tagline")) facts.tagline = str("tagline").slice(0, 120);
  if (!facts.description && str("description")) facts.description = str("description").slice(0, 400);
  if (!facts.phone && str("phone")) facts.phone = str("phone").slice(0, 40);
  if (!facts.email && str("email") && str("email").includes("@")) facts.email = str("email").toLowerCase().slice(0, 120);
  if (!facts.address && str("address")) facts.address = str("address").slice(0, 160);
  const hours = stringList(json.hours);
  if (hours.length) facts.hours = uniqueKeep([...facts.hours, ...hours], 7);
  const services = [...stringList(json.services), ...stringList(json.menuItems)];
  if (services.length) facts.services = uniqueKeep([...facts.services, ...services], 12);
  const quotes: Testimonial[] = [];
  if (Array.isArray(json.testimonials)) {
    for (const item of json.testimonials) {
      if (!item || typeof item !== "object") continue;
      const rec = item as { quote?: unknown; author?: unknown };
      const quote = typeof rec.quote === "string" ? rec.quote.replace(/\s+/g, " ").trim() : "";
      if (quote.length >= 30 && quote.length <= 500) {
        quotes.push({ quote, author: typeof rec.author === "string" ? rec.author.trim().slice(0, 60) : "" });
      }
    }
  }
  if (quotes.length) {
    const seen = new Set(facts.testimonials.map((t) => t.quote));
    facts.testimonials = [...facts.testimonials, ...quotes.filter((t) => !seen.has(t.quote))].slice(0, 4);
  }
}

function fallbackReason(error: unknown, key?: string): string {
  const status = statusOf(error);
  if (status === 402) return "402";
  if (status === 429) return "429";
  const msg = sanitizeFirecrawlError(error, key).toLowerCase();
  if (/\btimeout\b|\btimed out\b/.test(msg)) return "timeout";
  return `error: ${sanitizeFirecrawlError(error, key)}`;
}

function isHardFail(error: unknown): boolean {
  const status = statusOf(error);
  return status === 402 || status === 429;
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const rec = error as { status?: unknown; statusCode?: unknown; cause?: unknown };
  const n = Number(rec.status ?? rec.statusCode);
  if (Number.isInteger(n) && n >= 100 && n <= 599) return n;
  if (rec.cause) return statusOf(rec.cause);
  const msg = error instanceof Error ? error.message : String(error);
  const m = msg.match(/\b(402|429)\b/);
  return m ? Number(m[1]) : undefined;
}

function normalizeHttpUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function pathKeySafe(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "") || "/"}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

function hrefsOf(html: string, base: string): string[] {
  const out: string[] = [];
  for (const match of html.matchAll(/href\s*=\s*["']([^"'#][^"']*)["']/gi)) {
    try {
      out.push(new URL(match[1] ?? "", base).toString());
    } catch {
      // skip
    }
  }
  return out;
}

function uniqueUrls(urls: URL[], skip: Set<string>): URL[] {
  const out: URL[] = [];
  const seen = new Set(skip);
  for (const url of urls) {
    const key = pathKeySafe(url.toString());
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
  return out;
}

function uniqueKeep(list: string[], max: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const value = item.replace(/\s+/g, " ").trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= max) break;
  }
  return out;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), Math.max(1, ms));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
  shouldStop?: () => boolean,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let index = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, async () => {
    for (;;) {
      if (shouldStop?.()) return;
      const current = index;
      index += 1;
      if (current >= items.length) return;
      out[current] = await fn(items[current]!);
    }
  });
  if (items.length) await Promise.all(workers);
  return out;
}
