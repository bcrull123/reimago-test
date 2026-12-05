/**
 * Round 74 — the site builder in the customer portal, the half that talks to Claude (see claude-edit.ts).
 * One planning call, then one call per page that changes (at most three), or one call for a whole new page.
 * `say` reports each step in plain words so the customer watches it work.
 */
import { fileSha256 } from "./crypto.ts";
import { acceptNewPage, applyEdits, editPrompt, MAX_PAGE_CHARS, MAX_PAGES_PER_REQUEST, mainOf, restylePrompt, newMainPrompt, newPagePath, newPagePrompt, pageFromModel, historyNote, pageIndex, planQuestion, reDepth, sharedParts, pageLabel, planPrompt, relHref, rewritePrompt, styleIndex, stylePrompt, type Edit, type Turn, type Upload } from "./claude-edit.ts";
import type { PortalFile } from "./types.ts";

export type BuilderResult = { ok: true; files: PortalFile[]; summary: string; changed: string[]; previewPath: string } | { ok: false; error: string; question?: { ask: string; options: string[] } };

const htmlFile = (path: string, html: string): PortalFile => {
  const bytes = Buffer.from(html, "utf8");
  return { path, type: "text/html; charset=utf-8", bytes, sha256: fileSha256(bytes) };
};

export async function builderAvailable(): Promise<boolean> {
  try {
    return (await import("@/lib/ai-provider.server")).claudeAvailable();
  } catch {
    return false;
  }
}

export async function claudeEdit(opts: { files: PortalFile[]; wish: string; uploads: Upload[]; say: (text: string) => Promise<void>; history?: Turn[] }): Promise<BuilderResult> {
  const history = historyNote(opts.history ?? []);
  const ai = await import("@/lib/ai-provider.server");
  const ask = async <T>(prompt: { system: string; user: string }, maxTokens: number, timeoutMs: number): Promise<T> =>
    ai.chatJson<T>({ provider: "claude", model: ai.claudeModel(), messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], maxTokens, temperature: 0.2, timeoutMs, retry: false });

  const files = new Map(opts.files.map((f) => [f.path, f]));
  const text = (path: string) => files.get(path)?.bytes.toString("utf8") ?? "";
  const pages = pageIndex(opts.files);
  const styles = styleIndex(opts.files);
  const styleSet = new Set(styles.map((p) => p.path));
  if (!pages.length) return { ok: false, error: "This site has no pages to change yet." };

  await opts.say(`Reading your site (${pages.length} page${pages.length === 1 ? "" : "s"})`);
  let plan: { summary?: string; pages?: unknown; new_page?: { name?: unknown; like?: unknown } | null; cannot?: unknown; question?: unknown; every_page?: unknown };
  try {
    plan = await ask(planPrompt(opts.wish, pages, opts.uploads, styles, history), 700, 40_000);
  } catch (error) {
    console.info(`[builder] plan failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
    return { ok: false, error: "I could not start on that just now. Please try again in a minute." };
  }
  // r80 (Bob: "Claude needs to come back with questions and suggestions if there are interdependencies").
  const question = planQuestion(plan.question);
  if (question && !plan.new_page && !(Array.isArray(plan.pages) && plan.pages.length)) return { ok: false, error: question.ask, question };
  if (typeof plan.cannot === "string" && plan.cannot.trim() && !(Array.isArray(plan.pages) && plan.pages.length) && !plan.new_page) {
    return { ok: false, error: plan.cannot.trim().slice(0, 300) };
  }
  const known = new Set(pages.map((p) => p.path));
  const targets = (Array.isArray(plan.pages) ? plan.pages : []).map(String).filter((p) => known.has(p) || styleSet.has(p)).slice(0, MAX_PAGES_PER_REQUEST);
  // Nothing named and nothing refused: the home page is where to look.
  if (!targets.length && !plan.new_page) targets.push("index.html");
  const summary = String(plan.summary ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  if (summary) await opts.say(summary);

  const changed = new Set<string>();
  const notes: string[] = [];
  // r82: pages that still need the same change made on them by hand (a shared edit did not fit them, or the owner
  // asked for every page to match). Each maps to the page it should follow.
  const followers = new Map<string, string>();
  let previewPath = "";

  // A whole new page, modelled on an existing one, with a link added to every page's menu bar.
  const wanted = plan.new_page && typeof plan.new_page === "object" ? plan.new_page : null;
  if (wanted) {
    const name = String(wanted.name ?? "").trim().slice(0, 40);
    const path = newPagePath(name, [...known]);
    const like = known.has(String(wanted.like)) ? String(wanted.like) : "index.html";
    if (path && text(like)) {
      await opts.say(`Writing a new page: ${name}`);
      try {
        // r83: Claude writes only the main part; the rest of the page is the model page's own. A site whose pages
        // have no <main> gets the whole page written, with room to finish.
        const modelMain = mainOf(text(like));
        let made: { html?: string; nav_label?: string; note?: string };
        if (modelMain) {
          const part = await ask<{ main_html?: string; title?: string; nav_label?: string; note?: string }>(newMainPrompt(opts.wish, name, path, { path: like, main: modelMain }, opts.uploads), 8000, 150_000);
          made = { html: part.main_html ? pageFromModel({ path: like, html: text(like) }, path, { main: String(part.main_html), title: String(part.title ?? name) }) : "", nav_label: part.nav_label, note: part.note };
        } else {
          made = await ask(newPagePrompt(opts.wish, name, path, { path: like, html: text(like).slice(0, MAX_PAGE_CHARS) }, opts.uploads), 32_000, 240_000);
        }
        const ok = acceptNewPage(String(made.html ?? ""), text(like));
        if (ok.ok) {
          files.set(path, htmlFile(path, ok.html));
          changed.add(path);
          previewPath = path;
          if (made.note) notes.push(String(made.note).slice(0, 200));
          if (!targets.length) targets.push("index.html");
        } else {
          // r83: no page means no link to it either. Nothing is changed.
          console.info(`[builder] new page refused: ${ok.why}`);
          return { ok: false, error: `I could not add the ${name} page (${ok.why}), so I changed nothing. Please try again.` };
        }
      } catch (error) {
        console.info(`[builder] new page failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
        return { ok: false, error: `I could not write the ${name} page this time, so I changed nothing. Please try again.` };
      }
    }
  }

  const newPage = [...changed][0];
  for (const path of targets) {
    const before = text(path);
    if (!before) continue;
    // r77: a style sheet is changed the same way as a page, with its own instructions and checks.
    if (styleSet.has(path)) {
      await opts.say("Changing the look of the site");
      try {
        const answer = await ask<{ edits?: Edit[]; note?: string }>(stylePrompt(opts.wish, { path, css: before }), 6000, 120_000);
        const r = applyEdits(before, Array.isArray(answer.edits) ? answer.edits.slice(0, 60) : [], "style");
        if (r.refused) notes.push(`I left the styling alone: the change would have added ${r.refused}, which is not allowed on your site.`);
        else if (r.applied) {
          const bytes = Buffer.from(r.html, "utf8");
          files.set(path, { path, type: "text/css; charset=utf-8", bytes, sha256: fileSha256(bytes) });
          changed.add(path);
          if (answer.note) notes.push(String(answer.note).replace(/\s+/g, " ").slice(0, 200));
        }
      } catch (error) {
        console.info(`[builder] style edit of ${path} failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
        notes.push("I could not change the styling this time.");
      }
      continue;
    }
    if (before.length > MAX_PAGE_CHARS) {
      notes.push(`The ${pageLabel(path)} page is too large for me to change safely.`);
      continue;
    }
    await opts.say(`Changing the ${pageLabel(path)} page`);
    const extra = newPage ? `A new page was just added at ${newPage}. From this page its address is "${relHref(path, newPage.replace(/index\.html$/, ""))}". Add a link to it in the menu bar with an all_pages edit, next to the other links and in the same style.` : undefined;
    let answer: { edits?: Edit[]; note?: string };
    try {
      answer = await ask(editPrompt(opts.wish, { path, html: before }, opts.uploads, extra, history), 6000, 120_000);
    } catch (error) {
      console.info(`[builder] edit of ${path} failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
      notes.push(`I could not change the ${pageLabel(path)} page this time.`);
      continue;
    }
    let edits = Array.isArray(answer.edits) ? answer.edits.slice(0, 40) : [];
    let result = applyEdits(before, edits);
    // One more try for pieces Claude did not copy exactly: it is told which ones and shown the page again.
    if (!result.refused && result.failed.length) {
      await opts.say(`Checking the ${pageLabel(path)} page`);
      try {
        const again = await ask<{ edits?: Edit[] }>(
          editPrompt(opts.wish, { path, html: result.html }, opts.uploads, `Some of your earlier edits were applied. These were NOT, because their "find" text is not in the page exactly once. Copy the text exactly from the page below and return only the edits still needed:\n${result.failed.map((f) => `- ${f.find.slice(0, 160)}`).join("\n")}`),
          6000,
          120_000,
        );
        const retry = applyEdits(result.html, Array.isArray(again.edits) ? again.edits.slice(0, 40) : []);
        if (!retry.refused && retry.applied) {
          edits = [...edits, ...(again.edits ?? [])];
          result = { html: retry.html, applied: result.applied + retry.applied, failed: retry.failed };
        }
      } catch {
        /* keep what was applied */
      }
    }
    if (result.refused) {
      console.info(`[builder] ${path}: refused, it tried to add ${result.refused}`);
      notes.push(`I left the ${pageLabel(path)} page alone: the change would have added ${result.refused}, which is not allowed on your site.`);
      continue;
    }
    // r79: small edits would not fit (Claude could not copy the piece exactly, or the change is too spread out).
    // Rather than give up, the page is written out whole with the change made, and checked like a new page.
    if (!result.applied && before.length <= 60_000 && plan.every_page !== true) {
      await opts.say(`Rewriting the ${pageLabel(path)} page`);
      try {
        const whole = await ask<{ html?: string; note?: string }>(rewritePrompt(opts.wish, { path, html: before }, opts.uploads, [history, extra].filter(Boolean).join("\n")), 16_000, 170_000);
        const ok = whole.html ? acceptNewPage(String(whole.html), before) : { ok: false as const, why: "nothing to change" };
        if (ok.ok && ok.html !== before) {
          result = { html: ok.html, applied: 1, failed: [] };
          if (whole.note) answer.note = String(whole.note);
          edits = [];
        } else if (!ok.ok) console.info(`[builder] ${path}: whole-page answer not used: ${ok.why}`);
      } catch (error) {
        console.info(`[builder] ${path}: whole-page try failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
      }
    }
    if (!result.applied) continue;
    files.set(path, htmlFile(path, result.html));
    changed.add(path);
    if (!previewPath) previewPath = path;
    if (answer.note) notes.push(String(answer.note).replace(/\s+/g, " ").slice(0, 200));
    // Menu bar and footer edits are repeated on every other page where the same piece appears.
    const shared = edits.filter((e) => e?.all_pages === true && typeof e.find === "string" && e.find);
    if (shared.length) {
      for (const other of pages.map((p) => p.path).concat(newPage ? [newPage] : [])) {
        if (other === path) continue;
        const html = text(other);
        const depth = (p: string) => p.split("/").length - 1;
        if (!html) continue;
        // r82: pages one folder down write their addresses differently ("../menus/"), so the edit is rewritten for them.
        const fitted = depth(other) === depth(path) ? shared : shared.map((e) => ({ ...e, find: reDepth(e.find, path, other), replace: reDepth(String(e.replace ?? ""), path, other) }));
        const r = applyEdits(html, fitted);
        if (r.applied && !r.refused) {
          files.set(other, htmlFile(other, r.html));
          changed.add(other);
        }
        if (!r.refused && r.failed.length && other !== newPage) followers.set(other, path);
      }
    }
  }

  // r82 (Bob: "Make the top menu the same across every page using the one on the home page" could not be done):
  // the pages a shared edit did not reach, or every page when the owner wants them to match, are each brought in
  // line with the page that has it right.
  if (plan.every_page === true) {
    const lead = targets.find((t) => known.has(t)) ?? "index.html";
    for (const p of pages) if (p.path !== lead) followers.set(p.path, lead);
  }
  const todo = [...followers].filter(([p]) => text(p) && text(p).length <= MAX_PAGE_CHARS).slice(0, 12);
  if (todo.length) await opts.say(`Matching ${todo.length === 1 ? `the ${pageLabel(todo[0]![0])} page` : `${todo.length} other pages`}`);
  for (let i = 0; i < todo.length; i += 3) {
    await Promise.all(
      todo.slice(i, i + 3).map(async ([path, lead]) => {
        const before = text(path);
        const reference = sharedParts(text(lead));
        if (!reference) return;
        const extra = `This page must end up matching the ${pageLabel(lead)} page (${lead}) for what the owner asked. Below is how the shared parts read on that page now. Addresses there are written from ${lead}; on this page the same places must be written from ${path} (for example "${relHref(path, "index.html").replace(/index\.html$/, "") || "./"}" for the home page). Keep this page's own main content, and keep which menu link is marked as the current page. If this page already matches, return no edits.\n\n${reference}`;
        try {
          const answer = await ask<{ edits?: Edit[]; note?: string }>(editPrompt(opts.wish, { path, html: before }, opts.uploads, extra, history), 6000, 120_000);
          const r = applyEdits(before, Array.isArray(answer.edits) ? answer.edits.slice(0, 40) : []);
          if (r.refused || !r.applied) {
            if (r.refused || r.failed.length) console.info(`[builder] ${path}: could not be matched to ${lead}${r.refused ? ` (refused: ${r.refused})` : ""}`);
            return;
          }
          files.set(path, htmlFile(path, r.html));
          changed.add(path);
          if (!previewPath) previewPath = path;
        } catch (error) {
          console.info(`[builder] matching ${path} failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
        }
      }),
    );
  }
  if (plan.every_page === true && todo.length && !notes.length && changed.size) notes.push(`${changed.size} page${changed.size === 1 ? " now matches" : "s now match"} the ${pageLabel(todo[0]![1])} page.`);

  // Uploaded files are part of the result only when a page now uses them.
  const all = [...files.values()];
  const used = opts.uploads.filter((u) => all.some((f) => /\.html?$/i.test(f.path) && f.bytes.toString("utf8").includes(u.path)));
  const kept = all.filter((f) => !opts.uploads.some((u) => u.path === f.path) || used.some((u) => u.path === f.path));
  for (const u of used) changed.add(u.path);

  if (![...changed].some((p) => /\.(html?|css)$/i.test(p))) {
    return { ok: false, error: notes[0] || "I could not find a safe way to make that change. Try saying it another way, or name the page it is on." };
  }
  await opts.say("Checking the result");
  const done = [summary, ...notes.filter((n) => n && n !== summary)].filter(Boolean).join(" ").slice(0, 500) || "Your change is ready to review.";
  console.info(`[builder] done: ${changed.size} file${changed.size === 1 ? "" : "s"} changed, ${used.length} upload${used.length === 1 ? "" : "s"} used`);
  return { ok: true, files: kept, summary: done, changed: [...changed], previewPath: previewPath || "index.html" };
}

/**
 * r92: one existing page moved into the new design. `model` is a page already in the new design; the result is
 * that page's shell with a main part Claude wrote from the old page. Undefined when it could not be done safely.
 */
export async function restylePage(old: { path: string; html: string }, model: { path: string; html: string }): Promise<string | undefined> {
  const main = mainOf(model.html);
  if (!main) return undefined;
  const ai = await import("@/lib/ai-provider.server");
  const prompt = restylePrompt(old, { path: model.path, main });
  const part = await ai.chatJson<{ main_html?: string; title?: string }>({ provider: "claude", model: ai.claudeModel(), messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], maxTokens: 12_000, temperature: 0.2, timeoutMs: 180_000, retry: false });
  if (!part.main_html || String(part.main_html).trim().length < 20) return undefined;
  const oldTitle = /<title>([\s\S]*?)<\/title>/i.exec(old.html)?.[1]?.trim() ?? "";
  const page = pageFromModel(model, old.path, { main: String(part.main_html), title: String(part.title || oldTitle) });
  if (!page) return undefined;
  const ok = acceptNewPage(page, model.html);
  if (!ok.ok) {
    console.info(`[builder] restyle of ${old.path} refused: ${ok.why}`);
    return undefined;
  }
  return ok.html;
}
