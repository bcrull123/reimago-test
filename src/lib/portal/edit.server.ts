/**
 * Apply a customer's change request to the stored site and export a preview
 * version (not live). Reuses look-edit photo/tone parsing and, when AI is
 * available, a small planner for copy edits. Invented facts are not written.
 */
import type { StoredSite } from "@/lib/preview/render";
import { readAdjustments, readPhotoRequest } from "@/lib/preview/look-edit";
import { cleanRequest } from "@/lib/preview/owner-request";
import { REQUEST_MAX_CHARS, type PortalFile } from "./types.ts";
import { exportStaticSite, changedPaths, summarizeDiff } from "./export.ts";
import { latestVersion, loadFiles, saveVersion, updateRequest, primarySite, assertSiteOwner } from "./db.server.ts";
import { readImage, readSite } from "@/lib/pages.server";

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
  if (!rec.made_site_id) return { ok: false, error: "This site has no made site to export yet. Link a made site id, or import files in a later round." };
  const site = await readSite(rec.made_site_id);
  if (!site) return { ok: false, error: "The linked made site could not be found. Check the id." };
  const files = await exportStaticSite(site, (name) => readImage(site.id, name));
  if (!files.length) return { ok: false, error: "The site could not be exported (no finished pages)." };
  const ver = await saveVersion(customerId, "baseline", "Initial export from the made site.", files, site, rec.id);
  return { ok: true, versionId: ver.id };
}

export async function applyChange(customerId: string, requestId: string, text: string, siteId?: string): Promise<{ ok: true; summary: string; previewId: string } | { ok: false; error: string }> {
  const wish = clipRequest(text);
  if (!wish) return { ok: false, error: "Tell us what you would like to change." };
  const rec = siteId ? await assertSiteOwner(siteId, customerId) : await primarySite(customerId);
  if (!rec || rec.customer_id !== customerId) return { ok: false, error: "That site is not on this account." };
  const base = await ensureBaseline(customerId, rec.id);
  if (!base.ok) return base;
  const prevFiles = await loadFiles(base.versionId);
  let site = rec.made_site_id ? await readSite(rec.made_site_id) : undefined;
  const notes: string[] = [];
  if (site) {
    const edits = applyTextEdits(site, wish);
    site = edits.site;
    notes.push(...edits.notes);
    const planned = await planWithAi(site, wish);
    if (planned?.headline || planned?.lead) {
      const home = site.pages.find((p) => p.slug === "home");
      const hero = home?.sections?.[0] as { heading?: string; text?: string } | undefined;
      if (hero && planned.headline) {
        hero.heading = planned.headline.slice(0, 120);
        notes.push("updated the homepage headline");
      }
      if (hero && planned.lead) {
        hero.text = planned.lead.slice(0, 300);
        notes.push("updated the homepage intro");
      }
    }
    const photo = readPhotoRequest(wish);
    const adj = readAdjustments(wish);
    if (photo) notes.push(`photo request recorded: “${photo.subject}” (applied on the next publish when a new image is ready)`);
    if (adj.some((a) => a.type === "less-formal")) notes.push("a less formal feel will be applied on the exported typography where possible");
    if (adj.some((a) => a.type === "daylight")) notes.push("daylight/brightness request noted");
    if (planned?.summary) notes.unshift(planned.summary);
  }
  const files: PortalFile[] = site
    ? await exportStaticSite(site, (name) => readImage(site!.id, name))
    : prevFiles;
  // If the owner uploaded images, drop them into media/ and reference is left to a later HTML patch.
  const summaryParts = notes.length ? notes : ["Prepared a new preview of your site."];
  const fileNote = summarizeDiff(prevFiles, files);
  if (changedPaths(prevFiles, files).length) summaryParts.push(fileNote);
  else if (!notes.length) summaryParts.push("I could not apply a visible change automatically. The preview matches the current site — try a more specific request (exact words, hours, or a photo).");
  const summary = summaryParts.filter(Boolean).join("; ");
  const ver = await saveVersion(customerId, "preview", summary, files, site, rec.id);
  await updateRequest(requestId, { status: "preview", summary, preview_version_id: ver.id });
  return { ok: true, summary, previewId: ver.id };
}
