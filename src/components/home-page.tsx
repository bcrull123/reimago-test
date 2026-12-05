import { useEffect, useRef, useState, type FormEvent } from "react";
import { CodePopup } from "@/components/portal/code-popup";
import { displayImagePath } from "@/lib/preview-display-url";
import { Link } from "@tanstack/react-router";
import { AppWindow, Bot, BriefcaseBusiness, CalendarDays, ChartNoAxesColumnIncreasing, Headset, Laptop, MousePointer2, Settings } from "lucide-react";
import { SiteShell } from "@/components/site-shell";
import { useBrand } from "@/components/brand-context";
import { isPitchLook, isReimagoLook } from "@/lib/site-brand";
import { PITCH_HERO } from "@/components/reseller-pitch";
import { HowItWorks, Pricing, WhiteLabelLine } from "@/components/onesite-sections";
import { DomainChip, DomainPicker } from "@/components/domain-picker";
import { DomainToggle, ModeChoices, NewSiteForm, REIMAGINE_DOMAIN_OPTIONS, type DomainChoiceValue, type LogoSource, type ModeChoice } from "@/components/new-site-form";
import { SELECTED_NOT_REGISTERED } from "@/lib/domain-ideas";
import { bareHost, briefForFacts, emptyNewSite, extraLeadFields, newSiteProblem, type NewSiteBrief } from "@/lib/new-site";
import { checkSiteReachable, recordRenderTime, renderAverage } from "@/lib/preview.functions";
import { ProgressRing, RotatingStatus } from "@/components/progress-ring";
import { BuildShow } from "@/components/build-show";
import { statusLines } from "@/lib/status-copy";
import { previewCustom, previewCustomPages, previewDirections, previewImagine, previewFinish, previewFromBrief, previewLook, previewRead, previewRefine, previewRetryAi, previewUploadLogo, previewUploadPhotos, savePreviewPicture } from "@/lib/preview.functions";
import { capturePreviewPicture, pictureFileName } from "@/lib/preview-picture";
import { logSubmit, notifyReplyWebhook } from "@/lib/reply-webhook.functions";
import { submitLeadDelivery } from "@/lib/formcarry.functions";
import { saveLead } from "@/lib/leads.functions";
import { newLeadId } from "@/lib/leads";
import { captureAttribution } from "@/lib/attribution";
import { MarketingConsent, useConsentLabel } from "@/components/marketing-consent";
import { LivePreview } from "@/components/live-preview";
import { LooksPicker } from "@/components/looks-picker";
import type { LookInfo, PreviewInfo, SiteFacts } from "@/lib/preview/types";
import type { ReimagineOk } from "@/lib/reimagine-types";


/** Round 19: same four (existing copy), in the mockup's order: Website, Customer Service, Life, then Business. */
const REBUILDS = [
  { title: "Website", body: "A new first impression. Structure, copy, and conversion — rebuilt from what you already have.", Icon: AppWindow, Extra: ChartNoAxesColumnIncreasing },
  { title: "Customer Service", body: "Help that feels like the brand: clearer answers, calmer paths, fewer dead ends.", Icon: Headset, Extra: null },
  { title: "Life", body: "Personal sites, practices, and reputations that should look like the work behind them.", Icon: CalendarDays, Extra: null },
  { title: "Business", body: "Positioning, offers, and the story a stranger can understand in ten seconds.", Icon: BriefcaseBusiness, Extra: null },
] as const;


type Stage = "" | "check" | "read" | "dream" | "paint" | "picture" | "send" | "finish";

/** Progress shown while looks are made (phase 1) and while the chosen look is finished (phase 2). */
const LOOK_STAGES: { key: Stage; label: string }[] = [
  { key: "read", label: "Reading your site…" },
  { key: "dream", label: "Dreaming up looks…" },
  { key: "paint", label: "Painting images and homepages…" },
  { key: "picture", label: "Preparing your preview image…" },
  { key: "send", label: "Sending your preview link…" },
];
const FINISH_STAGES: { key: Stage; label: string }[] = [
  { key: "finish", label: "Building pages…" },
  { key: "finish", label: "Polishing the homepage…" },
];
/** After "Choose this look" when the brief hasn't been sent yet: build, picture, send. */
const CHOOSE_STAGES: { key: Stage; label: string }[] = [
  { key: "finish", label: "Building every page in this look…" },
  { key: "picture", label: "Preparing your picture…" },
  { key: "send", label: "Sending it to your email…" },
];

/** A homepage-only look shown in the viewer before the visitor picks one. */
function lookPreview(look: LookInfo): PreviewInfo {
  return { id: look.id, url: look.url, mock: look.mock, look: look.name, pages: [{ slug: "home", title: `${look.name} · Home`, url: look.url }] };
}

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function briefMailto(email: string, url: string, notes: string, result: ReimagineOk, to = "marketing@reimago.ai"): string {
  const body = [
    email,
    "",
    `Website: ${url}`,
    `What should change: ${notes || "(not specified)"}`,
    "",
    `Read: ${result.diagnosis}`,
    `Draft headline: ${result.draft.headline}`,
    result.preview ? `Live preview: ${result.preview.url}` : "",
  ].join("\n");
  return `mailto:${to}?subject=${encodeURIComponent(result.host)}&body=${encodeURIComponent(body)}`;
}

const fieldClass =
  "night-field flex h-11 w-full rounded-lg border border-border bg-bg px-3.5 text-sm text-fg outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ring/70";

const THANKS = "Sent! Check your email. The site, your email, the note, the look you chose, a picture of it, and a link to it were sent. Nothing on the live site was changed.";
const THANKS_NO_PICTURE = "Sent! Check your email. The site, your email, the note, the look you chose, and a link to it were sent. Nothing on the live site was changed.";
// Round 13: "check your email" only when the reply webhook (Email Bot) answered 2xx. Otherwise be honest: the team has it, the reply follows.
const LATER = "Got it! We'll email you shortly. The site, your email, the note, the look you chose, and a link to it were sent to our team. Nothing on the live site was changed.";
const thanksFor = (picture: boolean, replied: boolean) => (replied ? (picture ? THANKS : THANKS_NO_PICTURE) : LATER);
/** Shown when the looks are ready: the brief waits until the visitor chooses one. */
const CHOOSE_PROMPT = "Your looks are ready below. Choose the one you like and we'll build every page in that style and email you a picture. Nothing is sent until you choose.";

/**
 * The visitor's form, held until they choose a look. Round 10: every look they choose is sent (once per look),
 * so a second "Choose this look" on a different look or variant is never silently dropped.
 */
type PendingLead =
  | { kind: "reimagine"; email: string; website: string; note: string; gotcha: string; marketing_consent: boolean; marketing_consent_text: string; marketing_consent_version: string }
  | { kind: "new_site"; email: string; gotcha: string; brief: NewSiteBrief; logo: File | null; logoUrl: string; logoSource: LogoSource; photos: File[]; photoUrls: string[]; marketing_consent: boolean; marketing_consent_text: string; marketing_consent_version: string };

/** The screenshot sent with the form as `picture` (plus `picture_url` when stored, or `picture_error`). */
type PictureFields = { file?: File; url?: string; error?: string };

/** Screenshot a look's homepage for the lead email. Never throws: a failure becomes `picture_error`. */
async function previewPicture(look: LookInfo | undefined, domain: string): Promise<PictureFields> {
  if (!look) return { error: "No preview was built." };
  try {
    const shot = await capturePreviewPicture(look);
    const file = new File([shot.blob], pictureFileName(domain), { type: "image/png" });
    const stored = await savePreviewPicture({ data: { id: look.id, png: shot.dataUrl } }).catch(() => null);
    return { file, url: stored?.ok ? stored.url : undefined };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn("[reimago] preview picture failed:", reason);
    return { error: `The preview picture could not be made (${reason.slice(0, 200)}). Use the preview link.` };
  }
}

const MAX_FEEDBACK = 5;

function bareDomain(site: string): string {
  try {
    const withProto = /^https?:\/\//i.test(site) ? site : `https://${site}`;
    return new URL(withProto).hostname.replace(/^www\./i, "");
  } catch {
    return site.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] || site;
  }
}

/** Round 10: one POST to Formcarry; throws (with the HTTP status) unless Formcarry answers code 200. */
class SubmitError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function HomePage() {
  const brand = useBrand();
  // What the chrome shows follows the site's LOOK; whether it relays to a master is a separate fact.
  const plain = !isReimagoLook(brand);
  const pitch = isPitchLook(brand);
  const [url, setUrl] = useState("");
  // Round 19: Reimagine My Site is the active tab on arrival (mockup); the visitor can still switch.
  const [intent, setIntent] = useState<ModeChoice | null>("reimagine");
  // Round 19a: each tab has its own default domain choice — Reimagine: "I have a domain" ("have"); Build a New Site:
  // "Explore Domain, Hosting & Email" ("get"). Switching tabs resets to that tab's default.
  const [newSite, setNewSite] = useState<NewSiteBrief>(() => ({ ...emptyNewSite(), domain_choice: "get" }));
  const [reDomain, setReDomain] = useState<DomainChoiceValue>("have");
  const reDomainRef = useRef<DomainChoiceValue>("have");
  const [newLogo, setNewLogo] = useState<File | null>(null);
  const [newLogoUrl, setNewLogoUrl] = useState("");
  const [logoSource, setLogoSource] = useState<LogoSource>("");
  const [newPhotos, setNewPhotos] = useState<File[]>([]);
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);

  const [siteFocused, setSiteFocused] = useState(false);
  const [email, setEmail] = useState("");
  const [marketingConsent, setMarketingConsent] = useState(false);
  const consentCopy = useConsentLabel();
  const [notes, setNotes] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [working, setWorking] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [stage, setStage] = useState<Stage>("");
  const [error, setError] = useState("");
  // Round 13: a read that can't continue offers the next step inline (never a bare error).
  const [recovery, setRecovery] = useState<{ kind: "thin" | "unreadable" | "unreachable" } | null>(null);
  const [details, setDetails] = useState("");
  const [result, setResult] = useState<ReimagineOk | null>(null);
  const [looks, setLooks] = useState<LookInfo[] | null>(null);
  const [focusedLook, setFocusedLook] = useState("");
  const [chosenLook, setChosenLook] = useState("");
  /**
   * r85 (Bob, 5 Dec 2026: "allow someone who builds or modifies a site to get a login to the portal instantly
   * after they confirm their email"): once a look is chosen and sent, a six-digit code goes to their email and a
   * popup asks for it. The code signs them in and takes them to their control panel, with the site in it.
   */
  const signedIn = useRef(false);
  const inPortal = useRef(false);
  const [embedded, setEmbedded] = useState(false);
  const [gasReady, setGasReady] = useState(false);
  const autoRan = useRef(false);
  const codeAsked = useRef("");
  const [codeFor, setCodeFor] = useState("");
  /** r71: this install sells a domain and hosting on their own (the middle choice above the form). */
  const [orderOpen, setOrderOpen] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/portal/api/shop/config", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((c: { open?: boolean; me?: { email?: string } }) => {
        if (!live) return;
        setOrderOpen(c.open === true);
        // r73: a signed-in customer's builds go under their own email without retyping it.
        if (c.me?.email) setEmail((current) => current || c.me!.email!);
        signedIn.current = Boolean(c.me?.email);
      })
      .catch(() => undefined);
    // r73: the control panel's "Reimagine My Site" / "Build a New Site" buttons open the form in that mode.
    const mode = new URLSearchParams(window.location.search).get("mode");
    if (mode === "reimagine" || mode === "newsite") setIntent(mode);
    // r88: the control panel's "Build designs for <site>" opens the form with that site already typed in.
    const wanted = new URLSearchParams(window.location.search).get("site") ?? "";
    if (mode === "reimagine" && /^[a-z0-9.-]{3,80}\.[a-z]{2,24}$/i.test(wanted)) setUrl(wanted.toLowerCase());
    // r89 (Bob: "See other designs should work inside the portal and use gas at this point"): opened inside the
    // control panel, the design builder shows without the site's header and footer, and every server call it
    // makes carries the login's gas pass, so the AI work is paid from their balance.
    if (new URLSearchParams(window.location.search).get("inportal") === "1" && window.parent !== window) {
      inPortal.current = true;
      setEmbedded(true);
      document.documentElement.classList.add("rmg-inportal");
      const tell = (type: string) => window.parent.postMessage({ type }, window.location.origin);
      fetch("/portal/api/tokens/pass", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-rmg-portal": "1" }, body: "{}" })
        .then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => ({}))) as { pass?: string } }))
        .then(({ ok, data }) => {
          if (!ok || !data.pass) return tell("rmg-out-of-gas");
          const pass = data.pass;
          const real = window.fetch.bind(window);
          window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
            const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (!address.includes("/_engine/fn")) return real(input, init);
            const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
            headers.set("x-rmg-gas", pass);
            if (wanted) headers.set("x-rmg-gas-for", `New designs for ${wanted.toLowerCase()}`);
            return real(input, { ...init, headers }).then((res) => {
              if (res.status === 402) tell("rmg-out-of-gas");
              return res;
            });
          };
          tell("rmg-builder-ready");
          setGasReady(true);
        })
        .catch(() => tell("rmg-out-of-gas"));
    }
    return () => {
      live = false;
    };
  }, []);
  // Round 11: "Pick your domain" pop-up (New Site + "Get me a domain, email & hosting"). Read-only: nothing is registered.
  const [domainBrief, setDomainBrief] = useState<NewSiteBrief | null>(null);
  const [domainOpen, setDomainOpen] = useState(false);
  const [pickedDomain, setPickedDomain] = useState("");
  const pickedDomainRef = useRef("");
  const [looksNote, setLooksNote] = useState("");
  const [retryingId, setRetryingId] = useState("");
  const [facts, setFacts] = useState<SiteFacts | null>(null);
  // r51: what the build screen shows drifting past. Set the moment the site is read (the looks' own `facts` is
  // only set once they are built, which left the first build with nothing to show).
  const [showFacts, setShowFacts] = useState<SiteFacts | null>(null);
  /** r56: the page titles of the current plan, for the build screen while a chosen look's pages are made. */
  const planPages = useRef<string[]>([]);
  /** r56: the look being built right now (set the moment "Choose this look" is pressed). */
  const [choosingId, setChoosingId] = useState("");
  const [variation, setVariation] = useState(0);
  const [mailed, setMailed] = useState<string>("");
  const [leadSent, setLeadSent] = useState(false);
  useEffect(() => {
    const address = email.trim().toLowerCase();
    // r89: inside the control panel there is nothing to sign in to; tell the panel a design was chosen.
    if (leadSent && chosenLook && inPortal.current) {
      window.parent.postMessage({ type: "rmg-design-chosen", look: chosenLook }, window.location.origin);
      return;
    }
    if (!leadSent || !chosenLook || signedIn.current || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || codeAsked.current === address) return;
    codeAsked.current = address;
    fetch("/portal/api/start", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-rmg-portal": "1" }, body: JSON.stringify({ email: address }) })
      .then((r) => (r.ok ? setCodeFor(address) : undefined))
      .catch(() => undefined);
  }, [leadSent, chosenLook, email]);
  /** Round 13: the Email Bot reply webhook answered 2xx for the latest pick (false = "We'll email you shortly"). */
  const [replyOk, setReplyOk] = useState(false);
  const [feedback, setFeedback] = useState<string[]>([]);
  const [refining, setRefining] = useState(false);
  /** The card being changed from its own "What would you change?" box. */
  const [editingId, setEditingId] = useState("");
  /** The look the last refine edited in place ("" after a full new round). */
  const [editedName, setEditedName] = useState("");
  /** Every look id shown this session (oldest first). */
  const seenIds = useRef<string[]>([]);
  const [choosingSend, setChoosingSend] = useState(false);
  const lead = useRef<{ form: PendingLead; sent: boolean; sentIds: string[]; visitId: string; attribution: Record<string, string> } | null>(null);
  /** Round 10: the render in progress (for the ring, the status copy and Stop). */
  const [run, setRun] = useState<{ kind: "round1" | "edit" | "newsite"; start: number; avg: number } | null>(null);
  const runAbort = useRef<AbortController | null>(null);
  const runRef = useRef<{ kind: "round1" | "edit" | "newsite"; start: number; signal: AbortSignal } | null>(null);
  const [stopped, setStopped] = useState("");
  const choosing = useRef(false);
  const draftRef = useRef<HTMLElement>(null);
  const scrollOnResult = useRef(false);

  // A page reload starts fresh: results, looks, and wizard answers are kept only in memory.
  // Earlier versions saved them in localStorage; remove those copies so they can't come back.
  // Previews stay reachable at their /made/<id> links.
  useEffect(() => {
    try {
      for (const key of Object.keys(localStorage)) {
        if (/^reimago-(reimagine|create-brief)-v\d+$/.test(key)) localStorage.removeItem(key);
      }
    } catch {
      // Storage may be blocked; nothing to clean.
    }
  }, []);

  useEffect(() => {
    if (!scrollOnResult.current || (!result && !looks)) return;
    scrollOnResult.current = false;
    draftRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result, looks]);

  /** Round 10: start a render — a fresh AbortController for Stop, and the ring's yardstick from the server. */
  function beginRun(kind: "round1" | "edit" | "newsite"): AbortSignal {
    runAbort.current?.abort();
    const controller = new AbortController();
    runAbort.current = controller;
    const start = Date.now();
    setStopped("");
    runRef.current = { kind, start, signal: controller.signal };
    setRun({ kind, start, avg: kind === "edit" ? 25_000 : kind === "newsite" ? 150_000 : 170_000 });
    renderAverage({ data: { kind } })
      .then((a) => {
        // Only a real number replaces the default: a bad answer must never break the page.
        const ms = typeof a?.ms === "number" && a.ms > 0 ? a.ms : undefined;
        if (ms) setRun((r) => (r && r.start === start ? { ...r, avg: ms } : r));
      })
      .catch(() => undefined);
    return controller.signal;
  }

  /** A finished render's wall time goes to the server's rolling average (never a stopped or failed one). */
  function endRun(signal: AbortSignal, ok: boolean) {
    const r = runRef.current;
    if (!r || r.signal !== signal) return;
    runRef.current = null;
    setRun(null);
    if (runAbort.current?.signal === signal) runAbort.current = null;
    if (ok && !signal.aborted) void recordRenderTime({ data: { kind: r.kind, ms: Date.now() - r.start } }).catch(() => undefined);
  }

  /** Stop: abort the server work in flight, and go back to the form with everything still filled in. */
  function stopRun() {
    runAbort.current?.abort();
    runAbort.current = null;
    runRef.current = null;
    setRun(null);
    setWorking(false);
    setRetrying(false);
    setRefining(false);
    setEditingId("");
    setStage("");
    setError("");
    setStopped("Stopped. Nothing was sent, and your answers are still here. Change anything and try again.");
  }

  /**
   * Phase 1: plan the pages + three design directions, then build each look's images and
   * homepage in parallel (three separate requests, so none of them runs into host time limits).
   */
  async function makeLooks(nextFacts: SiteFacts, nextVariation: number, signal?: AbortSignal): Promise<{ looks: LookInfo[]; note: string }> {
    const stop = () => {
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    };
    stop();
    setStage("dream");
    // Earlier rounds' looks (the server reads them itself) so a new round comes back visibly different.
    const planned = await previewDirections({ data: { cards: inPortal.current ? 1 : undefined, facts: nextFacts, variation: nextVariation, previous: nextVariation ? seenIds.current.slice(-12) : [], current: nextVariation ? (looks ?? []).map((l) => l.id) : [] }, signal });
    stop();
    if (!planned.ok) throw new Error(planned.error);
    planPages.current = planned.plan.pages.map((p) => String(p.title ?? "").trim()).filter(Boolean).slice(0, 8);
    setStage("paint");
    const settled = await Promise.allSettled(
      planned.directions.map(async (direction, index) => {
        const built = await previewLook({ data: { facts: nextFacts, plan: planned.plan, direction, index, variation: nextVariation, siblings: planned.directions.filter((_, j) => j !== index) }, signal });
        stop();
        // The from-scratch look: its template build first (images, sub-pages, the fallback), then the AI's own design.
        if (!built.ok || !direction.custom) return built;
        const custom0 = direction.custom;
        const byClaude = direction.directedBy === "Claude";
        const finishCustom = async () => {
        // Grok Imagine designs it first (the mockup), then Grok builds the page to match (or from the text brief).
        await previewImagine({ data: { id: built.look.id }, signal }).catch(() => undefined);
        stop();
        let custom = await previewCustom({ data: { id: built.look.id }, signal }).catch(() => undefined);
        stop();
        // Round 14: retry once (text-brief only) before falling back to the template — timeouts and
        // host kills on the published app were leaving Bob with a bland third card.
        if (!custom?.ok) {
          custom = await previewCustom({ data: { id: built.look.id, retry: true }, signal }).catch(() => undefined);
          stop();
        }
        if (!custom?.ok) {
          const reason = custom && "error" in custom && custom.error ? ` (${String(custom.error).slice(0, 140)})` : "";
          return { ...built, look: { ...built.look, custom: { concept: custom0.brief.concept, status: "fallback" as const, note: `The from-scratch design could not be built this time${reason}, so this card shows a template look.` } } };
        }
        // The custom page's own picture line (Imagine art / the site's signature graphic) replaces the template step's.
        return { ...built, look: { ...built.look, name: custom.name, mood: custom.mood ?? built.look.mood, layout: custom.layout ?? built.look.layout, photos: custom.custom.photoLine ?? built.look.photos, custom: custom.custom, rev: (built.look.rev ?? 0) + 1 } };

        };
        if (!byClaude) return finishCustom();
        // r54: when every card is Claude's there is nothing finished to show meanwhile, so the build screen stays
        // up until the pages are written (no stand-in drafts on screen).
        if (planned.directions.every((d) => d.directedBy === "Claude" && d.custom)) {
          const final = await finishCustom();
          if (!final.ok) return final;
          const fellBack = final.look.custom?.status === "fallback";
          if (fellBack) await previewRetryAi({ data: { id: final.look.id } }).catch(() => undefined);
          return { ...final, look: { ...final.look, writtenBy: fellBack ? final.look.writtenBy : "Claude", rev: (final.look.rev ?? 0) + 1 } };
        }
        // Claude's card (r39): the other cards are not held up. A draft shows now; Claude's own page replaces it
        // when it is ready. If that page cannot be used, the AI-written template version is asked for instead.
        void finishCustom()
          .then(async (final) => {
            if (signal?.aborted || !final.ok) return;
            if (final.look.custom?.status === "fallback") await previewRetryAi({ data: { id: final.look.id } }).catch(() => undefined);
            upgradeLook({ ...final.look, writtenBy: final.look.custom?.status === "fallback" ? final.look.writtenBy : "Claude" });
          })
          .catch(() => upgradeLook(built.look));
        return { ...built, look: { ...built.look, pending: "Claude is designing this page from scratch. It will replace this draft in a minute or two." } };
      }),
    );
    const made: LookInfo[] = [];
    const notes = [planned.note ?? ""];
    let firstError = "";
    for (const item of settled) {
      if (item.status === "fulfilled" && item.value.ok) {
        made.push(item.value.look);
        // Per-look AI failures are shown (with the exact reason) on that look's card.
      } else if (!firstError) {
        firstError = item.status === "fulfilled" ? (item.value.ok ? "" : item.value.error) : item.reason instanceof Error ? item.reason.message : "";
      }
    }
    stop();
    if (!made.length) throw new Error(firstError || "The looks could not be built. Try again.");
    if (made.length < planned.directions.length) notes.push(`${planned.directions.length - made.length} look could not be built this time.`);
    made.sort((a, b) => a.index - b.index);
    const note = notes.filter(Boolean).filter((v, i, list) => list.indexOf(v) === i).join(" ");
    return { looks: made, note };
  }

  /** A card that finished after the others were shown (Claude's from-scratch page): swap it in where it stands. */
  function upgradeLook(next: LookInfo) {
    setLooks((prev) => (prev ? prev.map((l) => (l.id === next.id ? { ...next, pending: undefined, rev: (l.rev ?? 0) + 1 } : l)) : prev));
  }

  function showLooks(nextLooks: LookInfo[], note: string) {
    seenIds.current = [...seenIds.current, ...nextLooks.map((l) => l.id)];
    setLooks(nextLooks);
    setFocusedLook(nextLooks[0]!.id);
    setChosenLook("");
    setLooksNote(note);
    setResult(null);
  }

  /** "Retry with AI": re-run the AI for a look's homepage (or a finished site's fallback pages). */
  async function retryAi(look: LookInfo) {
    setError("");
    setRetryingId(look.id);
    try {
      const done = await previewRetryAi({ data: { id: look.id } });
      if (!done.ok) throw new Error(done.error);
      const nextLooks = (looks ?? []).map((item) =>
        item.id === look.id ? { ...item, aiError: done.errors.home, aiWarning: undefined, rev: (item.rev ?? 0) + 1 } : item,
      );
      setLooks(nextLooks);
      const nextResult = done.result ? { ...done.result, preview: done.result.preview ? { ...done.result.preview, rev: (result?.preview?.rev ?? 0) + 1 } : undefined } : result;
      if (done.result) setResult(nextResult);
      if (done.note) setError(done.note);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The AI retry failed. Try again.");
    } finally {
      setRetryingId("");
    }
  }

  /**
   * Phase 2: the visitor chose a look — build every page in that style, then (once per preview) take a
   * picture of that look's homepage and send the held form to Formcarry. Double clicks are ignored.
   */
  async function chooseLook(look: LookInfo) {
    if (choosing.current) return;
    choosing.current = true;
    // Round 10: each chosen look is sent once (a different look or variant is a new submission, never dropped).
    const pending = lead.current && !lead.current.sentIds.includes(look.id) ? lead.current : null;
    const leadMode = lead.current?.form.kind === "new_site" ? "new_site" : "reimagine";
    const lookName = `${look.name}${look.edit ? ` · ${look.edit.variant}` : ""}`;
    void logSubmit({ data: { id: look.id, mode: leadMode, look: lookName, event: pending ? "choose" : "not-resent" } }).catch(() => undefined);
    // Claim the submission before any await, so a second click can never send it again.
    if (pending) pending.sentIds = [...pending.sentIds, look.id];
    setError("");
    setChoosingSend(Boolean(pending));
    setChoosingId(look.id);
    setRetrying(true);
    setStage("finish");
    let built: ReimagineOk | undefined;
    try {
      try {
        const finished = await previewFinish({ data: { id: look.id } });
        if (!finished.ok) throw new Error(finished.error);
        built = finished.result;
        // Claude's from-scratch card: the pages under its homepage are written only now that it has been chosen
        // (r36), after the standard pages are stored so the two steps cannot overwrite each other.
        if (look.directedBy === "Claude" && look.custom && look.custom.status !== "fallback") await previewCustomPages({ data: { id: look.id } }).catch(() => undefined);
        setChosenLook(look.id);
        setFocusedLook(look.id);
        setResult(finished.result);
      } catch (err) {
        setError(err instanceof Error ? err.message : "That look could not be finished. Try again.");
      }
      if (!pending) return;
      // Even if the other pages failed, the brief goes out with this look's homepage (never lose the lead).
      const form = pending.form;
      const domain = form.kind === "reimagine" ? bareDomain(form.website) : form.brief.domain_choice === "have" ? bareHost(form.brief.domain) : form.brief.business_name.trim() || "new-site";
      setStage("picture");
      const picture = await previewPicture(look, domain);
      setStage("send");
      const previewUrl = built?.preview?.url ?? look.url;
      const previewPages = built?.preview?.pages.map((page) => `${page.title}: ${page.url}`) ?? [`${look.name} · Home: ${look.url}`];
      // One name per look (its style), plus the edit variant: "Dark Premium · lighter".
      const chosenLookName = `${look.name}${look.edit ? ` · ${look.edit.variant}` : ""}`;
      // Round 12: store the lead on the server FIRST (every pick of this visit merges into one lead), so it is never
      // lost if Formcarry or the Email Bot webhook fails. Fast, never throws, never blocks the visitor's flow.
      const leadId = pending.visitId;
      const extras = form.kind === "new_site" ? extraLeadFields(form.brief, form.photoUrls) : {};
      await saveLead({
        data: {
          id: leadId,
          gotcha: form.gotcha,
          mode: form.kind === "new_site" ? "new_site" : "reimagine",
          name: form.kind === "new_site" ? form.brief.business_name : "",
          email: form.email,
          phone: extras.phone ?? "",
          source: form.kind === "reimagine" ? form.website : form.brief.business_name,
          what: form.kind === "reimagine" ? form.note : form.brief.what,
          location: form.kind === "new_site" ? form.brief.location : "",
          style: form.kind === "new_site" ? form.brief.style : "",
          // Round 19: on Reimagine the domain toggle is recorded in the same lead field ("have" | "get").
          domain_choice: form.kind === "new_site" ? form.brief.domain_choice : reDomainRef.current,
          chosen_domain: form.kind === "new_site" && form.brief.domain_choice === "get" ? pickedDomainRef.current : form.kind === "new_site" ? bareHost(form.brief.domain) : "",
          domain_status: form.kind === "new_site" ? (form.brief.domain_choice === "get" ? (pickedDomainRef.current ? SELECTED_NOT_REGISTERED : "not_selected") : "owned") : "",
          logo_source: form.kind === "new_site" ? (form.logoUrl || form.logo ? form.logoSource : "") : "",
          logo_url: form.kind === "new_site" ? form.logoUrl : "",
          change_requests: feedback,
          looks: (looks ?? []).map((l) => ({ look_id: l.id, name: `${l.name}${l.edit ? ` · ${l.edit.variant}` : ""}`, url: l.url })),
          extras,
          attribution: pending.attribution,
          marketing_consent: form.marketing_consent,
          marketing_consent_text: form.marketing_consent_text,
          marketing_consent_version: form.marketing_consent_version,
          pick: { look_id: look.id, look: chosenLookName, preview_url: previewUrl, pages: previewPages },
        },
      }).catch(() => undefined);
      // Email Bot's instant reply: the server posts to its webhook (key stays server-side). Not awaited — the
      // visitor's "check your email" never waits on it; retries reuse the same submission id.
      const hook = notifyReplyWebhook({
        data: {
          id: look.id,
          leadId,
          email: form.email,
          website: domain,
          note: form.kind === "reimagine" ? form.note : form.brief.style,
          mode: form.kind === "new_site" ? "new_site" : "reimagine",
          ...(form.kind === "new_site"
            ? {
                businessName: form.brief.business_name,
                domainChoice: form.brief.domain_choice,
                domain: form.brief.domain_choice === "have" ? bareHost(form.brief.domain) : "",
                ...(form.brief.domain_choice === "get" ? { chosenDomain: pickedDomainRef.current, domainStatus: pickedDomainRef.current ? SELECTED_NOT_REGISTERED : "not_selected" } : {}),
                details: extraLeadFields(form.brief, form.photoUrls),
              }
            : {}),
          previewUrl,
          previewPages,
          chosenLook: chosenLookName,
          changeRequests: feedback,
          pictureError: picture.error ?? (picture.url ? "" : "The picture was attached to the form but could not be stored."),
        },
      }).catch(() => undefined);
      try {
        // Round 17a: Formcarry and the owner-inbox copy are posted from the server (retries, no ad-block, logged).
        const delivered = await submitLeadDelivery({
          data: {
            id: look.id,
            leadId,
            email: form.email,
            website: domain,
            note: form.kind === "reimagine" ? form.note : form.brief.style,
            gotcha: form.gotcha,
            mode: form.kind === "new_site" ? "new_site" : "reimagine",
            ...(form.kind === "new_site"
              ? {
                  businessName: form.brief.business_name,
                  domainChoice: form.brief.domain_choice,
                  domain: form.brief.domain_choice === "have" ? bareHost(form.brief.domain) : "",
                  ...(form.brief.domain_choice === "get" ? { chosenDomain: pickedDomainRef.current, domainStatus: pickedDomainRef.current ? SELECTED_NOT_REGISTERED : "not_selected" } : {}),
                  what: form.brief.what,
                  location: form.brief.location,
                  style: form.brief.style,
                  logoUrl: form.logoUrl,
                  logoSource: form.logoSource,
                  details: extraLeadFields(form.brief, form.photoUrls),
                }
              : {}),
            previewUrl,
            previewPages,
            chosenLook: chosenLookName,
            changeRequests: feedback,
            pictureUrl: picture.url ?? "",
            pictureError: picture.error ?? (picture.url ? "" : "The picture was attached to the form but could not be stored."),
            designMockupUrl: look.custom?.mockupUrl ?? "",
          },
        });
        if (!delivered.ok) throw new SubmitError(delivered.message || "The form could not be sent. Try again.", delivered.status || 0);
        pending.sent = true;
        void logSubmit({ data: { id: look.id, mode: leadMode, look: lookName, event: "sent", status: delivered.status || 200, leadId } }).catch(() => undefined);
        // Round 13: wait briefly for the Email Bot webhook so the message is true. Slow or failed → "We'll email you shortly"
        // (and it upgrades itself if the webhook answers later).
        const replied = await Promise.race([hook.then((r) => Boolean(r?.ok)), new Promise<"slow">((resolve) => setTimeout(() => resolve("slow"), 6000))]);
        const hasPicture = Boolean(picture.file);
        setLeadSent(true);
        setReplyOk(replied === true);
        setMailed(thanksFor(hasPicture, replied === true));
        if (replied !== true) {
          void hook.then((r) => {
            if (!r?.ok) return;
            setReplyOk(true);
            setMailed((current) => (current === LATER ? thanksFor(hasPicture, true) : current));
          });
        }
      } catch (err) {
        // Round 17a: never show "Sent" when both Formcarry and the owner-inbox copy failed; the look can be chosen again to resend.
        pending.sentIds = pending.sentIds.filter((id) => id !== look.id);
        const status = err instanceof SubmitError ? err.status : 0;
        void logSubmit({ data: { id: look.id, mode: leadMode, look: lookName, event: "failed", status, leadId, reason: err instanceof Error ? err.message.slice(0, 150) : "network error" } }).catch(() => undefined);
        setLeadSent(false);
        setMailed("");
        setError(`Your site is built, but the form could not be sent${status ? ` (status ${status})` : ""}: ${err instanceof Error ? err.message : "try again"}. Press Choose this look again to resend.`);
      }
    } finally {
      choosing.current = false;
      setRetrying(false);
      setChoosingSend(false);
      setStage("");
    }
  }

  // r92 (Bob, 5 Dec 2026: "when we hit the reimagine form we shouldn't have to go to the front page form. It
  // should just do it in the window. They have already agreed to the terms to be in the portal."): inside the
  // control panel the design starts by itself as soon as the gas pass, the site and the login's email are known.
  useEffect(() => {
    if (!embedded || !gasReady || autoRan.current) return;
    const site = url.trim();
    if (!site || !isEmail(email.trim())) return;
    autoRan.current = true;
    setAgreed(true);
    void runReimagine(site, "normal", "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedded, gasReady, url, email]);
  // Anything that stops the run is told to the control panel, which shows it beside the site.
  useEffect(() => {
    if (!embedded || !error || working) return;
    window.parent.postMessage({ type: "rmg-builder-error", text: error.slice(0, 300) }, window.location.origin);
  }, [embedded, error, working]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const site = url.trim();
    if (!intent) {
      setError("Choose Reimagine My Site or Build a New Site.");
      return;
    }
    if (intent === "newsite") return void buildNewSite();
    if (!site || site === "https://" || site === "http://") {
      setError("Enter your site.");
      return;
    }
    if (!isEmail(email.trim())) {
      setError("Enter an email so sales can follow up.");
      return;
    }
    if (!agreed) {
      setError("Agree to the terms before we fetch the site.");
      return;
    }
    setRecovery(null);
    setDetails("");
    await runReimagine(site, "normal", "");
  }

  /**
   * Reimagine's long run. Round 13: `mode` "allow-thin" builds from the site's photos/colors when it has no readable text,
   * "note-only" skips reading the site ("Build from your note instead"); `details` is what the visitor typed about the business.
   */
  async function runReimagine(site: string, mode: "normal" | "allow-thin" | "note-only", aboutText: string) {
    setError("");
    setRecovery(null);
    setWorking(true);
    setMailed("");
    setLeadSent(false);
    setFeedback([]);
    setEditedName("");
    seenIds.current = [];
    lead.current = null;
    const gotcha = document.querySelector<HTMLInputElement>('input[name="_gotcha"]')?.value ?? "";
    const signal = beginRun("round1");
    let ok = false;
    try {
      // Round 10: a quick (≈3 s) check that the domain exists before the long work starts.
      if (mode !== "note-only") {
        setStage("check");
        const reach = await checkSiteReachable({ data: { url: site }, signal }).catch(() => undefined);
        if (reach && !reach.ok) {
          setError(reach.error);
          setRecovery({ kind: "unreachable" });
          return;
        }
      }
      setStage("read");
      const read = await previewRead({ data: { url: site, notes: notes.trim(), details: aboutText, mode }, signal });
      if (!read.ok) {
        setError(read.error);
        if (read.needsDetails) setRecovery({ kind: "thin" });
        else if (read.canBuildFromNote) setRecovery({ kind: "unreadable" });
        return;
      }
      setShowFacts(read.facts);
      const made = await makeLooks(read.facts, 0, signal);
      ok = true;
      setFacts(read.facts);
      setVariation(0);
      scrollOnResult.current = true;
      showLooks(made.looks, [read.facts.note, made.note].filter(Boolean).join(" "));
      // Nothing is sent yet: the form goes to Formcarry once, when the visitor chooses a look.
      lead.current = {
        form: { kind: "reimagine", email: email.trim(), website: site, note: [notes.trim(), aboutText && `About the business: ${aboutText}`].filter(Boolean).join(" · "), gotcha, marketing_consent: marketingConsent, marketing_consent_text: consentCopy.text, marketing_consent_version: consentCopy.version },
        sent: false,
        sentIds: [],
        visitId: newLeadId(),
        attribution: captureAttribution(),
      };
      setMailed(CHOOSE_PROMPT);
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "The preview could not be made.");
    } finally {
      endRun(signal, ok);
      if (!signal.aborted) {
        setWorking(false);
        setStage("");
      }
    }
  }

  /** Round 10 — "Build a New Site": no source site; the owner's answers become the site facts. */
  async function buildNewSite() {
    setError("");
    const problem = newSiteProblem(newSite);
    if (problem) {
      setError(problem);
      return;
    }
    if (!isEmail(email.trim())) {
      setError("Enter an email so sales can follow up.");
      return;
    }
    if (!agreed) {
      setError("Agree to the terms before we build the site.");
      return;
    }
    setWorking(true);
    setMailed("");
    setLeadSent(false);
    setFeedback([]);
    setEditedName("");
    seenIds.current = [];
    lead.current = null;
    setDomainBrief(null);
    setDomainOpen(false);
    setPickedDomain("");
    pickedDomainRef.current = "";
    const brief = { ...newSite };
    const logo = newLogo;
    const signal = beginRun("newsite");
    let ok = false;
    try {
      const gotcha = document.querySelector<HTMLInputElement>('input[name="_gotcha"]')?.value ?? "";
      setStage("read");
      // The optional logo is stored first, so the looks can use it like a scraped site's logo.
      // An AI-made logo is already stored; an upload is stored now.
      let logoUrl = newLogoUrl;
      if (!logoUrl && logo && /^image\/(png|jpeg)$/.test(logo.type) && logo.size <= 1_500_000) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("The logo could not be read."));
          reader.readAsDataURL(logo);
        });
        const up = await previewUploadLogo({ data: { image: dataUrl }, signal }).catch(() => undefined);
        if (up?.ok) logoUrl = up.url;
      }
      let photosStored = photoUrls;
      const pendingPhotos = newPhotos.filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type) && f.size <= 2_500_000).slice(0, 12);
      if (pendingPhotos.length) {
        const images = await Promise.all(
          pendingPhotos.map(
            (file) =>
              new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result ?? ""));
                reader.onerror = () => reject(new Error("A photo could not be read."));
                reader.readAsDataURL(file);
              }),
          ),
        );
        const up = await previewUploadPhotos({ data: { images }, signal }).catch(() => undefined);
        if (up?.ok) {
          photosStored = up.urls;
          setPhotoUrls(up.urls);
        }
      }
      if (signal.aborted) return;
      const start = await previewFromBrief({ data: { brief: briefForFacts(brief, logoUrl, photosStored) }, signal });
      if (!start.ok) throw new Error(start.error);
      setShowFacts(start.facts);
      const made = await makeLooks(start.facts, 0, signal);
      ok = true;
      setFacts(start.facts);
      setVariation(0);
      // Looks were built: hold the brief until the visitor chooses one (sent with its picture).
      lead.current = { form: { kind: "new_site", email: email.trim(), gotcha, brief, logo, logoUrl, logoSource, photos: newPhotos, photoUrls: photosStored, marketing_consent: marketingConsent, marketing_consent_text: consentCopy.text, marketing_consent_version: consentCopy.version }, sent: false, sentIds: [], visitId: newLeadId(), attribution: captureAttribution() };
      setMailed(CHOOSE_PROMPT);
      scrollOnResult.current = true;
      showLooks(made.looks, made.note);
      // Round 11: "Get me a domain, email & hosting" -> the "Pick your domain" pop-up opens as the looks appear.
      if (brief.domain_choice === "get") {
        setDomainBrief(brief);
        setDomainOpen(true);
      }
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "The looks could not be built. Try again.");
    } finally {
      endRun(signal, ok);
      if (!signal.aborted) {
        setWorking(false);
        setStage("");
      }
    }
  }

  async function tryAgain() {
    if (!result && !looks) return;
    if (!facts) {
      setError("Run the site again to build a new version.");
      return;
    }
    setRetrying(true);
    setError("");
    try {
      const nextVariation = variation + 1;
      const made = await makeLooks(facts, nextVariation);
      setVariation(nextVariation);
      showLooks(made.looks, made.note);
    } catch (err) {
      setError(err instanceof Error ? err.message : "A new version could not be built.");
    } finally {
      setRetrying(false);
      setStage("");
    }
  }

  /**
   * A card's "What would you change?" request (edits that look in place; if the server can't target it, three new looks
   * from the original note plus every request so far)
   * (capped at MAX_FEEDBACK). Same browser-orchestrated steps as the first looks, so each request stays
   * inside the step budget. Never sends the form — that only happens on "Choose this look".
   */
  async function refineLooks(text: string, card?: LookInfo) {
    const wish = text.replace(/\s+/g, " ").trim().slice(0, 400);
    if (!wish || !facts || refining || retrying || working) return;
    if (feedback.length >= MAX_FEEDBACK) {
      setError("That's all the rounds for this preview. Choose the closest look.");
      return;
    }
    const nextFeedback = [...feedback, wish];
    const nextFacts: SiteFacts = { ...facts, feedback: nextFeedback };
    const nextVariation = variation + 1;
    setError("");
    setRefining(true);
    setRetrying(true);
    setEditingId(card?.id ?? "");
    const signal = beginRun(card ? "edit" : "round1");
    let ok = false;
    try {
      // Feedback that names a look ("The Night Brick is best, just a little too dark") edits THAT look:
      // same name, layout, photo and copy, only the requested change, as three close variations.
      // A card's own box sends that card's identity explicitly (id, index, style name): it always wins targeting.
      const routed = await previewRefine({
        data: { text: wish, ids: (looks ?? []).map((l) => l.id), focused: focusedLook, feedback, card: card ? { id: card.id, index: card.index, style: card.name } : undefined },
        signal,
      }).catch(() => undefined);
      if (signal.aborted) return;
      // Round 14: a named look with no change verb (or a prefilled change box) is applied as a
      // free-form note to all three looks, never as a red "couldn't tell what to change" error.
      if (routed?.ok && routed.mode === "none") {
        // kept for older servers; treat like "new"
      } else if (card && !(routed?.ok && (routed.mode === "edit" && routed.looks.length || routed.mode === "new"))) {
        // A per-card request that failed (not a free-form fallback) stays on that card.
        setError(routed && !routed.ok ? routed.error : `That change to ${card.name} could not be made. Try again.`);
        return;
      }
      if (routed?.ok && routed.mode === "edit" && routed.looks.length) {
        // Only the named look changes, in place: same card, same name; the other two stay exactly as they were.
        // Its variations ("lighter" / "a bit lighter still" / …) are chips on that card.
        const alternatives = routed.looks;
        const edited: LookInfo = { ...alternatives[0]!, edit: { ...alternatives[0]!.edit!, alternatives } };
        setFacts(nextFacts);
        setFeedback(nextFeedback);
        setEditedName(routed.target);
        seenIds.current = [...seenIds.current, ...alternatives.map((l) => l.id)];
        setLooks((prev) => (prev ?? []).map((l) => (l.id === routed.targetId ? edited : l)));
        setFocusedLook(edited.id);
        setChosenLook("");
        setResult(null);
        window.setTimeout(() => document.querySelector(`[data-look="${edited.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
        ok = true;
        return;
      }
      const made = await makeLooks(nextFacts, nextVariation, signal);
      ok = true;
      setFacts(nextFacts);
      setVariation(nextVariation);
      setFeedback(nextFeedback);
      setEditedName("");
      showLooks(made.looks, made.note);
      window.setTimeout(() => document.querySelector("[data-choose-banner]")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "New looks could not be made. Try again.");
    } finally {
      endRun(signal, ok);
      if (!signal.aborted) {
        setRefining(false);
        setRetrying(false);
        setEditingId("");
        setStage("");
      }
    }
  }

  /** "Change something" in the preview bar: the focused look's own box, right under the bar. */
  /** "Want 3 brand-new looks? Start over": back to the home form; the URL, email and note are still filled in. */
  function startOver() {
    document.getElementById("start")?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.setTimeout(() => (document.querySelector<HTMLElement>("#site-url") ?? document.querySelector<HTMLElement>("#start form input[type=text]:not([tabindex='-1']), #start form textarea"))?.focus({ preventScroll: true }), 500);
  }

  async function copyBrief() {
    if (!result) return;
    const text = `${result.draft.name}\n${result.draft.headline}\n${result.draft.subhead}\n\n${result.diagnosis}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setError("Copy failed in this browser. Use the email link instead.");
    }
  }

  // r56: what drifts across the screen while the chosen look's pages are built: its pictures and its pages.
  const chosenShow = (() => {
    const look = (looks ?? []).find((l) => l.id === (choosingId || chosenLook));
    const here = typeof window !== "undefined" ? window.location : { hostname: "localhost", pathname: "/" };
    const photos = look ? (look.thumbs ?? []).slice(0, 8).map((name) => displayImagePath(look.id, name, here)) : [];
    const pages = planPages.current.length ? planPages.current : ["Home", "About", "Contact"];
    const words = [look?.name ?? "", ...pages.map((title) => `${title} page`), "Your photos", "Phone layout", "Your email"].filter(Boolean);
    return { photos, words };
  })();

  return (
    <SiteShell night>
      {codeFor ? (
        <CodePopup
          mode="signin"
          email={codeFor}
          onClose={() => setCodeFor("")}
          onDone={() => {
            window.location.assign("/portal");
          }}
        />
      ) : null}
      {working || retrying ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-bg/50 backdrop-blur-[3px]"
          role="status"
          aria-live="polite"
          data-build-overlay
        >
          {/* r48: the site's own photos and words drift past while its looks are made (not while sending a choice). */}
          {!choosingSend && stage !== "finish" ? <BuildShow facts={showFacts ?? facts} /> : null}
          {/* r56 (Bob: "show some of the things being built, especially in the choose this one"): the chosen look's
              own pictures drift across the top, and the pages being built along the bottom. */}
          {choosingSend || stage === "finish" ? <BuildShow facts={null} photos={chosenShow.photos} words={chosenShow.words} /> : null}
          <div className="relative flex flex-col items-center rounded-3xl px-8 py-6" data-build-panel>
            {/* Round 10: a segmented ring that fills by elapsed / the server's average for this kind of render. */}
            <ProgressRing start={run?.start ?? Date.now()} averageMs={run?.avg ?? (choosingSend || stage === "finish" ? 60_000 : 95_000)} />
            <RotatingStatus
              lines={
                choosingSend
                  ? ["Building every page in this look…", "Snapping a picture of your look…", "Sending it your way…"]
                  : statusLines(refining && editingId ? "edit" : lead.current?.form.kind === "new_site" || run?.kind === "newsite" ? "newsite" : "reimagine", refining && editingId ? (stage === "dream" || stage === "paint" ? stage : "") : stage)
              }
            />
            <ol className="mt-4 space-y-1.5 text-sm">
              {(choosingSend
                ? CHOOSE_STAGES
                : stage === "finish"
                  ? FINISH_STAGES
                  : LOOK_STAGES.filter((item) => ((item.key !== "send" && item.key !== "picture") || stage === "send" || stage === "picture") && !(refining && item.key === "read"))
              ).map((item) => {
                const list = choosingSend ? CHOOSE_STAGES : stage === "finish" ? FINISH_STAGES : LOOK_STAGES;
                const order = list.findIndex((entry) => entry.key === item.key);
                const current = list.findIndex((entry) => entry.key === stage);
                const done = current > order;
                const active = current === order;
                return (
                  <li
                    key={item.label}
                    className={`flex items-center gap-2 ${active ? "text-fg" : done ? "text-muted" : "text-faint"}`}
                  >
                    <span aria-hidden className="inline-block w-4 text-center">
                      {done ? "✓" : active ? "•" : "○"}
                    </span>
                    {item.key === "read" && run?.kind === "newsite" ? "Getting to know your business…" : item.label}
                  </li>
                );
              })}
            </ol>
            <p className="mt-4 max-w-xs text-center text-xs text-muted">
              {choosingSend || stage === "finish" ? "This usually takes about a minute." : run?.kind === "edit" ? "A change usually takes under half a minute." : "Two designs made from scratch take two or three minutes — worth the wait."}
            </p>
            {run && !choosingSend ? (
              <button
                type="button"
                onClick={stopRun}
                data-stop
                className="mt-4 inline-flex h-10 items-center justify-center rounded-md border border-border bg-bg px-5 text-sm font-medium text-fg shadow-sm transition-transform duration-150 hover:bg-surface active:scale-[0.96]"
              >
                Stop
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <main>
        {/* Round 19 — Bob's mockup: centered headline over a frosted form card with the two modes as tabs on its edge. */}
        <section id="start" className="relative scroll-mt-4" data-hero>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 -z-0 mx-auto h-[34rem] max-w-5xl rounded-full bg-[radial-gradient(closest-side,var(--night-glow),transparent)] opacity-60 blur-2xl" />
          <div className="relative mx-auto max-w-6xl px-4 pt-8 text-center sm:px-6 sm:pt-14">
            <h1 className={`mx-auto text-balance text-[2.05rem] font-bold leading-[1.08] tracking-[-0.025em] text-white sm:text-[2.75rem] lg:text-[3.05rem] ${!pitch && brand.copy?.headline ? "max-w-[40rem]" : "max-w-5xl"}`}>
              {pitch ? PITCH_HERO.title : (brand.copy?.headline || "Reimagine Your Site in Minutes with AI").split("|")[0]}
            </h1>
            {/* r63: a second sentence after "|" in the install's headline sits under it, a size down. */}
            {!pitch && brand.copy?.headline?.includes("|") ? (
              <p className="mx-auto mt-3 max-w-4xl text-xl font-semibold leading-snug text-white sm:text-2xl" data-house-subhead>
                {brand.copy.headline.split("|").slice(1).join(" ").trim()}
              </p>
            ) : null}
            {/* r62 (Bob: "a small Bob… just make it an icon then Bob says in the text, so not a redesign"). */}
            {!pitch && brand.copy?.says ? (
              // r63 (Bob: "a larger Bob that says Pick one pointing to the two choices"): the install's character
              // with a speech bubble, and an arrow down to the two tabs on the form's edge.
              <div className="mx-auto mt-6 flex w-max max-w-full flex-col items-center" data-house-says>
                <div className="flex items-center gap-5">
                  {brand.iconUrl ? <img src={brand.iconUrl} alt="" width={72} height={72} className="size-[4.5rem] shrink-0 rounded-2xl" /> : null}
                  <span className="says-bubble text-xl font-extrabold sm:text-2xl" data-says-bubble>
                    {brand.copy.says}
                  </span>
                </div>
                {/* r66 (Bob: "get it clear there are two choices"): one arrow to each of the two buttons below. */}
                <svg aria-hidden width="230" height="44" viewBox="0 0 230 44" className="mt-2 text-[#141414]" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" data-says-arrows={orderOpen ? 3 : 2}>
                  <path d="M100 4 C84 14 62 24 36 36" />
                  <path d="M52 22 L34 37 L57 39" />
                  {/* r71: a third arrow, straight down, when the middle choice (Domain and Hosting) is there. */}
                  {orderOpen ? (
                    <>
                      <path d="M115 4 L115 36" />
                      <path d="M104 25 L115 38 L126 25" />
                    </>
                  ) : null}
                  <path d="M130 4 C146 14 168 24 194 36" />
                  <path d="M178 22 L196 37 L173 39" />
                </svg>
              </div>
            ) : (
              <p className="mx-auto mt-4 max-w-4xl text-[15px] leading-relaxed text-muted sm:text-[17px]">
                {pitch ? PITCH_HERO.lede : "Lower your website bill, update automatically, and get a fresh, high-converting design—all in one place."}
              </p>
            )}
            {pitch ? <WhiteLabelLine /> : null}
          </div>
          <div className={`relative mx-auto w-full max-w-[52rem] px-4 sm:px-6 ${!pitch && brand.copy?.says ? "mt-9" : "mt-12 sm:mt-14"}`}>
            <form onSubmit={onSubmit} className="night-glass relative rounded-2xl px-4 pt-10 pb-5 text-left sm:px-6 sm:pt-11 sm:pb-6" data-hero-form>
              <div className="absolute left-1/2 top-0 z-10 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 -translate-y-1/2">
                <ModeChoices
                  middle={orderOpen ? { title: "Domain and Hosting", sub: "Build later", href: "/order" } : undefined}
                  value={intent}
                  onChange={(next) => {
                    if (next !== intent) {
                      reDomainRef.current = "have";
                      setReDomain("have");
                      setNewSite((prev) => ({ ...prev, domain_choice: "get", domain: "" }));
                    }
                    setIntent(next);
                    setError("");
                  }}
                />
              </div>
              <input
                type="text"
                name="_gotcha"
                tabIndex={-1}
                autoComplete="off"
                defaultValue=""
                aria-hidden="true"
                className="pointer-events-none absolute -left-[9999px] h-px w-px opacity-0"
              />
              <div className="space-y-4">
                {intent === "newsite" ? (
                  <>
                    <NewSiteForm
                      brief={newSite}
                      setBrief={setNewSite}
                      logo={newLogo}
                      setLogo={setNewLogo}
                      setLogoUrl={setNewLogoUrl}
                      logoSource={logoSource}
                      setLogoSource={setLogoSource}
                      photos={newPhotos}
                      setPhotos={setNewPhotos}
                      email={email}
                      setEmail={setEmail}
                      marketingConsent={marketingConsent}
                      setMarketingConsent={setMarketingConsent}
                      agreed={agreed}
                      setAgreed={setAgreed}
                      working={working}
                      onBuild={() => void buildNewSite()}
                    />
                    {error ? (
                      <p className="text-sm text-danger" role="alert">
                        {error}
                      </p>
                    ) : null}
                    {stopped && !working ? <p className="text-sm text-muted" data-stopped role="status">{stopped}</p> : null}
                    {mailed ? <p className="text-sm text-muted">{mailed}</p> : null}
                  </>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2 sm:gap-x-3 sm:gap-y-3">
                      {/* Reading order is left to right: address, email, then the notes box. */}
                      <label className="block" htmlFor="site-url">
                        <span className="sr-only">Website URL</span>
                        <input
                          id="site-url"
                          name="url"
                          value={url}
                          onChange={(event) => setUrl(event.target.value)}
                          onFocus={() => setSiteFocused(true)}
                          onBlur={() => setSiteFocused(false)}
                          inputMode="url"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder={siteFocused ? "https://www.yoursite.com" : "Website URL"}
                          className={fieldClass}
                        />
                      </label>
                      <label className="block" htmlFor="site-email">
                        <span className="sr-only">Email</span>
                        <input
                          id="site-email"
                          name="email"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          type="email"
                          autoComplete="email"
                          required
                          placeholder="Email"
                          className={fieldClass}
                        />
                      </label>
                      <label className="block" htmlFor="site-notes">
                        <span className="sr-only">What should change?</span>
                        <textarea
                          id="site-notes"
                          name="notes"
                          value={notes}
                          maxLength={800}
                          onChange={(event) => setNotes(event.target.value)}
                          rows={2}
                          placeholder="What should change?"
                          className="night-field flex min-h-[4.6rem] w-full rounded-lg border border-border bg-bg px-3.5 py-2.5 text-sm text-fg outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ring/70"
                        />
                      </label>
                      <div className="space-y-3">
                        <MarketingConsent id="re-marketing-consent" checked={marketingConsent} onChange={setMarketingConsent} />
                        <fieldset className="px-0.5 py-0.5">
                          <legend className="sr-only">Your domain</legend>
                          <DomainToggle
                            name="re-domain-choice"
                            options={REIMAGINE_DOMAIN_OPTIONS}
                            value={reDomain}
                            onChange={(next) => {
                              reDomainRef.current = next;
                              setReDomain(next);
                            }}
                          />
                        </fieldset>
                        <button
                          type="submit"
                          disabled={working}
                          data-reimagine-submit
                          className="cta-primary inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg px-6 text-sm font-semibold transition-transform duration-150 ease-out active:scale-[0.98] disabled:opacity-40"
                        >
                          {working ? "Building the site…" : embedded ? "Reimagine & Build" : "Reimagine & Build — Free"}
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <label className="flex items-start gap-2.5 text-xs text-muted sm:items-center">
                        <input
                          type="checkbox"
                          checked={agreed}
                          onChange={(event) => setAgreed(event.target.checked)}
                          className="mt-0.5 size-4 shrink-0 accent-[var(--brand)] sm:mt-0"
                        />
                        <span>
                          I agree to the{" "}
                          <Link to="/terms" className="text-fg underline-offset-4 hover:underline">
                            Terms of Service
                          </Link>{" "}
                          and{" "}
                          <Link to="/privacy" className="text-fg underline-offset-4 hover:underline">
                            Privacy Policy
                          </Link>
                          .
                        </span>
                      </label>
                      {plain ? null : (
                        <button
                          type="button"
                          className="self-start text-xs text-faint underline-offset-4 hover:text-fg hover:underline sm:self-auto"
                          onClick={() => {
                            setIntent("reimagine");
                            setUrl("https://reimago.ai");
                            setNotes("Retire the feature catalog. Make this a studio that reimagines a customer's website.");
                          }}
                        >
                          Try it on reimago.ai
                        </button>
                      )}
                    </div>
                    {error ? (
                      <p className="text-sm text-danger" role="alert">
                        {error}
                      </p>
                    ) : null}
                    {recovery && !working ? (
                      <div data-recovery={recovery.kind} className="space-y-3 rounded-xl border border-accent/60 bg-surface p-4">
                        <label htmlFor="site-details" className="block text-sm font-semibold text-fg">
                          {recovery.kind === "thin" ? "Tell us a bit about the business" : "Or build it from your note instead"}
                        </label>
                        <p className="text-xs text-muted">
                          {recovery.kind === "thin"
                            ? "A sentence or two is plenty. We'll build from this plus the site's photos, colors and logo."
                            : "We'll skip reading the site and build from what you tell us (and your “What should change?” note)."}
                        </p>
                        <textarea
                          id="site-details"
                          rows={3}
                          value={details}
                          onChange={(event) => setDetails(event.target.value.slice(0, 600))}
                          placeholder="e.g. Family-owned Italian restaurant in Tulsa, known for wood-fired pizza and a big patio."
                          className="night-field w-full rounded-md border border-border bg-bg px-3 py-2 text-base text-fg outline-none"
                        />
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <button
                            type="button"
                            data-recovery-build
                            onClick={() => {
                              if (recovery.kind !== "thin" && (details + notes).trim().length < 10) {
                                setError("Tell us a bit about the business (a sentence is plenty) and we'll build from that.");
                                return;
                              }
                              void runReimagine(url.trim(), recovery.kind === "thin" ? "allow-thin" : "note-only", details.trim());
                            }}
                            className="cta-primary inline-flex h-11 items-center justify-center rounded-lg px-5 text-sm font-semibold"
                          >
                            {recovery.kind === "thin" ? "Build it from this" : "Build from your note instead"}
                          </button>
                          {recovery.kind === "thin" ? (
                            <button
                              type="button"
                              data-recovery-skip
                              onClick={() => void runReimagine(url.trim(), "allow-thin", "")}
                              className="inline-flex h-11 items-center justify-center rounded-lg border border-border bg-bg px-5 text-sm font-medium text-fg hover:bg-surface"
                            >
                              Skip: just use the site's photos and colors
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    {stopped && !working ? <p className="text-sm text-muted" data-stopped role="status">{stopped}</p> : null}
                    {mailed ? <p className="text-sm text-muted">{mailed}</p> : null}
                  </>
                )}
              </div>
            </form>
          </div>
        </section>

        {result || looks ? (
          <section ref={draftRef} className="scroll-mt-16 border-t border-border">
            <div className="mx-auto max-w-6xl px-4 pt-8 sm:px-6">
              {looks ? (
                <LooksPicker
                  looks={looks}
                  focused={focusedLook}
                  chosen={chosenLook || undefined}
                  busy={retrying || working}
                  onFocus={setFocusedLook}
                  onChoose={(look) => void chooseLook(look)}
                  onRetry={(look) => void retryAi(look)}
                  retryingId={retryingId}
                  sent={leadSent}
                  replyOk={replyOk}
                  feedback={feedback}
                  maxFeedback={MAX_FEEDBACK}
                  refining={refining}
                  onStartOver={startOver}
                  onEditCard={facts ? (card, text) => void refineLooks(text, card) : undefined}
                  editingId={editingId}
                  editedName={editedName}
                  onVariant={(card, pick) => {
                    const swapped: LookInfo = { ...pick, edit: { ...pick.edit!, alternatives: card.edit?.alternatives } };
                    setLooks((prev) => (prev ?? []).map((l) => (l.id === card.id ? swapped : l)));
                    setFocusedLook(swapped.id);
                    setChosenLook("");
                    setResult(null);
                  }}
                />
              ) : null}
              {looks && domainBrief ? <DomainChip value={pickedDomain} onOpen={() => setDomainOpen(true)} /> : null}
              {looksNote && !result ? <p className="mt-3 text-sm text-faint">{looksNote}</p> : null}
              <div className="mt-6">
                {(() => {
                  const focused = looks?.find((look) => look.id === focusedLook);
                  if (result?.preview && (!focused || focused.id === chosenLook)) {
                    return <LivePreview key={`full-${result.preview.id}-${result.preview.rev ?? 0}`} preview={result.preview} host={result.host} />;
                  }
                  if (focused)
                    return (
                      <LivePreview
                        key={`look-${focused.id}-${focused.rev ?? 0}`}
                        preview={lookPreview(focused)}
                        host={facts?.host || bareDomain(url) || focused.name}
                        choice={{
                          lookName: `${focused.name}${focused.edit ? ` · ${focused.edit.variant}` : ""}`,
                          onChoose: () => void chooseLook(focused),
                          disabled: retrying || working || (focused.id === chosenLook && leadSent),
                          chosen: focused.id === chosenLook,
                          // r49 (Bob: "the change something is supposed to be in each individual card"): the change
                          // box lives only in each card. The bar above the preview is for choosing.
                        }}
                      />
                    );
                  return (
                    <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">
                      This saved draft was made with an older preview. Run the site again to build new looks.
                    </p>
                  );
                })()}
              </div>
              {looks && !result ? (
                <p className="mt-3 text-sm text-muted">
                  Homepages only for now — press <strong>Choose this look</strong> to build every page in that style and get a picture by email.
                </p>
              ) : null}
              {result?.preview?.polish && result.preview.polish.notes.length ? (
                <div className="mt-4 rounded-2xl border border-border bg-surface p-4 text-sm">
                  <p className="font-medium text-fg">
                    Designer polish{result.preview.polish.method === "vision" ? " (reviewed from a screenshot)" : ""}
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
                    {result.preview.polish.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => void tryAgain()}
                  disabled={retrying || !facts}
                  className="inline-flex h-12 items-center justify-center rounded-md border border-border bg-surface px-6 text-sm font-medium disabled:opacity-40"
                >
                  {retrying && stage !== "finish" ? "Dreaming up new looks…" : "Try Again: new looks"}
                </button>
              </div>
            </div>
            {result ? (
            <div className="mx-auto grid max-w-6xl gap-8 px-4 py-16 sm:px-6 lg:grid-cols-[16rem_1fr]">
              <aside>
                <p className="text-xs font-medium uppercase tracking-eyebrow text-faint">What we read</p>
                <p className="mt-3 font-display text-2xl italic leading-tight">{result.foundTitle}</p>
                {result.foundDescription ? (
                  <p className="mt-3 text-sm leading-relaxed text-muted">{result.foundDescription}</p>
                ) : null}
                <p className="mt-4 text-sm leading-relaxed text-muted">{result.diagnosis}</p>
                <ul className="mt-4 space-y-2 text-sm">
                  {result.honored.map((item) => (
                    <li key={item} className="border-l border-border pl-3 text-fg">
                      {item}
                    </li>
                  ))}
                </ul>
                {result.note ? <p className="mt-4 text-sm leading-relaxed text-faint">{result.note}</p> : null}
                {result.preview?.aiErrors && Object.keys(result.preview.aiErrors).length && chosenLook ? (
                  <button
                    type="button"
                    disabled={Boolean(retryingId) || retrying}
                    onClick={() => {
                      const look = looks?.find((item) => item.id === chosenLook);
                      if (look) void retryAi(look);
                    }}
                    className="mt-3 inline-flex h-9 items-center rounded-md border border-border bg-surface px-3 text-sm font-medium disabled:opacity-50"
                  >
                    {retryingId ? "Retrying with AI…" : "Retry with AI"}
                  </button>
                ) : null}
              </aside>
              <div>
                <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                  <a
                    href={briefMailto(email, url, notes, result, plain ? brand.contactEmail || email : undefined)}
                    className="inline-flex h-12 items-center justify-center rounded-md bg-primary px-6 text-sm font-medium text-primary-fg"
                  >
                    Email this brief
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyBrief()}
                    className="inline-flex h-12 items-center justify-center rounded-md border border-border bg-surface px-6 text-sm"
                  >
                    Copy the draft
                  </button>
                </div>
                <p className="mt-3 text-sm text-muted">
                  {mailed || (plain ? "The preview link is on its way to your email." : "The preview link is emailed to marketing@reimago.ai.")}{" "}
                  Nothing was changed on {result.host}.
                </p>
              </div>
            </div>
            ) : (
              <div className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6">
                <p className="text-sm text-muted">{mailed || (plain ? "The look links are on their way to your email." : "The look links are emailed to marketing@reimago.ai.")}</p>
              </div>
            )}
          </section>
        ) : null}

        <section id="how-it-works" className="scroll-mt-20" data-steps>
          <ol className="mx-auto grid max-w-5xl grid-cols-3 gap-3 px-4 pt-12 pb-4 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:gap-4 sm:px-6 sm:pt-16 sm:pb-6">
            {STEPS.map((step, i) => (
              <Step key={step.n} step={!pitch && brand.copy?.steps?.[i] ? { ...step, title: brand.copy.steps[i]! } : step} last={i === STEPS.length - 1} />
            ))}
          </ol>
        </section>

        {/* r29 (Bob): on the ONEsite look the three steps are followed by How it works and Pricing
            (onesite-sections.tsx). The "Four Things" section stays off for this look. */}
        {pitch ? (
          <>
            <HowItWorks />
            <Pricing contactEmail={brand.contactEmail} />
          </>
        ) : (
        <section id="rebuild" className="relative scroll-mt-20" data-rebuild>
          <div className={`mx-auto grid max-w-6xl gap-8 px-4 pt-10 sm:px-6 lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:items-start lg:gap-10 lg:pb-28 ${plain ? "pb-16" : "pb-36"}`}>
            <h2 className="text-[2rem] font-bold leading-[1.1] tracking-[-0.02em] text-white sm:text-[2.4rem] lg:pt-3">
              Four Things <br className="hidden lg:block" />
              We Rebuild
            </h2>
            <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-4">
              {REBUILDS.map(({ title, body, Icon, Extra }) => (
                <article key={title} className="night-glass flex flex-col rounded-2xl p-5 lg:pb-12" data-rebuild-card={title}>
                  <div className="flex items-start justify-between">
                    <Icon className="size-8 text-fg/90" strokeWidth={1.5} aria-hidden />
                    {Extra ? <Extra className="size-7 text-[color-mix(in_srgb,var(--brand)_75%,white)]" strokeWidth={1.75} aria-hidden /> : null}
                  </div>
                  <h3 className="pt-7 text-lg font-medium text-white">{title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{body}</p>
                </article>
              ))}
            </div>
          </div>
          {plain ? null : <CraftBadge />}
        </section>
        )}

        {plain ? null : (
        <section id="legacy" className="scroll-mt-20" data-legacy>
          <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
            <div className="night-glass grid gap-8 rounded-3xl p-7 sm:p-10 md:grid-cols-2 md:items-center">
              <div>
                <p className="text-xs font-medium uppercase tracking-eyebrow text-[color-mix(in_srgb,var(--brand)_70%,white)]">20-year legacy</p>
                <h2 className="mt-3 text-2xl font-bold leading-tight text-white sm:text-3xl">
                  We used to power the networks. Now we redesign the rest of the web.
                </h2>
              </div>
              <p className="text-sm leading-relaxed text-muted sm:text-base">
                Reimago spent two decades shipping social software, community platforms, and enterprise sign-on —
                including work for clubs and brands that needed their own network, not a rented one. That market
                moved to Instagram, Facebook, and X. The craft stayed. Enter a URL. We will show you what your site
                should have been.
              </p>
            </div>
          </div>
        </section>
        )}
      </main>
      {domainBrief ? (
        <DomainPicker
          brief={{ business_name: domainBrief.business_name, what: domainBrief.what, location: domainBrief.location, style: domainBrief.style }}
          open={domainOpen}
          onClose={() => setDomainOpen(false)}
          value={pickedDomain}
          onPick={(domain) => {
            pickedDomainRef.current = domain;
            setPickedDomain(domain);
          }}
        />
      ) : null}
    </SiteShell>
  );
}

type StepInfo = { n: string; title: string; icon: "laptop" | "bot" | "window" };
const STEPS: StepInfo[] = [
  { n: "01", title: "Enter your site", icon: "laptop" },
  { n: "02", title: "We crawl & AI designs", icon: "bot" },
  { n: "03", title: "Review your live draft", icon: "window" },
];

const accentIcon = "text-[color-mix(in_srgb,var(--brand)_75%,white)]";

function StepIcon({ kind }: { kind: StepInfo["icon"] }) {
  if (kind === "laptop") {
    return (
      <span className="relative inline-flex" aria-hidden>
        <Laptop className="size-11 text-fg/90" strokeWidth={1.25} />
        <MousePointer2 className={`absolute left-[1.05rem] top-[0.7rem] size-3.5 fill-current ${accentIcon}`} strokeWidth={1.5} />
      </span>
    );
  }
  if (kind === "bot") {
    return (
      <span className="relative inline-flex" aria-hidden>
        <Bot className="size-11 text-fg/90" strokeWidth={1.25} />
        <Settings className={`absolute -right-3 -top-2 size-5 ${accentIcon}`} strokeWidth={1.5} />
      </span>
    );
  }
  return (
    <span className="relative inline-flex" aria-hidden>
      <AppWindow className="size-11 text-fg/90" strokeWidth={1.25} />
      <MousePointer2 className={`absolute -bottom-0.5 -right-1 size-3.5 fill-current ${accentIcon}`} strokeWidth={1.5} />
    </span>
  );
}

function Step({ step, last }: { step: StepInfo; last: boolean }) {
  return (
    <>
      <li className="flex flex-col items-center text-center" data-step={step.n}>
        <div className="flex flex-col-reverse items-center gap-2 sm:flex-row sm:items-end sm:gap-4">
          <span className="text-lg font-light tabular-nums text-faint sm:text-2xl">{step.n}</span>
          <StepIcon kind={step.icon} />
        </div>
        <h3 className="mt-2 text-[13px] font-medium leading-snug text-fg sm:mt-3 sm:text-[17px]">{step.title}</h3>
      </li>
      {last ? null : (
        <li aria-hidden className="hidden items-center self-start pt-6 sm:flex" data-step-arrow>
          <svg viewBox="0 0 120 10" className="h-2.5 w-14 text-white/30 md:w-24 lg:w-32" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" preserveAspectRatio="none">
            <path d="M1 5h117M112 1l6 4-6 4" />
          </svg>
        </li>
      )}
    </>
  );
}

/**
 * Round 19 — a decorative "20 years of web craft" seal (Oklahoma City heritage) from the mockup. It is a brand
 * mark only: no certification, rating or third-party trust claim. Master only; never on a reseller site.
 */
function CraftBadge() {
  return (
    <div
      role="img"
      aria-label="20 years of web craft, Oklahoma City"
      className="pointer-events-none absolute right-5 bottom-4 size-28 rotate-[-8deg] sm:right-8 sm:size-32 lg:bottom-2 lg:size-36 xl:right-[max(1rem,calc((100vw-72rem)/2-3.25rem))]"
      data-craft-badge
    >
      <svg viewBox="0 0 160 160" className="size-full drop-shadow-[0_14px_28px_rgba(0,0,0,0.55)]">
        <defs>
          <radialGradient id="badge-face" cx="50%" cy="38%" r="65%">
            <stop offset="0" stopColor="#3a4352" />
            <stop offset="1" stopColor="#1c222c" />
          </radialGradient>
          <linearGradient id="badge-shield" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#c9d1dc" />
            <stop offset="1" stopColor="#7c8797" />
          </linearGradient>
          <path id="badge-ring" d="M80 80m-58 0a58 58 0 1 1 116 0a58 58 0 1 1-116 0" />
        </defs>
        <circle cx="80" cy="80" r="76" fill="url(#badge-face)" stroke="#5b6576" strokeWidth="2" />
        <circle cx="80" cy="80" r="70" fill="none" stroke="#4a5363" strokeWidth="1" strokeDasharray="2 3" />
        <circle cx="80" cy="80" r="46" fill="none" stroke="#4a5363" strokeWidth="1" />
        <text fill="#c3cad6" fontSize="11.5" fontWeight="600" letterSpacing="2.95" fontFamily="Outfit, ui-sans-serif, system-ui, sans-serif">
          <textPath href="#badge-ring" startOffset="0">20 YEARS OF WEB CRAFT • OKLAHOMA CITY •</textPath>
        </text>
        <path d="M80 50l24 8v17c0 16-10 27-24 33-14-6-24-17-24-33V58z" fill="url(#badge-shield)" stroke="#e6ebf2" strokeWidth="1.5" />
        <text x="80" y="88" textAnchor="middle" fill="#1b212b" fontSize="19" fontWeight="800" fontFamily="Outfit, ui-sans-serif, system-ui, sans-serif">
          OK
        </text>
        <path d="M80 94.5l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="#1b212b" />
      </svg>
    </div>
  );
}
