/**
 * Apply a customer's change request to the stored site and export a preview
 * version (not live). Reuses look-edit photo/tone parsing and, when AI is
 * available, a small planner for copy edits. Invented facts are not written.
 */
import type { StoredSite } from "@/lib/preview/render";
import { cleanRequest } from "@/lib/preview/owner-request";
import { REQUEST_MAX_CHARS, type PortalFile } from "./types.ts";
import { exportStaticSite } from "./export.ts";
import { latestVersion, loadFiles, loadRequestImages, saveVersion, updateRequest, primarySite, assertSiteOwner, listRequests } from "./db.server.ts";
import { readImage, readSite } from "@/lib/pages.server";
import { applyFileChange } from "./change-html.ts";

export function clipRequest(text: string): string {
  return cleanRequest(text, REQUEST_MAX_CHARS);
}

function applyTextEdits(site: StoredSite, text: string): { site: StoredSite; notes: string[] } {
  const notes: string[] = [];
  const pages = site.pages.map((p) => ({ ...p, sections: p.sections?.map((s) => ({ ...s })) }));
  const next: StoredSite = { ...site, pages };
  const hours = text.match(/\b(?:hours?|open(?:ing)?)\b[^.]{0,80}?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:to|-|–|until)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i);
  if (hours && next.hours?.length) {
    const from = hours[1]!, to = hours[2]!;
    next.hours = next.hours.map((h) => h.replace(/\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:to|-|–|until)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?/i, `${from} to ${to}`));
    notes.push(`updated hours to ${from} to ${to}`);
  }
  const phone = text.match(/\b(?:phone|call|number)\b[^.]{0,40}?(\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4})/i);
  if (phone?.[1] && next.phone) {
    next.phone = phone[1].trim();
    notes.push("updated the phone number, as you asked");
  }
  return { site: next, notes };
}

async function planWithAi(site: StoredSite, text: string): Promise<{ summary?: string; headline?: string; lead?: string } | undefined> {
  try {
    const { aiAvailable, isMockMode, chatJson, aiModel } = await import("@/lib/ai-provider.server");
    if (!aiAvailable() || isMockMode()) return undefined;
    return await chatJson<{ summary?: string; headline?: string; lead?: string }>({
      model: aiModel(),
      temperature: 0,
      maxTokens: 500,
      timeoutMs: 20_000,
      retry: false,
      reasoningEffort: "low",
      messages: [
        {
          role: "system",
          content:
            'You edit an already-launched website from the owner\'s request. Return ONLY JSON: {"summary": "one sentence of what you will change", "headline": new hero headline or omit, "lead": new intro or omit}. Do not invent hours, prices, reviews, addresses or claims the owner did not supply. If the request is only about a photo or tone, omit headline and lead.',
        },
        { role: "user", content: `Site: ${site.name}. Current headline: ${site.pages[0]?.sections?.[0] && "heading" in (site.pages[0].sections[0] as object) ? String((site.pages[0].sections[0] as { heading?: string }).heading ?? "") : ""}\nRequest: ${text.slice(0, 400)}` },
      ],
    });
  } catch {
    return undefined;
  }
}

export async function ensureBaseline(customerId: string, siteId?: string): Promise<{ ok: true; versionId: string } | { ok: false; error: string }> {
  const rec = siteId ? await assertSiteOwner(siteId, customerId) : await primarySite(customerId);
  if (!rec || rec.customer_id !== customerId) return { ok: false, error: "That site is not on this account." };
  const existing = await latestVersion(customerId, undefined, rec.id);
  if (existing) return { ok: true, versionId: existing.id };
  if (!rec.made_site_id) {
    // r74: a name bought with hosting and no site yet ("build later"). What is on it now (the holding page) is
    // the starting point, so the owner can tell the builder what to make of it.
    const { OWN_HOST } = await import("@/lib/hosting/hosted");
    if (rec.host === OWN_HOST) {
      const got = await (await import("./publish.server.ts")).importFromHost(customerId, undefined, rec.id);
      if (got.ok) return { ok: true, versionId: got.versionId };
    }
    return { ok: false, error: "This site has no pages yet. Build a site for it first." };
  }
  const site = await readSite(rec.made_site_id);
  if (!site) return { ok: false, error: "The linked made site could not be found. Check the id." };
  const files = await exportStaticSite(site, (name) => readImage(site.id, name));
  if (!files.length) return { ok: false, error: "The site could not be exported (no finished pages)." };
  const ver = await saveVersion(customerId, "baseline", "Initial export from the made site.", files, site, rec.id);
  return { ok: true, versionId: ver.id };
}

/**
 * The files to edit: the last published set, else the baseline/import.
 * Never re-export the made site on each request (that can swap in a different
 * look and rewrite copy the owner did not ask to change).
 */
async function filesToEdit(customerId: string, siteId: string): Promise<PortalFile[] | undefined> {
  const published = await latestVersion(customerId, "published", siteId);
  if (published) return loadFiles(published.id);
  const baseline = await latestVersion(customerId, "baseline", siteId);
  if (baseline) return loadFiles(baseline.id);
  const imported = await latestVersion(customerId, "import", siteId);
  if (imported) return loadFiles(imported.id);
  return undefined;
}

export async function applyChange(customerId: string, requestId: string, text: string, siteId?: string): Promise<{ ok: true; summary: string; previewId: string; previewPath: string; changed: string[] } | { ok: false; error: string; question?: { ask: string; options: string[] } }> {
  const wish = clipRequest(text);
  if (!wish) return { ok: false, error: "Tell us what you would like to change." };
  const rec = siteId ? await assertSiteOwner(siteId, customerId) : await primarySite(customerId);
  if (!rec || rec.customer_id !== customerId) return { ok: false, error: "That site is not on this account." };
  const base = await ensureBaseline(customerId, rec.id);
  if (!base.ok) return base;
  // r76 (Bob: "Publish should be below the chat line so you don't have to publish until ready"): a new change is
  // made on top of the changes still waiting to be published, so several can be made and then published together.
  const waiting = (await listRequests(customerId, rec.id)).filter((r) => r.status === "preview" && r.preview_version_id && r.id !== requestId);
  const stacked = waiting[0]?.preview_version_id ? await loadFiles(waiting[0].preview_version_id) : [];
  const prevFiles = stacked.length ? stacked : ((await filesToEdit(customerId, rec.id)) ?? (await loadFiles(base.versionId)));
  if (!prevFiles.length) return { ok: false, error: "This site has no files to edit yet." };
  // r77: the earlier waiting changes stay as they are (each keeps its own preview), so "Undo last change" can
  // drop just the newest and fall back to the one before. Publishing the newest publishes them all.
  const fold = async () => undefined;
  const images = await loadRequestImages(requestId);
  // r74: the builder. With Claude available the change is planned and written by Claude (claude-edit.server.ts);
  // otherwise the older rule-based change is used.
  const builder = await import("./claude-edit.server.ts");
  if (await builder.builderAvailable()) {
    const { uploadName } = await import("./claude-edit.ts");
    const taken = new Set(prevFiles.map((f) => f.path));
    const uploads: { path: string; name: string; kind: "image" | "pdf" }[] = [];
    const withUploads = [...prevFiles];
    for (const img of images) {
      const pdf = img.type === "application/pdf";
      const ext = pdf ? "pdf" : img.type === "image/png" ? "png" : img.type === "image/webp" ? "webp" : img.type === "image/gif" ? "gif" : "jpg";
      let path = `media/uploads/${uploadName(img.name, ext)}`;
      for (let n = 2; taken.has(path) && n < 50; n += 1) path = `media/uploads/${uploadName(`${img.name.replace(/\.[a-z0-9]{1,5}$/i, "")}-${n}`, ext)}`;
      taken.add(path);
      withUploads.push({ path, type: img.type, bytes: img.bytes, sha256: (await import("./crypto.ts")).fileSha256(img.bytes) });
      uploads.push({ path, name: img.name, kind: pdf ? "pdf" : "image" });
    }
    const say = async (text: string) => {
      await updateRequest(requestId, { summary: text.slice(0, 300) }).catch(() => undefined);
    };
    // r79: the last few requests on this site go along, so "that didn't work" and "undo the link" make sense.
    const earlier = (await listRequests(customerId, rec.id))
      .filter((r) => r.id !== requestId && r.status !== "received" && r.status !== "removed")
      .slice(0, 6)
      .reverse()
      .map((r) => ({ asked: r.text, outcome: r.status === "published" ? ("published" as const) : r.status === "preview" ? ("waiting" as const) : r.status === "failed" ? ("failed" as const) : r.status === "question" ? ("asked" as const) : ("undone" as const), said: r.summary || "" }));
    const built = await builder.claudeEdit({ files: withUploads, wish, uploads, say, history: earlier });
    if (!built.ok) return built;
    const ver = await saveVersion(customerId, "preview", built.summary, built.files, undefined, rec.id);
    await updateRequest(requestId, { status: "preview", summary: built.summary, preview_version_id: ver.id, preview_path: built.previewPath });
    await fold();
    return { ok: true, summary: built.summary, previewId: ver.id, previewPath: built.previewPath, changed: built.changed };
  }
  const result = applyFileChange({ files: prevFiles, wish, images });
  const ver = await saveVersion(customerId, "preview", result.summary, result.files, undefined, rec.id);
  await updateRequest(requestId, { status: "preview", summary: result.summary, preview_version_id: ver.id, preview_path: result.previewPath });
  return { ok: true, summary: result.summary, previewId: ver.id, previewPath: result.previewPath, changed: result.changed };
}
