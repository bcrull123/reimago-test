import { useCallback, useEffect, useState, type FormEvent } from "react";
import { chicagoShort } from "@/lib/leads";

/**
 * r58 — control panel → Live sites: put a chosen look live on a domain on this install's own server, see what is
 * live, take one down. The DNS records to give the domain's owner are shown after each one.
 */
type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: T }>;
type Site = { domain: string; look_id: string; owner: string; status: "live" | "off"; files: number; updated_at: string };
type Choice = { look_id: string; label: string };
type Dns = { type: string; name: string; value: string };

const input = "mt-1 h-10 w-full rounded-md border border-border bg-bg px-3 text-sm text-fg";

export function HostingPanel({ call, onSignedOut }: { call: Call; onSignedOut: () => void }) {
  const [sites, setSites] = useState<Site[]>([]);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [serverIp, setServerIp] = useState("");
  const [lookId, setLookId] = useState("");
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ domain: string; dns: Dns[] } | null>(null);

  const load = useCallback(async () => {
    const res = await call<{ sites: Site[]; choices: Choice[]; server_ip: string; error?: string }>("hosting");
    if (res.status === 401) return onSignedOut();
    if (!res.ok) return setError(res.data.error ?? "Could not load the live sites.");
    setSites(res.data.sites);
    setChoices(res.data.choices);
    setServerIp(res.data.server_ip);
    setLookId((current) => current || res.data.choices[0]?.look_id || "");
  }, [call, onSignedOut]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setDone(null);
    const res = await call<{ ok?: boolean; site?: Site; dns?: Dns[]; error?: string }>("hosting", { method: "POST", body: { domain, look_id: lookId } });
    setBusy(false);
    if (res.status === 401) return onSignedOut();
    if (!res.ok || !res.data.site) return setError(res.data.error ?? "The site could not be put live.");
    setDone({ domain: res.data.site.domain, dns: res.data.dns ?? [] });
    setDomain("");
    void load();
  }

  async function takeDown(name: string) {
    if (!window.confirm(`Take ${name} off the air? Its files are removed from this server.`)) return;
    const res = await call<{ ok?: boolean; error?: string }>(`hosting/${name}/down`, { method: "POST" });
    if (res.status === 401) return onSignedOut();
    if (!res.ok) setError(res.data.error ?? "Could not take the site down.");
    void load();
  }

  return (
    <div className="max-w-3xl" data-hosting-panel>
      <h1 className="font-display text-2xl text-ink">Live sites</h1>
      <p className="mt-1 text-sm text-muted">Sites hosted on this server. Put a chosen look live on a domain, then point the domain here.</p>

      <form onSubmit={submit} className="mt-5 rounded-xl border border-border bg-surface p-4">
        <h2 className="text-base font-semibold text-ink">Put a site live</h2>
        <label className="mt-3 block text-sm text-fg">
          Chosen look
          <select value={lookId} onChange={(e) => setLookId(e.target.value)} className={input} data-hosting-look>
            {choices.length ? null : <option value="">No chosen looks yet</option>}
            {choices.map((c) => (
              <option key={c.look_id} value={c.look_id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="mt-3 block text-sm text-fg">
          Domain
          <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.com" className={input} data-hosting-domain autoComplete="off" />
        </label>
        <button type="submit" disabled={busy || !lookId || !domain.trim()} className="mt-4 inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-fg disabled:opacity-50" data-hosting-submit>
          {busy ? "Putting it live…" : "Put it live"}
        </button>
        {error ? <p className="mt-3 text-sm text-red-700" role="alert">{error}</p> : null}
        {done ? (
          <div className="mt-4 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900" data-hosting-done>
            <p>
              <strong>{done.domain}</strong> is on this server. It shows as soon as the domain points here:
            </p>
            {done.dns.length ? (
              <ul className="mt-2 font-mono text-xs">
                {done.dns.map((r) => (
                  <li key={r.name}>
                    {r.type} &nbsp; {r.name} &nbsp; {r.value}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1">Point an A record for the name (and www) at this server.</p>
            )}
          </div>
        ) : null}
      </form>

      <RegisterDomain call={call} onSignedOut={onSignedOut} choices={choices} onDone={() => void load()} />

      <h2 className="mt-6 text-base font-semibold text-ink">On this server{serverIp ? ` (${serverIp})` : ""}</h2>
      {sites.length ? (
        <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-surface">
          {sites.map((site) => (
            <li key={site.domain} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm" data-hosted-site={site.domain}>
              <div>
                <a href={`https://${site.domain}/`} target="_blank" rel="noopener" className="font-medium text-ink underline underline-offset-4">
                  {site.domain}
                </a>
                <span className="ml-2 text-muted">
                  {site.status === "live" ? `live · ${site.files} files` : "off"} · {chicagoShort(site.updated_at)}
                </span>
              </div>
              {site.status === "live" ? (
                <button type="button" onClick={() => takeDown(site.domain)} className="rounded-md border border-border px-3 py-1.5 text-xs text-fg">
                  Take down
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">Nothing is live yet.</p>
      )}
    </div>
  );
}

type Step = { step: string; ok: boolean; note: string };
type Check = { mode: "off" | "sandbox" | "live"; ready: boolean; why: string; domain?: string; state?: string; price?: { label: string; premium: boolean }; price_error?: string };
const BLANK_BUYER = { firstName: "", lastName: "", company: "", street: "", city: "", state: "", zip: "", country: "US", phone: "", email: "" };

/**
 * r68 — register a domain in a buyer's name and put a chosen look live on it. For Bob's own tests until the
 * public cart exists. "Practice" registers nothing and costs nothing; "real" spends the registrar balance, so
 * the name has to be typed twice.
 */
function RegisterDomain({ call, onSignedOut, choices, onDone }: { call: Call; onSignedOut: () => void; choices: Choice[]; onDone: () => void }) {
  const [status, setStatus] = useState<Check | null>(null);
  const [domain, setDomain] = useState("");
  const [confirm, setConfirm] = useState("");
  const [lookId, setLookId] = useState("");
  const [buyer, setBuyer] = useState(BLANK_BUYER);
  const [check, setCheck] = useState<Check | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [live, setLive] = useState<{ ok: boolean; note: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    void call<Check>("hosting/register").then((res) => {
      if (res.status === 401) return onSignedOut();
      if (res.ok) setStatus(res.data);
    });
  }, [call, onSignedOut]);

  async function lookUp() {
    setBusy("check");
    setError("");
    setCheck(null);
    const res = await call<Check & { error?: string }>(`hosting/register?domain=${encodeURIComponent(domain.trim())}`);
    setBusy("");
    if (res.status === 401) return onSignedOut();
    if (!res.ok || !res.data.domain) return setError(res.data.error ?? "That is not a domain name.");
    setCheck(res.data);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy("register");
    setError("");
    setSteps(null);
    setLive(null);
    const res = await call<{ ok?: boolean; steps?: Step[]; live?: { ok: boolean; note: string }; error?: string }>("hosting/register", { method: "POST", body: { domain, confirm, look_id: lookId || choices[0]?.look_id || "", buyer } });
    setBusy("");
    if (res.status === 401) return onSignedOut();
    if (res.data.steps) setSteps(res.data.steps);
    if (res.data.live) setLive(res.data.live);
    if (!res.ok && !res.data.steps) return setError(res.data.error ?? "The name could not be registered.");
    if (res.ok) onDone();
  }

  const field = (key: keyof typeof BLANK_BUYER, label: string, placeholder = "") => (
    <label className="block text-sm text-fg">
      {label}
      <input value={buyer[key]} onChange={(e) => setBuyer({ ...buyer, [key]: e.target.value })} placeholder={placeholder} className={input} data-buyer={key} autoComplete="off" />
    </label>
  );
  const modeLine = !status
    ? "Checking…"
    : !status.ready
      ? status.why
      : status.mode === "sandbox"
        ? "Practice mode: nothing is really registered and nothing is charged."
        : "REAL mode: each registration is paid from the registrar balance and cannot be undone.";

  return (
    <form onSubmit={submit} className="mt-5 rounded-xl border border-border bg-surface p-4" data-register-domain>
      <h2 className="text-base font-semibold text-ink">Register a domain for a buyer</h2>
      <p className={`mt-1 text-sm ${status?.mode === "live" && status.ready ? "font-semibold text-red-700" : "text-muted"}`} data-register-mode={status?.mode ?? ""}>
        {modeLine}
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="block min-w-[14rem] flex-1 text-sm text-fg">
          Domain
          <input value={domain} onChange={(e) => { setDomain(e.target.value); setCheck(null); }} placeholder="example.com" className={input} data-register-name autoComplete="off" />
        </label>
        <button type="button" onClick={() => void lookUp()} disabled={!domain.trim() || busy !== ""} className="h-10 rounded-md border border-border px-3 text-sm text-fg disabled:opacity-50" data-register-check>
          {busy === "check" ? "Checking…" : "Check name and price"}
        </button>
      </div>
      {check ? (
        <p className="mt-2 text-sm text-fg" data-register-checked>
          <strong>{check.domain}</strong>: {check.state === "available" ? "free to register" : check.state === "taken" ? "already taken" : check.state === "premium" ? "a specially priced name (not offered)" : "could not be checked"}
          {check.price ? ` · ${check.price.label} for the first year (what the registrar charges us)` : check.price_error ? ` · ${check.price_error}` : ""}
        </p>
      ) : null}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {field("firstName", "First name")}
        {field("lastName", "Last name")}
        {field("company", "Company (optional)")}
        {field("email", "Email")}
        {field("street", "Street address", "123 Main St")}
        {field("city", "City")}
        {field("state", "State", "OK")}
        {field("zip", "ZIP")}
        {field("country", "Country (two letters)", "US")}
        {field("phone", "Phone", "405 555 0142")}
      </div>
      <label className="mt-3 block text-sm text-fg">
        Put this chosen look live on it
        <select value={lookId} onChange={(e) => setLookId(e.target.value)} className={input}>
          {choices.length ? null : <option value="">No chosen looks yet</option>}
          {choices.map((c) => (
            <option key={c.look_id} value={c.look_id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-3 block text-sm text-fg">
        Type the domain again to confirm
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} data-register-confirm autoComplete="off" />
      </label>
      <button type="submit" disabled={busy !== "" || !status?.ready || !domain.trim() || confirm.trim().toLowerCase() !== domain.trim().toLowerCase()} className="mt-4 inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-fg disabled:opacity-50" data-register-submit>
        {busy === "register" ? "Registering…" : status?.mode === "live" ? "Register for real" : "Register (practice)"}
      </button>
      {error ? <p className="mt-3 text-sm text-red-700" role="alert">{error}</p> : null}
      {steps ? (
        <ol className="mt-4 space-y-1 text-sm" data-register-steps>
          {steps.map((s) => (
            <li key={s.step} className={s.ok ? "text-emerald-800" : "text-red-700"}>
              {s.ok ? "✓" : "✗"} {s.note}
            </li>
          ))}
          {live ? <li className={live.ok ? "text-emerald-800" : "text-red-700"}>{live.ok ? "✓" : "✗"} {live.note}</li> : null}
        </ol>
      ) : null}
    </form>
  );
}
