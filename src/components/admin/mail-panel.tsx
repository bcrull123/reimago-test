import { useCallback, useEffect, useState, type FormEvent } from "react";
import { chicagoShort } from "@/lib/leads";
import { quoted, replySubject, addressOf } from "@/lib/admin-mail";

/**
 * r59 — control panel → Mail (Bob: "a simple email client… for those rare ones"). What arrived at the install's
 * address, what was sent, read one, reply, write a new one. Messages are shown as plain text, never as HTML.
 */
type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: T }>;
type Row = { id: string; from: string; to: string[]; subject: string; at: string; attachments: number; seen: boolean; status?: string };
type Full = Row & { text: string; reply_to: string; message_id: string; files: { name: string; size: number }[] };
type Draft = { to: string; subject: string; text: string; inReplyTo: string };

const input = "mt-1 w-full rounded-md border border-border bg-bg px-3 text-sm text-fg";

export function MailPanel({ call, onSignedOut }: { call: Call; onSignedOut: () => void }) {
  const [box, setBox] = useState<"inbox" | "sent">("inbox");
  const [rows, setRows] = useState<Row[]>([]);
  const [address, setAddress] = useState("");
  const [open, setOpen] = useState<Full | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(
    async (which: "inbox" | "sent") => {
      setLoading(true);
      const res = await call<{ rows?: Row[]; address?: string; error?: string }>(`mail?box=${which}`);
      setLoading(false);
      if (res.status === 401) return onSignedOut();
      if (!res.ok) return setError(res.data.error ?? "Mail could not be loaded.");
      setRows(res.data.rows ?? []);
      setAddress(res.data.address ?? "");
      setError("");
    },
    [call, onSignedOut],
  );

  useEffect(() => {
    void load(box);
  }, [box, load]);

  async function read(row: Row) {
    setDraft(null);
    setNote("");
    const res = await call<{ mail?: Full; error?: string }>(`mail/${row.id}?box=${box}`);
    if (res.status === 401) return onSignedOut();
    if (!res.ok || !res.data.mail) return setError(res.data.error ?? "That message could not be read.");
    setOpen(res.data.mail);
    setRows((all) => all.map((r) => (r.id === row.id ? { ...r, seen: true } : r)));
  }

  function reply(mail: Full) {
    setDraft({ to: addressOf(mail.reply_to) || addressOf(mail.from), subject: replySubject(mail.subject), text: quoted(mail.from, chicagoShort(mail.at), mail.text), inReplyTo: mail.message_id });
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError("");
    const res = await call<{ ok?: boolean; error?: string }>("mail/send", { method: "POST", body: { to: draft.to, subject: draft.subject, text: draft.text, in_reply_to: draft.inReplyTo || undefined } });
    setBusy(false);
    if (res.status === 401) return onSignedOut();
    if (!res.ok) return setError(res.data.error ?? "The message could not be sent.");
    setNote(`Sent to ${draft.to}.`);
    setDraft(null);
    if (box === "sent") void load("sent");
  }

  const unread = rows.filter((r) => !r.seen).length;

  return (
    <div data-mail-panel>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl text-ink">Mail</h1>
          <p className="mt-1 text-sm text-muted">{address ? `Everything sent to ${address.replace(/^[^@]+/, "any name")} arrives here. Replies go out from ${address}.` : "Mail for this install."}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => { setOpen(null); setNote(""); setDraft({ to: "", subject: "", text: "", inReplyTo: "" }); }} className="h-9 rounded-md bg-primary px-3 text-sm font-semibold text-primary-fg" data-mail-new>
            New message
          </button>
          <button type="button" onClick={() => void load(box)} className="h-9 rounded-md border border-border px-3 text-sm text-fg">
            Check mail
          </button>
        </div>
      </div>

      <div className="mt-4 flex gap-2 text-sm" role="tablist">
        {(["inbox", "sent"] as const).map((b) => (
          <button key={b} type="button" role="tab" aria-selected={box === b} onClick={() => { setBox(b); setOpen(null); setDraft(null); }} className={`rounded-full border px-3 py-1 ${box === b ? "border-ink bg-ink text-bg" : "border-border text-fg"}`} data-mail-box={b}>
            {b === "inbox" ? `Inbox${box === "inbox" && unread ? ` (${unread} new)` : ""}` : "Sent"}
          </button>
        ))}
      </div>

      {error ? <p className="mt-3 text-sm text-red-700" role="alert">{error}</p> : null}
      {note ? <p className="mt-3 text-sm text-emerald-800" data-mail-note>{note}</p> : null}

      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <ul className="divide-y divide-border self-start rounded-xl border border-border bg-surface" data-mail-list>
          {loading ? <li className="px-4 py-3 text-sm text-muted">Checking…</li> : null}
          {!loading && !rows.length ? <li className="px-4 py-3 text-sm text-muted">{box === "inbox" ? "No mail yet." : "Nothing sent yet."}</li> : null}
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => void read(row)} className={`block w-full px-4 py-2.5 text-left text-sm ${open?.id === row.id ? "bg-accent/10" : ""}`} data-mail-row={row.id}>
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`min-w-0 truncate ${row.seen ? "text-fg" : "font-semibold text-ink"}`}>{box === "inbox" ? row.from : row.to.join(", ")}</span>
                  <span className="shrink-0 text-xs text-muted">{chicagoShort(row.at)}</span>
                </span>
                <span className={`block truncate ${row.seen ? "text-muted" : "font-semibold text-ink"}`}>
                  {row.subject}
                  {row.attachments ? ` · ${row.attachments} file${row.attachments === 1 ? "" : "s"}` : ""}
                  {row.status ? ` · ${row.status}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="min-w-0">
          {draft ? (
            <form onSubmit={send} className="rounded-xl border border-border bg-surface p-4" data-mail-compose>
              <label className="block text-sm text-fg">
                To
                <input value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className={`${input} h-10`} placeholder="name@example.com" autoComplete="off" data-mail-to />
              </label>
              <label className="mt-3 block text-sm text-fg">
                Subject
                <input value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} className={`${input} h-10`} data-mail-subject />
              </label>
              <label className="mt-3 block text-sm text-fg">
                Message
                <textarea value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} rows={12} className={`${input} py-2 font-mono text-[13px] leading-relaxed`} data-mail-text />
              </label>
              <div className="mt-3 flex gap-2">
                <button type="submit" disabled={busy || !draft.to.trim() || !draft.subject.trim() || !draft.text.trim()} className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-fg disabled:opacity-50" data-mail-send>
                  {busy ? "Sending…" : "Send"}
                </button>
                <button type="button" onClick={() => setDraft(null)} className="h-10 rounded-md border border-border px-4 text-sm text-fg">
                  Cancel
                </button>
              </div>
            </form>
          ) : open ? (
            <article className="rounded-xl border border-border bg-surface p-4" data-mail-open={open.id}>
              <h2 className="text-lg font-semibold text-ink">{open.subject}</h2>
              <p className="mt-1 text-sm text-muted">
                From {open.from} · to {open.to.join(", ")} · {chicagoShort(open.at)}
              </p>
              {open.files.length ? <p className="mt-1 text-xs text-muted">Files (not shown here): {open.files.map((f) => f.name).join(", ")}</p> : null}
              <pre className="mt-3 max-h-[60vh] overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-fg">{open.text || "(no text)"}</pre>
              {box === "inbox" ? (
                <button type="button" onClick={() => reply(open)} className="mt-4 h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-fg" data-mail-reply>
                  Reply
                </button>
              ) : null}
            </article>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted">Pick a message to read it.</p>
          )}
        </div>
      </div>
    </div>
  );
}
