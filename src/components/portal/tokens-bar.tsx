import { useState, type FormEvent } from "react";

/**
 * r85 — the login's token balance, and adding to it (Bob, 5 Dec 2026: "give them a few tokens and have them
 * deposit money like Claude and all AI does it"). Practice money for now: the one test card, whose number never
 * leaves the browser (only its SHA-256 is sent).
 */
export type TokenInfo = { name: string; balance: number; verified: boolean; free: number; deposit: number; practice: boolean; full?: number; design_estimate?: number; autofill?: { on: boolean; below: number; add: number }; recent?: { kind: string; millis: number; note: string; at: string }[] };

const money = (millis: number) => {
  const cents = Math.round(millis / 10);
  return `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;
};
async function sha256Hex(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The fuel gauge (Bob: "something like a fuel gauge in a car with a pump with Bob standing by it that says fill
 * up"). A half dial from E to F; the needle shows the balance against what the tank held after the last fill-up.
 */
function Gauge({ level, low }: { level: number; low: boolean }) {
  const angle = Math.PI * (1 - Math.max(0, Math.min(1, level))); // E at the left (180°), F at the right (0°)
  const cx = 60, cy = 58, r = 44;
  const at = (a: number, len: number) => `${(cx + Math.cos(a) * len).toFixed(1)} ${(cy - Math.sin(a) * len).toFixed(1)}`;
  return (
    <svg viewBox="0 0 120 70" className="h-[3.3rem] w-[5.6rem] shrink-0" role="img" aria-label={`Tank ${Math.round(level * 100)} percent full`} data-tokens-gauge={Math.round(level * 100)}>
      <path d={`M ${at(Math.PI, r)} A ${r} ${r} 0 0 1 ${at(0, r)}`} fill="none" stroke="#141414" strokeWidth="9" strokeLinecap="round" />
      <path d={`M ${at(Math.PI, r)} A ${r} ${r} 0 0 1 ${at(Math.PI * 0.82, r)}`} fill="none" stroke="#d92d20" strokeWidth="9" strokeLinecap="round" />
      {[0.25, 0.5, 0.75].map((t) => <line key={t} x1={at(Math.PI * (1 - t), r - 7).split(" ")[0]} y1={at(Math.PI * (1 - t), r - 7).split(" ")[1]} x2={at(Math.PI * (1 - t), r + 4).split(" ")[0]} y2={at(Math.PI * (1 - t), r + 4).split(" ")[1]} stroke="#fff" strokeWidth="2" />)}
      <text x="13" y="68" fontSize="11" fontWeight="800" fill={low ? "#d92d20" : "#141414"}>E</text>
      <text x="101" y="68" fontSize="11" fontWeight="800" fill="#141414">F</text>
      <line x1={cx} y1={cy} x2={at(angle, r - 10).split(" ")[0]} y2={at(angle, r - 10).split(" ")[1]} stroke={low ? "#d92d20" : "#141414"} strokeWidth="3.5" strokeLinecap="round" style={{ transition: "all .6s ease" }} />
      <circle cx={cx} cy={cy} r="5.5" fill="#141414" />
    </svg>
  );
}

/** A petrol pump, with the house's own badge beside it. */
function Pump({ logoUrl }: { logoUrl?: string }) {
  return (
    <span className="flex items-end gap-1" aria-hidden>
      {logoUrl ? <img src={logoUrl} alt="" className="h-11 w-auto" /> : null}
      <svg viewBox="0 0 40 48" className="h-11 w-9">
        <rect x="6" y="6" width="20" height="38" rx="3" fill="#141414" />
        <rect x="9" y="10" width="14" height="10" rx="1.5" fill="#ffc400" />
        <rect x="3" y="43" width="26" height="4" rx="1.5" fill="#141414" />
        <path d="M26 16h4a3 3 0 0 1 3 3v15a2.5 2.5 0 0 0 5 0V18l-4-5" fill="none" stroke="#141414" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

export function TokensBar({ tokens, onChanged, startOpen, logoUrl }: { tokens: TokenInfo; onChanged: () => void; startOpen?: boolean; logoUrl?: string }) {
  const [open, setOpen] = useState(Boolean(startOpen));
  const [amount, setAmount] = useState(String(tokens.deposit || 20));
  const [card, setCard] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [showRecent, setShowRecent] = useState(false);
  const full = Math.max(tokens.full ?? 0, 1);
  const level = tokens.balance > 0 ? Math.min(1, tokens.balance / full) : 0;
  const low = tokens.balance <= 0 || level < 0.15;
  const [auto, setAuto] = useState(tokens.autofill ?? { on: false, below: 5, add: tokens.deposit || 20 });
  async function saveAuto(next: { on: boolean; below: number; add: number }) {
    setAuto(next);
    await fetch("/portal/api/tokens/autofill", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-rmg-portal": "1" }, body: JSON.stringify(next) }).catch(() => undefined);
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setDone("");
    try {
      const res = await fetch("/portal/api/tokens/deposit", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-rmg-portal": "1" }, body: JSON.stringify({ amount: Number(amount), card_digest: await sha256Hex(card.replace(/\D+/g, "")) }) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setCard("");
        setOpen(false);
        setDone(`$${Number(amount).toFixed(2)} added.`);
        onChanged();
      } else setError(data.error ?? "That did not go through. Try again.");
    } catch {
      setError("We could not reach the server. Try again.");
    }
    setBusy(false);
  }

  const status = !tokens.verified ? `Confirm your email to get $${tokens.free} free.` : tokens.balance <= 0 ? "Empty. Fill up to keep building." : low ? "Running low." : auto.on ? `Fills up by $${auto.add} when under $${auto.below}.` : "Each change uses a little.";
  // r94 (Bob: "put the gas meter above Your sites. Then a button that says Fill Up. That will do a pop up form and
  // all the other things like auto top off can be there"): a small meter in the menu, everything else in a popup.
  return (
    <div className={`mb-3 rounded-xl border px-3 py-3 ${low ? "border-2 border-ink bg-surface" : "border-border bg-surface"}`} data-tokens-bar>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{tokens.name}</p>
      <div className="mt-1 flex items-center gap-2">
        <Gauge level={level} low={low} />
        <span className="min-w-0">
          <span className="block text-xl font-bold leading-tight text-ink" data-tokens-balance>{money(tokens.balance)}</span>
        </span>
      </div>
      <p className="mt-1 text-xs text-muted" data-tokens-status>{status}{done ? <span className="text-emerald-800"> {done}</span> : null}</p>
      <button type="button" className="mt-2 h-10 w-full rounded-full bg-[#141414] text-sm font-bold" style={{ color: "#fff" }} onClick={() => { setOpen(true); setError(""); }} data-tokens-add>Fill Up</button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Fill up" data-tokens-popup onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="w-full max-w-lg rounded-2xl border-2 border-ink bg-surface p-5 text-fg shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <Pump logoUrl={logoUrl} />
                <div>
                  <h2 className="text-xl font-bold text-ink">Fill up</h2>
                  <p className="text-sm text-muted">{tokens.name}: <strong className="text-ink">{money(tokens.balance)}</strong> in the tank. {status}</p>
                </div>
              </div>
              <button type="button" className="text-sm underline" onClick={() => setOpen(false)} data-tokens-close>Close</button>
            </div>
        <form onSubmit={(e) => void add(e)} className="mt-4" data-tokens-form>
          {tokens.practice ? <p className="mb-3 rounded-md bg-amber-100 px-3 py-2 text-sm text-black">Practice mode: no money is taken. Use the test card.</p> : null}
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-sm font-medium text-ink">
              Amount
              <span className="mt-1 flex gap-2">
                {[tokens.deposit || 20, 50, 100].map((n) => (
                  <button key={n} type="button" onClick={() => setAmount(String(n))} className={`h-10 rounded-md border-2 px-3 text-sm font-semibold ${Number(amount) === n ? "border-ink bg-ink text-bg" : "border-border"}`} data-tokens-amount={n}>${n}</button>
                ))}
              </span>
            </label>
            <label className="block flex-1 text-sm font-medium text-ink" style={{ minWidth: "14rem" }}>
              Card number
              <input value={card} onChange={(e) => setCard(e.target.value.replace(/\D+/g, "").slice(0, 16).replace(/(.{4})(?=.)/g, "$1 "))} inputMode="numeric" autoComplete="off" placeholder="1234 5678 4321 8765" required className="mt-1 h-10 w-full rounded-md border border-border bg-bg px-3 text-sm" data-tokens-card />
            </label>
            <button type="submit" disabled={busy || card.replace(/\D+/g, "").length < 12} className="h-10 rounded-md bg-ink px-5 text-sm font-semibold text-bg disabled:opacity-40" data-tokens-pay>{busy ? "Filling…" : `Fill up $${Number(amount) || 0}`}</button>
          </div>
          {error ? <p className="mt-2 text-sm text-red-700" role="alert" data-tokens-error>{error}</p> : null}
          <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-fg" data-tokens-autofill>
            <input type="checkbox" checked={auto.on} onChange={(e) => void saveAuto({ ...auto, on: e.target.checked })} className="size-4" data-tokens-auto />
            Fill up automatically: add
            <select value={auto.add} onChange={(e) => void saveAuto({ ...auto, add: Number(e.target.value) })} className="h-8 rounded-md border border-border bg-bg px-1 text-sm">{[...new Set([tokens.deposit || 20, 20, 50, 100])].map((n) => <option key={n} value={n}>${n}</option>)}</select>
            when it drops below
            <select value={auto.below} onChange={(e) => void saveAuto({ ...auto, below: Number(e.target.value) })} className="h-8 rounded-md border border-border bg-bg px-1 text-sm">{[2, 5, 10, 20].map((n) => <option key={n} value={n}>${n}</option>)}</select>
            {tokens.practice ? <span className="text-xs text-muted">(practice money for now)</span> : null}
          </label>
        </form>
            {tokens.recent?.length ? (
              <div className="mt-4 border-t border-border pt-3">
                <button type="button" className="text-sm underline" onClick={() => setShowRecent((v) => !v)} data-tokens-history>{showRecent ? "Hide activity" : "Activity"}</button>
                {showRecent ? (
                  <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-sm" data-tokens-recent>
                    {tokens.recent.map((r, i) => (
                      <li key={i} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 truncate text-fg">{r.kind === "welcome" ? "Free to start" : r.kind === "deposit" ? r.note || "Deposit" : r.note || "Site change"}</span>
                        <span className={`shrink-0 font-medium ${r.millis < 0 ? "text-fg" : "text-emerald-800"}`}>{r.millis > 0 ? "+" : ""}{money(r.millis)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
