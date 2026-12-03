/**
 * Static export of a StoredSite for live hosting (productizes the rocketsalsa
 * one-off exporter). Relative links, images under /media/ (hosts may block /img/),
 * no preview ribbon, no noindex, no "Preview by …" byline. Photo credits stay.
 */
import { createHash } from "node:crypto";
import { imageHref, pageHref, renderSitePage, type RenderOptions, type StoredSite } from "@/lib/preview/render";
import type { PortalFile } from "./types.ts";
import { fileSha256 } from "./crypto.ts";

export function extFor(type: string, name: string): string {
  if (/jpeg|jpg/i.test(type) || /\.jpe?g$/i.test(name)) return "jpg";
  if (/png/i.test(type) || /\.png$/i.test(name)) return "png";
  if (/webp/i.test(type) || /\.webp$/i.test(name)) return "webp";
  if (/gif/i.test(type)) return "gif";
  if (/svg/i.test(type)) return "svg";
  if (/css/i.test(type)) return "css";
  if (/javascript/i.test(type)) return "js";
  if (/html/i.test(type)) return "html";
  return "bin";
}

export function mediaName(name: string, type: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  return `${base}.${extFor(type, name)}`;
}

/** Relative href from one page to another in the export tree. */
export function relativePageHref(from: string, to: string): string {
  const depth = from === "home" ? 0 : 1;
  const pre = depth ? "../" : "";
  if (to === "home") return depth ? "../" : "./";
  return `${pre}${to}/`;
}

export function relativeMediaHref(from: string, file: string): string {
  const pre = from === "home" ? "" : "../";
  return `${pre}media/${file}`;
}

function liveHtml(html: string): string {
  return html
    .replace(/<meta name="robots" content="noindex">\s*/g, "")
    .replace(/<div class="preview-ribbon">[\s\S]*?<\/div>/g, "")
    .replace(/<span>Preview by [^<]*<\/span>/g, "")
    .replace(/ · designed from scratch[^<]*/g, "");
}

export type ImageReader = (name: string) => Promise<{ type: string; bytes: Buffer } | undefined>;

export async function exportStaticSite(site: StoredSite, readImage: ImageReader): Promise<PortalFile[]> {
  const media = new Map<string, { file: string; type: string; bytes: Buffer }>();
  for (const name of Object.keys(site.images ?? {})) {
    const img = await readImage(name);
    if (!img) continue;
    const file = mediaName(name, img.type);
    media.set(name, { file, type: img.type, bytes: img.bytes });
  }
  const optionsFor = (from: string): RenderOptions => ({
    ribbon: false,
    live: true,
    byline: "",
    pageUrl: (_from, to) => relativePageHref(from, to),
    imageUrl: (name) => {
      const m = media.get(name);
      return m ? relativeMediaHref(from, m.file) : undefined;
    },
  });
  const files: PortalFile[] = [];
  const add = (path: string, type: string, bytes: Buffer) => {
    files.push({ path, type, bytes, sha256: fileSha256(bytes) });
  };
  for (const page of site.pages) {
    if (page.pending) continue;
    const from = page.slug === "home" ? "home" : page.slug;
    const rendered = renderSitePage(site, page.slug, optionsFor(from));
    if (!rendered) continue;
    const html = liveHtml(rendered);
    const path = from === "home" ? "index.html" : `${page.slug}/index.html`;
    add(path, "text/html; charset=utf-8", Buffer.from(html, "utf8"));
  }
  for (const m of media.values()) {
    add(`media/${m.file}`, m.type, m.bytes);
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export function filesByPath(files: PortalFile[]): Map<string, PortalFile> {
  return new Map(files.map((f) => [f.path, f]));
}

/** Paths that changed (or are new) between two file sets. Never includes deletions. */
export function changedPaths(from: PortalFile[], to: PortalFile[]): string[] {
  const prev = filesByPath(from);
  return to.filter((f) => prev.get(f.path)?.sha256 !== f.sha256).map((f) => f.path);
}

export function summarizeDiff(from: PortalFile[], to: PortalFile[]): string {
  const changed = changedPaths(from, to);
  if (!changed.length) return "No files changed.";
  const html = changed.filter((p) => p.endsWith(".html"));
  const media = changed.filter((p) => p.startsWith("media/"));
  const parts: string[] = [];
  if (html.length > 2) parts.push(`updated ${html.length} pages`);
  else if (html.length) parts.push(`updated ${html.join(", ")}`);
  if (media.length) parts.push(`updated ${media.length} image${media.length === 1 ? "" : "s"}`);
  const other = changed.filter((p) => !p.endsWith(".html") && !p.startsWith("media/"));
  if (other.length) parts.push(`updated ${other.join(", ")}`);
  return parts.join("; ");
}

/** Stable id for a file set (for tests and version labels). */
export function manifestHash(files: PortalFile[]): string {
  const h = createHash("sha256");
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) h.update(f.path).update(f.sha256);
  return h.digest("hex").slice(0, 16);
}

// Keep pageHref/imageHref imported so a mistaken tree-shake doesn't drop render deps in tests.
void pageHref;
void imageHref;
