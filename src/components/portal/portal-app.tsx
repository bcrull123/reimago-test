import { useBrand } from "@/components/brand-context";
import { isReimagoLook } from "@/lib/site-brand";
import { MarketingConsent, useConsentLabel } from "@/components/marketing-consent";
import { AccountPage } from "@/components/portal-shell/account-page";
import { DnsPage } from "@/components/portal-shell/dns-page";
import { BuilderBox } from "@/components/portal/builder-box";
import { insteadRequest, takeOutRequest } from "@/lib/portal/claude-edit";
import { CodePopup } from "@/components/portal/code-popup";
import { FtpPanel } from "@/components/portal/ftp-panel";
import { CopyPanel, type CopyInfo } from "@/components/portal/copy-panel";
import { TokensBar, type TokenInfo } from "@/components/portal/tokens-bar";
import { AddSite, DeviceFrame, DeviceSwitch, KeepSite, RemoveSite, removeText, type Device, type PlanOffer } from "@/components/portal/site-extras";
import { PortalShell, type ShellPage } from "@/components/portal-shell/portal-shell";
import { useCallback, useEffect, useState, type FormEvent } from "react";

type SiteOption = { id: string; made_site_id: string; live_domain: string; host: string; preview_only: boolean; daily_limit: number; monthly_limit: number; port: number; username: string; web_root: string; has_password: boolean; copy_of?: string; hosting_until?: string; needs_hosting?: boolean; domain_only?: boolean };

type Home = {
  customer: { id: string; name: string; email: string; phone: string; live_domain: string; daily_limit: number; monthly_limit: number };
  site?: SiteOption;
  sites?: SiteOption[];
  pick?: boolean;
  used_today: number;
  used_month: number;
  providers: { email: boolean; sms: boolean };
  baseline?: { ok: boolean; versionId?: string; error?: string };
  latest?: { id: string; n: number; kind: string; summary: string; created_at: string };
  versions: { id: string; n: number; kind: string; summary: string; created_at: string; file_count: number }[];
  requests: { id: string; text: string; status: string; summary: string; preview_version_id: string; published_version_id: string; preview_path?: string; options?: string[]; charged?: number; created_at: string; created_label?: string }[];
  empty?: boolean;
  must_change_password?: boolean;
  account?: { name: string; email: string };
  /** r84: a working copy this site has or is, and the designs on the account that could go on it. */
  /** r85: this login's token balance. */
  tokens?: TokenInfo;
  /** r94: what starting hosting on a free design costs (hosting for a year plus the deposit). */
  offer?: PlanOffer;
  copy?: CopyInfo | null;
  designs?: { look_id: string; label: string }[];
};

type View = "login" | "code" | "picker" | "home" | "preview" | "empty" | "password";

async function call<T>(path: string, init?: { method?: string; body?: unknown; form?: FormData }): Promise<{ ok: boolean; status: number; data: T }> {
  const headers: Record<string, string> = { "x-rmg-portal": "1" };
  let body: BodyInit | undefined;
  if (init?.form) body = init.form;
  else if (init?.body) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  const res = await fetch(`/portal/api/${path}`, { method: init?.method ?? "GET", credentials: "same-origin", headers, body });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

function statusLabel(s: string) {
  if (s === "preview") return "Ready to review";
  if (s === "published") return "Published";
  if (s === "discarded") return "Undone";
  if (s === "failed") return "Could not apply";
  if (s === "question") return "The builder asked";
  if (s === "received") return "Working…";
  return s;
}

export function PortalApp({ authed: startAuthed, loginMode: startMode = "password" }: { authed: boolean; loginMode?: "password" | "code" }) {
  const brand = useBrand();
  const house = isReimagoLook(brand);
  const product = brand.name || (house ? "Reimago" : "your site");
  const [view, setView] = useState<View>(startAuthed ? "home" : "login");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [channel, setChannel] = useState<"email" | "sms">("email");
  const [smsAvailable, setSmsAvailable] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [home, setHome] = useState<Home | null>(null);
  const [text, setText] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [openId, setOpenId] = useState("");
  const [previewPage, setPreviewPage] = useState("");
  const [siteId, setSiteId] = useState("");
  const [sites, setSites] = useState<SiteOption[]>([]);
  const [loginMode, setLoginMode] = useState<"password" | "code">(startMode);
  const [password, setPassword] = useState("");
  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirm, setRegConfirm] = useState("");
  const [regConsent, setRegConsent] = useState(false);
  const [page, setPage] = useState<ShellPage>("sites");
  /** r74: the change being made right now, with the steps reported so far; and the steps of the one just finished. */
  const [working, setWorking] = useState<{ id: string; steps: string[] } | null>(null);
  const [lastSteps, setLastSteps] = useState<string[]>([]);
  // r80: "Edit this change" puts an earlier request back in the message box. `mode` says what sending it does.
  const [draft, setDraft] = useState<{ key: number; text: string; note: string; id: string; mode: "replace" | "instead" | "again"; old: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [confirmStartOver, setConfirmStartOver] = useState(false);
  /** r75: the "Enter code" popup, and whether this login's email has been confirmed yet. */
  const [codePopup, setCodePopup] = useState<{ mode: "verify" | "reset" | "signin"; email: string } | null>(null);
  const [confirmed, setConfirmed] = useState<{ verified: boolean; email: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [forgot, setForgot] = useState(false);
  /** r78: the "Edit FTP" panel on a site hosted elsewhere, and the "add a site hosted elsewhere" box. */
  const [ftpOpen, setFtpOpen] = useState(false);
  // r91 (Bob: "if I clicked on Edit FTP earlier the FTP stays open when I go to work on the site"): the form
  // closes whenever the list of sites is shown again, so it only opens when Edit FTP is pressed.
  useEffect(() => {
    if (view === "picker") setFtpOpen(false);
  }, [view]);
  const [addDomain, setAddDomain] = useState("");
  const [adding, setAdding] = useState(false);
  async function addElsewhere(event: FormEvent) {
    event.preventDefault();
    setError("");
    const res = await call<{ ok?: boolean; error?: string; site_id?: string }>("sites/add", { method: "POST", body: { domain: addDomain } });
    if (!res.ok || !res.data.site_id) return setError(res.data.error ?? "That site could not be added.");
    setAddDomain("");
    setAdding(false);
    setAddOpen(false);
    setNotice("");
    await load(res.data.site_id);
    // Straight on to its server details: that is the next thing they need to type.
    setFtpOpen(true);
  }
  /** r94: the "Add a site" panel on the sites list, and Desktop / Phone on the previews. */
  const [addOpen, setAddOpen] = useState(false);
  const [device, setDevice] = useState<Device>("desktop");
  const downloadForm = (
    <form onSubmit={(e) => void addElsewhere(e)} className="flex flex-col gap-3 sm:flex-row sm:items-end" data-portal-add-elsewhere>
      <label className="block flex-1 text-sm font-medium text-ink">
        The site's address
        <input value={addDomain} onChange={(e) => setAddDomain(e.target.value)} required placeholder="yourbusiness.com" autoCapitalize="none" spellCheck={false} className="mt-1 h-11 w-full rounded-md border border-border bg-bg px-3 text-sm" data-portal-add-domain />
        <span className="mt-1 block text-xs font-normal text-muted">Next we ask for its SFTP login and copy the site in. Publishing later sends your changes straight to that server.</span>
      </label>
      <button type="submit" className="h-11 rounded-md bg-ink px-5 text-sm font-semibold text-bg" data-portal-add-save>Next</button>
    </form>
  );
  const addSiteBox = <AddSite open={addOpen || adding} onOpen={(o) => { setAddOpen(o); if (!o) setAdding(false); setError(""); }} download={downloadForm} onDownload={() => setAdding(true)} />;
  // Asked once when someone is signed in and looking at their sites.
  useEffect(() => {
    if (!confirmed && (view === "picker" || view === "empty" || view === "home")) void refreshConfirmed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  async function refreshConfirmed() {
    const res = await call<{ verified?: boolean; email?: string }>("code/status");
    if (res.ok) setConfirmed({ verified: res.data.verified === true, email: res.data.email ?? "" });
  }
  async function askForCode() {
    if (!confirmed?.email) return;
    setNotice("");
    const res = await call<{ error?: string }>("code/send", { method: "POST", body: {} });
    if (!res.ok) return setError(res.data.error ?? "We could not send a code just now.");
    setCodePopup({ mode: "verify", email: confirmed.email });
  }
  async function sendForgot(event: FormEvent) {
    event.preventDefault();
    setError("");
    const address = email.trim().toLowerCase();
    if (!address) return setError("Type your email address first.");
    const res = await call<{ error?: string }>("forgot", { method: "POST", body: { email: address } });
    if (!res.ok) return setError(res.data.error ?? "We could not send a code just now.");
    setForgot(false);
    setCodePopup({ mode: "reset", email: address });
  }
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [nextConfirm, setNextConfirm] = useState("");
  const consentCopy = useConsentLabel();
  const field = "mt-1 h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

  const load = useCallback(async (chosen?: string) => {
    const want = chosen ?? siteId;
    const path = want ? `me?site=${encodeURIComponent(want)}` : "me";
    const res = await call<Home & { error?: string }>(path);
    if (res.status === 401) {
      setView("login");
      setHome(null);
      return;
    }
    if (!res.ok) {
      setError(res.data.error ?? "Could not load your site.");
      return;
    }
    if (res.data.sites) setSites(res.data.sites);
    setHome(res.data);
    if (res.data.must_change_password) {
      setView("password");
      setError("");
      return;
    }
    if (res.data.empty) {
      setView("empty");
      setError("");
      return;
    }
    // r73 (Bob: "take existing customers to their control panel and have the same three options and the option
    // to work on their site or sites"): signing in always lands on the list of sites, even when there is one.
    if (!want && (res.data.pick || (res.data.sites?.length ?? 0) >= 1)) {
      setView("picker");
      setError("");
      return;
    }
    if (res.data.site?.id) setSiteId(res.data.site.id);
    if (view !== "preview") setView("home");
    setError("");
    const pending = (res.data.requests ?? []).find((r) => r.status === "preview");
    if (pending && (view === "preview" || openId === pending.id)) {
      setOpenId(pending.id);
      if (pending.preview_path) setPreviewPage(pending.preview_path);
    }
  }, [openId, view, siteId]);

  useEffect(() => {
    void call<{ login_mode?: "password" | "code" }>("config").then((res) => {
      if (res.ok && (res.data.login_mode === "code" || res.data.login_mode === "password")) setLoginMode(res.data.login_mode);
    });
    const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
    const e = params.get("e");
    const c = params.get("c");
    if (e) setEmail(e);
    if (e && c && !startAuthed) {
      setCode(c);
      setView("code");
      void (async () => {
        setBusy(true);
        const res = await call<{ error?: string }>("verify", { method: "POST", body: { email: e, code: c } });
        setBusy(false);
        if (res.ok) {
          setView("home");
          if (typeof window !== "undefined") window.history.replaceState({}, "", "/portal");
          await load();
        } else {
          setError(res.data.error ?? "That code is not valid.");
        }
      })();
    } else if (startAuthed) {
      void load();
    }
    // run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function sendCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await call<{ message?: string; error?: string; providers?: unknown; sms_available?: boolean }>("login", { method: "POST", body: { email, channel } });
    setBusy(false);
    if (!res.ok) return setError(res.data.error ?? "Could not send a code.");
    setSmsAvailable(Boolean(res.data.sms_available));
    setMessage(res.data.message ?? "If that email is on file, we sent a sign-in code. It expires in 10 minutes.");
    setView("code");
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await call<{ error?: string }>("verify", { method: "POST", body: { email, code } });
    setBusy(false);
    if (!res.ok) return setError(res.data.error ?? "That code is not valid.");
    setView("home");
    await load();
  }

  async function signOut() {
    await call("logout", { method: "POST" }).catch(() => undefined);
    setHome(null);
    setView("login");
    setPage("sites");
    setCode("");
    setMessage("");
  }

  async function signInPassword(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await call<{ error?: string; must_change_password?: boolean }>("password-login", { method: "POST", body: { email, password } });
    setBusy(false);
    if (!res.ok) return setError(res.data.error ?? "Email or password is wrong.");
    setPassword("");
    await load();
  }

  async function register(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await call<{ error?: string }>("register", {
      method: "POST",
      body: {
        name: regName,
        email: regEmail,
        password: regPassword,
        confirm: regConfirm,
        marketing_consent: regConsent,
        marketing_consent_text: consentCopy.text,
        marketing_consent_version: consentCopy.version,
      },
    });
    setBusy(false);
    if (!res.ok) return setError(res.data.error ?? "Could not create the account.");
    setRegPassword("");
    setRegConfirm("");
    const created = regEmail.trim().toLowerCase();
    await load();
    // r75: a new login is asked to confirm its email straight away, in the popup. It can be closed and done later.
    const sent = await call<{ error?: string }>("code/send", { method: "POST", body: {} });
    setConfirmed({ verified: false, email: created });
    if (sent.ok) setCodePopup({ mode: "verify", email: created });
  }

  async function saveNewPassword(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await call<{ error?: string }>("password", { method: "POST", body: { current: currentPassword, next: nextPassword, confirm: nextConfirm } });
    setBusy(false);
    if (!res.ok) return setError(res.data.error ?? "Could not change the password.");
    setCurrentPassword("");
    setNextPassword("");
    setNextConfirm("");
    await load();
  }

  /**
   * r74: send a change to the builder. The server answers at once and does the work in the background; this
   * watches the request every two seconds and shows each step it reports, then opens the result to review.
   */
  async function sendChange(typed: string, files: File[]): Promise<boolean> {
    setError("");
    setLastSteps([]);
    let wish = typed;
    if (draft) {
      // Editing the newest waiting change replaces it; editing an older one asks the builder to do it differently.
      if (draft.mode === "replace") await call(`request/${draft.id}/discard`, { method: "POST", body: {} });
      if (draft.mode === "instead") wish = insteadRequest(draft.old, typed).slice(0, 800);
      setDraft(null);
    }
    const form = new FormData();
    form.set("text", wish);
    if (siteId) form.set("site", siteId);
    for (const f of files) form.append("files", f);
    setWorking({ id: "", steps: [files.length ? `Sending your request and ${files.length} file${files.length === 1 ? "" : "s"}` : "Sending your request"] });
    const res = await call<{ error?: string; working?: boolean; request?: Home["requests"][number]; previewPath?: string }>("request", { method: "POST", form });
    if (!res.ok || !res.data.request?.id) {
      setWorking(null);
      setError(res.data.error ?? "Could not start that change.");
      return false;
    }
    const id = res.data.request.id;
    const open = async (path?: string) => {
      await load();
      setOpenId(id);
      setPreviewPage(path || "index.html");
      setView("preview");
    };
    if (!res.data.working && res.data.request.status === "question") {
      setWorking(null);
      await load();
      return true;
    }
    if (!res.data.working) {
      setWorking(null);
      await open(res.data.request.preview_path || res.data.previewPath);
      return true;
    }
    let steps = ["Sending your request", "Starting"];
    setWorking({ id, steps });
    const started = Date.now();
    const tick = async () => {
      const now = await call<Home>(siteId ? `me?site=${encodeURIComponent(siteId)}` : "me");
      const req = now.ok ? (now.data.requests ?? []).find((r) => r.id === id) : undefined;
      if (req?.status === "received" && req.summary && req.summary !== steps[steps.length - 1]) {
        steps = [...steps, req.summary];
        setWorking({ id, steps });
      }
      if (req && req.status === "preview") {
        setLastSteps([...steps, "Ready for you to look at"]);
        setWorking(null);
        await open(req.preview_path);
        return;
      }
      if (req && req.status === "question") {
        // r80: the builder changed nothing and asked something. The question shows in the message box.
        setLastSteps([]);
        setWorking(null);
        if (now.ok) setHome(now.data);
        return;
      }
      if (req && req.status === "failed") {
        setLastSteps(steps);
        setWorking(null);
        setError(req.summary || "That change could not be made. Nothing on your site was changed.");
        await load();
        return;
      }
      if (Date.now() - started > 8 * 60_000) {
        setLastSteps(steps);
        setWorking(null);
        setError("This is taking longer than it should. Check your requests below in a minute, or try again.");
        return;
      }
      window.setTimeout(() => void tick(), 2000);
    };
    window.setTimeout(() => void tick(), 1500);
    return true;
  }

  async function act(id: string, what: "approve" | "discard") {
    setBusy(true);
    setError("");
    const res = await call<{ error?: string; liveOk?: boolean; uploaded?: number }>(`request/${id}/${what}`, { method: "POST", body: {} });
    setBusy(false);
    if (!res.ok) return setError(res.data.error ?? "That did not work.");
    if (what === "approve" && res.data.liveOk === false) setError("The files were uploaded, but the live site did not respond yet. Give it a minute and check the live URL.");
    if (what === "discard") {
      // r77: undoing the newest change falls back to the one before it, when there is one still waiting.
      const now = await call<Home>(siteId ? `me?site=${encodeURIComponent(siteId)}` : "me");
      const before = now.ok ? (now.data.requests ?? []).find((r) => r.status === "preview") : undefined;
      if (before) {
        setHome(now.data);
        setOpenId(before.id);
        setPreviewPage(before.preview_path || "index.html");
        setView("preview");
        return;
      }
    }
    setView("home");
    await load();
    // r86 (Bob published to rocketsalsa.com and could not tell it had gone: his browser showed a saved copy).
    if (what === "approve") setNotice(`Published to ${home?.site?.live_domain ?? "your site"}${res.data.uploaded ? `: ${res.data.uploaded} file${res.data.uploaded === 1 ? "" : "s"} uploaded` : ""}. If you still see the old page there, press Ctrl+F5 (Cmd+Shift+R on a Mac): your browser may be showing a saved copy.`);
  }

  /**
   * r81 (Bob: "I can't back up if I screw up. We need Start Chat Over, Undo Last Change and Publish Site in that
   * order"). Start chat over drops every change that has not been published and empties the message box. The live
   * site is not touched.
   */
  async function startOver() {
    setConfirmStartOver(false);
    setBusy(true);
    setError("");
    setDraft(null);
    setLastSteps([]);
    for (const r of home?.requests ?? []) {
      if (r.status === "preview" || r.status === "question") await call(`request/${r.id}/${r.status === "preview" ? "discard" : "remove"}`, { method: "POST", body: {} });
    }
    setBusy(false);
    setResetKey((k) => k + 1);
    setView("home");
    await load();
  }

  async function rollback(versionId: string) {
    if (!window.confirm("Roll the live site back to this earlier version? The current live files will be backed up first.")) return;
    setBusy(true);
    setError("");
    const res = await call<{ error?: string }>(`rollback/${versionId}`, { method: "POST", body: {} });
    setBusy(false);
    if (!res.ok) return setError(res.data.error ?? "Rollback did not finish.");
    await load();
  }

  /**
   * r80 (Bob: "on the history at the bottom there should be links to Delete this Change, Edit this Change";
   * "some build on each other so Claude needs to come back with questions and suggestions").
   * The newest waiting change is simply undone. One that never reached the site is taken off the list. Anything
   * else (an older waiting change, or one already published) is handed to the builder, which takes it out as a
   * new change to review, and asks first when later changes were built on it.
   */
  function kindOf(r: Home["requests"][number]): "newest" | "gone" | "built" | "busy" {
    if (r.status === "received") return "busy";
    if (r.status === "failed" || r.status === "discarded" || r.status === "question") return "gone";
    const newest = (home?.requests ?? []).find((x) => x.status === "preview");
    return newest?.id === r.id ? "newest" : "built";
  }
  async function deleteChange(r: Home["requests"][number]) {
    setConfirmDelete("");
    const kind = kindOf(r);
    if (kind === "newest") return act(r.id, "discard");
    if (kind === "gone") {
      const res = await call<{ error?: string }>(`request/${r.id}/remove`, { method: "POST", body: {} });
      if (!res.ok) return setError(res.data.error ?? "That did not work.");
      return load();
    }
    if (kind === "built") void sendChange(takeOutRequest(r.text).slice(0, 800), []);
  }
  function editChange(r: Home["requests"][number]) {
    const kind = kindOf(r);
    setConfirmDelete("");
    setDraft({
      key: Date.now(),
      id: r.id,
      old: r.text,
      text: r.text,
      mode: kind === "newest" ? "replace" : kind === "built" ? "instead" : "again",
      note: kind === "newest" ? "Editing your last change. Sending this replaces it." : kind === "built" ? "Editing an earlier change. The builder will redo it your new way, and ask first if later changes depend on it." : "Trying this one again. Change the wording if you like.",
    });
  }

  /** r77: what has been asked for on this site, newest first. Shown on the site's page and on the review screen. */
  const waitingCount = (home?.requests ?? []).filter((r) => r.status === "preview").length;
  const historyList = home ? (
    <section className="mt-8" data-portal-history>
      <h2 className="font-display text-2xl text-ink">History</h2>
      {home.requests.length === 0 ? <p className="mt-2 text-sm text-muted">Nothing yet. What you ask for shows up here.</p> : null}
      <ul className="mt-3 space-y-2">
        {home.requests.map((r) => (
          <li key={r.id} className="rounded-lg border border-border bg-surface px-4 py-3" data-portal-request={r.id} data-portal-status={r.status}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium">{r.text}</p>
              <span className="text-xs uppercase tracking-wide text-muted">{r.status === "preview" ? "Waiting to be published" : statusLabel(r.status)}</span>
            </div>
            {r.summary ? <p className="mt-1 text-sm text-muted">{r.summary}</p> : null}
            <p className="mt-1 text-xs text-muted">{r.created_label || r.created_at}{r.charged ? ` · Used $${(Math.round(r.charged / 10) / 100).toFixed(2)}` : ""}</p>
            {r.status !== "received" ? (
              <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-portal-request-links>
                <button type="button" className="underline disabled:opacity-40" disabled={busy || Boolean(working)} onClick={() => editChange(r)} data-portal-edit-change>Edit this change</button>
                {confirmDelete === r.id ? (
                  <span className="flex flex-wrap items-center gap-x-3" data-portal-delete-confirm>
                    <span className="text-muted">{kindOf(r) === "built" ? (r.status === "published" ? "This is on your live site. The builder will take it out for you to review:" : "Other changes were made after this one. The builder will take it out and check with you:") : kindOf(r) === "newest" ? "Take this change back out?" : "Take this off the list?"}</span>
                    <button type="button" className="font-semibold underline" disabled={busy || Boolean(working)} onClick={() => void deleteChange(r)} data-portal-delete-yes>Yes, delete it</button>
                    <button type="button" className="underline" onClick={() => setConfirmDelete("")}>Keep it</button>
                  </span>
                ) : (
                  <button type="button" className="underline disabled:opacity-40" disabled={busy || Boolean(working)} onClick={() => setConfirmDelete(r.id)} data-portal-delete-change>Delete this change</button>
                )}
              </p>
            ) : null}
            {r.status === "preview" && view !== "preview" ? (
              <button type="button" onClick={() => { const newest = home.requests.find((x) => x.status === "preview") ?? r; setOpenId(newest.id); setPreviewPage(newest.preview_path || "index.html"); setView("preview"); }} className="mt-2 text-sm font-medium underline">
                Review and publish
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  // r80: the builder's unanswered question is the newest thing on the list.
  const pendingAsk = home?.requests[0]?.status === "question" ? { text: home.requests[0].summary, options: home.requests[0].options ?? [] } : null;
  const open = home?.requests.find((r) => r.id === openId);
  const openPath = (previewPage || open?.preview_path || "index.html").replace(/^\/+/, "");
  const previewUrl = open?.preview_version_id ? `/portal/preview/${open.preview_version_id}/${openPath}` : "";

  const signedIn = view !== "login" && view !== "code";
  const forceSites = view === "password" || Boolean(home?.must_change_password);
  const showSiteMain = !signedIn || page === "sites" || forceSites;

  const main = (
      <main className={`mx-auto w-full min-w-0 max-w-4xl px-4 py-8 ${signedIn && !showSiteMain ? "hidden" : ""}`}>
        {view === "login" || view === "code" ? (
          <div className="mx-auto w-full min-w-0 max-w-md space-y-6">
          {loginMode === "password" && view !== "code" ? (
            <>
              {forgot ? (
                <form onSubmit={(e) => void sendForgot(e)} className="rounded-xl border-2 border-ink bg-surface p-6" data-portal-forgot-form>
                  <h1 className="font-display text-2xl text-ink">Forgot your password?</h1>
                  <p className="mt-2 text-sm text-muted">Type your email. We send a 6-digit code, you type it here and choose a new password.</p>
                  <label className="mt-4 block text-sm font-medium">
                    Email
                    <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={field} autoComplete="email" data-portal-forgot-email />
                  </label>
                  <div className="mt-4 flex items-center gap-4">
                    <button type="submit" className="h-11 rounded-md bg-ink px-5 text-sm font-semibold text-bg" data-portal-forgot-send>Email me a code</button>
                    <button type="button" onClick={() => setForgot(false)} className="text-sm underline">Cancel</button>
                  </div>
                </form>
              ) : null}
              <div className={`rounded-xl border border-border bg-surface p-6 ${forgot ? "hidden" : ""}`} data-portal-login>
                <h1 className="font-display text-2xl text-ink">Sign in</h1>
                <p className="mt-2 text-sm text-muted">Use the email and password for your account.</p>
                <form onSubmit={(e) => void signInPassword(e)} className="mt-5 space-y-3">
                  <label className="block text-sm font-medium">
                    Email
                    <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} data-portal-email className={field} autoComplete="email" />
                  </label>
                  <label className="block text-sm font-medium">
                    Password
                    <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} data-portal-password className={field} autoComplete="current-password" />
                    <button type="button" onClick={() => { setForgot(true); setError(""); }} className="mt-1.5 text-sm font-normal underline" data-portal-forgot>Forgot your password?</button>
                  </label>
                  <button type="submit" disabled={busy || !email || !password} data-portal-signin className="h-11 w-full rounded-md bg-brand text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
                    {busy ? "Signing in…" : "Sign in"}
                  </button>
                </form>
                {/* r85: no password needed. A six-digit code to the email signs them in (and makes the login the first time). */}
                <button
                  type="button"
                  disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}
                  onClick={async () => {
                    setError("");
                    const address = email.trim().toLowerCase();
                    const res = await call<{ error?: string }>("start", { method: "POST", body: { email: address } });
                    if (!res.ok) return setError(res.data.error ?? "We could not send a code just now.");
                    setCodePopup({ mode: "signin", email: address });
                  }}
                  className="mt-3 h-11 w-full rounded-md border-2 border-ink text-sm font-semibold text-ink disabled:opacity-40"
                  data-portal-code-signin
                >
                  Email me a code instead
                </button>
                <p className="mt-2 text-xs text-muted">New here? Type your email and press this. No password needed.</p>
              </div>
              <div className="rounded-xl border border-border bg-surface p-6" data-portal-register>
                <h2 className="font-display text-2xl text-ink">Create account</h2>
                <p className="mt-2 text-sm text-muted">Creating an account does not connect any sites. Your account manager will do that.</p>
                <form onSubmit={(e) => void register(e)} className="mt-5 space-y-3">
                  <label className="block text-sm font-medium">
                    Name <span className="font-normal text-faint">(optional)</span>
                    <input type="text" value={regName} onChange={(e) => setRegName(e.target.value)} data-portal-register-name className={field} autoComplete="name" maxLength={80} />
                  </label>
                  <label className="block text-sm font-medium">
                    Email
                    <input type="email" required value={regEmail} onChange={(e) => setRegEmail(e.target.value)} data-portal-register-email className={field} autoComplete="email" />
                  </label>
                  <label className="block text-sm font-medium">
                    Password
                    <input type="password" required minLength={10} value={regPassword} onChange={(e) => setRegPassword(e.target.value)} data-portal-register-password className={field} autoComplete="new-password" />
                    <span className="mt-1 block text-xs font-normal text-muted">At least 10 characters.</span>
                  </label>
                  <label className="block text-sm font-medium">
                    Confirm password
                    <input type="password" required minLength={10} value={regConfirm} onChange={(e) => setRegConfirm(e.target.value)} data-portal-register-confirm className={field} autoComplete="new-password" />
                  </label>
                  <MarketingConsent id="portal-marketing-consent" checked={regConsent} onChange={setRegConsent} />
                  <button type="submit" disabled={busy || !regEmail || !regPassword} data-portal-register-submit className="h-11 w-full rounded-md bg-brand text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
                    {busy ? "Creating…" : "Create account"}
                  </button>
                </form>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-border bg-surface p-6" data-portal-login>
              <h1 className="font-display text-2xl text-ink">Sign in to manage your site</h1>
              <p className="mt-2 text-sm text-muted">We will send a one-time 6-digit code. No password.</p>
              {view === "login" ? (
                <form onSubmit={(e) => void sendCode(e)} className="mt-5 space-y-3">
                  <label className="block text-sm font-medium">
                    Email
                    <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} data-portal-email className={field} autoComplete="email" />
                  </label>
                  {smsAvailable ? (
                    <fieldset className="text-sm">
                      <legend className="font-medium">Send the code by</legend>
                      <label className="mt-2 mr-4 inline-flex items-center gap-2">
                        <input type="radio" name="channel" checked={channel === "email"} onChange={() => setChannel("email")} /> Email
                      </label>
                      <label className="mt-2 inline-flex items-center gap-2">
                        <input type="radio" name="channel" checked={channel === "sms"} onChange={() => setChannel("sms")} /> Text message
                      </label>
                    </fieldset>
                  ) : null}
                  <button type="submit" disabled={busy || !email} data-portal-send className="h-11 w-full rounded-md bg-brand text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
                    {busy ? "Sending…" : "Send code"}
                  </button>
                </form>
              ) : (
                <form onSubmit={(e) => void verify(e)} className="mt-5 space-y-3">
                  {message ? <p className="text-sm text-muted" data-portal-sent>{message}</p> : null}
                  <label className="block text-sm font-medium">
                    6-digit code
                    <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} data-portal-code className={`${field} text-center text-lg tracking-[0.4em]`} autoComplete="one-time-code" />
                  </label>
                  <button type="submit" disabled={busy || code.length !== 6} data-portal-verify className="h-11 w-full rounded-md bg-brand text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
                    {busy ? "Signing in…" : "Sign in"}
                  </button>
                  <button type="button" onClick={() => { setView("login"); setError(""); }} className="w-full text-sm text-muted hover:text-fg">
                    Use a different email
                  </button>
                </form>
              )}
            </div>
          )}
          {error ? (
            <p role="alert" data-portal-error className="mt-4 break-words rounded-md border border-danger/40 bg-red-50 px-3 py-2 text-sm text-red-900">
              {error}
            </p>
          ) : null}
          </div>
        ) : null}

        {view === "empty" ? (
          <div className="mx-auto max-w-lg rounded-xl border border-border bg-surface p-6" data-portal-empty>
            {home?.tokens ? <TokensBar logoUrl={brand.logoUrl} tokens={home.tokens} onChanged={() => void load()} /> : null}
            {confirmed && !confirmed.verified ? (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-ink bg-surface px-4 py-3" data-portal-confirm-banner>
                <p className="text-sm text-fg"><strong>Confirm your email.</strong> Then every site you have built with {confirmed.email} shows up here.</p>
                <button type="button" onClick={() => void askForCode()} className="h-10 rounded-md bg-ink px-4 text-sm font-semibold text-bg" data-portal-confirm-start>Email me a code</button>
              </div>
            ) : null}
            {notice ? <p className="mb-4 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status" data-portal-notice>{notice}</p> : null}
            <h1 className="font-display text-3xl text-ink">No sites yet</h1>
            <p className="mt-3 text-sm text-muted">{home?.account?.email ? `Signed in as ${home.account.email}. ` : ""}Sites you build with this email show up here.</p>
            {addSiteBox}
          </div>
        ) : null}

        {view === "password" ? (
          <div className="mx-auto max-w-md rounded-xl border border-border bg-surface p-6" data-portal-password-form>
            <h1 className="font-display text-2xl text-ink">Change password</h1>
            <p className="mt-2 text-sm text-muted">{home?.must_change_password ? "Please choose a new password before continuing." : "Choose a new password for this account."}</p>
            <form onSubmit={(e) => void saveNewPassword(e)} className="mt-5 space-y-3">
              <label className="block text-sm font-medium">
                Current password
                <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} data-portal-password-current className={field} autoComplete="current-password" />
              </label>
              <label className="block text-sm font-medium">
                New password
                <input type="password" required minLength={10} value={nextPassword} onChange={(e) => setNextPassword(e.target.value)} data-portal-password-next className={field} autoComplete="new-password" />
                <span className="mt-1 block text-xs font-normal text-muted">At least 10 characters.</span>
              </label>
              <label className="block text-sm font-medium">
                Confirm new password
                <input type="password" required minLength={10} value={nextConfirm} onChange={(e) => setNextConfirm(e.target.value)} data-portal-password-confirm className={field} autoComplete="new-password" />
              </label>
              <button type="submit" disabled={busy || !currentPassword || !nextPassword} data-portal-password-save className="h-11 w-full rounded-md bg-brand text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
                {busy ? "Saving…" : "Save password"}
              </button>
              {!home?.must_change_password ? (
                <button type="button" onClick={() => void load()} className="w-full text-sm text-muted hover:text-fg">
                  Cancel
                </button>
              ) : null}
            </form>
          </div>
        ) : null}

        {view === "picker" ? (
          <div data-portal-picker className="mx-auto max-w-2xl">
            {confirmed && !confirmed.verified ? (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-ink bg-surface px-4 py-3" data-portal-confirm-banner>
                <p className="text-sm text-fg"><strong>Confirm your email.</strong> Then every site you have built with {confirmed.email} shows up here.</p>
                <button type="button" onClick={() => void askForCode()} className="h-10 rounded-md bg-ink px-4 text-sm font-semibold text-bg" data-portal-confirm-start>Email me a code</button>
              </div>
            ) : null}
            {notice ? <p className="mb-4 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status" data-portal-notice>{notice}</p> : null}
            {home?.tokens ? <TokensBar logoUrl={brand.logoUrl} tokens={home.tokens} onChanged={() => void load()} /> : null}
            <h1 className="font-display text-3xl text-ink">Your sites</h1>
            <p className="mt-2 text-sm text-muted">{home?.account?.email || home?.customer?.email ? `Signed in as ${home?.account?.email || home?.customer?.email}. ` : ""}Open a site to change it, or start something new.</p>
            <ul className="mt-5 space-y-2">
              {(sites.length ? sites : home?.sites ?? []).map((s) => {
                const free = Boolean(s.live_domain) && typeof window !== "undefined" && s.live_domain.endsWith(`.${window.location.hostname.replace(/^www\./, "")}`);
                return (
                  <li key={s.id} className="rounded-xl border border-border bg-surface px-4 py-3" data-portal-site-row>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{s.live_domain || (s.made_site_id ? `Preview ${s.made_site_id.slice(0, 8)}` : "Untitled site")}</span>
                        <span className="block text-xs text-muted">{s.copy_of ? `Working copy of ${s.copy_of}` : s.host && s.host !== "this-server" ? "Hosted elsewhere. Connected." : s.host !== "this-server" && !s.made_site_id ? "Hosted elsewhere. Not connected yet." : s.domain_only ? "Domain only. No hosting yet." : !s.made_site_id ? "Domain and hosting. No site built yet." : free ? (s.hosting_until ? "Live on a free address." : "Live on a free address. Hosting not started.") : s.preview_only ? "Preview only" : "Live on its own name"}{s.hosting_until ? ` Hosting paid until ${new Date(s.hosting_until).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Chicago" })}.` : ""}</span>
                      </span>
                      <span className="flex flex-wrap items-center gap-2">
                        {s.live_domain ? <a href={`https://${s.live_domain}/`} target="_blank" rel="noreferrer" className="rounded-md border border-border px-3 py-2 text-sm">View</a> : null}
                        {free && s.made_site_id ? <a href={`/order?look=${s.made_site_id}`} className="rounded-md border border-border px-3 py-2 text-sm" data-portal-get-domain>Get its own domain</a> : null}
                        {/* r82 (Bob: "have something like connect this site in the list of sites to manage for external sites"). */}
                        {!s.host && !s.made_site_id ? (
                          <button type="button" onClick={() => { setFtpOpen(true); void load(s.id); }} data-portal-pick={s.id} data-portal-connect className="rounded-md bg-ink px-3 py-2 text-sm font-semibold text-bg">Connect this site</button>
                        ) : s.made_site_id || s.copy_of || (s.host && s.host !== "this-server") ? (
                          <>
                            {/* r89 (Bob: "Edit FTP should be on the bar when you click on sites"). */}
                            {s.host && s.host !== "this-server" && !s.copy_of ? <button type="button" onClick={() => { setFtpOpen(true); void load(s.id); }} data-portal-row-ftp className="rounded-md border border-ink px-3 py-2 text-sm font-semibold text-ink">Edit FTP</button> : null}
                            <button type="button" onClick={() => void load(s.id)} data-portal-pick={s.id} className="rounded-md bg-ink px-3 py-2 text-sm font-semibold text-bg">Work on this site</button>
                          </>
                        ) : s.domain_only ? null : (
                          <>
                            {s.host === "this-server" ? <a href="/" className="rounded-md border border-border px-3 py-2 text-sm">Build a full site</a> : null}
                            <button type="button" onClick={() => void load(s.id)} data-portal-pick={s.id} className="rounded-md bg-ink px-3 py-2 text-sm font-semibold text-bg">Work on this page</button>
                          </>
                        )}
                      </span>
                    </div>
                    {s.needs_hosting && home?.offer ? (
                      <KeepSite siteId={s.id} domain={s.live_domain} nameOnly={Boolean(s.domain_only)} offer={home.offer} tokenName={home.tokens?.name ?? "gas"} practice={Boolean(home.tokens?.practice)} verified={Boolean(home.tokens?.verified)} onDone={(m) => { setNotice(m); setError(""); void load(""); }} />
                    ) : null}
                    <div className="mt-1 flex flex-wrap justify-end">
                      <RemoveSite siteId={s.id} domain={s.live_domain || "The site"} warning={removeText(s, free)} onRemoved={(d) => { setNotice(`${d} was removed from your list.`); setError(""); if (siteId === s.id) setSiteId(""); void load(""); }} onError={(m) => setError(m)} />
                    </div>
                  </li>
                );
              })}
            </ul>
            {addSiteBox}
          </div>
        ) : null}

        {view === "home" && home ? (
          <div data-portal-home>
            {home.tokens ? <TokensBar logoUrl={brand.logoUrl} key={`${home.site?.id}-${home.tokens.balance <= 0}`} tokens={home.tokens} onChanged={() => void load(home.site?.id)} startOpen={home.tokens.verified && home.tokens.balance <= 0} /> : null}
            {(() => {
              // r94: a free design is asked, once, to start hosting and put the deposit in.
              const row = sites.find((x) => x.id === home.site?.id);
              return row?.needs_hosting && home.offer ? (
                <div className="mb-5">
                  <KeepSite siteId={row.id} domain={row.live_domain} nameOnly={Boolean(row.domain_only)} offer={home.offer} tokenName={home.tokens?.name ?? "gas"} practice={Boolean(home.tokens?.practice)} verified={Boolean(home.tokens?.verified)} onDone={(m) => { setNotice(m); setError(""); void load(row.id); }} />
                </div>
              ) : null;
            })()}
            <div className="rounded-xl border border-border bg-surface p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm text-muted">{home.copy?.role === "working" ? "Working copy" : home.site?.preview_only ? "Preview only" : "Your live site"}</p>
                  <h1 className="font-display text-3xl text-ink">{home.site?.live_domain || home.customer.live_domain || home.customer.name}</h1>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {/* r78 (Bob: "Edit FTP should be a button on the site bar… only for those [who] don't host with us"). */}
                  {home.site && home.site.host !== "this-server" ? (
                    <button type="button" onClick={() => setFtpOpen((o) => !o)} data-portal-edit-ftp className="h-9 rounded-full bg-[#141414] px-4 text-sm font-semibold text-white">
                      {home.site.host ? "Edit FTP" : "Connect this site"}
                    </button>
                  ) : null}
                  {sites.length >= 1 ? (
                    <button type="button" onClick={() => setView("picker")} data-portal-switch-site className="text-sm underline">
                      ← Your sites
                    </button>
                  ) : null}
                </div>
              </div>
              {home.site && home.site.host !== "this-server" && (ftpOpen || !home.site.host) ? (
                <FtpPanel
                  key={home.site.id}
                  siteId={home.site.id}
                  domain={home.site.live_domain}
                  host={home.site.host}
                  port={home.site.port}
                  username={home.site.username}
                  webRoot={home.site.web_root}
                  hasPassword={home.site.has_password}
                  onClose={() => setFtpOpen(false)}
                  onSaved={(message) => {
                    setFtpOpen(false);
                    setNotice(message);
                    void load(home.site!.id);
                  }}
                />
              ) : null}
              {/* r84: a connected site hosted elsewhere can get a working copy; a working copy shows where it stands. */}
              {home.site && (home.copy?.role === "working" || (home.site.host && home.site.host !== "this-server")) ? (
                <CopyPanel
                  key={home.site.id}
                  call={call}
                  siteId={home.site.id}
                  domain={home.site.live_domain}
                  copy={home.copy ?? null}
                  designs={home.designs ?? []}
                  waiting={(home.requests ?? []).filter((r) => r.status === "preview").length}
                  gas={home.tokens ? { estimate: home.tokens.design_estimate ?? 3500, empty: home.tokens.balance <= 0 } : undefined}
                  onOpen={(id) => void load(id)}
                  onChanged={() => void load(home.site!.id)}
                />
              ) : null}
              {notice && view === "home" ? <p className="mt-3 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status" data-portal-notice>{notice}</p> : null}
              {home.site?.preview_only && home.site.host ? (
                <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-portal-preview-only>
                  This site is preview only until hosting details are added. You can review previews here, but publishing and rollback are off.
                </p>
              ) : null}
              {(home.site?.live_domain || home.customer.live_domain) ? (
                <a href={`https://${home.site?.live_domain || home.customer.live_domain}`} target="_blank" rel="noreferrer" data-portal-live className="mt-1 inline-block text-sm font-medium text-ink underline">
                  https://{home.site?.live_domain || home.customer.live_domain}
                </a>
              ) : null}
              <p className="mt-2 text-sm text-muted">
                {home.latest ? `Latest version: ${home.latest.kind} #${home.latest.n}` : "No published version yet."}
                {" · "}
                {home.used_today}/{home.site?.daily_limit || home.customer.daily_limit} changes today, {home.used_month}/{home.site?.monthly_limit || home.customer.monthly_limit} this month.
              </p>
              {home.latest ? (
                <>
                  <p className="mt-3 flex items-center gap-3 text-sm text-muted">See it as: <DeviceSwitch device={device} onChange={setDevice} /></p>
                  <DeviceFrame device={device}>
                    <iframe title="Current site preview" src={`/portal/preview/${home.latest.id}/index.html`} className={device === "phone" ? "h-[42rem] w-full" : "h-[28rem] w-full"} data-portal-current-preview />
                  </DeviceFrame>
                </>
              ) : home.baseline && !home.baseline.ok ? (
                <p className="mt-3 text-sm text-muted">{home.baseline.error}</p>
              ) : null}
            </div>

            <BuilderBox
              siteName={home.site?.live_domain || home.customer.live_domain || "your site"}
              working={Boolean(working)}
              steps={working?.steps ?? lastSteps}
              disabled={busy}
              onSend={sendChange}
              ask={pendingAsk}
              draft={draft}
              onDropDraft={() => setDraft(null)}
              resetKey={resetKey}
            />

            {historyList}

            {home.versions.length ? (
              <section className="mt-8" data-portal-versions>
                <h2 className="font-display text-2xl text-ink">Published versions</h2>
                <ul className="mt-3 space-y-2">
                  {home.versions.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-4 py-3">
                      <p className="text-sm">
                        #{v.n} · {v.kind} · {v.file_count} files
                        <span className="block text-xs text-muted">{v.summary}</span>
                      </p>
                      {!home.site?.preview_only && (v.kind === "published" || v.kind === "baseline" || v.kind === "import") ? (
                        <button type="button" onClick={() => void rollback(v.id)} disabled={busy} className="text-sm underline disabled:opacity-40">
                          Roll back to this
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}

        {view === "preview" && open ? (
          <div data-portal-preview>
            <button type="button" onClick={() => setView("home")} className="text-sm text-muted hover:text-fg">
              ← Back to your site
            </button>
            <h1 className="mt-3 font-display text-3xl text-ink">Review your changes</h1>
            <p className="mt-2 text-sm" data-portal-summary>
              <strong>You asked:</strong> {open.text}
            </p>
            <p className="mt-1 text-sm text-muted" data-portal-change-summary>{open.summary || "A preview of the updated site is ready below. Nothing has been published yet."}</p>
            {open.preview_path && open.preview_path !== "index.html" ? (
              <p className="mt-2 text-sm" data-portal-preview-page>
                Showing the changed page so you can review it before approving.
                {" "}
                <button type="button" className="underline" onClick={() => setPreviewPage(open.preview_path || "index.html")}>Open changed page</button>
                {" · "}
                <button type="button" className="underline" onClick={() => setPreviewPage("index.html")}>Open home</button>
              </p>
            ) : null}
            {previewUrl ? (
              <>
                <p className="mt-3 flex items-center gap-3 text-sm text-muted">See it as: <DeviceSwitch device={device} onChange={setDevice} /></p>
                <DeviceFrame device={device}>
                  <iframe title="Change preview" src={previewUrl} className={device === "phone" ? "h-[42rem] w-full" : "h-[32rem] w-full"} data-portal-preview-frame data-portal-preview-src={openPath} />
                </DeviceFrame>
              </>
            ) : null}
            {/* r76: the message box stays here, so more changes can be made before anything is published. Publish is
                under it. */}
            <BuilderBox
              more
              siteName={home?.site?.live_domain || home?.customer.live_domain || "your site"}
              working={Boolean(working)}
              steps={working?.steps ?? []}
              disabled={busy}
              onSend={sendChange}
              ask={pendingAsk}
              draft={draft}
              onDropDraft={() => setDraft(null)}
              resetKey={resetKey}
            />
            <p className="mt-4 text-sm text-muted" data-portal-publish-note>Nothing is on your live site yet. When you are happy with what you see above, publish it.</p>
            <div className="mt-3 flex flex-wrap gap-3" data-portal-actions>
              <button type="button" onClick={() => setConfirmStartOver(true)} disabled={busy || Boolean(working)} data-portal-start-over className="h-11 rounded-md border border-border px-5 text-sm font-medium disabled:opacity-40">
                Start chat over
              </button>
              <button type="button" onClick={() => void act(open.id, "discard")} disabled={busy || Boolean(working)} data-portal-discard className="h-11 rounded-md border border-border px-5 text-sm font-medium disabled:opacity-40">
                Undo last change
              </button>
              {home?.site?.preview_only ? (
                <p className="self-center text-sm text-muted" data-portal-preview-only>Preview only — publishing is off until hosting is added.</p>
              ) : (
              <button type="button" onClick={() => void act(open.id, "approve")} disabled={busy || Boolean(working)} data-portal-approve className="h-11 rounded-md bg-ink px-5 text-sm font-semibold text-bg disabled:opacity-40">
                {busy ? "Working…" : home?.site && home.site.host && home.site.host !== "this-server" && home.site.live_domain ? `Publish to ${home.site.live_domain}` : "Publish site"}
              </button>
              )}
            </div>
            {confirmStartOver ? (
              <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border bg-surface px-4 py-3 text-sm" data-portal-start-over-confirm>
                <span>{waitingCount > 1 ? `Start over? This drops all ${waitingCount} changes that are not published yet.` : "Start over? This drops the change that is not published yet."} Your live site is not touched.</span>
                <button type="button" className="font-semibold underline" onClick={() => void startOver()} data-portal-start-over-yes>Yes, start over</button>
                <button type="button" className="underline" onClick={() => setConfirmStartOver(false)}>Keep going</button>
              </p>
            ) : null}
            <p className="mt-2 text-xs text-muted" data-portal-waiting>{waitingCount > 1 ? `${waitingCount} changes are waiting. Publish puts all of them on your site. Undo removes only the newest. Start chat over drops them all.` : "Undo removes this change."}</p>
            {historyList}
            <div>
            </div>
          </div>
        ) : null}

        {error && view !== "login" && view !== "code" ? (
          <p role="alert" data-portal-error className="mt-6 max-w-full break-words rounded-md border border-danger/40 bg-red-50 px-3 py-2 text-sm text-red-900">
            {error}
          </p>
        ) : null}

        {house ? <p className="mt-10 text-center text-xs text-muted">Powered by Reimago</p> : null}
      </main>
  );

  return (
    <div className="min-h-screen min-w-0 overflow-x-hidden bg-bg text-fg" data-portal-root data-portal-view={view} data-portal-page={page}>
      {codePopup ? (
        <CodePopup
          mode={codePopup.mode}
          email={codePopup.email}
          onClose={() => setCodePopup(null)}
          onDone={(info) => {
            const was = codePopup.mode;
            setCodePopup(null);
            setConfirmed((c) => (c ? { ...c, verified: true } : c));
            setPassword("");
            setNotice(was === "reset" ? "Your new password is saved and you are signed in." : was === "signin" ? (info.added ? `You are in. ${info.added} site${info.added === 1 ? "" : "s"} you built ${info.added === 1 ? "is" : "are"} in your list.` : "You are in.") : info.added ? `Your email is confirmed. ${info.added} site${info.added === 1 ? "" : "s"} you built ${info.added === 1 ? "was" : "were"} added below.` : "Your email is confirmed.");
            void load().then(() => refreshConfirmed());
          }}
        />
      ) : null}
      {signedIn ? (
        <PortalShell
          product={product}
          logoUrl={brand.logoUrl}
          page={forceSites ? "sites" : page}
          onPage={(next) => {
            setPage(next);
            setError("");
            // "Your sites" in the menu always goes back to the list.
            if (next === "sites" && sites.length && view !== "password") setView("picker");
            if (next !== "sites" && view === "password" && !home?.must_change_password) setView("home");
          }}
          onChangePassword={() => { setPage("sites"); setView("password"); setError(""); }}
          onSignOut={() => void signOut()}
          hideNav={Boolean(home?.must_change_password)}
          onConnect={() => { setPage("sites"); setError(""); setAddOpen(true); setView(sites.length ? "picker" : "empty"); window.setTimeout(() => document.querySelector("[data-portal-add-site]")?.scrollIntoView({ block: "center", behavior: "smooth" }), 80); }}
          sites={sites.map((s) => ({ id: s.id, label: s.live_domain || "Untitled site", built: Boolean(s.made_site_id) }))}
          activeSite={view === "home" || view === "preview" ? siteId : ""}
          onSite={(id) => {
            const target = sites.find((s) => s.id === id);
            setPage("sites");
            setError("");
            setFtpOpen(false);
            void load(id);
            void target;
          }}
        >
          {page === "account" && !forceSites ? <AccountPage call={call} onUnauthorized={() => void signOut()} /> : null}
          {page === "dns" && !forceSites ? <DnsPage call={call} onUnauthorized={() => void signOut()} /> : null}
          {main}
        </PortalShell>
      ) : (
        <>
          <header className="border-b border-border bg-surface">
            <div className="mx-auto flex w-full min-w-0 max-w-4xl items-center justify-between gap-3 px-4 py-3">
              <p className="text-base font-semibold tracking-tight">
                {brand.logoUrl ? <img src={brand.logoUrl} alt="" className="mr-2 inline h-7 w-auto align-middle" /> : null}
                {product}
                <span className="block text-xs font-normal text-muted">Site management</span>
              </p>
            </div>
          </header>
          {main}
        </>
      )}
    </div>
  );
}
