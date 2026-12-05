import { useCallback, useEffect, useState, type FormEvent } from "react";
import { chicagoShort } from "@/lib/leads";

/**
 * r70 — control panel → Orders and prices. The three numbers Bob sets (domain markup, hosting per year, AI
 * markup), and every order with the steps the engine did for it. An order that stopped can be tried again:
 * only the steps that are still to do are run.
 */
type Call = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: T }>;
type Prices = { domainMarkup: number; hostingYear: number; aiMarkup: number; freeTokens: number; deposit: number };
type Step = { step: string; ok: boolean; note: string; at: string };
type Order = { id: string; domain: string; email: string; status: string; payment: string; register_mode: string; money: { domainCost: number; domainPrice: number; hostingPrice: number; total: number }; steps: Step[]; created_at: string; buyer: { firstName?: string; lastName?: string } };
type Open = { open: boolean; why: string; payment: string; practice: boolean };

const input = "mt-1 h-10 w-full rounded-md border border-border bg-bg px-3 text-sm text-fg";
const usd = (n: number) => `$${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
const STATUS: Record<string, string> = { done: "Done", paid: "Paid, not started", working: "Working", needs_attention: "Needs attention" };

export function ShopPanel({ call, onSignedOut }: { call: Call; onSignedOut: () => void }) {
  const [prices, setPrices] = useState<Prices | null>(null);
  const [form, setForm] = useState({ domainMarkup: "", hostingYear: "", aiMarkup: "", freeTokens: "", deposit: "" });
  const [orders, setOrders] = useState<Order[]>([]);
  const [open, setOpen] = useState<Open | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [shown, setShown] = useState("");

  const load = useCallback(async () => {
    const res = await call<{ prices: Prices; orders: Order[]; open: Open; error?: string }>("shop");
    if (res.status === 401) return onSignedOut();
    if (!res.ok) return setError(res.data.error ?? "Could not load orders and prices.");
    setPrices(res.data.prices);
    setForm({ domainMarkup: String(res.data.prices.domainMarkup), hostingYear: String(res.data.prices.hostingYear), aiMarkup: String(res.data.prices.aiMarkup), freeTokens: String(res.data.prices.freeTokens ?? 10), deposit: String(res.data.prices.deposit ?? 20) });
    setOrders(res.data.orders);
    setOpen(res.data.open);
  }, [call, onSignedOut]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaved("");
    setError("");
    const res = await call<{ prices?: Prices; error?: string }>("shop/prices", { method: "POST", body: { domainMarkup: Number(form.domainMarkup), hostingYear: Number(form.hostingYear), aiMarkup: Number(form.aiMarkup), freeTokens: Number(form.freeTokens), deposit: Number(form.deposit) } });
    if (res.status === 401) return onSignedOut();
    if (!res.ok || !res.data.prices) return setError(res.data.error ?? "The prices were not saved.");
    setPrices(res.data.prices);
    setForm({ domainMarkup: String(res.data.prices.domainMarkup), hostingYear: String(res.data.prices.hostingYear), aiMarkup: String(res.data.prices.aiMarkup), freeTokens: String(res.data.prices.freeTokens ?? 10), deposit: String(res.data.prices.deposit ?? 20) });
    setSaved("Saved. New orders use these prices from now on.");
  }

  async function retry(id: string) {
    setBusy(id);
    setError("");
    const res = await call<{ ok?: boolean; error?: string }>(`shop/orders/${id}/retry`, { method: "POST" });
    setBusy("");
    if (res.status === 401) return onSignedOut();
    if (!res.ok) setError(res.data.error ?? "Could not try that order again.");
    setShown(id);
    void load();
  }

  const example = prices ? 9.5 * prices.domainMarkup : 0;

  return (
    <div className="space-y-6" data-shop-panel>
      <div>
        <h1 className="font-display text-2xl text-ink">Orders and prices</h1>
        {open ? (
          <p className="mt-1 text-sm text-muted" data-shop-open={open.open ? "yes" : "no"}>
            {open.open
              ? `Ordering is open${open.practice ? " in practice mode: names are not really registered" : ""}${open.payment === "test" ? ", and payment is in test mode: only the test card works and no money is taken." : "."}`
              : `Ordering is closed to visitors: ${open.why}`}
          </p>
        ) : null}
      </div>
      {error ? <p className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</p> : null}

      <form onSubmit={save} className="rounded-xl border border-border bg-surface p-5" data-shop-prices>
        <h2 className="text-base font-semibold text-ink">Prices</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          <label className="block text-sm text-fg">
            Domain markup (times our cost)
            <input className={input} inputMode="decimal" value={form.domainMarkup} onChange={(e) => setForm((f) => ({ ...f, domainMarkup: e.target.value }))} data-price-domain />
            <span className="mt-1 block text-xs text-muted">2 means a name that costs us $9.50 sells for {usd(example || 19)}.</span>
          </label>
          <label className="block text-sm text-fg">
            Hosting, per year ($)
            <input className={input} inputMode="decimal" value={form.hostingYear} onChange={(e) => setForm((f) => ({ ...f, hostingYear: e.target.value }))} data-price-hosting />
            <span className="mt-1 block text-xs text-muted">Also the customer's yearly credit for AI changes.</span>
          </label>
          <label className="block text-sm text-fg">
            AI markup (times estimated cost)
            <input className={input} inputMode="decimal" value={form.aiMarkup} onChange={(e) => setForm((f) => ({ ...f, aiMarkup: e.target.value }))} data-price-ai />
            <span className="mt-1 block text-xs text-muted">3 means $0.10 of AI use takes $0.30 off the balance.</span>
          </label>
          <label className="block text-sm text-fg">
            Free builder tokens for a new login ($)
            <input className={input} inputMode="decimal" value={form.freeTokens} onChange={(e) => setForm((f) => ({ ...f, freeTokens: e.target.value }))} data-price-free />
            <span className="mt-1 block text-xs text-muted">Given once, when they confirm their email. 0 gives none.</span>
          </label>
          <label className="block text-sm text-fg">
            Suggested deposit ($)
            <input className={input} inputMode="decimal" value={form.deposit} onChange={(e) => setForm((f) => ({ ...f, deposit: e.target.value }))} data-price-deposit />
            <span className="mt-1 block text-xs text-muted">The first amount offered when they add tokens.</span>
          </label>
        </div>
        <div className="mt-4 flex items-center gap-4">
          <button type="submit" className="h-10 rounded-md bg-accent px-5 text-sm font-semibold text-white">Save prices</button>
          {saved ? <span className="text-sm text-emerald-700" data-shop-saved>{saved}</span> : null}
        </div>
      </form>

      <div className="rounded-xl border border-border bg-surface p-5" data-shop-orders>
        <h2 className="text-base font-semibold text-ink">Orders ({orders.length})</h2>
        {orders.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No orders yet. A customer orders from the "Get your own domain" button after choosing a look, or from the link in their email.</p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {orders.map((o) => (
              <li key={o.id} className="py-3" data-order-row={o.status}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <button type="button" className="font-medium text-ink underline-offset-4 hover:underline" onClick={() => setShown(shown === o.id ? "" : o.id)}>{o.domain}</button>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${o.status === "done" ? "bg-emerald-100 text-emerald-800" : o.status === "needs_attention" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>{STATUS[o.status] ?? o.status}</span>
                  <span className="text-sm text-muted">{[o.buyer.firstName, o.buyer.lastName].filter(Boolean).join(" ")} · {o.email}</span>
                  <span className="text-sm text-fg">{usd(o.money.total)} <span className="text-muted">(name {usd(o.money.domainPrice)}, cost us {usd(o.money.domainCost)}; hosting {usd(o.money.hostingPrice)})</span></span>
                  <span className="text-xs text-faint">{chicagoShort(o.created_at)} · {o.payment}{o.register_mode === "sandbox" ? " · practice" : ""}</span>
                  {o.status !== "done" ? (
                    <button type="button" disabled={busy === o.id} onClick={() => retry(o.id)} className="h-8 rounded-md border border-border px-3 text-xs font-semibold text-fg disabled:opacity-50" data-order-retry>
                      {busy === o.id ? "Working…" : "Try again"}
                    </button>
                  ) : null}
                </div>
                {shown === o.id ? (
                  <ol className="mt-2 space-y-1 text-sm" data-order-steps>
                    {o.steps.map((s, i) => (
                      <li key={i} className={s.ok ? "text-emerald-800" : "text-red-700"}>{s.ok ? "✓" : "✗"} {s.note}</li>
                    ))}
                  </ol>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
