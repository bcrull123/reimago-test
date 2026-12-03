import { useEffect, useState, type FormEvent } from "react";

export type ShellCall = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: T }>;

type AccountPayload = {
  error?: string;
  account?: { name: string; email: string; phone: string; has_password: boolean };
  billing?: {
    connected: boolean;
    label: string;
    note: string;
    subscription?: { id: string; status: string; renews_at?: string; plan_label?: string };
    payment_methods?: { id: string; brand: string; last4: string; exp_month: number; exp_year: number }[];
    invoices?: { id: string; number: string; amount_label: string; status: string; issued_at: string; receipt_url?: string }[];
    consent?: { renewal_terms: string; consented: boolean; consented_at: string };
  };
};

const field = "mt-1 h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

export function AccountPage({ call, onUnauthorized }: { call: ShellCall; onUnauthorized: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [startEmail, setStartEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [terms, setTerms] = useState("");
  const [consented, setConsented] = useState(false);
  const [consentedAt, setConsentedAt] = useState("");
  const [billing, setBilling] = useState<AccountPayload["billing"]>();
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await call<AccountPayload>("account");
    if (res.status === 401) return onUnauthorized();
    if (!res.ok) return setError(res.data.error ?? "Could not load the account.");
    setName(res.data.account?.name ?? "");
    setEmail(res.data.account?.email ?? "");
    setStartEmail(res.data.account?.email ?? "");
    setPhone(res.data.account?.phone ?? "");
    setBilling(res.data.billing);
    setTerms(res.data.billing?.consent?.renewal_terms ?? "");
    setConsented(Boolean(res.data.billing?.consent?.consented));
    setConsentedAt(res.data.billing?.consent?.consented_at ?? "");
    setError("");
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    const emailChanging = email.trim().toLowerCase() !== startEmail.trim().toLowerCase();
    const res = await call<{ error?: string; account?: AccountPayload["account"] }>("account", {
      method: "POST",
      body: { name, email, phone, current_password: emailChanging ? currentPassword : "" },
    });
    setBusy(false);
    if (res.status === 401) return onUnauthorized();
    if (!res.ok) return setError(res.data.error ?? "Could not update the account.");
    setCurrentPassword("");
    setStartEmail(res.data.account?.email ?? email);
    setMsg("Account details saved.");
  }

  async function saveConsent(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    const res = await call<{ error?: string; consent?: { renewal_terms: string; consented: boolean; consented_at: string } }>("billing/consent", {
      method: "POST",
      body: { renewal_terms: terms, consented },
    });
    setBusy(false);
    if (res.status === 401) return onUnauthorized();
    if (!res.ok) return setError(res.data.error ?? "Could not save those terms.");
    setConsentedAt(res.data.consent?.consented_at ?? "");
    setMsg("Renewal terms saved. A payment provider has not been connected yet, so nothing is billed.");
  }

  async function cancelSub() {
    setBusy(true);
    setError("");
    setMsg("");
    const res = await call<{ error?: string }>("billing/cancel", { method: "POST", body: {} });
    setBusy(false);
    if (res.status === 401) return onUnauthorized();
    if (!res.ok) return setError(res.data.error ?? "Could not cancel.");
    setMsg("Cancellation requested.");
  }

  const methods = billing?.payment_methods ?? [];
  const invoices = billing?.invoices ?? [];

  return (
    <main className="mx-auto w-full min-w-0 max-w-3xl px-4 py-8" data-portal-account>
      <h1 className="font-display text-3xl text-ink">Account</h1>
      <p className="mt-2 text-sm text-muted">Update your name and contact details. Changing the email requires your current password.</p>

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

      <form onSubmit={(e) => void saveProfile(e)} className="mt-6 space-y-3 rounded-xl border border-border bg-surface p-5">
        <label className="block text-sm font-medium">
          Name
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} data-portal-account-name className={field} autoComplete="name" maxLength={80} />
        </label>
        <label className="block text-sm font-medium">
          Email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} data-portal-account-email className={field} autoComplete="email" />
        </label>
        <label className="block text-sm font-medium">
          Phone <span className="font-normal text-faint">(optional)</span>
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} data-portal-account-phone className={field} autoComplete="tel" />
        </label>
        {email.trim().toLowerCase() !== startEmail.trim().toLowerCase() ? (
          <label className="block text-sm font-medium">
            Current password
            <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} data-portal-account-current className={field} autoComplete="current-password" />
            <span className="mt-1 block text-xs font-normal text-muted">Required to change the email on this account.</span>
          </label>
        ) : null}
        <button type="submit" disabled={busy} data-portal-account-save className="h-11 rounded-md bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
          {busy ? "Saving…" : "Save details"}
        </button>
      </form>

      <section className="mt-8 rounded-xl border border-border bg-surface p-5" data-portal-billing>
        <h2 className="font-display text-2xl text-ink">Billing</h2>
        <p className="mt-2 text-sm font-medium text-ink" data-portal-billing-status>
          {billing?.label ?? "Billing is not set up yet"}
        </p>
        <p className="mt-2 text-sm text-muted">{billing?.note}</p>
        {!billing?.connected ? (
          <p className="mt-3 text-sm text-muted">Payment methods and invoices will appear here after a hosted-fields provider is connected. This form never asks for a card number.</p>
        ) : null}

        {methods.length ? (
          <ul className="mt-4 space-y-2 text-sm">
            {methods.map((m) => (
              <li key={m.id}>
                {m.brand} ending in {m.last4}, expires {m.exp_month}/{m.exp_year}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-muted">No payment methods on file.</p>
        )}

        {billing?.subscription ? (
          <p className="mt-3 text-sm">
            Subscription: {billing.subscription.plan_label || billing.subscription.status}
            {billing.subscription.renews_at ? ` · renews ${billing.subscription.renews_at}` : ""}
          </p>
        ) : (
          <p className="mt-3 text-sm text-muted">No subscription is active.</p>
        )}

        <button type="button" onClick={() => void cancelSub()} disabled={busy} data-portal-billing-cancel className="mt-4 h-11 rounded-md border border-border px-4 text-sm hover:bg-bg disabled:opacity-40">
          Cancel subscription
        </button>

        <form onSubmit={(e) => void saveConsent(e)} className="mt-6 space-y-3 border-t border-border pt-5">
          <label className="block text-sm font-medium">
            Renewal terms
            <textarea value={terms} onChange={(e) => setTerms(e.target.value)} data-portal-billing-terms rows={4} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm" />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={consented} onChange={(e) => setConsented(e.target.checked)} data-portal-billing-consent className="mt-1" />
            <span>I agree to the renewal terms above. This records consent only; no payment is taken here.</span>
          </label>
          {consentedAt ? <p className="text-xs text-muted">Last consent recorded {consentedAt}.</p> : null}
          <button type="submit" disabled={busy} data-portal-billing-consent-save className="h-11 rounded-md bg-brand px-4 text-sm font-semibold text-ink hover:bg-brand-hover disabled:opacity-40">
            Save terms
          </button>
        </form>

        <div className="mt-6 border-t border-border pt-5" data-portal-billing-receipts>
          <h3 className="font-medium">Receipts</h3>
          {invoices.length ? (
            <ul className="mt-2 space-y-2 text-sm">
              {invoices.map((inv) => (
                <li key={inv.id}>
                  {inv.number} · {inv.amount_label} · {inv.status}
                  {inv.receipt_url ? (
                    <a href={inv.receipt_url} className="ml-2 underline" rel="noreferrer">
                      Receipt
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">No receipts yet.</p>
          )}
        </div>
      </section>
    </main>
  );
}
