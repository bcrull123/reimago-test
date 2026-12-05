import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { GUIDES, composeRequest, nextQuestion, type Answers, type Guide } from "@/lib/portal/guides";

/**
 * r74 — the site builder's message box (Bob, 5 Dec 2026: "Put in a box like this and get some feedback like you
 * give me that you are working. Add drag files and a + that lets them upload files.").
 *
 * One box: type what you want, drop files on it or press +, send. While the change is being made the box shows
 * each step as it happens, the newest with a moving dot.
 *
 * r79 (Bob: "Shouldn't those show up in the actual chat and not a new one"): a quick start is a conversation in
 * this same chat. The builder's question appears as a message, the owner answers by pressing one of the choices
 * or by typing in the message box, and the answer appears as their message. At the end the request is written
 * into the box to read, change and send.
 */
const OK_TYPES = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;
const MAX_FILES = 8;
const MAX_BYTES = 10_000_000;
type Line = { who: "builder" | "you"; text: string };

export function BuilderBox({ working, steps, onSend, disabled, siteName, more, ask, draft, onDropDraft, resetKey }: { working: boolean; steps: string[]; onSend: (text: string, files: File[]) => Promise<boolean>; disabled?: boolean; siteName: string; /** r76: shown under a change that is waiting to be published. */ more?: boolean; /** r80: a question the builder sent back instead of making a change. */ ask?: { text: string; options: string[] } | null; /** r80: an earlier request put back in the box to edit ("Edit this change"). */ draft?: { key: number; text: string; note: string } | null; onDropDraft?: () => void; /** r81: changes when the owner presses "Start chat over": the box empties. */ resetKey?: number }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const [note, setNote] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [talk, setTalk] = useState<Line[]>([]);
  // r81 (Bob: "I can't back up if I screw up"): each answer can be taken back, one at a time.
  const [trail, setTrail] = useState<{ answers: Answers; talk: Line[] }[]>([]);
  useEffect(() => {
    if (resetKey === undefined) return;
    setGuide(null);
    setAnswers({});
    setTalk([]);
    setTrail([]);
    setText("");
    setFiles([]);
    setNote("");
  }, [resetKey]);
  function backOne() {
    const last = trail[trail.length - 1];
    if (!last) return stopGuide();
    setTrail(trail.slice(0, -1));
    setAnswers(last.answers);
    setTalk(last.talk);
    setText("");
    window.setTimeout(() => textBox.current?.focus(), 30);
  }
  const question = guide ? nextQuestion(guide, answers) : undefined;
  const asking = Boolean(guide && question);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!draft) return;
    setGuide(null);
    setAnswers({});
    setTalk([]);
    setText(draft.text.slice(0, 800));
    form.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    window.setTimeout(() => textBox.current?.focus(), 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.key]);
  const serverAsk = !working && !asking && !talk.length && ask ? ask : null;

  function startGuide(g: Guide) {
    const first = nextQuestion(g, {});
    setGuide(g);
    setAnswers({});
    setTrail([]);
    setNote("");
    setText("");
    setTalk([{ who: "you", text: g.label }, ...(first ? [{ who: "builder" as const, text: first.ask }] : [])]);
    window.setTimeout(() => textBox.current?.focus(), 30);
  }
  function stopGuide() {
    setGuide(null);
    setAnswers({});
    setTalk([]);
    setTrail([]);
    setText("");
  }
  function answer(id: string, value: string) {
    if (!guide) return;
    const next = { ...answers, [id]: value };
    const upcoming = nextQuestion(guide, next);
    const said: Line[] = [...talk, { who: "you", text: value || "(skipped)" }];
    setText("");
    if (upcoming) {
      setTrail([...trail, { answers, talk }]);
      setAnswers(next);
      setTalk([...said, { who: "builder", text: upcoming.ask }]);
      window.setTimeout(() => textBox.current?.focus(), 30);
      return;
    }
    const request = composeRequest(guide.id, next);
    setGuide(null);
    setAnswers({});
    if (!request) {
      setTalk([...said, { who: "builder", text: "Then there is nothing to change there. Pick another, or tell me what you would like." }]);
      return;
    }
    setTalk([...said, { who: "builder", text: "Got it. I wrote that up in the box below. Change anything you like, then press Make this change." }]);
    setText(request.slice(0, 800));
    window.setTimeout(() => textBox.current?.focus(), 30);
  }

  function add(list: FileList | File[] | null) {
    if (!list) return;
    const next = [...files];
    let skipped = "";
    for (const f of Array.from(list)) {
      if (!OK_TYPES.test(f.type)) skipped = `${f.name} was left out: pictures (JPG, PNG, WebP, GIF) and PDFs only.`;
      else if (f.size > MAX_BYTES) skipped = `${f.name} was left out: it is over 10 MB.`;
      else if (next.length >= MAX_FILES) skipped = `Up to ${MAX_FILES} files at a time.`;
      else if (!next.some((n) => n.name === f.name && n.size === f.size)) next.push(f);
    }
    setFiles(next);
    setNote(skipped);
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    if (!working) add(event.dataTransfer.files);
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (working || disabled) return;
    // In a quick start the box is where a typed answer goes.
    if (asking && question) {
      if (question.kind !== "text") return;
      if (!text.trim() && !question.optional) return;
      return answer(question.id, text.trim());
    }
    if (!text.trim()) return;
    const ok = await onSend(text.trim(), files);
    if (ok) {
      setText("");
      setFiles([]);
      setNote("");
      setTalk([]);
    }
  }

  const choices = asking && question ? (question.kind === "yesno" ? ["Yes", "No"] : question.kind === "choice" ? question.options ?? [] : question.suggest ?? []) : [];
  const placeholder = over
    ? "Drop your files here"
    : asking && question
      ? question.kind === "text"
        ? `${question.placeholder ?? "Type your answer"}${question.optional ? " (or press Enter to skip)" : ""}`
        : "Press one of the choices above"
      : serverAsk
        ? "Press an answer above, or type your own"
      : draft
        ? "Change the wording, then send"
      : more
        ? "Anything else? Keep going: every change adds to the one above. Publish when you are happy."
        : `What would you like to change on ${siteName}? For example: "Add a Menu page", "Put this photo at the top", "Our Saturday hours are now 11 to 9".`;

  return (
    <div className="mt-6" data-builder>
      {working || steps.length ? (
        <ol className="mb-3 space-y-1.5 rounded-2xl border border-border bg-surface px-5 py-4 text-sm" aria-live="polite" data-builder-steps>
          {steps.map((s, i) => {
            const last = i === steps.length - 1;
            return (
              <li key={`${i}-${s}`} className={`flex items-start gap-2.5 ${last && working ? "font-medium text-ink" : "text-muted"}`}>
                <span aria-hidden className={`mt-1.5 inline-block size-2 shrink-0 rounded-full ${last && working ? "animate-pulse bg-ink" : "bg-emerald-600"}`} />
                <span>{s}{last && working ? "…" : ""}</span>
              </li>
            );
          })}
        </ol>
      ) : null}
      {!working && !asking ? (
        <div className="mb-3 flex flex-wrap gap-2" data-builder-chips>
          {GUIDES.map((g) => (
            <button key={g.id} type="button" disabled={disabled} onClick={() => startGuide(g)} className="rounded-full bg-[#141414] px-3.5 py-1.5 text-sm font-medium text-white hover:bg-black disabled:opacity-40" data-builder-chip={g.id}>
              {g.label}
            </button>
          ))}
        </div>
      ) : null}
      <form
        ref={form}
        onSubmit={send}
        onDragOver={(e) => {
          e.preventDefault();
          if (!working) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`rounded-2xl border-2 bg-white p-3 text-black shadow-sm transition-colors ${over ? "border-dashed border-ink bg-amber-50" : asking ? "border-[#141414]" : "border-border"}`}
        data-builder-box
        data-builder-over={over ? "1" : undefined}
      >
        {serverAsk ? (
          <div className="mb-2 space-y-2 border-b border-black/10 px-1 pb-3" aria-live="polite" data-builder-ask>
            <div className="flex justify-start">
              <p className="max-w-[85%] rounded-2xl rounded-bl-sm bg-black/[0.06] px-3.5 py-2 text-[15px] leading-snug text-black" data-builder-line="builder">{serverAsk.text}</p>
            </div>
            {serverAsk.options.length ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {serverAsk.options.map((o) => (
                  <button key={o} type="button" disabled={disabled} onClick={() => void onSend(o, [])} className="rounded-full border-2 border-[#141414] px-4 py-1.5 text-sm font-semibold hover:bg-[#141414] hover:text-white disabled:opacity-40" data-builder-ask-option={o}>
                    {o}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {draft && !working && !asking ? (
          <p className="mb-2 flex flex-wrap items-baseline justify-between gap-2 border-b border-black/10 px-2 pb-2 text-sm text-black/70" data-builder-draft>
            <span>{draft.note}</span>
            <button type="button" className="text-xs underline" onClick={() => { setText(""); onDropDraft?.(); }} data-builder-draft-cancel>Never mind</button>
          </p>
        ) : null}
        {talk.length && !working ? (
          <div className="mb-2 space-y-2 border-b border-black/10 px-1 pb-3" aria-live="polite" data-builder-talk>
            {talk.map((line, i) => (
              <div key={i} className={`flex ${line.who === "you" ? "justify-end" : "justify-start"}`}>
                <p className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug ${line.who === "you" ? "rounded-br-sm bg-[#141414] text-white" : "rounded-bl-sm bg-black/[0.06] text-black"}`} data-builder-line={line.who}>{line.text}</p>
              </div>
            ))}
            {asking && question?.wantsFile ? <p className="text-sm text-black/60">{files.length ? `Added: ${files.map((f) => f.name).join(", ")}` : "No file added yet. Press + below or drop it on this box."}</p> : null}
            {choices.length ? (
              <div className="flex flex-wrap gap-2 pt-1" data-builder-choices>
                {choices.map((o) => (
                  <button
                    key={o}
                    type="button"
                    disabled={Boolean(question?.wantsFile) && files.length === 0}
                    onClick={() => question && answer(question.id, o)}
                    className="rounded-full border-2 border-[#141414] px-4 py-1.5 text-sm font-semibold hover:bg-[#141414] hover:text-white disabled:opacity-40"
                    data-builder-option={o}
                  >
                    {o}
                  </button>
                ))}
              </div>
            ) : null}

          </div>
        ) : null}
        <textarea
          ref={textBox}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e);
          }}
          onPaste={(e) => {
            if (e.clipboardData.files.length) add(e.clipboardData.files);
          }}
          maxLength={800}
          rows={asking ? 2 : 3}
          disabled={working || disabled}
          placeholder={placeholder}
          className="block w-full resize-none border-0 bg-transparent px-2 py-1.5 text-base outline-none placeholder:text-black/45 disabled:opacity-60"
          data-builder-text
        />
        {files.length ? (
          <ul className="flex flex-wrap gap-2 px-1 pt-2" data-builder-files>
            {files.map((f) => (
              <li key={`${f.name}-${f.size}`} className="flex items-center gap-2 rounded-full border border-black/20 bg-black/5 py-1 pl-3 pr-1 text-sm">
                <span className="max-w-[14rem] truncate">{f.name}</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x !== f))} className="inline-flex size-6 items-center justify-center rounded-full hover:bg-black/10">×</button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Add files" title="Add pictures or PDFs" disabled={working || disabled} onClick={() => picker.current?.click()} className="inline-flex size-10 items-center justify-center rounded-full border border-black/25 text-2xl leading-none hover:bg-black/5 disabled:opacity-40" data-builder-plus>+</button>
            <input ref={picker} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} data-builder-input />
            <span className="hidden text-xs text-black/55 sm:inline">Drop files here, or press +. Pictures and PDFs.</span>
          </div>
          <button type="submit" disabled={working || disabled || (asking ? question?.kind !== "text" || (!text.trim() && !question?.optional) : !text.trim())} className="h-10 rounded-full bg-[#141414] px-5 text-sm font-semibold text-white disabled:opacity-40" data-builder-send>
            {working ? "Working…" : asking ? (question?.optional && !text.trim() ? "Skip" : "Answer") : "Make this change"}
          </button>
        </div>
        {note ? <p className="px-2 pt-2 text-xs text-red-700" role="status">{note}</p> : null}
      </form>
      {/* r82 (Bob: "put the go back one question and never mind below the chat bar. It is confusing between the question and the answer"). */}
      {asking && !working ? (
        <p className="mt-2 flex flex-wrap gap-x-5 px-1 text-sm" data-builder-guide-links>
          {trail.length ? <button type="button" onClick={backOne} className="underline" data-builder-guide-back>Go back one question</button> : null}
          <button type="button" onClick={stopGuide} className="underline" data-builder-guide-cancel>Never mind, start over</button>
        </p>
      ) : null}
      {more ? null : <p className="mt-2 px-1 text-xs text-muted">Nothing changes on your live site until you look at the result and press Publish.</p>}
    </div>
  );
}
