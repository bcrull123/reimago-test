import { useCallback, useEffect, useState, type FormEvent } from "react";

type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: T }>;

type Customer = {
  /** Which site this customer belongs to: "house" (this site) or a white-label site's id. */
  owner?: string;
  id: string;
  name: string;
  email: string;
  phone: string;
  made_site_id: string;
  live_domain: string;
  host: string;
  protocol: "sftp";
  port: number;
  username: string;
  has_password: boolean;
  web_root: string;
  daily_limit: number;
  monthly_limit: number;
  used_today?: number;
  used_month?: number;
  created_at: string;
  site_count?: number;
  sites?: SiteRow[];
};

type Account = {
  owner?: string;
  id: string;
  name: string;
  email: string;
  customer_id: string | null;
  linked: boolean;
  disabled: boolean;
  must_change_password: boolean;
  created_at: string;
  last_login_at: string | null;
};

type SiteRow = {
  id: string;
  customer_id: string;
  made_site_id: string;
  live_domain: string;
  host: string;
  port: number;
  username: string;
  has_password: boolean;
  web_root: string;
  daily_limit: number;
  monthly_limit: number;
  preview_only: boolean;
  created_at: string;
};

type Form = {
  name: string;
  email: string;
  phone: string;
  made_site_id: string;
  live_domain: string;
  host: string;
  port: string;
  username: string;
  password: string;
  web_root: string;
  daily_limit: string;
  monthly_limit: string;
};

const BLANK: Form = {
  name: "",
  email: "",
  phone: "",
  made_site_id: "",
  live_domain: "",
  host: "",
  port: "22",
  username: "",
  password: "",
  web_root: "/public_html",
  daily_limit: "10",
  monthly_limit: "50",
};

const toForm = (c: Customer): Form => ({
  name: c.name,
  email: c.email,
  phone: c.phone,
  made_site_id: c.made_site_id,
  live_domain: c.live_domain,
  host: c.host,
  port: String(c.port || 22),
  username: c.username,
  password: "",
  web_root: c.web_root || "/public_html",
  daily_limit: String(c.daily_limit || 10),
  monthly_limit: String(c.monthly_limit || 50),
});

type SiteForm = {
  made_site_id: string;
  live_domain: string;
  host: string;
  port: string;
  username: string;
  password: string;
  web_root: string;
  daily_limit: string;
  monthly_limit: string;
};

const BLANK_SITE: SiteForm = {
  made_site_id: "",
  live_domain: "",
  host: "",
  port: "22",
  username: "",
  password: "",
  web_root: "/public_html",
  daily_limit: "10",
  monthly_limit: "50",
};

const toSiteForm = (s: SiteRow): SiteForm => ({
  made_site_id: s.made_site_id,
  live_domain: s.live_domain,
  host: s.host,
  port: String(s.port || 22),
  username: s.username,
  password: "",
  web_root: s.web_root || "/public_html",
  daily_limit: String(s.daily_limit || 10),
  monthly_limit: String(s.monthly_limit || 50),
});

const input = "mt-1 h-10 w-full rounded-md border border-border bg-bg px-3 text-sm text-fg";

export function CustomersPanel({ call, onSignedOut }: { call: Call; onSignedOut: () => void }) {
  const [rows, setRows] = useState<Customer[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState("");
  const [form, setForm] = useState<Form>(BLANK);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ email: string; code: string; link: string } | null>(null);
  const [copied, setCopied] = useState("");
  const [problems, setProblems] = useState<{ store?: string | null; session?: string | null; cred?: string | null; providers?: { email: boolean; sms: boolean; session: boolean; creds: boolean } }>({});
  const [linkOpen, setLinkOpen] = useState(false);
  const [siteForm, setSiteForm] = useState<SiteForm>(BLANK_SITE);
  const [editingSite, setEditingSite] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [owners, setOwners] = useState<{ id: string; name: string }[]>([]);
  const [owner, setOwner] = useState("house");
  const ownerName = (id: string | undefined) => owners.find((o) => o.id === (id || "house"))?.name ?? (id && id !== "house" ? "a white-label site" : "this site");
  const [linkFor, setLinkFor] = useState<Record<string, string>>({});
  const [tempPassword, setTempPassword] = useState<{ email: string; password: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await call<{ customers: Customer[]; accounts?: Account[]; owners?: { id: string; name: string }[]; error?: string; store_problem?: string | null; session_problem?: string | null; cred_problem?: string | null; providers?: { email: boolean; sms: boolean; session: boolean; creds: boolean } }>("customers");
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error((res.data as { error?: string }).error ?? "Could not load customers.");
      setRows(res.data.customers ?? []);
      setAccounts(res.data.accounts ?? []);
      setOwners(res.data.owners ?? []);
      setProblems({ store: res.data.store_problem, session: res.data.session_problem, cred: res.data.cred_problem, providers: res.data.providers });
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load customers.");
    } finally {
      setLoading(false);
    }
  }, [call, onSignedOut]);
  useEffect(() => void load(), [load]);

  function open(id: string) {
    setEditing(id);
    setIssued(null);
    setNotice("");
    setError("");
    const row = rows.find((r) => r.id === id);
    setForm(row ? toForm(row) : BLANK);
    setLinkOpen(false);
    setEditingSite("");
    setSiteForm(BLANK_SITE);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = { ...form, port: Number(form.port), daily_limit: Number(form.daily_limit), monthly_limit: Number(form.monthly_limit), ...(editing === "new" ? { owner } : {}) };
      const res =
        editing === "new"
          ? await call<{ customer?: Customer; error?: string }>("customers", { method: "POST", body })
          : await call<{ customer?: Customer; error?: string }>(`customer/${editing}`, { method: "POST", body });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Could not save.");
      setEditing("");
      setForm(BLANK);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  async function issue(id: string, email: string) {
    setBusy(true);
    setError("");
    try {
      const res = await call<{ code?: string; link?: string; message?: string; error?: string }>(`customer/${id}/code`, { method: "POST", body: {} });
      if (res.status === 401) return onSignedOut();
      if (!res.ok || !res.data.code || !res.data.link) throw new Error(res.data.error ?? "Could not issue a code.");
      setIssued({ email, code: res.data.code, link: res.data.link });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not issue a code.");
    } finally {
      setBusy(false);
    }
  }

  async function testConn() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const id = editing === "new" ? "" : editing;
      if (!id) throw new Error("Save the customer first, then test the connection.");
      const res = await call<{ entries?: string[]; error?: string }>(`customer/${id}/test`, { method: "POST", body: form.password ? { password: form.password } : {} });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Connection failed.");
      setNotice(`Connected. Web root contains: ${(res.data.entries ?? []).slice(0, 20).join(", ") || "(empty)"}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed.");
    } finally {
      setBusy(false);
    }
  }

  async function doImport(id: string) {
    if (!window.confirm("Download safe files from the web root into a new version? This does not change the live site. Protected paths (.htaccess, cgi-bin, mail) are skipped.")) return;
    setBusy(true);
    setError("");
    try {
      const res = await call<{ files?: number; error?: string }>(`customer/${id}/import`, { method: "POST", body: {} });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Import failed.");
      setNotice(`Imported ${res.data.files ?? 0} files into a new version.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  function openLink(customerId: string, site?: SiteRow) {
    setEditing(customerId);
    setLinkOpen(true);
    setEditingSite(site?.id ?? "");
    setSiteForm(site ? toSiteForm(site) : BLANK_SITE);
    setError("");
    setNotice("");
  }

  async function saveSite(event: FormEvent) {
    event.preventDefault();
    if (!editing || editing === "new") return;
    setBusy(true);
    setError("");
    try {
      const body = { ...siteForm, port: Number(siteForm.port), daily_limit: Number(siteForm.daily_limit), monthly_limit: Number(siteForm.monthly_limit) };
      const path = editingSite ? `customer/${editing}/site/${editingSite}` : `customer/${editing}/sites`;
      const res = await call<{ site?: SiteRow; error?: string }>(path, { method: "POST", body });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Could not save the site.");
      setNotice(editingSite ? "Site saved. The password (if entered) is stored encrypted." : "Site linked. The password (if entered) is stored encrypted.");
      setSiteForm(BLANK_SITE);
      setEditingSite("");
      setLinkOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the site.");
    } finally {
      setBusy(false);
    }
  }

  async function testSite(customerId: string, siteId: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await call<{ entries?: string[]; error?: string }>(`customer/${customerId}/site/${siteId}/test`, { method: "POST", body: siteForm.password && editingSite === siteId ? { password: siteForm.password } : {} });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Connection failed.");
      setNotice(`Connected. Web root has ${res.data.entries?.length ?? 0} entries.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed.");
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

  async function accountAction(id: string, action: "link" | "unlink" | "reset" | "disable" | "enable" | "delete", body?: unknown) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await call<{ error?: string; temporary_password?: string; message?: string; account?: Account }>(`account/${id}/${action}`, { method: "POST", body });
      if (res.status === 401) return onSignedOut();
      if (!res.ok) throw new Error(res.data.error ?? "Could not update the account.");
      if (action === "reset" && res.data.temporary_password) {
        setTempPassword({ email: accounts.find((a) => a.id === id)?.email ?? "", password: res.data.temporary_password });
        setNotice(res.data.message ?? "Temporary password issued. It will not be shown again.");
      } else {
        setTempPassword(null);
        setNotice(action === "delete" ? "Account deleted." : "Account updated.");
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the account.");
    } finally {
      setBusy(false);
    }
  }

  const when = (iso: string | null | undefined) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString() : "—");

  const field = (k: keyof Form, label: string, hint = "", type = "text") => (
    <label className="block text-sm font-medium text-ink">
      {label}
      <input type={type} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} className={input} data-customer-field={k} autoComplete={k === "password" ? "new-password" : "off"} />
      {hint ? <span className="mt-1 block text-xs font-normal text-muted">{hint}</span> : null}
    </label>
  );

  return (
    <div data-admin-customers>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl text-ink sm:text-3xl">Customers</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">People who bought a domain and hosting. They sign in at /portal with email and password. Creating an account does not connect a site until you link it here.</p>
        </div>
        <button type="button" onClick={() => open("new")} disabled={busy} data-customer-new className="h-10 rounded-md bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
          New customer
        </button>
      </div>

      {problems.store ? <p role="alert" className="mt-4 rounded-md border border-danger/40 bg-red-50 px-3 py-2 text-sm text-red-900">{problems.store}</p> : null}
      {problems.session ? <p role="alert" className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">{problems.session} You can still create customers. Issuing a login code needs the secret.</p> : null}
      {problems.cred ? <p role="alert" className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">{problems.cred} You can still create customers. Hosting passwords and Test connection need the key.</p> : null}
      {problems.providers && !problems.providers.email ? <p className="mt-4 rounded-md border border-border bg-surface px-3 py-2 text-sm text-muted">Email delivery is off (RESEND_API_KEY missing). Use “Issue login code” and send the code or link yourself.</p> : null}
      {problems.providers && !problems.providers.sms ? <p className="mt-2 text-xs text-muted">SMS codes are off until TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM are set.</p> : null}

      {issued ? (
        <div className="mt-4 rounded-md border border-brand/40 bg-surface px-4 py-3" data-customer-code>
          <p className="text-sm font-medium">One-time code for {issued.email}</p>
          <p className="mt-1 font-mono text-2xl tracking-[0.3em]" data-customer-code-value>{issued.code}</p>
          <p className="mt-2 break-all text-xs text-muted" data-customer-code-link>{issued.link}</p>
          <p className="mt-2 text-xs text-muted">Expires in 10 minutes and can be used once. Copy it now — it will not be shown again.</p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => void copy(issued.code, "code")} className="text-sm underline">{copied === "code" ? "Copied" : "Copy code"}</button>
            <button type="button" onClick={() => void copy(issued.link, "link")} className="text-sm underline">{copied === "link" ? "Copied" : "Copy link"}</button>
          </div>
        </div>
      ) : null}

      {editing ? (
        <form onSubmit={(e) => void save(e)} className="mt-6 space-y-4 rounded-xl border border-border bg-surface p-5" data-customer-form>
          <h2 className="font-display text-xl text-ink">{editing === "new" ? "New customer" : "Edit customer"}</h2>
          {editing === "new" && owners.length > 1 ? (
            <label className="block text-sm" data-customer-owner>
              <span className="font-medium text-ink">Belongs to</span>
              <select value={owner} onChange={(e) => setOwner(e.target.value)} className="mt-1 block h-10 w-full rounded-md border border-border bg-background px-2 text-sm sm:w-80">
                {owners.map((o) => (
                  <option key={o.id} value={o.id}>{o.id === "house" ? `${o.name} (this site)` : `${o.name} (white label)`}</option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-muted">The customer signs in on that site's own address and never sees another site's customers. This cannot be changed later.</span>
            </label>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            {field("name", "Name")}
            {field("email", "Email", "", "email")}
            {field("phone", "Phone (optional)", "Used only if they choose a text-message code.")}
            {field("made_site_id", "Made site id", "16 hex characters, e.g. from /made/…")}
            {field("live_domain", "Live domain", "rocketsalsa.com — no https://")}
          </div>
          <h3 className="pt-2 text-sm font-semibold">Hosting (SFTP)</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {field("host", "Host")}
            {field("port", "Port")}
            {field("username", "Username")}
            <label className="block text-sm font-medium text-ink">
              Password
              <input type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} className={input} data-customer-field="password" autoComplete="new-password" placeholder={editing !== "new" && rows.find((r) => r.id === editing)?.has_password ? "Leave blank to keep the saved password" : ""} />
              <span className="mt-1 block text-xs font-normal text-muted">Stored encrypted. Never shown again after you save.</span>
            </label>
            {field("web_root", "Web root", "Usually /public_html. Media must go under /media/ (this host blocks /img/).")}
            {field("daily_limit", "Daily change limit")}
            {field("monthly_limit", "Monthly change limit")}
          </div>
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          {notice ? <p className="text-sm text-muted">{notice}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} data-customer-save className="h-10 rounded-md bg-brand px-4 text-sm font-semibold text-ink disabled:opacity-40">
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => void testConn()} disabled={busy || editing === "new"} data-customer-test className="h-10 rounded-md border border-border px-4 text-sm">
              Test connection
            </button>
            {editing !== "new" ? (
              <button type="button" onClick={() => void doImport(editing)} disabled={busy} data-customer-import className="h-10 rounded-md border border-border px-4 text-sm">
                Import from host
              </button>
            ) : null}
            <button type="button" onClick={() => setEditing("")} className="h-10 px-3 text-sm underline">
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {editing && editing !== "new" ? (
        <section className="mt-4 rounded-xl border border-border bg-surface p-5" data-customer-sites>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xl text-ink">Sites for this customer</h2>
            <button type="button" onClick={() => openLink(editing)} disabled={busy} data-site-link-new className="h-9 rounded-md border border-border px-3 text-sm font-medium">
              Link another site
            </button>
          </div>
          <p className="mt-1 text-sm text-muted">One email can own several made sites, domains and hosting targets. A site without hosting is preview only (no publish).</p>
          <ul className="mt-3 divide-y divide-border rounded-md border border-border">
            {(rows.find((r) => r.id === editing)?.sites ?? []).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm" data-site-row={s.id}>
                <span className="min-w-0">
                  <span className="font-medium">{s.live_domain || (s.made_site_id ? `made/${s.made_site_id}` : "Unnamed site")}</span>
                  <span className="block text-xs text-muted">
                    {s.host ? `${s.username}@${s.host}:${s.port}` : "no hosting"} · {s.has_password ? "password saved" : "no password"} {s.preview_only ? "· preview only" : ""}
                  </span>
                </span>
                <span className="flex gap-3">
                  <button type="button" onClick={() => openLink(editing, s)} className="text-sm underline">Edit</button>
                  <button type="button" onClick={() => void testSite(editing, s.id)} disabled={busy || !s.host} className="text-sm underline disabled:opacity-40">Test</button>
                </span>
              </li>
            ))}
          </ul>
          {linkOpen ? (
            <form onSubmit={(e) => void saveSite(e)} className="mt-4 space-y-3" data-site-form>
              <h3 className="text-sm font-semibold">{editingSite ? "Edit site" : "Link another site"}</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {(["made_site_id", "live_domain", "host", "port", "username", "web_root", "daily_limit", "monthly_limit"] as const).map((k) => (
                  <label key={k} className="block text-sm font-medium text-ink">
                    {{ made_site_id: "Made site id", live_domain: "Live domain", host: "Host (leave blank for preview only)", port: "Port", username: "Username", web_root: "Web root", daily_limit: "Daily change limit", monthly_limit: "Monthly change limit" }[k]}
                    <input value={siteForm[k]} onChange={(e) => setSiteForm((f) => ({ ...f, [k]: e.target.value }))} className={input} data-site-field={k} autoComplete="off" />
                  </label>
                ))}
                <label className="block text-sm font-medium text-ink">
                  Password
                  <input type="password" value={siteForm.password} onChange={(e) => setSiteForm((f) => ({ ...f, password: e.target.value }))} className={input} data-site-field="password" autoComplete="new-password" placeholder={editingSite ? "Leave blank to keep the saved password" : ""} />
                  <span className="mt-1 block text-xs font-normal text-muted">Stored encrypted. Never shown again.</span>
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} data-site-save className="h-10 rounded-md bg-brand px-4 text-sm font-semibold text-ink disabled:opacity-40">{busy ? "Saving…" : editingSite ? "Save site" : "Link site"}</button>
                <button type="button" onClick={() => { setLinkOpen(false); setEditingSite(""); }} className="h-10 px-3 text-sm underline">Cancel</button>
              </div>
            </form>
          ) : null}
        </section>
      ) : null}

      <div className="mt-6 overflow-x-auto rounded-xl border border-border">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-surface text-xs uppercase text-muted">
            <tr>
              <th className="px-3 py-2">Customer</th>
              <th className="px-3 py-2">Site</th>
              <th className="px-3 py-2">Hosting</th>
              <th className="px-3 py-2">Usage</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td className="px-3 py-4 text-muted" colSpan={5}>Loading…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td className="px-3 py-4 text-muted" colSpan={5}>No customers yet.</td></tr>
            ) : (
              rows.map((c) => (
                <tr key={c.id} className="border-t border-border" data-customer-row={c.id}>
                  <td className="px-3 py-3">
                    <p className="font-medium">{c.name}</p>
                    <p className="text-xs text-muted">{c.email}{c.phone ? ` · ${c.phone}` : ""}</p>
                    {owners.length > 1 ? <p className="text-xs text-muted" data-customer-owner-name>Belongs to {ownerName(c.owner)}</p> : null}
                    <p className="mt-2 md:hidden">
                      <button type="button" onClick={() => open(c.id)} className="mr-3 text-sm underline">Edit</button>
                      <button type="button" onClick={() => void issue(c.id, c.email)} disabled={busy} data-customer-issue={c.id} className="text-sm underline disabled:opacity-40">Issue login code</button>
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    {c.live_domain || "—"}
                    {c.made_site_id ? <span className="block text-xs text-muted">made/{c.made_site_id}</span> : <span className="block text-xs text-muted">no made site (import later)</span>}
                    {(c.site_count ?? 1) > 1 ? <span className="block text-xs font-medium text-ink" data-customer-site-count>{c.site_count} sites</span> : null}
                  </td>
                  <td className="px-3 py-3 text-xs">
                    {c.host ? `${c.username}@${c.host}:${c.port}` : "not set"}
                    <span className="block text-muted">{c.has_password ? "password saved" : "no password yet"} · {c.web_root}</span>
                  </td>
                  <td className="px-3 py-3 text-xs">{c.used_today ?? 0}/{c.daily_limit} today · {c.used_month ?? 0}/{c.monthly_limit} month</td>
                  <td className="hidden px-3 py-3 text-right md:table-cell">
                    <button type="button" onClick={() => open(c.id)} className="mr-2 text-sm underline">Edit</button>
                    <button type="button" onClick={() => void issue(c.id, c.email)} disabled={busy} data-customer-issue={c.id} className="text-sm underline disabled:opacity-40">
                      Issue login code
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-10" data-admin-accounts>
        <h2 className="font-display text-xl text-ink">Registered accounts</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">People who created a portal account. Link an account to a customer to grant access to that customer’s sites. Reset password shows a one-time temporary password here only — the account must change it at the next sign-in.</p>
        {tempPassword ? (
          <div className="mt-4 rounded-md border border-brand/40 bg-surface px-4 py-3" data-account-temp-password>
            <p className="text-sm font-medium">Temporary password for {tempPassword.email}</p>
            <p className="mt-1 break-all font-mono text-lg" data-account-temp-password-value>{tempPassword.password}</p>
            <p className="mt-2 text-xs text-muted">Copy it now — it will not be shown again. The account must change this password at the next sign-in.</p>
            <button type="button" onClick={() => void copy(tempPassword.password, "password")} className="mt-2 text-sm underline">{copied === "password" ? "Copied" : "Copy password"}</button>
          </div>
        ) : null}
        <div className="mt-4 overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="bg-surface text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Email</th>
                <th className="px-3 py-2 font-medium">Created</th>
                <th className="px-3 py-2 font-medium">Last login</th>
                <th className="px-3 py-2 font-medium">Linked</th>
                <th className="px-3 py-2 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-6 text-muted">No registered accounts yet.</td></tr>
              ) : accounts.map((a) => {
                const linkedTo = rows.find((c) => c.id === a.customer_id);
                return (
                  <tr key={a.id} className="border-t border-border align-top" data-admin-account={a.id} data-account-email={a.email}>
                    <td className="px-3 py-3">
                      <span className="font-medium">{a.email}</span>
                      {owners.length > 1 ? <span className="block text-xs text-muted">Signed up on {ownerName(a.owner)}</span> : null}
                      {a.name ? <span className="block text-xs text-muted">{a.name}</span> : null}
                      {a.disabled ? <span className="mt-1 inline-block text-xs font-medium text-red-800">Disabled</span> : null}
                      {a.must_change_password ? <span className="mt-1 block text-xs text-muted">Must change password</span> : null}
                    </td>
                    <td className="px-3 py-3 text-xs">{when(a.created_at)}</td>
                    <td className="px-3 py-3 text-xs">{when(a.last_login_at)}</td>
                    <td className="px-3 py-3 text-xs">
                      {a.linked && linkedTo ? (
                        <span>Yes — {linkedTo.name || linkedTo.email}</span>
                      ) : a.linked ? (
                        <span>Yes</span>
                      ) : (
                        <span>No</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="flex flex-col items-end gap-1">
                        {a.linked ? (
                          <button type="button" disabled={busy} data-account-unlink={a.id} onClick={() => void accountAction(a.id, "unlink")} className="text-sm underline disabled:opacity-40">Unlink</button>
                        ) : (
                          <span className="flex flex-wrap items-center justify-end gap-1">
                            <select value={linkFor[a.id] ?? ""} onChange={(e) => setLinkFor((m) => ({ ...m, [a.id]: e.target.value }))} data-account-link-customer={a.id} className="h-8 max-w-[10rem] rounded-md border border-border bg-bg px-2 text-xs">
                              <option value="">Customer…</option>
                              {rows.filter((c) => (c.owner || "house") === (a.owner || "house")).map((c) => (
                                <option key={c.id} value={c.id}>{c.name || c.email}</option>
                              ))}
                            </select>
                            <button type="button" disabled={busy || !linkFor[a.id]} data-account-link={a.id} onClick={() => void accountAction(a.id, "link", { customer_id: linkFor[a.id] })} className="text-sm underline disabled:opacity-40">Link</button>
                          </span>
                        )}
                        <button type="button" disabled={busy} data-account-reset={a.id} onClick={() => void accountAction(a.id, "reset")} className="text-sm underline disabled:opacity-40">Reset password</button>
                        {a.disabled ? (
                          <button type="button" disabled={busy} data-account-enable={a.id} onClick={() => void accountAction(a.id, "enable")} className="text-sm underline disabled:opacity-40">Enable</button>
                        ) : (
                          <button type="button" disabled={busy} data-account-disable={a.id} onClick={() => void accountAction(a.id, "disable")} className="text-sm underline disabled:opacity-40">Disable</button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          data-account-delete={a.id}
                          onClick={() => { if (window.confirm(`Delete the account for ${a.email}? Sites and the customer row are not deleted.`)) void accountAction(a.id, "delete"); }}
                          className="text-sm underline disabled:opacity-40"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
