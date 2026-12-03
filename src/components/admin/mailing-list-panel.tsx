import { useCallback, useEffect, useState } from "react";
import type { MailingListRow } from "@/lib/mailing-list";

type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: T }>;

export function MailingListPanel({ call, onSignedOut, cp }: { call: Call; onSignedOut: () => void; cp: string }) {
  const [rows, setRows] = useState<MailingListRow[]>([]);
  const [q, setQ] = useState("");
  const [consent, setConsent] = useState("");
  const [verified, setVerified] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (consent) params.set("consent", consent);
      if (verified) params.set("verified", verified);
      const res = await call<{ rows: MailingListRow[]; error?: string; store_problem?: string | null }>(`mailing?${params.toString()}`);
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Could not load the mailing list.");
      setRows(res.data.rows ?? []);
      setError(res.data.store_problem ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the mailing list.");
    } finally {
      setLoading(false);
    }
  }, [call, onSignedOut, q, consent, verified]);

  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  async function unsub(email: string) {
    if (!window.confirm(`Mark ${email} unsubscribed? They will be excluded from the consent-only export.`)) return;
    setBusy(email);
    setNotice("");
    try {
      const res = await call<{ error?: string }>("mailing/unsubscribe", { method: "POST", body: { email } });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Could not unsubscribe.");
      setNotice(`${email} is unsubscribed.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unsubscribe.");
    } finally {
      setBusy("");
    }
  }

  const csvHref = `/${cp}/api/mailing.csv?${new URLSearchParams({ q, consent, verified }).toString()}`;

  return (
    <div data-admin-mailing>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl text-ink sm:text-3xl">Mailing list</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">One row per unique email from the signup forms. This screen is only on the secret admin path. The app does not send marketing email from here.</p>
        </div>
        <a href={csvHref} data-mailing-csv className="inline-flex h-10 items-center rounded-md border border-border bg-surface px-4 text-sm font-medium text-ink hover:bg-bg">
          Download CSV
        </a>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="block text-sm text-muted">
          Search
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="email" className="mt-1 h-10 w-56 rounded-md border border-border bg-bg px-3 text-sm text-fg" data-mailing-search />
        </label>
        <label className="block text-sm text-muted">
          Consent
          <select value={consent} onChange={(e) => setConsent(e.target.value)} className="mt-1 h-10 rounded-md border border-border bg-bg px-3 text-sm text-fg" data-mailing-consent-filter>
            <option value="">Any</option>
            <option value="yes">Consent only</option>
            <option value="no">No</option>
            <option value="unknown">Unknown</option>
            <option value="unsubscribed">Unsubscribed</option>
          </select>
        </label>
        <label className="block text-sm text-muted">
          Verified
          <select value={verified} onChange={(e) => setVerified(e.target.value)} className="mt-1 h-10 rounded-md border border-border bg-bg px-3 text-sm text-fg" data-mailing-verified-filter>
            <option value="">Any</option>
            <option value="yes">Verified only</option>
            <option value="no">Not verified</option>
          </select>
        </label>
      </div>

      {error ? <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p> : null}
      {notice ? <p className="mt-4 text-sm text-muted">{notice}</p> : null}

      <div className="mt-6 overflow-x-auto rounded-xl border border-border">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-surface text-xs uppercase text-muted">
            <tr>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">Seen</th>
              <th className="px-3 py-2">Leads</th>
              <th className="px-3 py-2">Forms / sites</th>
              <th className="px-3 py-2">Consent</th>
              <th className="px-3 py-2">Verified</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td className="px-3 py-4 text-muted" colSpan={7}>Loading…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td className="px-3 py-4 text-muted" colSpan={7}>No emails match.</td></tr>
            ) : (
              rows.map((r) => (
                <tr key={r.email} className="border-t border-border" data-mailing-row={r.email}>
                  <td className="px-3 py-3 font-medium">{r.email}</td>
                  <td className="px-3 py-3 text-xs text-muted">
                    first {r.first_seen ? new Date(r.first_seen).toLocaleDateString() : "—"}
                    <span className="block">last {r.last_seen ? new Date(r.last_seen).toLocaleDateString() : "—"}</span>
                  </td>
                  <td className="px-3 py-3">{r.lead_count}</td>
                  <td className="px-3 py-3 text-xs">
                    {r.form_types.join(", ") || "—"}
                    {r.site_tags.length ? <span className="block text-muted">{r.site_tags.join(", ")}</span> : null}
                  </td>
                  <td className="px-3 py-3" data-mailing-consent={r.consent}>{r.consent}{r.consent_version ? <span className="block text-xs text-muted">{r.consent_version}</span> : null}</td>
                  <td className="px-3 py-3">{r.verified ? "yes" : "no"}</td>
                  <td className="px-3 py-3 text-right">
                    {r.consent === "unsubscribed" ? (
                      <span className="text-xs text-muted">unsubscribed</span>
                    ) : (
                      <button type="button" disabled={busy === r.email} onClick={() => void unsub(r.email)} data-mailing-unsub={r.email} className="text-sm underline disabled:opacity-40">
                        Unsubscribe
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
