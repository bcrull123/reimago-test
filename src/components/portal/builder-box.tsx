import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { GUIDES, composeRequest, nextQuestion, type Answers, type Guide } from "@/lib/portal/guides";

/**
 * r74 — the site builder's message box (Bob, 5 Dec 2026: "Put in a box like this and get some feedback like you
 * give me that you are working. Add drag files and a + that lets them upload files.").
 *
 * One box: type what you want, drop files on it or press +, send. While the change is being made the box shows
 * each step as it happens, the newest with a moving dot.
 */
const OK_TYPES = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;
const MAX_FILES = 8;
const MAX_BYTES = 10_000_000;

export function BuilderBox({ working, steps, onSend, disabled, siteName, more }: { working: boolean; steps: string[]; onSend: (text: string, files: File[]) => Promise<boolean>; disabled?: boolean; siteName: string; /** r76: shown under a change that is waiting to be published. */ more?: boolean }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const [note, setNote] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  /** r77: a quick start in progress: which one, the answers so far, and what is being typed for the current question. */
  const [guide, setGuide] = useState<Guide | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [typed, setTyped] = useState("");
  const question = guide ? nextQuestion(guide, answers) : undefined;

  function startGuide(g: Guide) {
    setGuide(g);
    setAnswers({});
    setTyped("");
    setNote("");
  }
  function answer(id: string, value: string) {
    if (!guide) return;
    const next = { ...answers, [id]: value };
    setTyped("");
    if (nextQuestion(guide, next)) return setAnswers(next);
    // Finished: the request is written into the message box, to read, change and send.
    const request = composeRequest(guide.id, next);
    setGuide(null);
    setAnswers({});
    if (!request) return setNote("Nothing to change there. Pick another, or type what you would like.");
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
    if (working || disabled || !text.trim()) return;
    const ok = await onSend(text.trim(), files);
    if (ok) {
      setText("");
      setFiles([]);
      setNote("");
    }
  }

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
      {!working ? (
        <div className="mb-3" data-builder-guides>
          {guide && question ? (
            <div className="rounded-2xl border-2 border-[#141414] bg-white p-4 text-black" data-builder-question={question.id}>
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-black/55">{guide.label}</p>
                <button type="button" onClick={() => setGuide(null)} className="text-sm underline" data-builder-guide-cancel>Cancel</button>
              </div>
              <p className="mt-1 text-base font-semibold" aria-live="polite">{question.ask}</p>
              {question.wantsFile ? <p className="mt-1 text-sm text-black/65">{files.length ? `${files.length} file${files.length === 1 ? "" : "s"} added: ${files.map((f) => f.name).join(", ")}` : "No file added yet."}</p> : null}
              {question.kind === "text" ? (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    autoFocus
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (typed.trim() || question.optional)) {
                        e.preventDefault();
                        answer(question.id, typed.trim());
                      }
                    }}
                    maxLength={400}
                    placeholder={question.placeholder}
                    className="h-11 w-full rounded-md border border-black/25 bg-white px-3 text-base"
                    data-builder-answer
                  />
                  <button type="button" disabled={!typed.trim() && !question.optional} onClick={() => answer(question.id, typed.trim())} className="h-11 shrink-0 rounded-full bg-[#141414] px-5 text-sm font-semibold text-white disabled:opacity-40" data-builder-next>
                    {question.optional && !typed.trim() ? "Skip" : "Next"}
                  </button>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {(question.kind === "yesno" ? ["Yes", "No"] : question.options ?? []).map((o) => (
                    <button
                      key={o}
                      type="button"
                      disabled={Boolean(question.wantsFile) && files.length === 0}
                      onClick={() => answer(question.id, o)}
                      className="rounded-full border-2 border-[#141414] px-4 py-2 text-sm font-semibold hover:bg-[#141414] hover:text-white disabled:opacity-40"
                      data-builder-option={o}
                    >
                      {o}
                    </button>
                  ))}
                  {question.wantsFile ? <button type="button" onClick={() => picker.current?.click()} className="rounded-full bg-[#141414] px-4 py-2 text-sm font-semibold text-white">+ Add the file</button> : null}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2" data-builder-chips>
              {GUIDES.map((g) => (
                <button key={g.id} type="button" disabled={disabled} onClick={() => startGuide(g)} className="rounded-full bg-[#141414] px-3.5 py-1.5 text-sm font-medium text-white hover:bg-black disabled:opacity-40" data-builder-chip={g.id}>
                  {g.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
      <form
        onSubmit={send}
        onDragOver={(e) => {
          e.preventDefault();
          if (!working) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`rounded-2xl border-2 bg-white p-3 text-black shadow-sm transition-colors ${over ? "border-dashed border-ink bg-amber-50" : "border-border"}`}
        data-builder-box
        data-builder-over={over ? "1" : undefined}
      >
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
          rows={3}
          disabled={working || disabled}
          placeholder={over ? "Drop your files here" : more ? "Anything else? Keep going: every change adds to the one above. Publish when you are happy." : `What would you like to change on ${siteName}? For example: "Add a Menu page", "Put this photo at the top", "Our Saturday hours are now 11 to 9".`}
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
          <button type="submit" disabled={working || disabled || !text.trim()} className="h-10 rounded-full bg-[#141414] px-5 text-sm font-semibold text-white disabled:opacity-40" data-builder-send>
            {working ? "Working…" : "Make this change"}
          </button>
        </div>
        {note ? <p className="px-2 pt-2 text-xs text-red-700" role="status">{note}</p> : null}
      </form>
      {more ? null : <p className="mt-2 px-1 text-xs text-muted">Nothing changes on your live site until you look at the result and press Publish.</p>}
    </div>
  );
}
