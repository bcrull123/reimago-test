/**
 * Round 74 — the site builder in the customer portal, the pure half (no network).
 *
 * Bob (5 Dec 2026): "When they pick a site make the site builder much better. Use the Claude API calls."
 * The customer says what they want in plain words, optionally with files. Claude answers with small, exact
 * find-and-replace edits per page (cheap, and nothing it was not asked to touch can change), or with one whole
 * new page. Everything Claude returns passes the checks here before a file is changed.
 */
import type { PortalFile } from "./types.ts";

export type Edit = { find: string; replace: string; all_pages?: boolean };
export type PageInfo = { path: string; title: string; chars: number };
export type Upload = { path: string; name: string; kind: "image" | "pdf" };

export const MAX_PAGES_PER_REQUEST = 3;
export const MAX_PAGE_CHARS = 90_000;

const isHtml = (p: string) => /\.html?$/i.test(p);

export function pageIndex(files: PortalFile[]): PageInfo[] {
  return files
    .filter((f) => isHtml(f.path))
    .map((f) => {
      const html = f.bytes.toString("utf8");
      const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 90);
      return { path: f.path, title, chars: html.length };
    })
    .sort((a, b) => (a.path === "index.html" ? -1 : b.path === "index.html" ? 1 : a.path.localeCompare(b.path)));
}

/** r77: the site's style sheets, so "change the colors" can be done where the colors actually live. */
export function styleIndex(files: PortalFile[]): PageInfo[] {
  return files.filter((f) => /\.css$/i.test(f.path) && f.bytes.length <= MAX_PAGE_CHARS).map((f) => ({ path: f.path, title: "style sheet", chars: f.bytes.length })).slice(0, 6);
}

/** Is anything new in a style sheet something we never let a request add: a sheet or file pulled from elsewhere, or script-like CSS. */
export function unsafeStyleAddition(before: string, after: string): string | undefined {
  const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
  const checks: [RegExp, string][] = [
    [/@import\b/gi, "a style sheet loaded from elsewhere"],
    [/url\(\s*["']?\s*(?:https?:)?\/\//gi, "a file loaded from another website"],
    [/expression\s*\(|javascript:|behavior\s*:|-moz-binding/gi, "script-like styling"],
    [/<\/?(?:script|style)\b/gi, "markup inside a style sheet"],
  ];
  for (const [re, what] of checks) if (count(after, re) > count(before, re)) return what;
  return undefined;
}

/**
 * r82: a piece of HTML written for one page, rewritten for a page at another folder depth, so a menu-bar edit made
 * on the home page ("menus/") also fits a page one folder down ("../menus/"). Only relative addresses change.
 */
export function reDepth(html: string, fromPage: string, toPage: string): string {
  const depth = (p: string) => p.split("/").length - 1;
  const from = depth(fromPage);
  const to = depth(toPage);
  if (from === to) return html;
  return html.replace(/\b(href|src|poster|action)(\s*=\s*)(["'])([^"']*)\3/gi, (whole, attr: string, eq: string, q: string, url: string) => {
    if (!url || /^(?:[a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(url)) return whole;
    let rest = url.replace(/^\.\/(?=.)/, "");
    let ups = 0;
    while (rest.startsWith("../")) {
      rest = rest.slice(3);
      ups += 1;
    }
    if (rest === "./" || rest === ".") rest = "";
    if (ups > from) return whole;
    const next = "../".repeat(ups + (to - from)) + rest;
    return `${attr}${eq}${q}${next || "./"}${q}`;
  }).replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (whole, q: string, url: string) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(url) || to < from) return whole;
    return `url(${q}${"../".repeat(to - from)}${url.replace(/^\.\//, "")}${q})`;
  });
}

/**
 * r83 (Bob's "Add a page called Fresh" on rocketsalsa.com ran out of room writing the whole page, and left a menu
 * link to nothing): a new page is the model page with only its main part swapped. Claude writes just that part,
 * so the size of the site's head and styles no longer matters. Undefined when the model has no <main>.
 */
export function pageFromModel(model: { path: string; html: string }, toPath: string, part: { main: string; title: string }): string | undefined {
  const open = /<main\b[^>]*>/i.exec(model.html);
  const close = model.html.toLowerCase().lastIndexOf("</main>");
  if (!open || close < open.index) return undefined;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const before = reDepth(model.html.slice(0, open.index + open[0].length), model.path, toPath);
  const after = reDepth(model.html.slice(close), model.path, toPath);
  const title = part.title.replace(/\s+/g, " ").trim().slice(0, 120);
  const page = `${before}\n${part.main.trim()}\n${after}`;
  return (title ? page.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`) : page).replace(/\s+aria-current\s*=\s*(["'])page\1/gi, "");
}

/** The model page's main part, for Claude to see which classes and structure the site uses. */
export function mainOf(html: string): string {
  const open = /<main\b[^>]*>/i.exec(html);
  const close = html.toLowerCase().lastIndexOf("</main>");
  return open && close > open.index ? html.slice(open.index + open[0].length, close) : "";
}

export function newMainPrompt(wish: string, name: string, path: string, model: { path: string; main: string }, uploads: Upload[]): { system: string; user: string } {
  const files = uploads.map((u) => `- ${u.name} (${u.kind}): use the address "${relHref(path, u.path)}"`).join("\n");
  return {
    system: `${EDIT_RULES}\n\nYou write the main content of one new page for the site. The page's head, styles, menu bar and footer are copied from an existing page for you; you write ONLY what goes inside its <main> element, using the same classes and section structure as the example so it looks like part of the same site. Keep it short unless the owner gave a lot to say: a heading and what the owner asked for. The new page will live at ${path}, one folder deep, so any link or picture address must be written for that depth. Answer ONLY with JSON: {"main_html": "the HTML that goes inside <main>, without the <main> tag itself", "title": "the page's title for the browser tab", "nav_label": "the short word for the menu bar", "note": "one short sentence to the owner"}.`,
    user: [`The owner's request:\n${wish}`, `\nThe new page is called: ${name}`, files ? `\nUploaded files you may use:\n${files}` : "", `\nFor the classes and structure, this is the inside of <main> on an existing page (${model.path}); its addresses are written for that page:\n${model.main.slice(0, 40_000)}`].join("\n"),
  };
}

/** r82: the parts of a page every page shares (header, menu bar, footer), to show Claude what another page should match. */
export function sharedParts(html: string): string {
  const out: string[] = [];
  const header = /<header\b[\s\S]*?<\/header>/i.exec(html)?.[0];
  if (header) out.push(header.slice(0, 7000));
  const nav = /<nav\b[\s\S]*?<\/nav>/i.exec(html)?.[0];
  if (nav && !(header ?? "").includes(nav.slice(0, 200))) out.push(nav.slice(0, 5000));
  const footer = /<footer\b[\s\S]*?<\/footer>/i.exec(html)?.[0];
  if (footer) out.push(footer.slice(0, 5000));
  if (out.length) return out.join("\n\n");
  // A page without those tags: the top of its body is the best guide there is.
  const body = /<body\b[^>]*>([\s\S]*)/i.exec(html)?.[1] ?? "";
  return body.slice(0, 6000).trim();
}

/** The address of a site file as written inside `fromPage` ("about/index.html" → "../media/uploads/a.jpg"). */
export function relHref(fromPage: string, target: string): string {
  const depth = fromPage.split("/").length - 1;
  return `${"../".repeat(depth)}${target}`;
}

/** A page's own name for people: "Home", "About", "Menu / Lunch". */
export function pageLabel(path: string): string {
  if (path === "index.html") return "Home";
  const parts = path.replace(/\/?index\.html?$/i, "").replace(/\.html?$/i, "").split("/").filter(Boolean);
  return parts.map((p) => p.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())).join(" / ") || "Home";
}

/** A safe file name for something a customer uploaded. */
export function uploadName(name: string, ext: string): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "file";
  return `${base}.${ext}`;
}

/**
 * Is anything in `after` that was not in `before` something we never let a request add: a script, an inline
 * event handler, a frame, a form posting elsewhere, a javascript: link, or a file loaded from another site
 * (pictures the customer uploaded are local, so nothing new needs to come from elsewhere).
 */
export function unsafeAddition(before: string, after: string): string | undefined {
  const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
  const checks: [RegExp, string][] = [
    [/<script\b/gi, "a script"],
    [/\son[a-z]+\s*=/gi, "an inline event handler"],
    [/<i?frame\b|<object\b|<embed\b/gi, "an embedded frame"],
    [/javascript:/gi, "a javascript: link"],
    [/<form\b[^>]*\baction\s*=\s*["']?https?:/gi, "a form that posts to another site"],
    [/<meta\b[^>]*http-equiv\s*=\s*["']?refresh/gi, "a redirect"],
    [/<base\b/gi, "a base address"],
  ];
  for (const [re, what] of checks) if (count(after, re) > count(before, re)) return what;
  const outside = (s: string) => new Set((s.match(/\b(?:src|srcset|poster)\s*=\s*["']\s*(?:https?:)?\/\/[^"'\s>]+/gi) ?? []).map((m) => m.replace(/^[^"']*["']\s*/, "").toLowerCase()));
  const had = outside(before);
  for (const url of outside(after)) if (!had.has(url)) return "a file loaded from another website";
  return undefined;
}

export type ApplyResult = { html: string; applied: number; failed: Edit[]; refused?: string };

/** Apply exact find-and-replace edits to one page. An edit whose text is not found exactly once is reported, not guessed at. */
export function applyEdits(html: string, edits: Edit[], kind: "page" | "style" = "page"): ApplyResult {
  let out = html;
  let applied = 0;
  const failed: Edit[] = [];
  for (const e of edits) {
    const find = typeof e?.find === "string" ? e.find : "";
    const replace = typeof e?.replace === "string" ? e.replace : "";
    if (!find || find === replace) continue;
    const first = out.indexOf(find);
    if (first < 0 || out.indexOf(find, first + find.length) >= 0) {
      failed.push({ find, replace, all_pages: e.all_pages === true });
      continue;
    }
    out = out.slice(0, first) + replace + out.slice(first + find.length);
    applied += 1;
  }
  const refused = applied ? (kind === "style" ? unsafeStyleAddition(html, out) : unsafeAddition(html, out) ?? unsafeStyleAddition(html, out)) : undefined;
  if (refused) return { html, applied: 0, failed, refused };
  return { html: out, applied, failed };
}

/** A whole new page from Claude is kept only if it is a complete page and adds nothing unsafe compared with the page it was modelled on. */
export function acceptNewPage(html: string, model: string): { ok: true; html: string } | { ok: false; why: string } {
  const text = String(html ?? "").trim();
  if (!/^<!doctype html/i.test(text) || !/<\/html>\s*$/i.test(text)) return { ok: false, why: "it was not a complete page" };
  if (text.length < 400 || text.length > 200_000) return { ok: false, why: "it was the wrong size for a page" };
  const bad = unsafeAddition(model, text);
  if (bad) return { ok: false, why: `it tried to add ${bad}` };
  return { ok: true, html: text };
}

/** Where a new page goes: "Lunch Menu" → "lunch-menu/index.html". Undefined when the name gives nothing usable or the page exists. */
export function newPagePath(name: string, existing: string[]): string | undefined {
  const slug = String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  if (!slug || ["index", "media", "img", "assets"].includes(slug)) return undefined;
  const path = `${slug}/index.html`;
  return existing.includes(path) ? undefined : path;
}

export const EDIT_RULES = [
  "You change a small business's live website for its owner. The owner writes in plain words; you make exactly that change and nothing else.",
  "Keep the site's design: reuse the classes, structure and tone already in the page. Do not restyle things you were not asked to change.",
  "Never invent facts: no made-up prices, hours, addresses, phone numbers, reviews, awards or claims. If the owner did not give a fact, leave a neutral line or keep what is there.",
  "Never add scripts, inline event handlers, frames, tracking, or anything loaded from another website. Pictures come only from the uploaded files you are told about, or pictures already in the page.",
  "Write the way the site already writes. No emoji unless the site uses them.",
  // r80: Bob's colour change was refused after the fact; say the limits up front so the work is not wasted.
  "In styling: never use @import and never load a font, picture or file from another website; use the fonts the site already has. Never put a <style> or <script> tag inside a style sheet file.",
  "Never add a form that sends anywhere (reviews, bookings, sign-ups, comments, anything that must be stored): a plain website has nothing to receive it. If the owner asks for one, do not draw it; say in your note that this kind of feature is not available yet and is coming.",
].join("\n");

export type Turn = { asked: string; outcome: "published" | "waiting" | "undone" | "failed" | "asked"; said: string };

/** r80: the plan's question to the owner, cleaned: a short question and two to four short answers. */
export function planQuestion(raw: unknown): { ask: string; options: string[] } | null {
  if (!raw || typeof raw !== "object") return null;
  const q = raw as { ask?: unknown; options?: unknown };
  const ask = String(q.ask ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (ask.length < 8) return null;
  const options = [...new Set((Array.isArray(q.options) ? q.options : []).map((o) => String(o).replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean))].slice(0, 4);
  return { ask, options };
}

/** r80: the requests the history links write. The builder is told to ask when later changes depend on the old one. */
export function takeOutRequest(old: string): string {
  return `Take this earlier change back out and put things the way they were before it: "${old.replace(/\s+/g, " ").trim().slice(0, 300)}". If later changes were built on it, ask me what to do about them first.`;
}
export function insteadRequest(old: string, now: string): string {
  return `Instead of this earlier change: "${old.replace(/\s+/g, " ").trim().slice(0, 300)}", do this: ${now.trim().slice(0, 420)}. If later changes were built on the earlier one, ask me what to do about them first.`;
}

/**
 * r79: what was asked for on this site just before, oldest first, so a follow-up like "that didn't work" or
 * "remove the link you just made" means something. "waiting" changes are already in the pages Claude is shown.
 */
export function historyNote(turns: Turn[]): string {
  if (!turns.length) return "";
  const word = { published: "done and published", waiting: "done, waiting to be published (already in the pages below)", undone: "the owner undid it (NOT in the pages below)", failed: "you could not do it (NOT in the pages below)", asked: "you changed nothing and asked the owner a question (the new request is probably the answer)" } as const;
  return ["Earlier requests on this site, oldest first:", ...turns.slice(-6).map((t) => `- The owner asked: "${t.asked.slice(0, 220)}" → ${word[t.outcome]}${t.said ? `. You said: ${t.said.slice(0, 220)}` : ""}`), "The new request may refer to these."].join("\n");
}

export function rewritePrompt(wish: string, page: { path: string; html: string }, uploads: Upload[], history = ""): { system: string; user: string } {
  const files = uploads.map((u) => `- ${u.name} (${u.kind}): use the address "${relHref(page.path, u.path)}"`).join("\n");
  return {
    system: `${EDIT_RULES}\n\nYou are given one page's full HTML. Return the WHOLE page with the owner's change made and everything else exactly as it was: the same head, styles, scripts, menu bar and footer, character for character where nothing needs to change. Answer ONLY with JSON: {"html": "the complete page, starting with <!doctype html>", "note": "one short sentence to the owner about what changed"}. If the request does not apply to this page, return {"html": "", "note": "why"}.`,
    user: [history, `The owner's request:\n${wish}`, files ? `\nUploaded files you may use on this page:\n${files}` : "", `\nThe page (${page.path}):\n${page.html}`].filter(Boolean).join("\n"),
  };
}

export function planPrompt(wish: string, pages: PageInfo[], uploads: Upload[], styles: PageInfo[] = [], history = ""): { system: string; user: string } {
  return {
    system: `${EDIT_RULES}\n\nFirst decide where the change goes. Answer ONLY with JSON: {"summary": "one short sentence, to the owner, of what you will do", "pages": ["path", ...] (the existing pages to edit, at most ${MAX_PAGES_PER_REQUEST}, most important first), "new_page": {"name": "Menu", "like": "path of the existing page to model it on"} or null, "cannot": "one sentence, only if the request cannot be done on a website like this, else omit", "question": {"ask": "one or two short sentences to the owner", "options": ["two to four short answers the owner can press"]} (see below, else omit)}. Ask a question INSTEAD of changing anything only in these cases: (1) the owner wants an earlier change taken out or altered and later changes were built on it (say plainly which later changes depend on it and suggest what to do, e.g. take those out too, or keep them and adjust them); (2) the request could mean two clearly different things and guessing wrong would undo the owner's work. Do not ask about small details you can reasonably decide yourself, and never ask twice about the same thing: if the earlier requests show you already asked, treat the new request as the answer and do the work. When you ask, leave "pages" empty and "new_page" null. A change to the menu bar or footer (adding, renaming or removing a link) is made on one page with all_pages edits, so list just the home page for it. But when the owner wants the pages made to MATCH each other (for example "use the home page's menu on every page", or a part that differs from page to page), add "every_page": true and list first the page that has it right: every other page is then brought in line with that one. If the request is unclear, pick the most likely meaning.`,
    user: [history, `The owner's request:\n${wish}`, "", "Pages on the site:", ...pages.map((p) => `- ${p.path} — ${pageLabel(p.path)}${p.title ? ` ("${p.title}")` : ""}`), styles.length ? `\nStyle sheets (list one in "pages" when the request is about colors, lettering or spacing across the site; a page's own <style> block is edited on that page):\n${styles.map((p) => `- ${p.path}`).join("\n")}` : "", uploads.length ? `\nFiles the owner uploaded with this request:\n${uploads.map((u) => `- ${u.name} (${u.kind})`).join("\n")}` : ""].join("\n"),
  };
}

export function editPrompt(wish: string, page: { path: string; html: string }, uploads: Upload[], extra?: string, history = ""): { system: string; user: string } {
  const files = uploads.map((u) => `- ${u.name} (${u.kind}): use the address "${relHref(page.path, u.path)}"`).join("\n");
  return {
    system: `${EDIT_RULES}\n\nYou are given one page's full HTML. Answer ONLY with JSON: {"edits": [{"find": "an exact piece of the page's HTML, copied character for character, long enough to appear only once", "replace": "what goes in its place", "all_pages": true only when the same piece (menu bar, footer) should change on every page}], "note": "one short sentence to the owner about what changed on this page"}. Keep each find as small as it can be while still unique. To add something, find the element next to it and replace it with itself plus the new HTML. If nothing on this page needs to change, return {"edits": [], "note": ""}.`,
    user: [history, `The owner's request:\n${wish}`, files ? `\nUploaded files you may use on this page:\n${files}` : "", extra ? `\n${extra}` : "", `\nThe page (${page.path}):\n${page.html}`].filter(Boolean).join("\n"),
  };
}

export function newPagePrompt(wish: string, name: string, path: string, model: { path: string; html: string }, uploads: Upload[]): { system: string; user: string } {
  const files = uploads.map((u) => `- ${u.name} (${u.kind}): use the address "${relHref(path, u.path)}"`).join("\n");
  return {
    system: `${EDIT_RULES}\n\nYou write one new page for the site, modelled on an existing page: the same head, styles, menu bar and footer, with new main content for the new page. The new page will live at ${path}, one folder deep, so every link and file address must be written for that depth (the model page is at ${model.path}). Answer ONLY with JSON: {"html": "the complete page, starting with <!doctype html>", "nav_label": "the short word for the menu bar", "note": "one short sentence to the owner"}.`,
    user: [`The owner's request:\n${wish}`, `\nThe new page is called: ${name}`, files ? `\nUploaded files you may use:\n${files}` : "", `\nThe page to model it on (${model.path}):\n${model.html}`].join("\n"),
  };
}

export function stylePrompt(wish: string, sheet: { path: string; css: string }): { system: string; user: string } {
  return {
    system: `${EDIT_RULES}\n\nYou are given one of the site's style sheets. Answer ONLY with JSON: {"edits": [{"find": "an exact piece of the style sheet, copied character for character, long enough to appear only once", "replace": "what goes in its place"}], "note": "one short sentence to the owner about what changed"}. Change colors and lettering where they are defined (custom properties first, when the sheet has them) so the whole site changes together. Keep text easy to read against its background. Do not add @import or any file from another website: for lettering, choose from fonts the sheet already loads or common system fonts. If nothing here needs to change, return {"edits": [], "note": ""}.`,
    user: [`The owner's request:\n${wish}`, `\nThe style sheet (${sheet.path}):\n${sheet.css}`].join("\n"),
  };
}

/**
 * r92 (Bob, 5 Dec 2026: "this time it should do all the pages they have, so much more thorough"): one of the
 * site's existing pages is moved into the new design. Claude writes only the inside of <main>; the head, styles,
 * menu and footer are the new design's own (pageFromModel). The page keeps its address, so the addresses of its
 * pictures and links stay exactly as they are.
 */
export function oldPageText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s(?:style|class|id|data-[\w-]+|aria-[\w-]+|role|onclick|onload)\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, 30_000);
}
export function restylePrompt(old: { path: string; html: string }, model: { path: string; main: string }): { system: string; user: string } {
  return {
    system: `${EDIT_RULES}\n\nYou move one existing page of a website into the site's new design. You are given the old page, and, for the new design's classes and section structure, the inside of <main> from a page that is already in the new design. Write ONLY what goes inside <main> for this page in the new design. Keep everything of substance from the old page: every heading, paragraph, list, price, name, link and picture, in the same order, with nothing invented and nothing dropped. Leave out the old page's own header, menu bar and footer: the new design brings its own. The page keeps its address (${old.path}), so write every link and picture address exactly as it is in the old page. Use the new design's classes and section patterns so it looks like part of the same site. Answer ONLY with JSON: {"main_html": "the HTML that goes inside <main>, without the <main> tag itself", "title": "the page's title for the browser tab (keep the old one unless it is empty)"}.`,
    user: [`The old page (${old.path}), with its styling stripped:\n${oldPageText(old.html)}`, `\nFor the classes and structure, the inside of <main> on a page already in the new design (${model.path}); do not copy its words:\n${model.main.slice(0, 24_000)}`].join("\n"),
  };
}
