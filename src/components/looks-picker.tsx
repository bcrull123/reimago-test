import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, Check, CheckCircle2, Eye, MessageSquareText, RefreshCw, Wand2 } from "lucide-react";
import type { LookInfo } from "@/lib/preview/types";
import { displayImagePath, displayLookPath } from "@/lib/preview-display-url";
import { logThumb } from "@/lib/thumb-log.functions";


/**
 * A live, scaled-down homepage thumbnail. The iframe always loads a same-origin /made/<id>
 * path (never the server-built absolute look URL, which can be the wrong host or http:).
 * If that page or its images fail, we walk stored photos / Imagine art, then a palette
 * placeholder — a card must never sit on a broken-image icon.
 */
function Thumb({ look, mini = false, tall = false }: { look: LookInfo; mini?: boolean; /** r56: two-card layout shows more of the page (below the first screen). */ tall?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0.27);
  const [mode, setMode] = useState<"frame" | "img" | "placeholder">("frame");
  const [thumbIndex, setThumbIndex] = useState(0);
  const thumbs = look.thumbs ?? [];
  const here = typeof window !== "undefined" ? window.location : { hostname: "localhost", pathname: "/" };
  const pageSrc = look.rev ? `${displayLookPath(look.id, here)}?v=${look.rev}` : displayLookPath(look.id, here);
  const imgSrc = thumbs[thumbIndex] ? displayImagePath(look.id, thumbs[thumbIndex]!, here) : "";

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setScale((entry?.contentRect.width ?? 345) / 1280));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setMode("frame");
    setThumbIndex(0);
  }, [look.id, look.rev]);

  function report(reason: string, src = "") {
    console.info(`[thumb] look ${look.id} “${look.name}”: ${reason}${src ? ` · ${src}` : ""}`);
    void logThumb({ data: { id: look.id, look: look.name, reason, src } });
  }

  function showFallback(reason: string, src = "") {
    report(reason, src);
    if (thumbs.length) {
      setThumbIndex(0);
      setMode("img");
    } else setMode("placeholder");
  }

  function onFrameLoad() {
    const doc = frame.current?.contentDocument;
    if (!doc) {
      // Cross-origin or blocked: the same-origin path should be readable; if it isn't, fall back.
      showFallback("preview page could not be read");
      return;
    }
    const text = doc.body?.innerText ?? "";
    if (/not on this server/i.test(text) || !doc.querySelector("main, .custom-look, .preview-ribbon")) {
      showFallback("preview page missing or not found", pageSrc);
      return;
    }
    const imgs = Array.from(doc.images);
    for (const img of imgs) img.loading = "eager";
    void Promise.all(imgs.map((img) => (img.decode ? img.decode() : Promise.resolve()).catch(() => undefined))).then(() => {
      if (frame.current?.contentDocument !== doc) return;
      const broken = imgs.filter((img) => !img.naturalWidth);
      if (imgs.length && broken.length === imgs.length) {
        showFallback("all images on the preview page failed", broken[0]?.getAttribute("src") ?? "");
        return;
      }
      if (broken.length) report("a preview image failed; others loaded", broken.map((img) => img.getAttribute("src") ?? "").filter(Boolean).join(", ").slice(0, 160));
    });
  }

  function onFrameError() {
    showFallback("preview page did not load (blocked, mixed content, or missing)", pageSrc);
  }

  function onImgError() {
    const failed = thumbs[thumbIndex] ?? "";
    report("fallback image failed", failed);
    if (thumbIndex + 1 < thumbs.length) setThumbIndex((i) => i + 1);
    else setMode("placeholder");
  }

  return (
    <div
      ref={box}
      data-look-thumb={look.id}
      data-thumb-mode={mode}
      className={`relative overflow-hidden bg-[#e9e9ec] ${mini ? "aspect-[16/9] rounded-md border border-border" : tall ? "aspect-[4/5] rounded-t-2xl" : "aspect-[16/11] rounded-t-2xl"}`}
    >
      {mode === "frame" ? (
        <iframe
          ref={frame}
          key={look.rev ?? 0}
          src={pageSrc}
          title={`${look.name} homepage`}
          sandbox="allow-same-origin"
          referrerPolicy="no-referrer"
          loading="lazy"
          tabIndex={-1}
          aria-hidden
          onLoad={onFrameLoad}
          onError={onFrameError}
          className={`pointer-events-none absolute left-0 top-0 w-[1280px] origin-top-left border-0 bg-white ${tall ? "h-[1600px]" : "h-[880px]"}`}
          style={{ transform: `scale(${scale})` }}
        />
      ) : null}
      {mode === "img" && imgSrc ? (
        <img src={imgSrc} alt="" data-thumb-fallback={thumbs[thumbIndex]} onError={onImgError} className="absolute inset-0 h-full w-full object-cover" />
      ) : null}
      {mode === "placeholder" ? (
        <div
          data-thumb-placeholder
          className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm font-medium"
          style={{ background: look.palette.surface || look.palette.background, color: look.palette.text }}
        >
          {look.name}
        </div>
      ) : null}
    </div>
  );
}

/**
 * "What would you change?": a box in EACH card. What's typed there edits only that card (its id, index and
 * style name go to the server explicitly, so no name matching); the other cards stay exactly as they are.
 */
export function CardEditBox({ look, disabled, working, onSubmit, where = "card", waiting = false }: { look: LookInfo; disabled: boolean; working: boolean; onSubmit: (text: string) => void; where?: "card" | "preview"; /** r51: the page is still being designed; a change now would land on the draft behind it. */ waiting?: boolean }) {
  const [text, setText] = useState("");
  useEffect(() => setText(""), [look.id]);
  const inputId = `${where}-edit-${look.id}`;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const wish = text.trim();
    if (!wish || disabled) return;
    // Round 10: the text stays until the change lands (a new look id), so Stop or a failure keeps what was typed.
    onSubmit(wish);
  }
  return (
    <form
      onSubmit={submit}
      {...(where === "card" ? { "data-card-edit": look.id } : { "data-preview-edit": look.id })}
      data-card-index={look.index}
      data-card-style={look.name}
      className="rounded-xl border-2 border-primary bg-primary/5 p-3 shadow-sm"
    >
      <label htmlFor={inputId} className="block text-base font-bold text-ink">
        What would you change?
        <span className="ml-1 text-xs font-normal text-muted">({waiting ? "ready as soon as this design is finished" : `${look.name} only`})</span>
      </label>
      <div className="mt-2 flex flex-col gap-2 min-[420px]:flex-row">
        <input
          id={inputId}
          name={`rmg-change-${look.id}`}
          type="text"
          value={text}
          maxLength={400}
          disabled={disabled}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          readOnly
          onFocus={(event) => event.currentTarget.removeAttribute("readOnly")}
          onChange={(event) => setText(event.target.value.slice(0, 400))}
          placeholder="e.g. make the photo daylight, more contrast"
          aria-label={`Change the ${look.name} look`}
          data-card-edit-text
          className="h-11 w-full min-w-0 shrink-0 rounded-md min-[420px]:w-auto min-[420px]:flex-1 border border-border bg-bg px-3 text-base text-fg outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ring/70 disabled:opacity-50 sm:text-sm"
        />
        <button
          type="submit"
          disabled={disabled || !text.trim()}
          data-card-edit-submit
          className="inline-flex h-11 min-w-[6.5rem] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-primary px-4 text-sm font-semibold leading-none text-primary-fg disabled:cursor-not-allowed disabled:bg-primary/60"
        >
          <Wand2 className={`size-4 shrink-0 ${working ? "animate-pulse" : ""}`} aria-hidden />
          <span>{working ? "Working…" : "Change"}</span>
        </button>
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-muted">Only this look changes; it keeps its style and photo unless you ask for a new one.</p>
    </form>
  );
}

/**
 * The visitor's choice of homepage looks. Each card is a real, live homepage in
 * a different design direction. "Choose this look" is the main call to action: it builds every page
 * in that style and sends the brief (with a picture of the chosen homepage) — nothing is sent before.
 */
export function LooksPicker({
  looks,
  focused,
  chosen,
  busy,
  onFocus,
  onChoose,
  onRetry,
  retryingId,
  sent,
  replyOk = true,
  feedback = [],
  maxFeedback = 5,
  refining = false,
  onStartOver,
  editedName = "",
  onVariant,
  onEditCard,
  editingId = "",
}: {
  looks: LookInfo[];
  focused: string;
  chosen?: string;
  busy: boolean;
  onFocus: (id: string) => void;
  onChoose: (look: LookInfo) => void;
  onRetry?: (look: LookInfo) => void;
  retryingId?: string;
  /** The brief was emailed (after the visitor chose a look). */
  sent?: boolean;
  /** Round 13: the reply email was handed to the Email Bot (webhook 2xx). false = "We'll email you shortly". */
  replyOk?: boolean;
  /** Change requests so far, from the cards' own boxes (oldest first). */
  feedback?: string[];
  maxFeedback?: number;
  refining?: boolean;
  /** "Want brand-new looks? Start over": back to the home form (URL and email still filled in). */
  onStartOver?: () => void;
  /** The look the last request edited in place (the others were left as they were). */
  editedName?: string;
  /** Swap an edited card to another of its variations. */
  onVariant?: (card: LookInfo, pick: LookInfo) => void;
  /** A card's own "What would you change?" box: edit only that card. */
  onEditCard?: (card: LookInfo, text: string) => void;
  /** The card being edited from its own box (shows "Working…" there). */
  editingId?: string;
}) {
  const roundsLeft = maxFeedback - feedback.length;
  return (
    <div>
      {sent ? (
        <div data-choose-banner className="flex items-center gap-4 rounded-2xl border-2 border-emerald-500 bg-emerald-50 px-5 py-5 sm:px-7" aria-live="polite">
          <CheckCircle2 className="size-10 shrink-0 text-emerald-600" aria-hidden />
          <div>
            <h2 className="text-2xl font-bold leading-tight text-ink sm:text-3xl" data-sent-heading={replyOk ? "email" : "shortly"}>{replyOk ? "Sent! Check your email." : "Got it! We'll email you shortly."}</h2>
            <p className="mt-1 text-sm text-muted sm:text-base">{replyOk ? "Your chosen look is built below, and a picture of it is on its way." : "Your chosen look is built below. Our team has your request, and the email with a picture of it follows shortly."}</p>
            {chosen ? <OrderLink lookId={chosen} /> : null}
          </div>
        </div>
      ) : (
        <div data-choose-banner className="flex items-center gap-4 rounded-2xl border-2 border-accent bg-accent/10 px-5 py-5 sm:px-7">
          <div className="min-w-0 flex-1">
            <h2 className="text-3xl font-extrabold leading-tight tracking-tight text-ink sm:text-4xl">
              Choose your <span className="text-accent">favorite look</span>
            </h2>
            <p className="mt-2 text-base text-fg sm:text-lg">
              Tap <strong>Choose this look</strong> on the one you like. We'll build every page in that style and email you a picture.
            </p>
            <p className="mt-1 text-xs text-muted">
              {looks.length} homepage {looks.length === 1 ? "direction" : "directions"} for your site. Nothing is sent until you choose.
            </p>
          </div>
          <span className="flex size-14 shrink-0 animate-bounce items-center justify-center rounded-full bg-accent text-white shadow-lg motion-reduce:animate-none" aria-hidden>
            <ArrowDown className="size-8" strokeWidth={2.75} />
          </span>
        </div>
      )}
      {feedback.length ? (
        <p className="mt-4 text-sm text-fg" data-refine-round>
          {editedName ? (
            <>
              <strong>Edited {editedName}</strong> only, as you asked (round {feedback.length} of {maxFeedback}): “{feedback.at(-1)}” The other looks are unchanged.
            </>
          ) : (
            <>
              <strong>{looks.length} new looks</strong> from your feedback (round {feedback.length} of {maxFeedback}): “{feedback.at(-1)}”
            </>
          )}
        </p>
      ) : null}
      <div className={`mt-6 grid gap-5 transition-opacity ${looks.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"} ${refining ? "pointer-events-none opacity-40" : ""}`} aria-busy={refining}>
        {looks.map((look) => {
          const isChosen = chosen === look.id;
          const isFocused = focused === look.id;
          return (
            <article
              key={look.id}
              data-look={look.id}
              className={`flex flex-col overflow-hidden rounded-2xl border-2 bg-bg transition-shadow ${
                isChosen ? "border-primary shadow-[0_18px_40px_-24px_rgba(0,104,232,0.85)]" : isFocused ? "border-ink/60" : "border-border"
              }`}
            >
              <button type="button" onClick={() => onFocus(look.id)} className="block text-left" aria-label={`Preview the ${look.name} look`}>
                <Thumb look={look} tall={looks.length === 2} />
              </button>
              <div className="flex flex-1 flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-xl leading-tight text-ink" data-look-name={look.name}>
                      {look.name}
                      {look.edit ? <span className="text-muted" data-look-variant> · {look.edit.variant}</span> : null}
                    </h3>
                  </div>
                  {isChosen ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-fg">
                      <Check className="size-3" aria-hidden /> Chosen
                    </span>
                  ) : null}
                </div>
                {look.pending ? (
                  <p className="flex items-start gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm leading-snug text-ink" data-look-pending aria-live="polite">
                    <span className="mt-1 inline-block size-3 shrink-0 animate-pulse rounded-full bg-accent" aria-hidden />
                    {look.pending}
                  </p>
                ) : null}
                {/* r57 (Bob: "does it have to say designed and built by Claude"): no AI is named on the card. Who wrote a
                    look is still recorded on it for the control panel. */}
                <span hidden data-written-by={look.writtenBy} data-directed-by={look.directedBy} />
                {look.mood ? <p className="text-sm leading-relaxed text-muted">{look.mood}</p> : null}
                {/* Right under the description and colors, so it is visible without scrolling (Bob, round 8b).
                    Round 19a: stays in EVERY card after a look is chosen too (Bob: the request belongs to its own look,
                    not one shared box under all three). A change made after sending is saved with the next pick. */}
                {onEditCard ? (
                  <CardEditBox look={look} disabled={refining || busy || roundsLeft <= 0 || Boolean(look.pending)} waiting={Boolean(look.pending)} working={editingId === look.id} onSubmit={(text) => onEditCard(look, text)} />
                ) : null}
                {look.edit?.alternatives && look.edit.alternatives.length > 1 ? (
                  <div className="flex flex-wrap gap-1.5" data-look-variants role="group" aria-label={`${look.name} variations`}>
                    {look.edit.alternatives.map((alt) => (
                      <button
                        key={alt.id}
                        type="button"
                        data-variant-id={alt.id}
                        aria-pressed={alt.id === look.id}
                        onClick={() => alt.id !== look.id && onVariant?.(look, alt)}
                        className={`rounded-full border px-2.5 py-0.5 text-xs ${alt.id === look.id ? "border-ink bg-ink text-bg" : "border-border text-fg hover:border-ink/60"}`}
                      >
                        {alt.edit?.variant ?? "variation"}
                      </button>
                    ))}
                  </div>
                ) : null}
                {look.edit ? (
                  <p className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs leading-relaxed text-emerald-900" data-look-changed>
                    {look.edit.changed}
                  </p>
                ) : null}
                {look.custom?.status === "fallback" ? (
                  <p className="text-[11px] leading-snug text-amber-800" data-look-custom="fallback">
                    {look.custom.note}
                  </p>
                ) : null}
                {look.aiError ? (
                  <div data-ai-fallback className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs leading-relaxed text-amber-900">
                    <p>{look.aiError}</p>
                    {onRetry ? (
                      <button
                        type="button"
                        disabled={busy || retryingId === look.id}
                        onClick={() => onRetry(look)}
                        className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-900 px-3 text-xs font-medium text-white disabled:opacity-50"
                      >
                        <RefreshCw className={`size-3.5 ${retryingId === look.id ? "animate-spin" : ""}`} aria-hidden />
                        {retryingId === look.id ? "Retrying with AI…" : "Retry with AI"}
                      </button>
                    ) : null}
                  </div>
                ) : look.aiWarning ? (
                  <p className="text-xs leading-relaxed text-muted" data-ai-warning>
                    {look.aiWarning}
                  </p>
                ) : null}
                <div className="mt-auto flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy || (isChosen && sent) || Boolean(look.pending)}
                    onClick={() => onChoose(look)}
                    className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-lg font-semibold text-primary-fg shadow-md transition hover:brightness-110 focus-visible:ring-4 focus-visible:ring-primary/40 disabled:opacity-60"
                  >
                    {isChosen ? <Check className="size-5" aria-hidden /> : null}
                    {isChosen ? "Chosen" : look.pending ? "Still designing…" : "Choose this look"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onFocus(look.id)}
                    aria-pressed={isFocused}
                    className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-sm text-muted"
                  >
                    <Eye className="size-4" aria-hidden /> {isFocused ? "Previewing below" : "Preview"}
                  </button>
                </div>
                {/* r56 (Bob: "clean up the card and show more of the site… make it less busy"): the working notes
                    (colors, fonts, where the photos came from, how the request was used) are one fold at the bottom. */}
                <details className="text-xs text-muted" data-look-details>
                  <summary className="cursor-pointer select-none">Details</summary>
                  <div className="mt-2 flex flex-col gap-2">
                <div className="flex items-center gap-1.5" aria-label="Palette">
                  {[look.palette.primary, look.palette.accent, look.palette.background, look.palette.surface, look.palette.text].map((color, i) => (
                    <span key={`${color}-${i}`} title={color} className="size-5 rounded-full border border-border" style={{ background: color }} />
                  ))}
                </div>
                <p className="text-xs text-muted">
                  {look.fonts.heading} / {look.fonts.body}
                  {look.images.generated || look.images.photos
                    ? ` · ${[look.images.photos ? `${look.images.photos} of your photos` : "", look.images.generated ? `${look.images.generated} AI photo${look.images.generated === 1 ? "" : "s"}` : ""]
                        .filter(Boolean)
                        .join(" · ")}`
                    : ""}
                </p>
                {look.request ? (
                  <p className="rounded-md bg-accent/10 px-2.5 py-1.5 text-xs leading-relaxed text-fg" data-look-request>
                    <MessageSquareText className="mr-1 inline size-3.5 align-[-2px] text-accent" aria-hidden />
                    Based on your request: “{look.request.length > 140 ? `${look.request.slice(0, 137)}…` : look.request}”
                    {look.applied?.length ? <span className="mt-0.5 block text-muted">Applied: {look.applied.join(" · ")}</span> : null}
                  </p>
                ) : null}
                {look.photos ? (
                  <p className="text-[11px] leading-snug text-muted" data-look-photos>
                    {look.photos}
                  </p>
                ) : null}
                {look.layout ? (
                  <p className="text-[11px] leading-snug text-muted" data-look-layout>
                    {look.layout}
                  </p>
                ) : null}
                {look.custom ? (
                  <p className={`text-[11px] leading-snug ${look.custom.status === "fallback" ? "text-amber-800" : "text-muted"}`} data-look-custom={look.custom.status} data-look-custom-source={look.custom.source ?? ""}>
                    {look.custom.status === "fallback"
                      ? look.custom.note
                      : `${"Designed and built from scratch for this business"}: “${look.custom.concept}”${look.custom.status === "repaired" ? " (fixed after our checks)" : ""}${look.custom.autofixed ? ` · ${look.custom.autofixed} color${look.custom.autofixed === 1 ? "" : "s"} adjusted for readability` : ""}.${look.custom.imagineNote ? ` (${look.custom.imagineNote})` : ""}`}
                  </p>
                ) : null}
                {look.trace && (look.trace.request.note || look.trace.request.feedback.length) ? (
                  <details className="text-[11px] leading-snug text-muted" data-look-trace>
                    <summary className="cursor-pointer select-none">How your request was used</summary>
                    <ul className="mt-1 space-y-0.5">
                      {look.trace.steps.map((step) => (
                        <li key={step.step}>
                          {step.ownerRequest ? "✓" : "–"} {step.step}: {step.ai ? (step.ownerRequest ? "AI got your request" : "AI ran without it") : "no AI (mock / fallback)"}
                        </li>
                      ))}
                    </ul>
                    {look.trace.images.map((image, i) => (
                      <p key={`${image.name}-${i}`} className="mt-1 break-words">
                        <strong>{image.name}</strong> ({image.status}
                        {image.source ? `, from ${image.source}` : ""}){image.search ? ` · ${image.search}` : ""}
                        {image.credit && image.credit.provider !== "your site" ? ` · ${image.credit.title} by ${image.credit.author || "unknown"} (${image.credit.license}) ${image.credit.sourceUrl}` : ""}
                        {image.prompt ? ` · AI image prompt: ${image.prompt.slice(0, 400)}${image.prompt.length > 400 ? "…" : ""}` : ""}
                      </p>
                    ))}
                  </details>
                ) : null}
                  </div>
                </details>
              </div>
            </article>
          );
        })}
      </div>
      {/* Round 19b (Bob): no shared change box under the cards; each card has its own "What would you change?" box. */}
      {roundsLeft <= 0 ? (
        <p data-rounds-done className="mt-4 text-sm text-muted">That's all the rounds for this preview. Choose the closest look; sales will follow up on the rest.</p>
      ) : null}
      {onStartOver ? (
        <p className="mt-4 text-center text-sm text-muted">
          <button type="button" data-start-over onClick={onStartOver} className="underline underline-offset-4 hover:text-fg">
            Want brand-new looks? Start over
          </button>
        </p>
      ) : null}
    </div>
  );
}

/** r70: after a look is chosen, the way to put it on the visitor's own domain. Shown only where ordering is open. */
function OrderLink({ lookId }: { lookId: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`/portal/api/shop/config?look=${encodeURIComponent(lookId)}`, { credentials: "same-origin" })
      .then((r) => r.json())
      .then((c: { open?: boolean; site?: unknown }) => live && setOpen(c.open === true && Boolean(c.site)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [lookId]);
  if (!open) return null;
  return (
    <a href={`/order?look=${lookId}`} className="mt-3 inline-flex h-11 items-center rounded-md bg-black px-5 text-sm font-bold text-white" data-order-link>
      Put it on your own domain
    </a>
  );
}
