import { useCallback, useEffect, useState, type FormEvent } from "react";
import { chicagoShort } from "@/lib/leads";
import { usageSummary, type SiteRecord, type SiteUsage } from "@/lib/reseller/sites";

/**
 * Round 18 — admin → White-label (reseller sites): create a keyless reseller site, show its site code ONCE, edit branding, pause, revoke,
 * or make a new code. Usage is this month (America/Chicago). The reseller deployment needs only WL_MASTER_URL
 * (shown here) and WL_SITE_KEY (the code).
 */
type Row = SiteRecord & { usage: SiteUsage; cap: "ok" | "soft" | "hard" };
type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: T }>;

type Form = { name: string; domains: string; color: string; logo_url: string; contact_email: string; contact_phone: string; contact_address: string; lead_email: string; legal_name: string; tagline: string; look: string; theme: string; soft_cap: string; hard_cap: string };
const BLANK: Form = { name: "", domains: "", color: "#2563eb", logo_url: "", contact_email: "", contact_phone: "", contact_address: "", lead_email: "", legal_name: "", tagline: "", theme: "", look: "plain", soft_cap: "100", hard_cap: "300" };
const toForm = (s: SiteRecord): Form => ({ name: s.name, domains: s.domains.join(", "), color: s.color || "#2563eb", logo_url: s.logo_url, contact_email: s.contact_email, contact_phone: s.contact_phone ?? "", contact_address: s.contact_address ?? "", lead_email: s.lead_email, legal_name: s.legal_name, tagline: s.tagline, theme: s.theme ?? "", look: s.look || "plain", soft_cap: String(s.soft_cap), hard_cap: String(s.hard_cap) });
const input = "mt-1 h-10 w-full rounded-md border border-border bg-bg px-3 text-sm text-fg";

export function SitesPanel({ call, onSignedOut }: { call: Call; onSignedOut: () => void }) {
  const [sites, setSites] = useState<Row[]>([]);
  const [houseUsage, setHouseUsage] = useState<Record<string, number>>({});
  const [masterUrl, setMasterUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<string>(""); // "" = closed, "new" = create, else site id
  const [form, setForm] = useState<Form>(BLANK);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<{ name: string; key: string } | null>(null);
  const [copied, setCopied] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await call<{ sites: Row[]; master_url: string; house_usage?: Record<string, number>; error?: string }>("sites");
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Could not load sites.");
      setSites(res.data.sites);
      setMasterUrl(res.data.master_url);
      setHouseUsage(res.data.house_usage ?? {});
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load sites.");
    } finally {
      setLoading(false);
    }
  }, [call, onSignedOut]);
  useEffect(() => void load(), [load]);

  function open(id: string) {
    setEditing(id);
    setError("");
    const site = sites.find((s) => s.id === id);
    setForm(site ? toForm(site) : BLANK);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = { ...form, soft_cap: Number(form.soft_cap), hard_cap: Number(form.hard_cap) };
      const res = editing === "new" ? await call<{ site?: SiteRecord; key?: string; error?: string }>("sites", { method: "POST", body }) : await call<{ site?: SiteRecord; error?: string }>(`site/${editing}`, { method: "POST", body });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Could not save.");
      const key = (res.data as { key?: string }).key;
      if (key) setShown({ name: form.name, key });
      setEditing("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  async function act(site: Row, what: "pause" | "resume" | "revoke" | "rotate") {
    if (what === "revoke" && !window.confirm(`Revoke ${site.name}? Its site code stops working at once and the site shows an error until you make a new code.`)) return;
    if (what === "rotate" && !window.confirm(`Make a new site code for ${site.name}? The old code stops working at once; you must paste the new one into the reseller's settings.`)) return;
    setBusy(true);
    setError("");
    try {
      const res =
        what === "rotate"
          ? await call<{ key?: string; error?: string }>(`site/${site.id}/rotate`, { method: "POST", body: {} })
          : await call<{ error?: string }>(`site/${site.id}/status`, { method: "POST", body: { status: what === "pause" ? "paused" : what === "resume" ? "active" : "revoked" } });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Could not update the site.");
      const key = (res.data as { key?: string }).key;
      if (what === "rotate" && key) setShown({ name: site.name, key });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the site.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
    }
  }

  const field = (k: keyof Form, label: string, hint = "", type = "text") => (
    <label className="block text-sm font-medium text-ink">
      {label}
      <input type={type} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} className={input} data-site-field={k} />
      {hint ? <span className="mt-1 block text-xs font-normal text-muted">{hint}</span> : null}
    </label>
  );

  return (
    <div data-admin-sites>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl text-ink sm:text-3xl">White-label</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">White-label (reseller) sites run with no API keys of their own: this site does the work with its keys. Each one needs only two settings.</p>
        </div>
        <button type="button" onClick={() => open("new")} disabled={busy} data-site-new className="h-10 rounded-md bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
          New site
        </button>
      </div>

      <p className="mt-4 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted" data-house-usage>
        <span className="font-medium text-ink">This site's own visitors, this month:</span>{" "}
        {usageSummary(houseUsage) || "nothing recorded yet"}. Estimates from list prices; the providers' invoices are the real figures.
      </p>

      {shown ? (
        <div role="status" data-site-key-shown className="mt-5 rounded-xl border-2 border-brand bg-brand-wash/40 p-4 text-sm">
          <p className="font-semibold text-ink">Site code for {shown.name} — copy it now. It is shown only this once.</p>
          <p className="mt-3 text-muted">In the reseller's Grok Build project → environment settings, add these two:</p>
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-bg px-2 py-1 text-xs">WL_MASTER_URL</code>
              <code className="break-all rounded bg-bg px-2 py-1 text-xs" data-site-master-url>{masterUrl}</code>
              <button type="button" onClick={() => void copy(masterUrl, "url")} className="text-xs text-primary underline">{copied === "url" ? "Copied" : "Copy"}</button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-bg px-2 py-1 text-xs">WL_SITE_KEY</code>
              <code className="break-all rounded bg-bg px-2 py-1 text-xs" data-site-key>{shown.key}</code>
              <button type="button" onClick={() => void copy(shown.key, "key")} className="text-xs text-primary underline">{copied === "key" ? "Copied" : "Copy"}</button>
            </div>
          </div>
          <button type="button" onClick={() => setShown(null)} data-site-key-done className="mt-4 h-9 rounded-md border border-border bg-bg px-3 text-sm">
            I saved it — hide the code
          </button>
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-4 text-sm text-danger" data-site-error>{error}</p> : null}

      {editing ? (
        <form onSubmit={save} className="mt-5 grid gap-4 rounded-xl border border-border bg-bg p-5 sm:grid-cols-2" data-site-form>
          <p className="text-base font-semibold text-ink sm:col-span-2">{editing === "new" ? "New reseller site" : `Edit ${form.name}`}</p>
          {field("name", "Site name", "Shown in the header, title and footer. e.g. SiteSucker")}
          {field("domains", "Domain(s)", "Optional, comma separated. e.g. www.sitesucker.com")}
          <label className="block text-sm font-medium text-ink">
            Brand color
            <span className="mt-1 flex items-center gap-2">
              <input type="color" value={form.color} onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))} className="h-10 w-12 rounded border border-border" aria-label="Pick brand color" />
              <input type="text" value={form.color} onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))} className={input} data-site-field="color" />
            </span>
          </label>
          {field("logo_url", "Logo URL", "Optional, https:// image shown in the header")}
          {field("contact_email", "Contact email", "Shown on the site (Contact link, footer, legal pages)", "email")}
          {field("contact_phone", "Contact phone", "Optional. Shown on this site's Contact page")}
          {field("contact_address", "Contact address", "Optional. Street address shown on this site's Contact page")}
          {field("lead_email", "Lead destination", "Where this site's leads should go. For now all leads also land here in Leads.", "email")}
          {field("legal_name", "Legal name", "Company name for © and legal pages (defaults to the site name)")}
          {field("tagline", "Footer line", "Optional one sentence under the name in the footer")}
          <label className="block text-sm font-medium text-ink">
            Look
            <select value={form.look} onChange={(e) => setForm((f) => ({ ...f, look: e.target.value }))} className={input} data-site-field="look">
              <option value="plain">Plain storefront (this site's own name, color and logo)</option>
              <option value="reimago">Reimago design (only for Reimago's own storefront)</option>
            </select>
            <span className="mt-1 block text-xs font-normal text-muted">Plain for every reseller. The Reimago design shows the Reimago name, story and contact details.</span>
          </label>
          <label className="block text-sm font-medium text-ink">
            Color use
            <select value={form.theme} onChange={(e) => setForm((f) => ({ ...f, theme: e.target.value }))} className={input} data-site-field="theme">
              <option value="">Dark page, brand color as the accent</option>
              <option value="bold">Brand color as the page, black and white on top</option>
            </select>
            <span className="mt-1 block text-xs font-normal text-muted">The second choice suits a bright brand color. Plain storefronts only.</span>
          </label>
          {field("soft_cap", "Monthly redesigns: soft cap", "Over this the site keeps working and is flagged here", "number")}
          {field("hard_cap", "Monthly redesigns: hard stop", "New redesigns stop at this number (0 = no hard stop)", "number")}
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" disabled={busy} data-site-save className="h-10 rounded-md bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
              {busy ? "Saving…" : editing === "new" ? "Create site and show its code" : "Save"}
            </button>
            <button type="button" onClick={() => setEditing("")} className="h-10 rounded-md border border-border px-4 text-sm">
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      <div className="mt-6 space-y-3">
        {loading && !sites.length ? <p className="text-sm text-muted">Loading…</p> : null}
        {!loading && !sites.length ? <p className="text-sm text-muted" data-sites-empty>No reseller sites yet. This site works exactly as before until you add one.</p> : null}
        {sites.map((site) => (
          <article key={site.id} className="rounded-xl border border-border bg-bg p-4" data-site-row={site.slug}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-base font-semibold text-ink">
                  <span className="inline-block size-3 rounded-full" style={{ background: site.color }} aria-hidden />
                  {site.name}
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${site.status === "active" ? "bg-emerald-50 text-emerald-900 ring-emerald-300" : site.status === "paused" ? "bg-amber-50 text-amber-900 ring-amber-300" : "bg-zinc-100 text-zinc-600 ring-zinc-300"}`} data-site-status>
                    {site.status}
                  </span>
                </p>
                <p className="mt-1 text-xs text-muted">
                  {site.domains.length ? site.domains.join(", ") : "No domain yet"} · code ends …{site.key_hint || "—"} · last used {site.last_used_at ? chicagoShort(site.last_used_at) : "never"}
                </p>
                <p className={`mt-1 text-sm ${site.cap === "hard" ? "text-danger" : site.cap === "soft" ? "text-amber-700" : "text-muted"}`} data-site-usage>
                  This month: {site.usage.redesigns} redesign{site.usage.redesigns === 1 ? "" : "s"} of {site.soft_cap} (soft){site.hard_cap ? ` / ${site.hard_cap} (stop)` : ""} · {site.usage.refines} refines · {site.usage.leads} leads · {site.usage.calls} calls
                  {site.cap === "soft" ? " — over the soft cap" : site.cap === "hard" ? " — new redesigns stopped" : ""}
                </p>
                {usageSummary(site.usage.all) ? (
                  <p className="mt-1 text-sm text-muted" data-site-cost>
                    Outside services this month: {usageSummary(site.usage.all)}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                <button type="button" onClick={() => open(site.id)} disabled={busy} className="h-9 rounded-md border border-border px-3">Edit</button>
                {site.status === "active" ? <button type="button" onClick={() => void act(site, "pause")} disabled={busy} className="h-9 rounded-md border border-border px-3" data-site-pause>Pause</button> : null}
                {site.status === "paused" ? <button type="button" onClick={() => void act(site, "resume")} disabled={busy} className="h-9 rounded-md border border-border px-3">Resume</button> : null}
                <button type="button" onClick={() => void act(site, "rotate")} disabled={busy} className="h-9 rounded-md border border-border px-3" data-site-rotate>{site.status === "revoked" ? "New code (re-activate)" : "New code"}</button>
                {site.status !== "revoked" ? <button type="button" onClick={() => void act(site, "revoke")} disabled={busy} className="h-9 rounded-md border border-danger/40 px-3 text-danger" data-site-revoke>Revoke</button> : null}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
