import { createServerFn } from "@tanstack/react-start";
import { clampFacts, clampPlanInput } from "@/lib/preview/clamp";
import type { ReimagineOk } from "@/lib/reimagine-types";
import type { DesignDirection, LookInfo, PreviewStepResult, SiteFacts, SitePlan } from "@/lib/preview/types";
import { thumbFallbackNames } from "@/lib/preview-display-url";
import { visitorAiError, visitorRetryError, visitorRetryNote } from "@/lib/preview/ai-status";

/*
 * The live preview runs as short browser-orchestrated steps instead of one long
 * request, so each serverless call stays well under host time limits and the
 * visitor sees real progress:
 *   previewRead / previewFromBrief  → facts            ("Reading your site…")
 *   previewDirections               → plan + 3 looks   ("Dreaming up looks…")
 *   previewLook  x3 (parallel)      → homepage per look ("Painting images…")
 *   previewFinish (chosen look)     → all pages + polished homepage ("Building pages… Polishing…")
 * Facts, plan and design are stored with each look server-side, so the finish
 * step only needs the look id and never trusts browser-edited data.
 */


function thumbsOf(site: { images?: Record<string, unknown>; customMockup?: unknown }): string[] {
  const names = Object.keys(site.images ?? {});
  if (site.customMockup) names.push("mockup");
  return thumbFallbackNames(names);
}

const variationOf = (value: unknown) => (typeof value === "number" ? Math.max(0, Math.min(20, Math.floor(value))) : 0);

async function limited(prefix: string, max: number): Promise<boolean> {
  const { rateLimited, requestIp } = await import("./reimagine.server");
  return rateLimited(`${prefix}:${requestIp()}`, max);
}

/**
 * Step 1 — read the visitor's site (homepage + up to 8 linked pages).
 *
 * Round 13: never a dead end. `mode` "allow-thin" builds from the site's photos/colors (+ the typed `details`) even when
 * it has no readable text; "note-only" skips the fetch entirely ("Build from your note instead"). A failed read says what
 * the visitor can do next (`needsDetails`, `canBuildFromNote`) so the page shows an inline field, not a bare error.
 */
export const previewRead = createServerFn({ method: "POST" })
  .validator((input: { url?: string; notes?: string; details?: string; mode?: string }) => {
    const url = typeof input?.url === "string" ? input.url.trim() : "";
    const notes = typeof input?.notes === "string" ? input.notes.trim().slice(0, 800) : "";
    const details = typeof input?.details === "string" ? input.details.replace(/[<>{}`]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 600) : "";
    const mode = input?.mode === "allow-thin" || input?.mode === "note-only" ? input.mode : "normal";
    if (!url || url.length > 300) throw new Error("Enter a website address.");
    return { url, notes, details, mode } as { url: string; notes: string; details: string; mode: "normal" | "allow-thin" | "note-only" };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ facts: SiteFacts }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewRead", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("read");
    (await import("./env.server")).logKeyPresenceOnce();
    const { rateLimited, refundRateLimit, requestIp } = await import("./reimagine.server");
    if (rateLimited(requestIp())) {
      return { ok: false, error: "Too many previews from this network in the last hour. Try again shortly." };
    }
    try {
      const { noteOnlyFacts } = await import("./preview/scrape.server");
      const { readSite } = await import("./preview/firecrawl.server");
      if (data.mode === "note-only") {
        if ((data.details + data.notes).length < 10) {
          refundRateLimit(requestIp());
          return { ok: false, error: "Tell us a bit about the business (a sentence is plenty) and we'll build from that.", needsDetails: true };
        }
        console.info(`[thin] note-only build for ${data.url.slice(0, 80)} (${data.details ? "details" : "note"})`);
        return { ok: true, facts: noteOnlyFacts(data.url, data.notes, data.details) };
      }
      return { ok: true, facts: await readSite(data.url, data.notes, { details: data.details, allowThin: data.mode === "allow-thin" }) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "That site could not be read.";
      // These end in an inline "tell us / build from your note" step, not a finished preview: they don't use up the hour's allowance.
      refundRateLimit(requestIp());
      if ((error as { needsDetails?: boolean } | undefined)?.needsDetails) return { ok: false, error: message, needsDetails: true };
      if (/fetch failed|aborted|timeout|Timeout/i.test(message)) {
        return { ok: false, error: "That site did not respond in time. Check the address and try again.", canBuildFromNote: true };
      }
      return { ok: false, error: message, canBuildFromNote: true };
    }
  });

/** Step 1 for the Create a New Site wizard — facts come from the brief; "sites to emulate" are lightly scanned. */
export const previewFromBrief = createServerFn({ method: "POST" })
  .validator((input: { brief?: Record<string, unknown> }) => {
    if (!input?.brief || typeof input.brief !== "object") throw new Error("The brief is missing.");
    return { brief: input.brief };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ facts: SiteFacts }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewFromBrief", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("new-site brief");
    (await import("./env.server")).logKeyPresenceOnce();
    const { rateLimited, requestIp } = await import("./reimagine.server");
    if (rateLimited(requestIp())) {
      return { ok: false, error: "Too many drafts from this network in the last hour. Try again shortly." };
    }
    const { factsFromBrief, scanInspiration } = await import("./preview/scrape.server");
    const facts = factsFromBrief(data.brief);
    const s = (key: string) => (typeof data.brief[key] === "string" ? (data.brief[key] as string).trim() : "");
    // "I have a domain" on a new-site build is only the address they own — never fetched.
    // Scraping a live site happens only on Reimagine My Site (previewRead), when the visitor
    // supplies a website URL to redesign. A prior Reimago build on that domain is not a source.
    const likes = [Array.isArray(data.brief.emulate_likes) ? (data.brief.emulate_likes as unknown[]).map(String).join(", ") : "", s("emulate_note")]
      .filter(Boolean)
      .join(". ");
    const urls = [s("emulate_url_1"), s("emulate_url_2"), s("emulate_url_3")].filter(Boolean);
    if (urls.length) facts.inspiration = await scanInspiration(urls, likes);
    else if (likes) facts.inspiration = [{ url: "", title: "", description: "", colors: [], fonts: [], headings: [], likes: likes.slice(0, 300) }];
    return { ok: true, facts };
  });

/** Step 2 — plan the pages and dream up three design directions (two AI calls in parallel). */
export const previewDirections = createServerFn({ method: "POST" })
  .validator((input: { facts?: unknown; variation?: number; previous?: unknown; current?: unknown; cards?: unknown }) => ({
    facts: clampFacts(input?.facts),
    variation: variationOf(input?.variation),
    // r92: the control panel's Reimagine asks for one design, not two.
    cards: input?.cards === 1 ? (1 as const) : undefined,
    // Ids of the looks shown in earlier rounds of this session (oldest first); the server reads them itself.
    previous: (Array.isArray(input?.previous) ? input.previous : []).filter((x): x is string => typeof x === "string" && /^[a-f0-9]{16}$/.test(x)).slice(-12),
    // The looks on screen now (the round being replaced).
    current: (Array.isArray(input?.current) ? input.current : []).filter((x): x is string => typeof x === "string" && /^[a-f0-9]{16}$/.test(x)).slice(0, 3),
  }))
  .handler(async ({ data }): Promise<PreviewStepResult<{ plan: SitePlan; directions: DesignDirection[]; note?: string }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewDirections", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("directions");
    (await import("./env.server")).logKeyPresenceOnce();
    if (await limited("dir", 20)) return { ok: false, error: "Too many previews from this network in the last hour. Try again shortly." };
    try {
      const { planSite, directionsFor, prefetchForPlan, stepBudgetMs } = await import("./preview/builder.server");
      const { previousRound } = await import("./preview/round-memory.server");
      const started = Date.now();
      const previous = data.previous.length || data.current.length ? await previousRound(data.previous, data.current).catch(() => undefined) : undefined;
      // A fresh random seed every round: archetypes, hero treatments and names are picked from a wider pool.
      const seed = 1 + Math.floor(Math.random() * 2_000_000_000);
      const planP = planSite(data.facts, data.variation).then((p) => {
        if (previous?.photoKeys.length || previous?.photoHashes.length) p.plan.avoidPhotos = { keys: previous.photoKeys, hashes: previous.photoHashes };
        return p;
      });
      const looksP = directionsFor(data.facts, data.variation, { seed, previous, cards: data.cards });
      // Round 16: Custom Design is off by default and, even when PREVIEW_CUSTOM_LOOK=1, is not assigned as a look.
      // Proactive photo search (Serper) starts as soon as the plan's imageQueries exist, alongside the looks.
      // It also waits for the looks' archetypes, so each look's photo can suit its mood (dark premium: night, …).
      const archetypesP = looksP.then((l) => l.directions.map((d) => d.archetype)).catch(() => undefined);
      const prefetchP = planP.then((p) => prefetchForPlan(data.facts, p.plan, started + Math.max(20_000, stepBudgetMs() - 15_000), archetypesP));
      let tPlan = 0;
      let tLooks = 0;
      let tPhotos = 0;
      void planP.then(() => (tPlan = Date.now() - started)).catch(() => undefined);
      void looksP.then(() => (tLooks = Date.now() - started)).catch(() => undefined);
      void prefetchP.then(() => (tPhotos = Date.now() - started)).catch(() => undefined);
      const [planned, looks] = await Promise.all([planP, looksP]);
      // Give a running search a few more seconds to finish and store its ranking (each look can redo it if not).
      await Promise.race([prefetchP, new Promise((r) => setTimeout(r, Math.max(0, Math.min(12_000, started + stepBudgetMs() - 10_000 - Date.now()))))]);
      console.info(`[timing] directions: plan ${tPlan}ms, looks ${tLooks}ms, site photos + vision gate ${tPhotos ? `${tPhotos}ms` : "still running (each look reads the stored ranking or redoes it)"}, total ${Date.now() - started}ms`);
      const note = [planned.note, looks.note].filter(Boolean).join(" ") || undefined;
      const directions = looks.directions;
      return { ok: true, plan: planned.plan, directions, note };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "The looks could not be planned." };
    }
  });

/** Step 3 — build one look: its images and its homepage. The browser runs the three looks in parallel. */
export const previewLook = createServerFn({ method: "POST" })
  .validator((input: { facts?: unknown; plan?: unknown; direction?: unknown; index?: number; variation?: number; siblings?: unknown }) => ({
    facts: clampFacts(input?.facts),
    plan: clampPlanInput(input?.plan),
    direction: clampPlanInput(input?.direction),
    siblings: Array.isArray(input?.siblings) ? input.siblings.slice(0, 2) : undefined,
    index: typeof input?.index === "number" ? Math.max(0, Math.min(2, Math.floor(input.index))) : 0,
    variation: variationOf(input?.variation),
  }))
  .handler(async ({ data }): Promise<PreviewStepResult<{ look: LookInfo; note?: string }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewLook", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("look");
    (await import("./env.server")).logKeyPresenceOnce();
    if (await limited("look", 45)) return { ok: false, error: "Too many previews from this network in the last hour. Try again shortly." };
    try {
      const { normalizePlan, buildLook } = await import("./preview/builder.server");
      const { normalizeDirection } = await import("./preview/design");
      const { newPageId, saveSite } = await import("./pages.server");
      const { publicLookUrl } = await import("./publish.server");
      const rawPlan = data.plan as SitePlan | null;
      const plan = normalizePlan(rawPlan, data.facts, data.variation);
      if (rawPlan && typeof rawPlan === "object" && rawPlan.mock) plan.mock = true;
      const direction = normalizeDirection(data.direction, data.index, data.facts);
      const siblings = (data.siblings ?? []).map((raw, i) => normalizeDirection(raw, i === data.index ? (data.index + 1) % 3 : i, data.facts));
      const id = newPageId();
      const tLook = Date.now();
      const { site, aiError, aiWarning, generated, photos } = await buildLook(id, data.facts, plan, direction, data.index, { siblings });
      console.info(`[timing] look ${data.index + 1} "${direction.name}": built in ${Date.now() - tLook}ms`);
      await saveSite(site);
      const look: LookInfo = {
        id,
        url: publicLookUrl(id),
        index: data.index,
        name: direction.name,
        mood: direction.mood,
        archetype: direction.archetype,
        palette: site.palette,
        fonts: direction.fonts,
        images: { generated, photos },
        mock: site.mock,
        thumbs: thumbsOf(site),
        writtenBy: site.design?.writtenBy,
        directedBy: site.design?.directedBy,
        // Improved uses a library homepage by design (ai may be false with no
        // error). Only a real AI failure becomes a card note, and it is friendly.
        aiError: visitorAiError({ mock: site.mock, error: aiError }),
        aiWarning,
      };
      const { latestRequest, requestHints } = await import("./preview/owner-request");
      const { photosLine } = await import("./preview/image-prompts");
      look.request = latestRequest(data.facts) || undefined;
      look.photos = photosLine(site.trace, photos);
      const { layoutLine } = await import("./preview/look-variety");
      look.layout = layoutLine(direction, site.trace?.layout?.hero);
      look.trace = site.trace;
      if (site.mock) {
        const applied = requestHints(data.facts).applied;
        if (applied.length) look.applied = applied;
      }
      return { ok: true, look, note: look.aiError ? aiFallbackNote(look.aiError) : undefined };
    } catch (error) {
      console.error("[preview] look failed", error instanceof Error ? error.message : error);
      return { ok: false, error: error instanceof Error ? error.message : "This look could not be built." };
    }
  });

/**
 * Step 3b — the from-scratch look: after its template build (images, sub-pages, fallback homepage), Grok designs
 * the homepage as freeform HTML/CSS (validated, one repair pass). On failure the template homepage stays and the
 * card says why. Its own request, so it has its own time budget.
 */
/**
 * The Custom Design look, step 1 of 2: Grok Imagine draws the homepage design mockup (the designer), from the
 * creative brief, the real content and the look's chosen photos. Its own request (≤60 s for the image).
 */
export const previewImagine = createServerFn({ method: "POST" })
  .validator((input: { id?: string }) => {
    const id = typeof input?.id === "string" ? input.id.trim() : "";
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("That look was not found. Run the site again.");
    return { id };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ mockupUrl?: string; note?: string }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewImagine", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("imagine mockup");
    (await import("./env.server")).logKeyPresenceOnce();
    if (await limited("imagine", 30)) return { ok: false, error: "Too many previews from this network in the last hour. Try again shortly." };
    try {
      const { readSite, saveSite } = await import("./pages.server");
      const site = await readSite(data.id);
      if (!site || site.version !== 3 || !site.design?.custom) return { ok: false, error: "That look was not found on this server. Run the site again." };
      // Claude's card is Claude's own design: no Imagine mockup to copy from.
      if (site.design.directedBy === "Claude") return { ok: true, note: "Claude designs this page from its own plan" };
      const { imagineMockup, customStepBudgetMs, prepareCustomPhotos } = await import("./preview/custom-design.server");
      // The template's hero (the business's own photo first) becomes the custom page's @img:hero.
      if (await prepareCustomPhotos(site)) await saveSite(site);
      const made = await imagineMockup(site, Date.now() + Math.min(customStepBudgetMs(), 75_000));
      if (!made.mockup) return { ok: true, note: made.reason };
      site.customMockup = made.mockup;
      await saveSite(site);
      const { publicLookUrl } = await import("./publish.server");
      return { ok: true, mockupUrl: publicLookUrl(data.id, "/img/mockup") };
    } catch (error) {
      console.error("[imagine] step failed", error instanceof Error ? error.message : error);
      return { ok: true, note: "Grok Imagine failed this time" };
    }
  });

/**
 * Claude's from-scratch card, after its homepage: the pages one level under it, written by Claude in the same
 * design (r35). Runs on its own request so the cards do not wait for it; a page that fails stays a template page.
 */
export const previewCustomPages = createServerFn({ method: "POST" })
  .validator((input: { id?: string }) => {
    const id = typeof input?.id === "string" ? input.id.trim() : "";
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("That look was not found. Run the site again.");
    return { id };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ built: string[]; failed: string[] }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewCustomPages", data);
    if (relayed) return relayed.value as never;
    (await import("./env.server")).logKeyPresenceOnce();
    if (await limited("custompages", 30)) return { ok: false, error: "Too many previews from this network in the last hour. Try again shortly." };
    try {
      const { readSite, saveSite } = await import("./pages.server");
      const site = await readSite(data.id);
      if (!site || site.version !== 3 || !site.custom || site.design?.directedBy !== "Claude") return { ok: true, built: [], failed: [] };
      const { designCustomPages, customStepBudgetMs } = await import("./preview/custom-design.server");
      const made = await designCustomPages(site, Date.now() + customStepBudgetMs());
      const slugs = Object.keys(made.built);
      if (slugs.length) {
        // The owner may have edited or chosen the look meanwhile: add the pages to the newest stored copy.
        const fresh = (await readSite(data.id)) ?? site;
        if (fresh.custom && !fresh.design?.custom?.failed) {
          fresh.pages = fresh.pages.map((p) => (made.built[p.slug] ? { ...p, custom: made.built[p.slug] } : p));
          await saveSite(fresh);
        }
      }
      console.info(`[scratch] inner pages for ${data.id}: ${slugs.length} built (${slugs.join(", ") || "none"})${Object.keys(made.failed).length ? ` · not built: ${Object.entries(made.failed).map(([k, v]) => `${k} (${v})`).join("; ").slice(0, 400)}` : ""}`);
      return { ok: true, built: slugs, failed: Object.keys(made.failed) };
    } catch (error) {
      console.error("[scratch] inner pages failed", error instanceof Error ? error.message : error);
      return { ok: true, built: [], failed: [] };
    }
  });

/**
 * The Custom Design look, step 2 of 2: Grok builds the homepage (from the Imagine mockup when there is one, else
 * from the text brief), with checks, contrast auto-fix and one repair pass. Fallback chain: mockup build -> text-brief
 * design (when time is left) -> the template homepage.
 */
export const previewCustom = createServerFn({ method: "POST" })
  .validator((input: { id?: string; retry?: unknown }) => {
    const id = typeof input?.id === "string" ? input.id.trim() : "";
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("That look was not found. Run the site again.");
    return { id, retry: Boolean(input?.retry) };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ custom: NonNullable<LookInfo["custom"]>; name: string; mood?: string; layout?: string }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewCustom", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("custom design");
    (await import("./env.server")).logKeyPresenceOnce();
    if (await limited("custom", 30)) return { ok: false, error: "Too many previews from this network in the last hour. Try again shortly." };
    try {
      const { readSite, saveSite, readImage } = await import("./pages.server");
      const site = await readSite(data.id);
      if (!site || site.version !== 3 || !site.design?.custom) return { ok: false, error: "That look was not found on this server. Run the site again." };
      const { designCustom, customStepBudgetMs, prepareCustomPhotos } = await import("./preview/custom-design.server");
      await prepareCustomPhotos(site);
      const { lookName } = await import("./preview/archetype-label");
      const { layoutLine } = await import("./preview/look-variety");
      const { customLayoutLine } = await import("./preview/custom-design");
      const { publicLookUrl } = await import("./publish.server");
      const brief = site.design.custom.brief;
      const started = Date.now();
      const deadline = Date.now() + customStepBudgetMs();
      console.info(`[scratch] custom design “${brief.concept}” for ${data.id}${data.retry ? " (retry, text-brief only)" : ""} · budget ${Math.round(customStepBudgetMs() / 1000)}s`);
      const stored = data.retry ? undefined : site.customMockup ? await readImage(data.id, "mockup").catch(() => undefined) : undefined;
      const mockupUrl = stored ? publicLookUrl(data.id, "/img/mockup") : undefined;
      const useMockup = Boolean(stored && site.customMockup);
      let made = await designCustom(site, deadline, useMockup ? { mockup: site.customMockup!, bytes: stored!.bytes } : undefined);
      let imagineNote: string | undefined;
      if (!made.design && deadline - Date.now() > 20_000) {
        imagineNote = useMockup
          ? `the build from the Imagine mockup failed (${(made.reason ?? "").slice(0, 120)})`
          : `the first build failed (${(made.reason ?? "").slice(0, 120)})`;
        console.info(`[scratch] ${imagineNote}; retrying the text-brief design (${Math.round((deadline - Date.now()) / 1000)}s left)`);
        made = await designCustom(site, deadline);
      } else if (!made.design) {
        console.info(`[scratch] “${brief.concept}” failed (${made.reason}); no time left to retry`);
      } else if (!useMockup) imagineNote = data.retry ? "retry: designed from the text brief" : "no Imagine mockup this time; designed from the text brief";
      if (made.design) console.info(`[scratch] custom design “${brief.concept}” ok in ${Date.now() - started}ms (${made.design.source}, ${made.design.status})`);
      else console.info(`[scratch] custom design “${brief.concept}” failed in ${Date.now() - started}ms: ${made.reason ?? "unknown"}`);
      if (made.design) {
        site.custom = made.design;
        try {
          const { polishAndQa } = await import("./preview/qa.server");
          if (site.facts && site.plan) {
            const homeCtx = {
              slugs: site.plan.pages.map((p) => p.slug),
              phone: site.facts.phone,
              email: site.facts.email,
              images: Object.keys(site.images ?? {}).filter((n) => !n.startsWith("logo")),
              testimonials: site.facts.testimonials,
              corpus: `${site.facts.name} ${site.facts.description ?? ""}`,
              page: "home",
            };
            const left = Math.max(1_000, deadline - Date.now() - 1_000);
            const polished = await polishAndQa(site, homeCtx, left, { rewrite: false });
            site.polish = polished.polish;
          }
        } catch (error) {
          console.error("[qa] custom score failed", error instanceof Error ? error.message : error);
        }
        if (site.design.directedBy === "Claude") site.design = { ...site.design, writtenBy: "Claude" };
        await saveSite(site);
        const d = made.design;
        return {
          ok: true,
          name: site.design.name,
          mood: site.design.mood,
          layout: customLayoutLine(brief),
          custom: {
            concept: brief.concept,
            status: d.status,
            stripped: d.stripped.slice(0, 8),
            repaired: d.repaired?.slice(0, 6),
            source: d.source,
            mockupUrl: d.source === "imagine" ? mockupUrl : undefined,
            autofixed: d.autofixed?.length || undefined,
            imagineNote: d.source === "imagine" ? undefined : imagineNote,
            photoLine: d.photoLine,
            fidelity: d.fidelity,
          },
        };
      }
      // Fallback: the template homepage, under its style's name (one name per look).
      const name = lookName(site.design.archetype);
      const reason = made.reason ?? "failed";
      const shortReason = reason.length > 140 ? `${reason.slice(0, 137).replace(/\s+\S*$/, "")}…` : reason;
      site.design = { ...site.design, name, custom: { ...site.design.custom, failed: made.reason ?? "failed" } };
      await saveSite(site);
      console.info(`[scratch] fallback: look ${(site.lookIndex ?? 2) + 1} shows its template homepage as “${name}” (${made.reason})`);
      return { ok: true, name, layout: layoutLine(site.design, site.trace?.layout?.hero), custom: { concept: brief.concept, status: "fallback", mockupUrl, note: `The from-scratch design (“${brief.concept}”) had a structural problem our checks couldn't fix (${shortReason}), so this card shows the ${name} template look.` } };
    } catch (error) {
      console.error("[scratch] custom step failed", error instanceof Error ? error.message : error);
      return { ok: false, error: error instanceof Error ? error.message : "The custom design could not be built." };
    }
  });

/**
 * A change request — first decide whether the feedback names one of the looks on screen. If it does
 * ("The Night Brick is best just a little too dark."), that look is edited (same name, layout, fonts, photo and
 * copy; only the requested change) into three close variations. If it names no look, the browser makes three new
 * looks as before (mode "new"). Never sends the form.
 */
export const previewRefine = createServerFn({ method: "POST" })
  .validator((input: { text?: string; ids?: unknown; focused?: string; feedback?: unknown; card?: { id?: unknown; index?: unknown; style?: unknown } }) => {
    const text = typeof input?.text === "string" ? input.text.replace(/\s+/g, " ").trim().slice(0, 400) : "";
    if (!text) throw new Error("Tell us what to change.");
    const ids = (Array.isArray(input?.ids) ? input.ids : []).map(String).filter((id) => /^[a-f0-9]{16}$/.test(id)).slice(0, 3);
    const focused = typeof input?.focused === "string" && /^[a-f0-9]{16}$/.test(input.focused) ? input.focused : undefined;
    const feedback = (Array.isArray(input?.feedback) ? input.feedback : []).map((f) => String(f).replace(/\s+/g, " ").trim().slice(0, 400)).filter(Boolean).slice(-5);
    // The card's own "What would you change?" box: that card's id (+ its index and style name, for the log), explicitly.
    const cardId = typeof input?.card?.id === "string" && /^[a-f0-9]{16}$/.test(input.card.id) && ids.includes(input.card.id) ? input.card.id : undefined;
    const card = cardId
      ? { id: cardId, index: typeof input.card?.index === "number" ? Math.max(0, Math.min(2, Math.floor(input.card.index))) : undefined, style: typeof input.card?.style === "string" ? input.card.style.slice(0, 60) : undefined }
      : undefined;
    return { text, ids, focused, feedback, card };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ mode: "new" } | { mode: "none"; note: string } | { mode: "edit"; looks: LookInfo[]; target: string; targetId: string; how: string; note?: string }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewRefine", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("card edit / refine");
    (await import("./env.server")).logKeyPresenceOnce();
    const tRefine = Date.now();
    if (await limited("refine", 40)) return { ok: false, error: "Too many changes from this network in the last hour. Try again shortly." };
    try {
      const { readSite } = await import("./pages.server");
      const sites = (await Promise.all(data.ids.map((id) => readSite(id)))).filter((s): s is NonNullable<typeof s> => Boolean(s?.design && s.version === 3));
      if (!sites.length) return { ok: true, mode: "new" };
      const { lookRefs, planEdit, buildEdits } = await import("./preview/look-edit.server");
      const { aiAvailable, isMockMode } = await import("./ai-provider.server");
      const refs = lookRefs(sites);
      const nameOf = (id: string | undefined) => refs.find((r) => r.id === id)?.name;
      const edit = await planEdit(data.text, refs, data.focused, !isMockMode() && aiAvailable(), data.card?.id);
      if (data.card) console.info(`[refine] card box: card ${(data.card.index ?? 0) + 1} “${data.card.style ?? nameOf(data.card.id)}” (${data.card.id}) asked “${data.text.slice(0, 120)}”${edit.restyle ? ` · explicit style switch to ${edit.restyle}` : " · style kept"}`);
      console.info(
        `[refine] "${data.text.slice(0, 120)}" -> ${edit.targetId ? `edit ${nameOf(edit.targetId)} only (${edit.how}); unchanged (byte-identical): ${refs.filter((r) => r.id !== edit.targetId).map((r) => r.name).join(", ") || "none"}` : "no look named: 3 new looks"} · adjustments ${JSON.stringify(edit.adjustments)}${edit.copy ? " · copy" : ""}${edit.photo ? ` · photo "${edit.photo}"` : ""}${edit.borrow ? ` · borrow ${edit.borrow.assets.join("+")} from ${nameOf(edit.borrow.fromId)}` : ""} · read by ${edit.from}`,
      );
      if (!edit.targetId) return { ok: true, mode: "new" };
      const target = sites.find((s) => s.id === edit.targetId)!;
      const lender = edit.borrow ? sites.find((s) => s.id === edit.borrow!.fromId) : undefined;
      const name = nameOf(edit.targetId)!;
      // r51: Claude's card shows a stand-in draft until its from-scratch page is written. A change asked for in
      // that minute used to be applied to the draft, which then replaced the card and could be chosen. Wait instead.
      if (target.design?.directedBy === "Claude" && !target.custom && !target.design.custom?.failed) {
        console.info(`[refine] “${name}” is still being designed from scratch; the change was not applied`);
        return { ok: false, error: `${name} is still being designed. Give it a minute, then ask for the change again.` };
      }
      // Round 14: a free-form note ("scarry", "show eyeballs") must never become a dead-end error.
      // If we can't read a concrete tweak, apply the text as a direction for all three looks.
      const { hasEditWork } = await import("./preview/look-edit");
      if (!hasEditWork({ ...edit, borrow: edit.borrow ?? (lender ? edit.borrow : undefined) }) && !lender && !edit.restyle) {
        // r52: a request typed into the box of a from-scratch card goes to that page's designer as written, and
        // only that card changes. (It used to count as "no change verb" and rebuild all three looks: a whole new
        // round, at the price of one, for "make the food picture better and larger".)
        const ownBox = Boolean(data.card?.id) && data.card!.id === edit.targetId && Boolean(target.custom) && !target.design?.custom?.failed;
        if (!ownBox) {
          console.info(`[refine] no change verb in "${data.text.slice(0, 80)}"; applying as a free-form note to all looks`);
          return { ok: true, mode: "new" };
        }
        console.info(`[refine] card box on the from-scratch look “${name}”: no preset change read; sent to its designer as written`);
      }
      const feedback = [...data.feedback, data.text].slice(-5);
      const edits = await buildEdits(target, edit, feedback, lender, sites);
      const targetIndex = refs.find((r) => r.id === edit.targetId)?.index ?? 0;
      const { publicLookUrl } = await import("./publish.server");
      const { photosLine } = await import("./preview/image-prompts");
      const { layoutLine } = await import("./preview/look-variety");
      const { customLayoutLine } = await import("./preview/custom-design");
      const looks: LookInfo[] = edits.map((e) => {
        const site = e.site;
        const design = site.design!;
        const images = Object.values(site.images ?? {});
        const photos = images.filter((img) => img.name.startsWith("photo-")).length;
        return {
          id: site.id,
          url: publicLookUrl(site.id),
          // Same card, same place, same name: only this look changes on screen.
          index: targetIndex,
          // The style name stays; only an explicit style switch from the card's box renames it.
          name: edit.restyle ? (design.tune?.base.name ?? design.name) : name,
          mood: design.mood,
          archetype: design.archetype,
          palette: site.palette,
          fonts: design.fonts,
          writtenBy: design.writtenBy,
          directedBy: design.directedBy,
          images: { generated: images.filter((img) => img.source === "generated").length, photos },
          mock: site.mock,
          thumbs: thumbsOf(site),
          request: data.text,
          photos: (site.custom && !design.custom?.failed ? site.custom.photoLine : undefined) ?? photosLine(site.trace, photos),
          layout: site.custom && !design.custom?.failed ? customLayoutLine(site.custom.brief) : layoutLine(design, site.trace?.layout?.hero),
          custom:
            site.custom && !design.custom?.failed
              ? {
                  concept: site.custom.brief.concept,
                  status: site.custom.status,
                  source: site.custom.source,
                  mockupUrl: site.custom.source === "imagine" && site.customMockup ? publicLookUrl(site.id, "/img/mockup") : undefined,
                  mockupStale: Boolean(site.custom.mockup?.stale) || undefined,
                }
              : undefined,
          trace: site.trace,
          edit: { variant: e.variant, changed: e.changed, from: target.id, how: edit.how ?? "" },
        };
      });
      console.info(`[timing] refine: ${Date.now() - tRefine}ms (${looks.length} look${looks.length === 1 ? "" : "s"})`);
      return { ok: true, mode: "edit", looks, target: looks[0]?.name ?? name, targetId: target.id, how: edit.how ?? "" };
    } catch (error) {
      console.error("[refine] failed", error instanceof Error ? error.message : error);
      return { ok: false, error: error instanceof Error ? error.message : "That change could not be made." };
    }
  });

function aiFallbackNote(reason: string): string {
  return visitorAiError({ error: reason }) ?? reason;
}

/** "Retry with AI" — re-run the AI for a look's homepage (and any fallback pages of a finished site). */
export const previewRetryAi = createServerFn({ method: "POST" })
  .validator((input: { id?: string }) => {
    const id = typeof input?.id === "string" ? input.id.trim() : "";
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("That look was not found. Run the site again.");
    return { id };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ fixed: string[]; errors: Record<string, string>; note?: string; result?: ReimagineOk }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewRetryAi", data);
    if (relayed) return relayed.value as never;
    (await import("./env.server")).logKeyPresenceOnce();
    if (await limited("retry", 20)) return { ok: false, error: "Too many retries from this network in the last hour. Try again shortly." };
    try {
      const { readSite, saveSite } = await import("./pages.server");
      const { publicLookUrl } = await import("./publish.server");
      const { retryAiPages } = await import("./preview/builder.server");
      const stored = await readSite(data.id);
      if (!stored || stored.version !== 3) return { ok: false, error: "That look was not found on this server. Run the site again." };
      const { site, fixed, errors } = await retryAiPages(stored);
      await saveSite(site);
      const first = Object.entries(errors)[0];
      const note = first ? visitorRetryNote(first[0] === "home" ? "the homepage" : first[0], first[1]) : undefined;
      const { resultFor } = await import("./preview/result");
      return { ok: true, fixed, errors, note, result: site.finished ? resultFor(site, publicLookUrl(site.id), note) : undefined };
    } catch (error) {
      console.error("[preview] retry failed", error instanceof Error ? error.message : error);
      return { ok: false, error: visitorRetryError(error instanceof Error ? error.message : undefined) };
    }
  });

/** Step 4 — the visitor picked a look: build the remaining pages and polish the homepage. */
export const previewFinish = createServerFn({ method: "POST" })
  .validator((input: { id?: string }) => {
    const id = typeof input?.id === "string" ? input.id.trim() : "";
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("That look was not found. Run the site again.");
    return { id };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ result: ReimagineOk }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewFinish", data);
    if (relayed) return relayed.value as never;
    (await import("./env.server")).logKeyPresenceOnce();
    try {
      const { readSite, saveSite } = await import("./pages.server");
      const { publicLookUrl } = await import("./publish.server");
      const stored = await readSite(data.id);
      if (!stored || stored.version !== 3) return { ok: false, error: "That look was not found on this server. Run the site again." };
      let site = stored;
      let note: string | undefined;
      if (!site.finished) {
        if (await limited("finish", 20)) return { ok: false, error: "Too many previews from this network in the last hour. Try again shortly." };
        const { finishSite } = await import("./preview/builder.server");
        const finished = await finishSite(site);
        site = finished.site;
        note = finished.note;
        await saveSite(site);
      }
      const { resultFor } = await import("./preview/result");
      return { ok: true, result: resultFor(site, publicLookUrl(site.id), note) };
    } catch (error) {
      console.error("[preview] finish failed", error instanceof Error ? error.message : error);
      return { ok: false, error: error instanceof Error ? error.message : "The preview could not be built." };
    }
  });


/**
 * Keep the browser-made screenshot of a look's homepage next to the preview, so the lead email can link it
 * (`picture_url`) as well as attach it. Optional: the form is sent with the attachment even if this fails.
 */
export const savePreviewPicture = createServerFn({ method: "POST" })
  .validator((input: { id?: string; png?: string }) => {
    const id = typeof input?.id === "string" ? input.id.trim() : "";
    if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("That look was not found.");
    const png = typeof input?.png === "string" ? input.png.replace(/^data:image\/png;base64,/, "") : "";
    // Serverless request bodies are capped around 4.5 MB, so larger pictures are only attached, not stored.
    if (!png || png.length > 4_200_000 || !/^[A-Za-z0-9+/]+=*$/.test(png)) throw new Error("The picture is missing or too large to store.");
    return { id, png };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ url: string }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("savePreviewPicture", data);
    if (relayed) return relayed.value as never;
    (await import("./env.server")).logKeyPresenceOnce();
    try {
      if (await limited("picture", 30)) return { ok: false, error: "Too many pictures from this network in the last hour." };
      const { readSite, saveImage } = await import("./pages.server");
      const { imageSize } = await import("./preview/images.server");
      const { publicLookUrl } = await import("./publish.server");
      const site = await readSite(data.id);
      if (!site) return { ok: false, error: "That look was not found on this server." };
      const bytes = Buffer.from(data.png, "base64");
      const size = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? imageSize(bytes) : undefined;
      if (!size || size.width < 200 || size.width > 2600 || size.height < 100 || size.height > 5000) return { ok: false, error: "That is not a preview picture." };
      await saveImage(data.id, "capture", "image/png", bytes);
      return { ok: true, url: publicLookUrl(data.id, "/img/capture") };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "The picture could not be stored." };
    }
  });

/**
 * Round 10 — "Build a New Site": the owner's optional logo (PNG / JPEG, ≤1.5 MB), stored with the previews so the
 * looks can use it like a scraped site's logo. Returns its URL on this app.
 */
export const previewUploadLogo = createServerFn({ method: "POST" })
  .validator((input: { image?: string }) => {
    const raw = typeof input?.image === "string" ? input.image : "";
    const m = raw.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+=*)$/);
    if (!m || m[2]!.length > 2_000_000) throw new Error("The logo must be a PNG or JPG under 1.5 MB.");
    return { type: m[1]!, b64: m[2]! };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ url: string }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewUploadLogo", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("logo upload");
    (await import("./env.server")).logKeyPresenceOnce();
    try {
      if (await limited("logo", 20)) return { ok: false, error: "Too many uploads from this network in the last hour." };
      const { newPageId, saveImage } = await import("./pages.server");
      const { imageSize } = await import("./preview/images.server");
      const { publicLookUrl } = await import("./publish.server");
      const bytes = Buffer.from(data.b64, "base64");
      const size = imageSize(bytes);
      if (!size || size.width < 16 || size.height < 16 || size.width > 6000 || size.height > 6000) return { ok: false, error: "That file isn't a readable PNG or JPG." };
      const id = newPageId();
      await saveImage(id, "upload-logo", data.type, bytes);
      console.info(`[new-site] logo uploaded: ${data.type} ${size.width}x${size.height} (${Math.round(bytes.length / 1024)} KB)`);
      return { ok: true, url: publicLookUrl(id, "/img/upload-logo") };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "The logo could not be stored." };
    }
  });

/**
 * Round 10d — optional photos the owner adds under "Add more details" (PNG / JPEG / WebP, ≤2.5 MB each, up to 12).
 * Stored with the previews so the looks can use them like a scraped site's own photos (preferred over Imagine art).
 */
export const previewUploadPhotos = createServerFn({ method: "POST" })
  .validator((input: { images?: unknown }) => {
    const raw = Array.isArray(input?.images) ? input.images : [];
    const images: { type: string; b64: string }[] = [];
    for (const item of raw.slice(0, 12)) {
      const s = typeof item === "string" ? item : "";
      const m = s.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/);
      if (!m || m[2]!.length > 3_500_000) throw new Error("Each photo must be a PNG, JPG or WebP under 2.5 MB.");
      images.push({ type: m[1]!, b64: m[2]! });
    }
    if (!images.length) throw new Error("Add at least one photo.");
    return { images };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ urls: string[] }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewUploadPhotos", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("photo upload");
    (await import("./env.server")).logKeyPresenceOnce();
    try {
      if (await limited("photos", 20)) return { ok: false, error: "Too many uploads from this network in the last hour." };
      const { newPageId, saveImage } = await import("./pages.server");
      const { imageSize } = await import("./preview/images.server");
      const { publicLookUrl } = await import("./publish.server");
      const id = newPageId();
      const urls: string[] = [];
      for (let i = 0; i < data.images.length; i++) {
        const item = data.images[i]!;
        const bytes = Buffer.from(item.b64, "base64");
        const size = imageSize(bytes);
        if (!size || size.width < 16 || size.height < 16 || size.width > 8000 || size.height > 8000) {
          console.info(`[new-site] photo ${i + 1} skipped: not a readable image`);
          continue;
        }
        const name = `upload-photo-${i + 1}`;
        await saveImage(id, name, item.type, bytes);
        urls.push(publicLookUrl(id, `/img/${name}`));
        console.info(`[new-site] photo ${i + 1} uploaded: ${item.type} ${size.width}x${size.height} (${Math.round(bytes.length / 1024)} KB)`);
      }
      if (!urls.length) return { ok: false, error: "Those files could not be read as photos. Try PNG or JPG." };
      console.info(`[new-site] photos stored: ${urls.length}/${data.images.length}`);
      return { ok: true, urls };
    } catch (error) {
      if (error instanceof Error && error.name === "StoppedError") throw error;
      return { ok: false, error: error instanceof Error ? error.message : "The photos could not be stored." };
    }
  });

/**
 * Round 10b — "Have AI make one":
 a few logo options from the Build a New Site answers, made by Grok Imagine
 * (or lettered stand-in marks when PREVIEW_MOCK=1). The visitor picks one; it is then used like an uploaded logo.
 */
export const previewMakeLogos = createServerFn({ method: "POST" })
  .validator((input: { brief?: Record<string, unknown>; variation?: number }) => {
    const s = (key: string, max: number) => (typeof input?.brief?.[key] === "string" ? String(input.brief[key]).slice(0, max) : "");
    const variation = Number(input?.variation);
    return {
      brief: { business_name: s("business_name", 60), what: s("what", 600), location: s("location", 80), style: s("style", 300), domain: s("domain", 200) },
      variation: Number.isFinite(variation) ? Math.max(0, Math.min(20, Math.floor(variation))) : 0,
    };
  })
  .handler(async ({ data }): Promise<PreviewStepResult<{ options: import("./preview/ai-logo").LogoOption[] }>> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("previewMakeLogos", data);
    if (relayed) return relayed.value as never;
    (await import("./abort.server")).watchStop("logo");
    (await import("./env.server")).logKeyPresenceOnce();
    const { logoProblem } = await import("./preview/ai-logo");
    const problem = logoProblem(data.brief);
    if (problem) return { ok: false, error: problem };
    try {
      if (await limited("logo-ai", 8)) return { ok: false, error: "Too many logo designs from this network in the last hour. Try again shortly." };
      const { isMockMode, imageProvider } = await import("./ai-provider.server");
      if (!isMockMode() && imageProvider() === "none") {
        console.info("[logo] failed: Grok Imagine is not configured");
        return { ok: false, error: "Grok Imagine isn't available on this server right now. Upload a file, or try again later." };
      }
      const { makeAiLogos } = await import("./preview/ai-logo.server");
      const options = await makeAiLogos(data.brief, data.variation);
      if (!options.length) return { ok: false, error: "Grok Imagine couldn't make logos this time. Upload a file, or try again in a moment." };
      return { ok: true, options };
    } catch (error) {
      if (error instanceof Error && error.name === "StoppedError") throw error;
      console.info(`[logo] failed: ${error instanceof Error ? error.message.replace(/\s+/g, " ").slice(0, 160) : "error"}`);
      return { ok: false, error: "Grok Imagine couldn't make logos this time. Upload a file, or try again in a moment." };
    }
  });

/** Round 10: the progress ring's yardstick — the rolling average render time for this kind (ms). */
export const renderAverage = createServerFn({ method: "POST" })
  .validator((input: { kind?: string }) => ({ kind: (["round1", "edit", "newsite"].includes(String(input?.kind)) ? input.kind : "round1") as "round1" | "edit" | "newsite" }))
  .handler(async ({ data }): Promise<{ ms: number; samples: number }> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("renderAverage", data);
    if (relayed) return relayed.value as never;
    const { recentRenderTimes, rollingAverage } = await import("./render-times.server");
    const samples = await recentRenderTimes(data.kind);
    return { ms: rollingAverage(samples, data.kind), samples: samples.length };
  });

/** Round 10: a finished render's wall time (5 s – 10 min; stopped / failed renders are not recorded). */
export const recordRenderTime = createServerFn({ method: "POST" })
  .validator((input: { kind?: string; ms?: number }) => {
    const kind = (["round1", "edit", "newsite"].includes(String(input?.kind)) ? input.kind : "round1") as "round1" | "edit" | "newsite";
    const ms = Number(input?.ms);
    if (!Number.isFinite(ms) || ms < 5000 || ms > 600_000) throw new Error("Bad render time.");
    return { kind, ms: Math.round(ms) };
  })
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("recordRenderTime", data);
    if (relayed) return relayed.value as never;
    try {
      if (await limited("render-time", 120)) return { ok: false };
      const { addRenderTime } = await import("./render-times.server");
      await addRenderTime(data.kind, data.ms);
      console.info(`[timing] render ${data.kind} finished in ${Math.round(data.ms / 1000)}s (recorded for the progress ring)`);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

/**
 * Round 10: before Reimagine starts, a quick check (≈3 s) that the domain exists (DNS) and answers (HEAD, else GET).
 * A name that doesn't resolve gets a friendly error; a site that resolves but is slow or blocks HEAD still goes ahead.
 */
export const checkSiteReachable = createServerFn({ method: "POST" })
  .validator((input: { url?: string }) => ({ url: typeof input?.url === "string" ? input.url.trim().slice(0, 500) : "" }))
  .handler(async ({ data }): Promise<{ ok: true; host: string; note?: string } | { ok: false; error: string }> => {
    const relayed = await (await import("./reseller/relay.server")).relayToMaster("checkSiteReachable", data);
    if (relayed) return relayed.value as never;
    let host = "";
    try {
      host = new URL(/^https?:\/\//i.test(data.url) ? data.url : `https://${data.url}`).hostname.toLowerCase();
    } catch {
      return { ok: false, error: "That doesn't look like a web address. Try something like yourbusiness.com." };
    }
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return { ok: false, error: `“${host || data.url}” doesn't look like a web address. Try something like yourbusiness.com.` };
    if ((await import("./reimagine.server")).fixtureSite(new URL(`https://${host}/`))) return { ok: true, host };
    const t0 = Date.now();
    const { lookup } = await import("node:dns/promises");
    let address = "";
    const dns = await Promise.race([
      lookup(host).then((a) => ((address = a.address), "ok" as const)).catch((e: NodeJS.ErrnoException) => (e?.code === "ENOTFOUND" || e?.code === "ENODATA" ? ("missing" as const) : ("error" as const))),
      new Promise<"slow">((r) => setTimeout(() => r("slow"), 2500)),
    ]);
    if (dns === "missing") {
      console.info(`[domain-check] ${host}: no DNS record (${Date.now() - t0}ms) → friendly error`);
      return { ok: false, error: `We couldn't find ${host}. Check the spelling, or try it with or without “www”.` };
    }
    let status = 0;
    if (dns === "ok") {
      for (const method of ["HEAD", "GET"] as const) {
        try {
          const res = await fetch(`https://${host}/`, { method, redirect: "follow", signal: AbortSignal.timeout(Math.max(500, 3000 - (Date.now() - t0))) });
          status = res.status;
          if (method === "GET") await res.body?.cancel().catch(() => undefined);
          if (status < 400 || status === 403 || status === 401) break;
        } catch {
          status = 0;
        }
        if (Date.now() - t0 > 3000) break;
      }
    }
    // Behind a fake-IP DNS proxy (198.18.0.0/15: every name "resolves"), only an answer proves the site exists.
    const fakeIp = /^198\.1[89]\./.test(address);
    console.info(`[domain-check] ${host}: DNS ${dns}${fakeIp ? " (proxy address, unverified)" : ""}, HTTP ${status || "no answer"} in ${Date.now() - t0}ms`);
    if (fakeIp && !status) return { ok: false, error: `We couldn't find ${host}. Check the spelling, or try it with or without “www”.` };
    return { ok: true, host, note: dns === "ok" && !status ? "slow" : undefined };
  });
