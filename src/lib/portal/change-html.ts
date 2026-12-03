/**
 * Apply a portal change to the customer's exported static files (not a
 * from-scratch regenerate). Can add a new page in the site's existing
 * header/footer style, drop an uploaded photo into /media/, and update nav
 * on every page. Unrelated page copy is left alone.
 */
import { fileSha256 } from "./crypto.ts";
import { changedPaths, relativeMediaHref, relativePageHref, summarizeDiff } from "./export.ts";
import { prepareUploadedImage, isPrepareFail, type PreparedImage } from "./request-image.ts";
import type { PortalFile } from "./types.ts";

export type UploadedPhoto = { name: string; type: string; bytes: Buffer };

export type FileChange = {
  files: PortalFile[];
  summary: string;
  previewPath: string;
  changed: string[];
  notes: string[];
};

export function slugFromPath(path: string): string | undefined {
  if (path === "index.html") return "home";
  const m = /^([^/]+)\/index\.html$/.exec(path);
  return m?.[1];
}

export function pathForSlug(slug: string): string {
  return slug === "home" ? "index.html" : `${slug}/index.html`;
}

export function requestedPage(wish: string): { slug: string; label: string } | undefined {
  const t = wish.toLowerCase();
  const named: [RegExp, string, string][] = [
    [/\bproducts?\s+pages?\b|\b(?:a|the|new)\s+products?\s+page\b|\bproducts?\s+page\b/i, "products", "Products"],
    [/\bshop\s+pages?\b|\ba\s+shop\s+page\b/i, "shop", "Shop"],
    [/\bmenu\s+pages?\b|\ba\s+menu\s+page\b/i, "menu", "Menu"],
    [/\bgallery\s+pages?\b|\ba\s+gallery\s+page\b/i, "gallery", "Gallery"],
  ];
  for (const [re, slug, label] of named) {
    if (re.test(t)) return { slug, label };
  }
  if (/\badd (?:a |this |an )?(?:new )?page\b/i.test(t) && /\bproducts?\b/i.test(t)) return { slug: "products", label: "Products" };
  return undefined;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fileOf(path: string, type: string, bytes: Buffer): PortalFile {
  return { path, type, bytes, sha256: fileSha256(bytes) };
}

export function htmlPages(files: PortalFile[]): { slug: string; file: PortalFile }[] {
  return files
    .filter((f) => f.path.endsWith(".html"))
    .map((file) => ({ slug: slugFromPath(file.path) || "", file }))
    .filter((x) => x.slug);
}

/** Insert a nav (and footer Pages) link, with hrefs correct for this page's folder. */
export function addNavLink(html: string, fromSlug: string, slug: string, label: string): string {
  const href = relativePageHref(fromSlug, slug);
  if (new RegExp(`href="${href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`, "i").test(html) || new RegExp(`href="${slug}/"`, "i").test(html)) {
    return html;
  }
  const link = `<a href="${href}">${escapeHtml(label)}</a>`;
  const item = `<li><a href="${href}">${escapeHtml(label)}</a></li>`;
  const injectIn = (block: string, innerTag: "a" | "li"): string => {
    const needle = innerTag === "li" ? item : link;
    const before = innerTag === "li"
      ? /(<li>\s*<a href="[^"]*contact\/?">)/i
      : /(<a href="[^"]*contact\/?">)/i;
    if (before.test(block)) return block.replace(before, `${needle}$1`);
    if (innerTag === "li") return block.replace(/<\/ul>/i, `${needle}</ul>`);
    return block.replace(/<\/nav>/i, `${needle}</nav>`).replace(/<\/div>(?=\s*<\/details>)/i, `${needle}</div>`);
  };
  let next = html.replace(/<nav class="site-nav"[^>]*>[\s\S]*?<\/nav>/gi, (m) => injectIn(m, "a"));
  next = next.replace(/<div class="menu-list">[\s\S]*?<\/div>/gi, (m) => {
    const before = /(<a href="[^"]*contact\/?">)/i;
    if (before.test(m)) return m.replace(before, `${link}$1`);
    return m.replace(/<\/div>/i, `${link}</div>`);
  });
  next = next.replace(/<h4>\s*Pages\s*<\/h4>\s*<ul>[\s\S]*?<\/ul>/gi, (m) => injectIn(m, "li"));
  return next;
}

export function extractMain(html: string): string | undefined {
  const m = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  return m ? m[1] : undefined;
}

export function replaceMain(html: string, inner: string): string {
  if (/<main\b[^>]*>[\s\S]*?<\/main>/i.test(html)) {
    return html.replace(/<main\b[^>]*>[\s\S]*?<\/main>/i, `<main id="main">\n${inner}\n</main>`);
  }
  return html;
}

export function replaceTitle(html: string, title: string, siteName: string): string {
  const full = `${title} | ${siteName}`;
  if (/<title>[\s\S]*?<\/title>/i.test(html)) return html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(full)}</title>`);
  return html;
}

/** Shift relative hrefs/src when cloning the homepage (depth 0) into an inner page (depth 1). */
export function deepenHomeLinks(html: string): string {
  return html.replace(/\b(href|src)="([^"]+)"/gi, (all, attr: string, url: string) => {
    if (/^(https?:|mailto:|tel:|#|\/|data:)/i.test(url)) return all;
    if (url === "./" || url === ".") return `${attr}="../"`;
    return `${attr}="../${url.replace(/^\.\//, "")}"`;
  });
}

export function productMainHtml(opts: { label: string; wish: string; imageHref?: string; imageAlt?: string }): string {
  const lead = "A closer look at what we make. The photo you sent is on this page.";
  const img = opts.imageHref
    ? `<div class="media" style="margin:1.5rem 0 0"><img src="${escapeHtml(opts.imageHref)}" alt="${escapeHtml(opts.imageAlt || "Product photo")}" style="max-width:100%;height:auto;max-height:70vh;object-fit:contain;display:block"></div>`
    : "";
  return `<section class="sec s-page-hero t-tint"><div class="wrap"><div class="hero-copy"><span class="eyebrow">${escapeHtml(opts.label)}</span><h1>${escapeHtml(opts.label)}</h1><p class="lead">${escapeHtml(lead)}</p>${img}</div></div></section>`;
}

export function insertImageInMain(html: string, imageHref: string, alt: string): string {
  const main = extractMain(html);
  if (!main) return html;
  if (main.includes(imageHref)) return html;
  const figure = `<div class="media"><img src="${escapeHtml(imageHref)}" alt="${escapeHtml(alt)}" style="max-width:100%;height:auto;max-height:70vh;object-fit:contain;display:block"></div>`;
  if (/<div class="media">/.test(main)) {
    return replaceMain(html, main.replace(/<div class="media">[\s\S]*?<\/div>/, figure));
  }
  return replaceMain(html, `${main}\n<section class="sec s-feature-split t-tint"><div class="wrap">${figure}</div></section>`);
}

function siteNameOf(files: PortalFile[]): string {
  const home = files.find((f) => f.path === "index.html");
  const html = home ? home.bytes.toString("utf8") : "";
  const title = /<title>\s*([^|<]+)\|([^<]+)<\/title>/i.exec(html);
  if (title?.[2]) return title[2].trim();
  const brand = /<span class="wordmark">([^<]+)<\/span>/i.exec(html);
  return brand?.[1]?.trim() || "Your site";
}

/** Visible text of a page, for the unrelated-copy guard. */
export function visibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const CITY = /\b(edmond|oklahoma city|tulsa|norman|pauls valley|okc)\b/gi;

/**
 * If a page's main copy gained or lost a city (or other long phrases) the
 * owner did not mention, restore that page's main from the original.
 */
export function guardUnrelatedMain(original: PortalFile | undefined, updated: string, wish: string): { html: string; reverted: boolean } {
  if (!original) return { html: updated, reverted: false };
  const before = extractMain(original.bytes.toString("utf8")) ?? "";
  const after = extractMain(updated) ?? "";
  if (before === after) return { html: updated, reverted: false };
  const wishL = wish.toLowerCase();
  const beforeCities = new Set((before.match(CITY) || []).map((c) => c.toLowerCase()));
  const afterCities = new Set((after.match(CITY) || []).map((c) => c.toLowerCase()));
  let cityShift = false;
  for (const c of afterCities) if (!beforeCities.has(c) && !wishL.includes(c)) cityShift = true;
  for (const c of beforeCities) if (!afterCities.has(c) && !wishL.includes(c)) cityShift = true;
  // Homepage hero rewrites (new headline/lead) are also unrelated unless the owner asked to change that copy.
  const askedForCopy = /\b(headline|hero|tagline|intro|title|copy|wording|text of|say )\b/i.test(wish);
  if (cityShift || (!askedForCopy && visibleText(before) !== visibleText(after))) {
    return { html: replaceMain(updated, before), reverted: true };
  }
  return { html: updated, reverted: false };
}

export function applyFileChange(opts: { files: PortalFile[]; wish: string; images?: UploadedPhoto[] }): FileChange {
  const notes: string[] = [];
  const next = new Map(opts.files.map((f) => [f.path, f] as const));
  const prepared: PreparedImage[] = [];
  for (const img of opts.images ?? []) {
    const out = prepareUploadedImage(img);
    if (isPrepareFail(out)) {
      notes.push(out.error);
      continue;
    }
    prepared.push(out);
    const path = `media/${out.name}`;
    next.set(path, fileOf(path, out.type, out.bytes));
    notes.push(`saved the photo as ${path}`);
  }

  const pageWanted = requestedPage(opts.wish);
  const siteName = siteNameOf(opts.files);
  let previewPath = "index.html";

  if (pageWanted) {
    const existing = next.get(pathForSlug(pageWanted.slug));
    const photo = prepared[0];
    if (!existing) {
      const pages = htmlPages([...next.values()]);
      const template = pages.find((p) => p.slug !== "home") || pages.find((p) => p.slug === "home");
      if (!template) {
        notes.push("No existing page was available to use as a template.");
      } else {
        let html = template.file.bytes.toString("utf8");
        if (template.slug === "home") html = deepenHomeLinks(html);
        html = replaceTitle(html, pageWanted.label, siteName);
        const imageHref = photo ? relativeMediaHref(pageWanted.slug, photo.name) : undefined;
        html = replaceMain(html, productMainHtml({ label: pageWanted.label, wish: opts.wish, imageHref, imageAlt: photo ? "The jar you uploaded" : undefined }));
        // Nav on the new page is filled in the loop below (avoids a stale nav).
        const path = pathForSlug(pageWanted.slug);
        next.set(path, fileOf(path, "text/html; charset=utf-8", Buffer.from(html, "utf8")));
        previewPath = path;
        notes.push(`added a new ${pageWanted.label} page (${path}) in the site's existing style`);
        if (photo) notes.push(`placed the uploaded photo on the ${pageWanted.label} page`);
      }
    } else {
      const imageHref = photo ? relativeMediaHref(pageWanted.slug, photo.name) : undefined;
      let html = existing.bytes.toString("utf8");
      if (imageHref) {
        html = insertImageInMain(html, imageHref, "The jar you uploaded");
        notes.push(`added the uploaded photo to the existing ${pageWanted.label} page`);
      }
      next.set(existing.path, fileOf(existing.path, existing.type, Buffer.from(html, "utf8")));
      previewPath = existing.path;
    }
    // Nav + footer on every page, including the new one.
    for (const { slug, file } of htmlPages([...next.values()])) {
      const guarded = guardUnrelatedMain(opts.files.find((f) => f.path === file.path), addNavLink(file.bytes.toString("utf8"), slug, pageWanted.slug, pageWanted.label), opts.wish);
      if (guarded.reverted) notes.push(`left existing copy on ${file.path} unchanged (the request did not ask to rewrite it)`);
      next.set(file.path, fileOf(file.path, file.type || "text/html; charset=utf-8", Buffer.from(guarded.html, "utf8")));
    }
  } else if (prepared[0]) {
    // A photo with no new-page request: add it to the homepage only as a figure, do not rewrite copy.
    const home = next.get("index.html");
    if (home) {
      const href = relativeMediaHref("home", prepared[0].name);
      const html = insertImageInMain(home.bytes.toString("utf8"), href, "The photo you uploaded");
      next.set("index.html", fileOf("index.html", home.type, Buffer.from(html, "utf8")));
      notes.push("added the uploaded photo to the homepage");
      previewPath = "index.html";
    }
  }

  const files = [...next.values()].sort((a, b) => a.path.localeCompare(b.path));
  const changed = changedPaths(opts.files, files);
  if (!notes.length && !changed.length) {
    notes.push("I could not apply a visible change automatically. The preview matches the current site — try asking for a specific page, exact words, or attach a photo.");
  }
  const fileNote = changed.length ? summarizeDiff(opts.files, files) : "";
  const summary = [...notes, fileNote].filter(Boolean).join("; ");
  return { files, summary, previewPath, changed, notes };
}

