import { useState, type FormEvent } from "react";

/**
 * r78 — "Edit FTP": the server details of a site the customer hosts somewhere else (Bob, 5 Dec 2026). Only shown
 * for a site that is not on our hosting. The details are tried before they are saved; the password is stored
 * encrypted and is never shown again.
 */
export function FtpPanel({ siteId, domain, host, port, username, webRoot, hasPassword, onSaved, onClose }: { siteId: string; domain: string; host: string; port: number; username: string; webRoot: string; hasPassword: boolean; onSaved: (message: string) => void; onClose: () => void }) {
  const [form, setForm] = useState({ host, port: String(port || 22), username, password: "", web_root: webRoot || "/public_html" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const field = "mt-1 h-11 w-full rounded-md border border-border bg-white px-3 text-base text-black";

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/portal/api/sites/${siteId}/ftp`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-rmg-portal": "1" }, body: JSON.stringify({ ...form, port: Number(form.port) || 22 }) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; copied?: number; note?: string };
      if (res.ok && data.ok) {
        setForm((f) => ({ ...f, password: "" }));
        onSaved(data.copied ? `Connected. We copied ${data.copied} files from ${domain} as your starting point.` : data.note ? `Connected and saved. ${data.note}` : "Connected and saved.");
        return;
      }
      setError(data.error ?? "That did not work. Check the details and try again.");
    } catch {
      setError("We could not reach the server. Try again.");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={save} className="mt-4 rounded-xl border-2 border-ink bg-surface p-5" data-ftp-panel>
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-display text-xl text-ink">Server details for {domain}</h2>
        <button type="button" onClick={onClose} className="text-sm underline" data-ftp-cancel>Cancel</button>
      </div>
      <p className="mt-1 text-sm text-muted">
        This site is hosted somewhere else, so we need its SFTP login to read the site and to put your changes on it. Your web host gives you these (look for "SFTP" or "SSH" in their control panel). We try them before saving. The password is stored encrypted{hasPassword ? "; type it again to change anything here" : ""}.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-ink">Server<input className={field} required value={form.host} onChange={set("host")} placeholder="sftp.yourhost.com" autoCapitalize="none" spellCheck={false} data-ftp-host /></label>
        <label className="block text-sm font-medium text-ink">Port<input className={field} inputMode="numeric" value={form.port} onChange={set("port")} placeholder="22" data-ftp-port /></label>
        <label className="block text-sm font-medium text-ink">Username<input className={field} required value={form.username} onChange={set("username")} autoComplete="off" autoCapitalize="none" spellCheck={false} data-ftp-username /></label>
        <label className="block text-sm font-medium text-ink">Password<input className={field} required={!hasPassword} type="password" value={form.password} onChange={set("password")} autoComplete="new-password" placeholder={hasPassword ? "Saved. Only change it if your password changed" : ""} data-ftp-password /></label>
        <label className="block text-sm font-medium text-ink sm:col-span-2">Folder the site is in<input className={field} value={form.web_root} onChange={set("web_root")} placeholder="/public_html" autoCapitalize="none" spellCheck={false} data-ftp-root /></label>
      </div>
      {error ? <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800" role="alert" data-ftp-error>{error}</p> : null}
      <button type="submit" disabled={busy} className="mt-4 h-11 rounded-md bg-ink px-5 text-sm font-semibold text-bg disabled:opacity-50" data-ftp-save>
        {busy ? "Trying the connection…" : "Test and save"}
      </button>
      <p className="mt-2 text-xs text-muted">Nothing on {domain} changes when you save this. Changes only go there when you press Publish.</p>
    </form>
  );
}
