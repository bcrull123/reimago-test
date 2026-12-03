import { useEffect, useState, type FormEvent } from "react";
import { DNS_TYPES, isSensitiveDelete, parseDnsType, type DnsRecord } from "@/portal-shell/dns.ts";
import type { ShellCall } from "./account-page";

type DnsPayload = {
  error?: string;
  ok?: boolean;
  needs_stepup?: boolean;
  connected?: boolean;
  label?: string;
  zones?: string[];
  zone?: string;
  records?: DnsRecord[];
};

const field = "mt-1 h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

export function DnsPage({ call, onUnauthorized }: { call: ShellCall; onUnauthorized: () => void }) {
  const [data, setData] = useState<DnsPayload | null>(null);
  const [zone, setZone] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingSensitive, setPendingSensitive] = useState<DnsRecord | null>(null);
  const [draft, setDraft] = useState({ name: "@", type: "A", value: "", ttl: "3600", priority: "" });

  async function load(nextZone?: string) {
    const q = nextZone ?? zone;
    const path = q ? `dns?zone=${encodeURIComponent(q)}` : "dns";
    const res = await call<DnsPayload>(path);
    if (res.status === 401) return onUnauthorized();
    if (!res.ok) return setError(res.data.error ?? "Could not load DNS.");
    setData(res.data);
    if (res.data.zone) setZone(res.data.zone);
    else if (!q && res.data.zones?.[0]) setZone(res.data.zones[0]);
    setError("");
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function confirmStepup(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await call<{ error?: string }>("stepup", { method: "POST", body: { password } });
    setBusy(false);
    if (res.status === 401) return onUnauthorized();
    if (!res.ok) return setError(res.data.error ?? "That password is not correct.");
    setPassword("");
    await load();
  }

  async function apply(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setMsg("");
    const res = await call<{ error?: string; needs_confirm?: boolean; records?: DnsRecord[] }>("dns", { method: "POST", body });
    setBusy(false);
    if (res.status === 401) return onUnauthorized();
    if (res.status === 409 || res.data.needs_confirm) {
      const rec = (data?.records ?? []).find((r) => r.id === body.id);
      if (rec) setPendingSensitive(rec);
      setError(res.data.error ?? "Please confirm this deletion.");
      return;
    }
    if (!res.ok) return setError(res.data.error ?? "That change did not apply.");
    setPendingSensitive(null);
    setMsg("DNS record updated.");
    setData((cur) => (cur ? { ...cur, records: res.data.records ?? cur.records } : cur));
  }

  const records = data?.records ?? [];

  return (
    <main className="mx-auto w-full min-w-0 max-w-4xl px-4 py-8" data-portal-dns>
      <h1 className="font-display text-3xl text-ink">Manage DNS</h1>
      <p className="mt-2 text-sm text-muted">Records are shown only for domains on sites linked to your account.</p>

      {error ? (
        <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-red-50 px-3 py-2 text-sm text-red-900">
          {error}
        </p>
      ) : null}
      {msg ? (
        <p role="status" className="mt-4 rounded-md border border-border bg-bg px-3 py-2 text-sm text-ink">
          {msg}
        </p>
      ) : null}

      {data?.needs_stepup !== false ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="dns-stepup-title" data-portal-dns-modal>
          <div className="w-full max-w-md rounded-xl border border-border bg-bg p-5 shadow-lg">
            <h2 id="dns-stepup-title" className="font-display text-xl text-ink">
              Are you sure?
            </h2>
            <p className="mt-2 text-sm text-fg">Managing DNS can take a site offline if a record is wrong. Re-enter your password to continue. This confirmation lasts about 10 minutes.</p>
            <form onSubmit={(e) => void confirmStepup(e)} className="mt-4 space-y-3">
              <label className="block text-sm font-medium">
                Password
                <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} data-portal-dns-password className={field} autoComplete="current-password" />
              </label>
              <div className="flex justify-end gap-2">
                <button type="submit" disabled={busy || !password} data-portal-dns-confirm className="h-10 rounded-md bg-ink px-4 text-sm font-semibold text-white disabled:opacity-40">
                  {busy ? "Checking…" : "Continue"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {data && !data.needs_stepup ? (
        <>
          <p className="mt-4 text-sm" data-portal-dns-status>
            {data.connected ? data.label : "DNS is not connected yet"}
          </p>
          {!data.connected ? (
            <p className="mt-2 text-sm text-muted">The live DNS source is not connected (waiting on the domains API). When it is, your records will appear here. Wiring the real provider is one file.</p>
          ) : null}

          {data.zones?.length ? (
            <label className="mt-4 block text-sm font-medium">
              Domain
              <select value={zone} onChange={(e) => { setZone(e.target.value); void load(e.target.value); }} data-portal-dns-zone className={field}>
                {data.zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="mt-4 text-sm text-muted">No domains are linked to this account yet.</p>
          )}

          {data.connected && zone ? (
            <>
              <div className="mt-6 overflow-x-auto rounded-xl border border-border">
                <table className="min-w-full text-sm">
                  <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
                    <tr>
                      {["Name", "Type", "Value", "TTL", "Priority", ""].map((h) => (
                        <th key={h || "act"} className="px-3 py-2 font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((rec) => (
                      <tr key={rec.id} data-dns-row={rec.id} className="border-t border-border">
                        <td className="px-3 py-2 font-mono">{rec.name}</td>
                        <td className="px-3 py-2">{rec.type}</td>
                        <td className="max-w-xs truncate px-3 py-2 font-mono">{rec.value}</td>
                        <td className="px-3 py-2">{rec.ttl}</td>
                        <td className="px-3 py-2">{rec.priority ?? ""}</td>
                        <td className="px-3 py-2 text-right">
                          <button type="button" data-dns-delete={rec.id} disabled={busy} onClick={() => void apply({ op: "delete", zone, id: rec.id })} className="text-red-800 underline-offset-2 hover:underline disabled:opacity-40">
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                    {!records.length ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-muted">
                          No records yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const type = parseDnsType(draft.type);
                  if (!type) return setError("Choose a record type.");
                  void apply({
                    op: "add",
                    zone,
                    name: draft.name,
                    type,
                    value: draft.value,
                    ttl: Number(draft.ttl) || 3600,
                    priority: draft.priority ? Number(draft.priority) : undefined,
                  });
                }}
                className="mt-6 grid gap-3 rounded-xl border border-border bg-surface p-5 sm:grid-cols-2"
                data-portal-dns-add
              >
                <h2 className="font-display text-xl text-ink sm:col-span-2">Add a record</h2>
                <label className="block text-sm font-medium">
                  Name
                  <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} className={field} />
                </label>
                <label className="block text-sm font-medium">
                  Type
                  <select value={draft.type} onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value }))} className={field}>
                    {DNS_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-medium sm:col-span-2">
                  Value
                  <input value={draft.value} onChange={(e) => setDraft((d) => ({ ...d, value: e.target.value }))} className={field} />
                </label>
                <label className="block text-sm font-medium">
                  TTL
                  <input value={draft.ttl} onChange={(e) => setDraft((d) => ({ ...d, ttl: e.target.value }))} className={field} />
                </label>
                <label className="block text-sm font-medium">
                  Priority
                  <input value={draft.priority} onChange={(e) => setDraft((d) => ({ ...d, priority: e.target.value }))} className={field} />
                </label>
                <button type="submit" disabled={busy} className="h-11 rounded-md bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40 sm:col-span-2">
                  Add record
                </button>
              </form>
            </>
          ) : null}
        </>
      ) : null}

      {pendingSensitive ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" role="dialog" aria-modal="true" data-portal-dns-sensitive>
          <div className="w-full max-w-md rounded-xl border border-border bg-bg p-5 shadow-lg">
            <h2 className="font-display text-xl text-ink">Delete this record?</h2>
            <p className="mt-2 text-sm">
              Deleting an {isSensitiveDelete(pendingSensitive) ? "MX, NS, or apex" : ""} record ({pendingSensitive.type} {pendingSensitive.name}) can break mail or the site. Confirm to continue.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setPendingSensitive(null)} className="h-10 rounded-md border border-border px-4 text-sm">
                Cancel
              </button>
              <button
                type="button"
                data-portal-dns-sensitive-confirm
                disabled={busy}
                onClick={() => void apply({ op: "delete", zone, id: pendingSensitive.id, confirm_sensitive: true })}
                className="h-10 rounded-md bg-red-800 px-4 text-sm font-semibold text-white disabled:opacity-40"
              >
                Delete record
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
