import { useEffect, useState } from "react";

/**
 * r84 — the working copy of a site hosted elsewhere (Bob, 5 Dec 2026: "bring that site into a temp directory
 * that they can apply the new design to, and then modify from there").
 *
 * On the outside site: pick one of your designs and make a working copy. On the working copy: see it on its
 * temporary address, change it with the builder below, then put it live on the real site (the old site is backed
 * up on the customer's own server first) or put the old site back.
 */
export type CopyInfo = {
  role: "working" | "target";
  status: "copying" | "ready" | "pushing" | "live" | "failed";
  note: string;
  headline: string;
  target_domain: string;
  working_domain: string;
  working_site_id: string;
  target_site_id?: string;
  kept: string[];
  files: number;
  backup_folder: string;
};
type Design = { look_id: string; label: string };
type Call = <T>(route: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; data: T }>;

export function CopyPanel({ call, siteId, domain, copy: first, designs, onOpen, onChanged, gas, waiting }: { call: Call; siteId: string; domain: string; copy: CopyInfo | null; designs: Design[]; onOpen: (siteId: string) => void; onChanged: () => void; /** r89: what a design run costs, and whether the tank has anything in it. */ gas?: { estimate: number; empty: boolean }; /** r92: changes made in the builder and not published yet (Reimagine reads the published site). */ waiting?: number }) {
  const [copy, setCopy] = useState<CopyInfo | null>(first);
  const [look, setLook] = useState(designs[0]?.look_id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"" | "golive" | "putback">("");
  // r87 (Bob: "The which design is what is confusing. How is rocketsalsa.com showing up in the builder if we
  // can't edit it"): the box looked like a step he had to take before editing. It is an extra, so it starts as
  // one quiet line under the site and opens only when asked for.
  const [wanted, setWanted] = useState(false);
  // r89 (Bob: "It should be called Reimagine RocketSalsa in a button. It should say this costs about … in gas."
  // "See other designs should work inside the portal and use gas"): the design builder opens right here.
  const [building, setBuilding] = useState(false);
  const [builderNote, setBuilderNote] = useState("");
  useEffect(() => {
    if (!building) return;
    const hear = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const type = (event.data as { type?: string } | null)?.type;
      if (type === "rmg-design-chosen") {
        setBuilding(false);
        setWanted(true);
        setBuilderNote(`Your new design for ${domain} is saved. Press Edit this design to work on it. ${domain} has not been changed.`);
        onChanged();
      }
      if (type === "rmg-builder-error") {
        setBuilding(false);
        setBuilderNote(`Reimagine stopped: ${String((event.data as { text?: string }).text ?? "something went wrong")} ${domain} was not changed.`);
        onChanged();
      }
      if (type === "rmg-out-of-gas") {
        setBuilding(false);
        setBuilderNote("Your tank is empty. Fill up above, then press Reimagine again.");
        onChanged();
      }
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [building, domain]);
  const dollars = (millis: number) => `$${(Math.round(millis / 10) / 100).toFixed(2)}`;
  useEffect(() => setCopy(first), [first]);
  const moving = copy?.status === "copying" || copy?.status === "pushing";

  // While a long job runs, ask every three seconds how far it is.
  useEffect(() => {
    if (!moving) return;
    const timer = window.setInterval(async () => {
      const now = await call<{ copy?: CopyInfo | null }>(`me?site=${encodeURIComponent(siteId)}`);
      const next = now.ok ? now.data.copy ?? null : null;
      if (!next) return;
      setCopy(next);
      if (next.status !== "copying" && next.status !== "pushing") onChanged();
    }, 3000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moving, siteId]);

  async function start(route: "copy" | "golive" | "putback") {
    setBusy(true);
    setError("");
    setConfirm("");
    const res = await call<{ error?: string }>(`sites/${siteId}/${route}`, { method: "POST", body: route === "copy" ? { look } : {} });
    setBusy(false);
    if (!res.ok) return setError(res.data.error ?? "That did not start. Please try again.");
    setCopy((c) => ({ ...(c ?? { role: route === "copy" ? "target" : "working", headline: "", target_domain: domain, working_domain: "", working_site_id: "", kept: [], files: 0, backup_folder: "" }), status: route === "copy" ? "copying" : "pushing", note: "Starting" }) as CopyInfo);
  }

  const box = "mt-4 rounded-xl border-2 border-ink bg-bg px-4 py-4";
  const primary = "h-10 rounded-md bg-ink px-4 text-sm font-semibold text-bg disabled:opacity-40";
  const plain = "h-10 rounded-md border border-border px-4 text-sm font-medium disabled:opacity-40";
  const progress = (
    <p className="mt-2 flex items-start gap-2.5 text-sm font-medium text-ink" aria-live="polite" data-copy-progress>
      <span aria-hidden className="mt-1.5 inline-block size-2 shrink-0 animate-pulse rounded-full bg-ink" />
      <span>{copy?.note || "Working"}…</span>
    </p>
  );

  // The working copy itself.
  if (copy?.role === "working") {
    return (
      <div className={box} data-copy-panel="working" data-copy-status={copy.status}>
        <p className="text-sm font-semibold text-ink">{copy.headline}</p>
        <p className="mt-1 text-sm text-fg">
          See it at <a className="underline" href={`https://${copy.working_domain}/`} target="_blank" rel="noreferrer">{copy.working_domain}</a>. Change anything with the builder below; each change you publish shows there. {copy.status === "live" ? `To update ${copy.target_domain}, put it live again.` : `${copy.target_domain} stays as it is until you put this live.`}
        </p>
        {moving ? progress : copy.note ? <p className="mt-2 text-sm text-muted" data-copy-note>{copy.note}</p> : null}
        {copy.kept.length ? (
          <details className="mt-2 text-sm text-fg" data-copy-kept>
            <summary className="cursor-pointer underline">{copy.kept.length} old page{copy.kept.length === 1 ? "" : "s"} kept as {copy.kept.length === 1 ? "it was" : "they were"}</summary>
            <p className="mt-1 text-muted">These are not part of the new design. They still work. To restyle one, ask the builder, for example: "Make the {copy.kept[0]} page match the new design."</p>
            <ul className="mt-1 list-disc pl-5 text-muted">{copy.kept.slice(0, 40).map((p) => <li key={p}>{p}</li>)}</ul>
            {copy.kept.length > 40 ? <p className="mt-1 text-muted">…and {copy.kept.length - 40} more.</p> : null}
          </details>
        ) : null}
        {!moving ? (
          <div className="mt-3 flex flex-wrap gap-3">
            {copy.target_site_id ? <button type="button" className={plain} onClick={() => onOpen(copy.target_site_id!)} data-copy-back>Go back to my previous site</button> : null}
            <button type="button" className={primary} disabled={busy} onClick={() => setConfirm("golive")} data-copy-golive>{copy.status === "live" ? `Update ${copy.target_domain}` : `Put this live on ${copy.target_domain}`}</button>
            {copy.status === "live" ? <button type="button" className={plain} disabled={busy} onClick={() => setConfirm("putback")} data-copy-putback>Put my old site back</button> : null}
          </div>
        ) : null}
        {confirm === "golive" ? (
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border bg-surface px-4 py-3 text-sm" data-copy-confirm>
            <span>{copy.backup_folder ? `This uploads what changed to ${copy.target_domain}. Your old site is already saved in ${copy.backup_folder} on your server.` : `This uploads the working copy to ${copy.target_domain}. Your old site is saved first, into a backup folder on your own server. Nothing there is deleted.`}</span>
            <button type="button" className="font-semibold underline" onClick={() => void start("golive")} data-copy-golive-yes>Yes, put it live</button>
            <button type="button" className="underline" onClick={() => setConfirm("")}>Not yet</button>
          </p>
        ) : null}
        {confirm === "putback" ? (
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border bg-surface px-4 py-3 text-sm" data-copy-confirm>
            <span>This uploads your old site over {copy.target_domain} again. The working copy stays here.</span>
            <button type="button" className="font-semibold underline" onClick={() => void start("putback")} data-copy-putback-yes>Yes, put the old site back</button>
            <button type="button" className="underline" onClick={() => setConfirm("")}>Keep the new one</button>
          </p>
        ) : null}
        {error ? <p className="mt-2 text-sm text-red-700" role="alert">{error}</p> : null}
      </div>
    );
  }

  // The outside site: it has a working copy already.
  if (copy && copy.status !== "failed") {
    return (
      <div className={box} data-copy-panel="target" data-copy-status={copy.status}>
        <p className="text-sm font-semibold text-ink">{copy.status === "copying" ? copy.headline : `${domain} has a new design you are working on.`}</p>
        {copy.status === "copying" ? (
          <>
            {progress}
            <p className="mt-1 text-xs text-muted">This can take a few minutes for a large site. You can leave this page; it carries on.</p>
          </>
        ) : (
          <>
            <p className="mt-1 text-sm text-fg">Make your changes there, then put it live from there. {copy.status === "live" ? "It is live on this site now." : "This site has not been touched."}</p>
            <button type="button" className={`${primary} mt-3`} onClick={() => onOpen(copy.working_site_id)} data-copy-open>Edit the new design</button>
          </>
        )}
      </div>
    );
  }

  // The outside site: nothing yet (or the last try failed).
  if (building) {
    return (
      <div className="mt-4 overflow-hidden rounded-xl border-2 border-ink bg-bg" data-copy-panel="builder">
        <p className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-sm">
          <span className="font-semibold text-ink">A new design for {domain}</span>
          <span className="text-muted">Your site is not changed by this. Pick the design to keep it, or go back.</span>
          <button type="button" className="h-9 rounded-md border border-ink px-3 text-sm font-semibold text-ink" onClick={() => { setBuilding(false); onChanged(); }} data-copy-builder-close>Go back to my site</button>
        </p>
        <iframe title={`Reimagine ${domain}`} src={`/?mode=reimagine&site=${encodeURIComponent(domain)}&inportal=1#start`} className="block h-[85vh] min-h-[640px] w-full border-0 bg-white" data-copy-builder-frame />
      </div>
    );
  }
  if (!wanted && copy?.status !== "failed") {
    return (
      <div className="mt-4" data-copy-panel="offer">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" className={primary} disabled={gas?.empty} onClick={() => { setBuilderNote(""); setBuilding(true); }} data-copy-reimagine>Reimagine {domain}</button>
          <span className="text-sm text-fg" data-copy-estimate>{gas ? `This costs about ${dollars(gas.estimate)} in gas.` : null}</span>
          {designs.length ? <button type="button" className={plain} onClick={() => setWanted(true)} data-copy-want>See other designs ({designs.length})</button> : null}
        </div>
        {gas?.empty ? <p className="mt-2 text-sm text-muted">Your tank is empty. Fill up above first.</p> : null}
        {waiting ? <p className="mt-2 text-sm text-muted" data-copy-waiting>Reimagine starts from your published site. You have {waiting} change{waiting === 1 ? "" : "s"} not published yet: publish {waiting === 1 ? "it" : "them"} first to include {waiting === 1 ? "it" : "them"}.</p> : null}
        {builderNote ? <p className="mt-2 text-sm text-fg" role="status" data-copy-builder-note>{builderNote}</p> : null}
      </div>
    );
  }
  return (
    <div className={box} data-copy-panel="start">
      {builderNote ? <p className="mb-2 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status" data-copy-builder-note>{builderNote}</p> : null}
      <p className="flex items-baseline justify-between gap-3 text-sm font-semibold text-ink">
        <span>Other designs for {domain}</span>
        <button type="button" className="text-xs font-normal underline" onClick={() => setWanted(false)}>Close</button>
      </p>
      <p className="mt-1 text-sm text-fg">{designs.length ? `Pick one and press Edit this design. It opens as a separate copy at a temporary address, with all of ${domain} behind it. You change it until you are happy, then put it live. ${domain} is not touched until then, and your old site is backed up first.` : `No other design has been made for ${domain} yet. Reimagine reads ${domain} and makes new designs of it for you to choose from. ${domain} is not touched.`}</p>
      {copy?.status === "failed" ? <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-copy-failed>{copy.note}</p> : null}
      {designs.length ? (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="block text-sm font-medium text-ink">
            Which design?
            <select value={look} onChange={(e) => setLook(e.target.value)} className="mt-1 block h-10 rounded-md border border-border bg-bg px-3 text-sm" data-copy-look>
              {designs.map((d) => <option key={d.look_id} value={d.look_id}>{d.label}</option>)}
            </select>
          </label>
          <button type="button" className={primary} disabled={busy || !look} onClick={() => void start("copy")} data-copy-start>{busy ? "Starting…" : "Edit this design"}</button>
        </div>
      
      ) : null}
      {designs.length ? <p className="mt-2 text-sm text-muted" data-copy-thorough>Every page of {domain} is moved into the new design, not only the home page. That uses a little gas for each page.</p> : null}
      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <button type="button" className={designs.length ? plain : primary} disabled={gas?.empty} onClick={() => { setBuilderNote(""); setBuilding(true); }} data-copy-reimagine>Reimagine {domain}</button>
        <span className="text-fg">{gas ? `This costs about ${dollars(gas.estimate)} in gas.` : null}</span>
      </p>
      {error ? <p className="mt-2 text-sm text-red-700" role="alert">{error}</p> : null}
    </div>
  );
}
