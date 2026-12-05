import { useState, type FormEvent } from "react";
import { SiteShell } from "@/components/site-shell";
import { useBrand } from "@/components/brand-context";

/**
 * r74 — /business: "Be your own Bob. Get a business like this." (Bob, 5 Dec 2026: "build a simple page for
 * now"). What the offer is in plain words, and a short form. The form arrives as an email at the install's own
 * address. No prices and no promises about money: those are Bob's to set.
 */
const field = "mt-1 h-11 w-full rounded-md border border-border bg-white px-3 text-base text-black";
const label = "block text-sm font-medium text-ink";

const POINTS: { title: string; text: string }[] = [
  { title: "Your name on the door", text: "Your own web address, your name, your color. Your customers see you, not us." },
  { title: "The work is done for you", text: "A customer types in their website and gets two new designs back in about three minutes. You do not design anything or write any code." },
  { title: "You sell. We run it.", text: "Sites, domains and hosting all run on our servers. You set your own prices and keep your own customers." },
];

export function BusinessPage() {
  const brand = useBrand();
  const lines = (brand.copy?.pitch ?? "").split("|").map((t) => t.trim()).filter(Boolean);
  const [form, setForm] = useState({ name: "", email: "", business: "", note: "", _gotcha: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/portal/api/shop/interest", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-rmg-portal": "1", "x-rmg-order": "1" }, body: JSON.stringify(form) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) setSent(true);
      else setError(data.error ?? "That did not go through. Try again in a moment.");
    } catch {
      setError("We could not reach the server. Try again in a moment.");
    }
    setBusy(false);
  }

  return (
    <SiteShell>
      <div className="mx-auto max-w-4xl px-5 py-12 sm:px-8 sm:py-16" data-business-page>
        <h1 className="text-4xl font-extrabold leading-tight tracking-tight text-ink sm:text-6xl">{lines[0] || "Get a business like this."}</h1>
        <p className="mt-4 text-xl font-semibold text-ink sm:text-2xl">{lines[1] || "The same site, under your own name."}</p>
        <p className="mt-5 max-w-2xl text-base leading-relaxed text-fg sm:text-lg">
          {brand.name} is a web design and hosting business that runs itself. You can have the same one under your own name, with your own customers.
        </p>

        <div className="mt-10 grid gap-4 sm:grid-cols-3">
          {POINTS.map((p, i) => (
            <div key={p.title} className="rounded-2xl border border-border bg-surface p-5" data-business-point>
              <p className="text-sm font-bold text-muted">{String(i + 1).padStart(2, "0")}</p>
              <h2 className="mt-1 text-lg font-bold text-ink">{p.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-fg">{p.text}</p>
            </div>
          ))}
        </div>

        <div className="mt-10 rounded-2xl border border-border bg-surface p-6 sm:p-8" data-business-form>
          {sent ? (
            <div aria-live="polite" data-business-sent>
              <h2 className="text-2xl font-bold text-ink">Got it. Thanks.</h2>
              <p className="mt-2 text-base text-fg">A person reads these. You will get an email back at the address you gave us.</p>
            </div>
          ) : (
            <>
              <h2 className="text-2xl font-bold text-ink">Tell us what to call it.</h2>
              <p className="mt-2 text-base text-fg">It takes about five minutes of your time. We set the first ones up with you by hand, so you hear back from a person.</p>
              <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">
                <label className={label}>Your name<input className={field} required value={form.name} onChange={set("name")} autoComplete="name" /></label>
                <label className={label}>Email<input className={field} required type="email" value={form.email} onChange={set("email")} autoComplete="email" /></label>
                <label className={`${label} sm:col-span-2`}>The name you want for your business (optional)<input className={field} value={form.business} onChange={set("business")} /></label>
                <label className={`${label} sm:col-span-2`}>Anything we should know (optional)<textarea className={`${field} h-24 py-2`} value={form.note} onChange={set("note")} /></label>
                <input type="text" name="_gotcha" tabIndex={-1} autoComplete="off" value={form._gotcha} onChange={set("_gotcha")} aria-hidden="true" className="pointer-events-none absolute -left-[9999px] h-px w-px opacity-0" />
                {error ? <p className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800 sm:col-span-2" role="alert">{error}</p> : null}
                <button type="submit" disabled={busy} className="h-12 rounded-md bg-ink px-6 text-base font-bold text-bg disabled:opacity-60 sm:col-span-2" data-business-send>
                  {busy ? "Sending…" : "I want one"}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </SiteShell>
  );
}
