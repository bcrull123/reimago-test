import { useEffect, useRef, useState, type FormEvent } from "react";

/**
 * r75 — the "Enter code" popup (Bob, 5 Dec 2026: "Leave them on the site and have them enter a code like most
 * other sites. Have a popup that says enter code. Make it 6 characters of numbers.").
 *
 * Two uses: confirming an email ("verify": the person is signed in), and a forgotten password ("reset": the
 * code plus a new password). It can always be closed.
 */
const post = (path: string, body: unknown) =>
  fetch(`/portal/api/${path}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-rmg-portal": "1" }, body: JSON.stringify(body) });

export function CodePopup({ mode, email, onDone, onClose }: { mode: "verify" | "reset" | "signin"; email: string; onDone: (info: { added?: number }) => void; onClose: () => void }) {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    box.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy || code.length !== 6) return;
    if (mode === "reset") {
      if (password.length < 10) return setError("Choose a password of at least 10 characters.");
      if (password !== confirm) return setError("The two passwords do not match.");
    }
    setBusy(true);
    setError("");
    try {
      const res = mode === "verify" ? await post("code/verify", { code }) : mode === "signin" ? await post("start/verify", { email, code }) : await post("reset", { email, code, password, confirm });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; added?: number };
      if (res.ok && data.ok) return onDone({ added: data.added });
      setError(data.error ?? "That did not work. Try again.");
      if (mode !== "reset") setCode("");
    } catch {
      setError("We could not reach the server. Try again.");
    }
    setBusy(false);
  }

  async function again() {
    setNote("");
    setError("");
    const res = mode === "verify" ? await post("code/send", {}) : mode === "signin" ? await post("start", { email }) : await post("forgot", { email });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.ok) setNote("A new code is on its way. Use the newest email.");
    else setError(data.error ?? "We could not send another code just now.");
  }

  const field = "mt-1 h-11 w-full rounded-md border border-black/25 bg-white px-3 text-base text-black";
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true" aria-labelledby="code-popup-title" data-code-popup={mode} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form onSubmit={submit} className="relative w-full max-w-sm rounded-2xl bg-white p-6 text-black shadow-2xl">
        <button type="button" aria-label="Close" onClick={onClose} className="absolute right-3 top-3 inline-flex size-9 items-center justify-center rounded-full text-xl hover:bg-black/10" data-code-close>×</button>
        <h2 id="code-popup-title" className="text-2xl font-bold">Enter code</h2>
        <p className="mt-2 text-sm text-black/70">
          We emailed a 6-digit code to <strong className="break-all text-black">{email}</strong>. {mode === "reset" ? "Type it here and choose a new password." : mode === "signin" ? "Type it here to open your control panel." : "Type it here to confirm the address is yours."}
        </p>
        <input
          ref={box}
          value={code}
          onChange={(e) => {
            const next = e.target.value.replace(/\D+/g, "").slice(0, 6);
            setCode(next);
            setError("");
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text").replace(/\D+/g, "").slice(0, 6);
            if (pasted) {
              e.preventDefault();
              setCode(pasted);
            }
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          placeholder="000000"
          aria-label="6-digit code"
          className="mt-4 h-14 w-full rounded-lg border-2 border-black/30 bg-white text-center font-mono text-3xl tracking-[0.4em] text-black placeholder:text-black/20 focus:border-black focus:outline-none"
          data-code-input
        />
        {mode === "reset" ? (
          <div className="mt-4 space-y-3">
            <label className="block text-sm font-medium">New password (10 or more characters)<input type="password" className={field} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" data-code-password /></label>
            <label className="block text-sm font-medium">Type it again<input type="password" className={field} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" data-code-confirm /></label>
            {confirm ? <p className={`text-sm font-medium ${password === confirm ? "text-emerald-700" : "text-red-700"}`}>{password === confirm ? "✓ The passwords match." : "✗ The passwords do not match yet."}</p> : null}
          </div>
        ) : null}
        {error ? <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800" role="alert" data-code-error>{error}</p> : null}
        {note ? <p className="mt-3 text-sm text-emerald-700" role="status">{note}</p> : null}
        <button type="submit" disabled={busy || code.length !== 6} className="mt-5 h-12 w-full rounded-md bg-[#141414] text-base font-bold text-white disabled:opacity-40" data-code-submit>
          {busy ? "Checking…" : mode === "reset" ? "Save my new password" : "Confirm"}
        </button>
        <div className="mt-4 flex items-center justify-between text-sm">
          <button type="button" onClick={() => void again()} className="underline" data-code-again>Send a new code</button>
          <button type="button" onClick={onClose} className="underline" data-code-later>{mode === "reset" ? "Cancel" : "Not now"}</button>
        </div>
        <p className="mt-3 text-xs text-black/55">The code works for 15 minutes. Check your spam folder if you do not see it.</p>
      </form>
    </div>
  );
}
