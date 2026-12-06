/**
 * Round 94 — four small pieces of the control panel (Bob, 5 Dec 2026: "Work on all 4 of those while I test"):
 * one "Add a site" with four choices, a Desktop / Phone switch on the previews, "Remove from my list" on a site,
 * and the step after the free design: start hosting and put the deposit in the tank.
 */
import { useState, type FormEvent, type ReactNode } from "react";

async function sha256Hex(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const post = (path: string, body: unknown) =>
  fetch(`/portal/api/${path}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-rmg-portal": "1" }, body: JSON.stringify(body) });
const usd = (n: number) => `$${(Number.isFinite(n) ? n : 0).toFixed(Number.isInteger(n) ? 0 : 2)}`;

/* ───────── Add a site ───────── */

/**
 * Bob: "an add site under the sites and say new site, existing site or download my site to work on… would have to
 * have FTP to do the last one." A fourth choice, the name and hosting alone, keeps "build later" in the same place.
 */
export function AddSite({ open, onOpen, download, onDownload }: { open: boolean; onOpen: (open: boolean) => void; download: ReactNode; onDownload: () => void }) {
  const [picked, setPicked] = useState<"" | "download">("");
  const item = "flex min-h-[4.5rem] flex-col items-start justify-center rounded-xl border-2 border-ink bg-surface px-4 py-3 text-left text-sm font-semibold text-ink hover:bg-ink hover:text-bg";
  const sub = "mt-0.5 text-xs font-normal opacity-80";
  return (
    <div className="mt-8" data-portal-add-site={open ? "open" : "closed"}>
      {!open ? (
        <button type="button" onClick={() => onOpen(true)} className="h-11 rounded-md bg-ink px-5 text-sm font-semibold text-bg" data-portal-add-open>+ Add a site</button>
      ) : (
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-ink">Add a site</h2>
            <button type="button" className="text-sm underline" onClick={() => { onOpen(false); setPicked(""); }} data-portal-add-close>Close</button>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <a className={item} href="/?mode=newsite#start" data-portal-add-new>
              New site
              <span className={sub}>Tell us about it and we build it. The first design is free.</span>
            </a>
            <a className={item} href="/?mode=reimagine#start" data-portal-add-existing>
              Existing site, new design
              <span className={sub}>We read the site you have and redesign it. Free to see.</span>
            </a>
            <button type="button" className={`${item} ${picked === "download" ? "bg-ink text-bg" : ""}`} onClick={() => { setPicked("download"); onDownload(); }} data-portal-add-download>
              Download my site to work on
              <span className={sub}>Your site stays where it is hosted. You need its SFTP login.</span>
            </button>
            <a className={item} href="/order" data-portal-add-domain>
              Domain and hosting only
              <span className={sub}>Get the name now. Build later.</span>
            </a>
          </div>
          {picked === "download" ? <div className="mt-4" data-portal-add-download-form>{download}</div> : null}
        </div>
      )}
    </div>
  );
}

/* ───────── Desktop / Phone ───────── */

export type Device = "desktop" | "phone";

export function DeviceSwitch({ device, onChange }: { device: Device; onChange: (d: Device) => void }) {
  const tab = (d: Device, label: string) => (
    <button
      type="button"
      onClick={() => onChange(d)}
      aria-pressed={device === d}
      className={`h-8 px-3 text-sm font-semibold ${device === d ? "bg-ink text-bg" : "bg-surface text-ink"}`}
      data-portal-device={d}
    >
      {label}
    </button>
  );
  return (
    <span className="inline-flex overflow-hidden rounded-md border-2 border-ink" role="group" aria-label="Preview size" data-portal-device-switch={device}>
      {tab("desktop", "Desktop")}
      {tab("phone", "Phone")}
    </span>
  );
}

/** The frame around a preview: full width for Desktop, a phone's width for Phone. */
export function DeviceFrame({ device, children }: { device: Device; children: ReactNode }) {
  return (
    <div className={device === "phone" ? "mx-auto mt-4 w-[390px] max-w-full overflow-hidden rounded-[1.75rem] border-[6px] border-[#141414] bg-white" : "mt-4 overflow-hidden rounded-lg border border-border bg-white"} data-portal-device-frame={device}>
      {children}
    </div>
  );
}

/* ───────── Remove from my list ───────── */

export function RemoveSite({ siteId, domain, warning, onRemoved, onError }: { siteId: string; domain: string; warning: string; onRemoved: (domain: string) => void; onError: (message: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    try {
      const res = await post(`sites/${siteId}/remove`, {});
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) onRemoved(domain);
      else onError(data.error ?? "That site could not be removed.");
    } catch {
      onError("We could not reach the server. Try again.");
    }
    setBusy(false);
    setAsking(false);
  }
  if (!asking) return <button type="button" className="text-xs underline opacity-70 hover:opacity-100" onClick={() => setAsking(true)} data-portal-remove={siteId}>Remove from my list</button>;
  return (
    <div className="mt-2 w-full rounded-md border-2 border-ink bg-white px-3 py-2 text-sm text-black" data-portal-remove-confirm>
      <p>{warning}</p>
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button type="button" disabled={busy} className="font-semibold underline" onClick={() => void remove()} data-portal-remove-yes>{busy ? "Removing…" : "Yes, remove it"}</button>
        <button type="button" disabled={busy} className="underline" onClick={() => setAsking(false)} data-portal-remove-no>Keep it</button>
      </p>
    </div>
  );
}

/** The same words the server uses (hosting-plan.ts `removeWarning`), chosen from what the list knows about a site. */
export function removeText(site: { host: string; live_domain: string; made_site_id: string; copy_of?: string }, free: boolean): string {
  const name = site.live_domain || "This site";
  if (site.copy_of) return `${name} is a working copy of ${site.copy_of}. Removing it throws the copy away. ${site.copy_of} itself is not touched.`;
  if (site.host !== "this-server") return `${name} comes off your list here. Nothing on its own server is touched: the site stays exactly as it is. The server login you saved here is erased.`;
  if (free) return `${name} goes offline and comes off your list. We keep a copy of its files in case you change your mind.`;
  return `${name} goes offline and comes off your list. The name itself stays registered to you. We keep a copy of the site's files in case you change your mind.`;
}

/* ───────── Keep this site: hosting and the deposit ───────── */

export type PlanOffer = { hosting: number; deposit: number; total: number };

/**
 * Bob: "the first design is still free but we will ask them to put in a hosting charge and deposit of say $20 for
 * Bob Builder Tokens"; then "$99 hosting… includes $20 of gas for website development", so the gas is inside the price. Shown on a built site that sits on a free address. Practice money: the test card only,
 * and its number never leaves the browser (its SHA-256 does).
 */
export function KeepSite({ siteId, domain, nameOnly, offer, tokenName, practice, verified, onDone }: { siteId: string; domain: string; nameOnly?: boolean; offer: PlanOffer; tokenName: string; practice: boolean; verified: boolean; onDone: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function pay(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await post(`sites/${siteId}/keep`, { card_digest: await sha256Hex(card.replace(/\D+/g, "")) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; label?: string };
      if (res.ok && data.ok) {
        setCard("");
        setOpen(false);
        onDone(`${domain}: ${data.label ?? "hosting started"}.${offer.deposit > 0 ? ` ${usd(offer.deposit)} of gas added.` : ""}`);
      } else setError(data.error ?? "That did not go through. Try again.");
    } catch {
      setError("We could not reach the server. Try again.");
    }
    setBusy(false);
  }
  return (
    <div className="mt-3 rounded-xl border-2 border-ink bg-white px-4 py-3 text-black" data-portal-keep={siteId}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-sm">
          <strong className="block text-base">{nameOnly ? "This name has no hosting yet." : "Your first design was free. Keep it."}</strong>
          Hosting is {usd(offer.hosting)} a year{offer.deposit > 0 ? ` and includes ${usd(offer.deposit)} of gas (${tokenName}) for website development` : ""}.
        </p>
        <button type="button" className="h-11 shrink-0 rounded-full bg-[#141414] px-5 text-sm font-bold" style={{ color: "#fff" }} onClick={() => { setOpen((v) => !v); setError(""); }} data-portal-keep-open>
          {nameOnly ? "Add hosting" : "Keep this site"}: {usd(offer.total)}
        </button>
      </div>
      {open ? (
        <form onSubmit={(e) => void pay(e)} className="mt-3 border-t border-black/15 pt-3" data-portal-keep-form>
          {practice ? <p className="mb-3 rounded-md bg-amber-100 px-3 py-2 text-sm">Practice mode: no money is taken. Use the test card.</p> : null}
          {!verified ? <p className="mb-3 text-sm">Confirm your email first (the banner on Your sites), then come back here.</p> : null}
          <table className="text-sm">
            <tbody>
              <tr><td className="pr-6">Hosting, one year{offer.deposit > 0 ? <span className="block text-xs text-black/70">Includes {usd(offer.deposit)} of gas for website development</span> : null}</td><td className="text-right align-top font-semibold">{usd(offer.hosting)}</td></tr>
              <tr className="border-t border-black/20"><td className="pr-6 pt-1 font-semibold">Today</td><td className="pt-1 text-right font-bold" data-portal-keep-total>{usd(offer.total)}</td></tr>
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="block text-sm font-medium">
              Card number
              <input value={card} onChange={(e) => setCard(e.target.value.replace(/\D+/g, "").slice(0, 16).replace(/(.{4})(?=.)/g, "$1 "))} inputMode="numeric" autoComplete="off" placeholder="1234 5678 4321 8765" required className="mt-1 block h-10 w-56 rounded-md border border-black/30 bg-white px-3 text-sm" data-portal-keep-card />
            </label>
            <button type="submit" disabled={busy || !verified || card.replace(/\D+/g, "").length < 12} className="h-10 rounded-md bg-[#141414] px-5 text-sm font-semibold disabled:opacity-40" style={{ color: "#fff" }} data-portal-keep-pay>{busy ? "Working…" : `Pay ${usd(offer.total)}`}</button>
          </div>
          {error ? <p className="mt-2 text-sm text-red-700" role="alert" data-portal-keep-error>{error}</p> : null}
        </form>
      ) : null}
    </div>
  );
}
