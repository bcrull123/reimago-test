import { useCallback, useEffect, useState } from "react";

/**
 * Settings → "Mirror to backup database". Copies production into the owner's own Postgres (BACKUP_DATABASE_URL)
 * server to server, in short steps the page repeats until done. See src/lib/backup-mirror.server.ts.
 */
type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: T }>;
type Counts = { table: string; source: number; mirror: number; match: boolean }[];
type Status = { configured: boolean; counts?: Counts; error?: string };
type Step = { done: boolean; cursor: unknown; table: string; copied: number; error?: string };

const MAX_STEPS = 5000;

export function MirrorCard({ call, onSignedOut }: { call: Call; onSignedOut: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    const res = await call<Status>("backup-mirror");
    if (res.status === 401) return onSignedOut();
    setStatus(res.ok ? res.data : { configured: false, error: res.data?.error ?? "Could not check the backup database." });
  }, [call, onSignedOut]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run() {
    setBusy(true);
    setError("");
    setDone("");
    let cursor: unknown = null;
    let total = 0;
    try {
      for (let i = 0; i < MAX_STEPS; i += 1) {
        const res = await call<Step>("backup-mirror", { method: "POST", body: { cursor } });
        if (res.status === 401) return onSignedOut();
        if (!res.ok) throw new Error(res.data?.error ?? "The copy stopped. Run it again; it picks up where it left off.");
        total += res.data.copied;
        cursor = res.data.cursor;
        if (res.data.done) {
          setDone(`Copied ${total} row${total === 1 ? "" : "s"}. Check the counts below.`);
          break;
        }
        setProgress(`Copying ${res.data.table}… ${total} rows so far`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The copy stopped. Run it again; it picks up where it left off.");
    } finally {
      setProgress("");
      setBusy(false);
      void load();
    }
  }

  const mismatched = status?.counts?.filter((c) => !c.match) ?? [];
  return (
    <section className="mt-6 max-w-xl rounded-xl border border-border bg-bg p-5" data-admin-mirror-section>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-faint">Mirror to backup database</h2>
      <p className="mt-2 text-sm text-muted">
        Copies everything, passwords and keys included, straight from this app&apos;s database into a Postgres database you own. Nothing passes through this browser, so size is not a
        limit. Run it again any time to refresh the copy. It never deletes from the copy.
      </p>
      {status && !status.configured ? (
        <p className="mt-3 text-sm text-muted" data-admin-mirror-off>
          Off: add the secret <span className="font-mono">BACKUP_DATABASE_URL</span> (the connection string of your own database) and publish again.
        </p>
      ) : null}
      {status?.configured ? (
        <button type="button" disabled={busy} onClick={() => void run()} data-admin-mirror className="mt-4 inline-flex h-11 items-center rounded-md bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
          {busy ? "Copying…" : "Copy to backup database"}
        </button>
      ) : null}
      {progress ? <p role="status" className="mt-3 text-sm text-muted" data-admin-mirror-progress>{progress}</p> : null}
      {done ? <p role="status" className="mt-3 text-sm text-emerald-800" data-admin-mirror-done>{done}</p> : null}
      {error || status?.error ? <p role="alert" className="mt-3 text-sm text-danger" data-admin-mirror-error>{error || status?.error}</p> : null}
      {status?.counts ? (
        <div className="mt-4" data-admin-mirror-counts>
          <p className={`text-sm ${mismatched.length ? "text-amber-800" : "text-emerald-800"}`}>
            {mismatched.length ? `${mismatched.length} table${mismatched.length === 1 ? " is" : "s are"} behind in the copy. Run the copy.` : "The copy has every row this database has."}
          </p>
          <table className="mt-2 w-full text-left text-xs text-muted">
            <thead>
              <tr>
                <th className="py-1 font-medium">Table</th>
                <th className="py-1 font-medium">Here</th>
                <th className="py-1 font-medium">Copy</th>
              </tr>
            </thead>
            <tbody>
              {status.counts.map((c) => (
                <tr key={c.table} className={c.match ? "" : "text-amber-800"}>
                  <td className="py-0.5 font-mono">{c.table}</td>
                  <td className="py-0.5">{c.source}</td>
                  <td className="py-0.5">{c.mirror}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
