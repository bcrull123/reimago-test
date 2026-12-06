import { useBrand } from "@/components/brand-context";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { SiteShell } from "@/components/site-shell";
import { CodePopup } from "@/components/portal/code-popup";
import { cardDigits, dollars, formatCard, formatExpiry, formatPhone, passwordMatch } from "@/lib/shop/pricing";

/**
 * Round 70 — /order: put a finished site on the buyer's own domain. One page: find a name, see the price (the
 * name plus a year of hosting), give the details the domain is registered under, choose a control-panel password,
 * pay. In test mode the only card that works is the test card, and its number never leaves the browser (only its
 * SHA-256 is sent).
 */
type Config = { open: boolean; why: string; tester?: boolean; me?: { email: string; name: string }; practice?: boolean; payment?: string; hosting_year?: number; gas?: number; site?: { name: string; address: string }; test_card?: string };
type Quote = { domain: string; available: boolean; reason?: string; domain_price?: number; hosting_price?: number; total?: number };
type Done = { id: string; domain: string; status: string; total: number; practice: boolean; build_later?: boolean; progress: { registered?: boolean; pointed?: boolean; live?: boolean; login?: boolean; emailed?: boolean } };

const field = "mt-1 h-11 w-full rounded-md border border-border bg-white px-3 text-base text-black";
const label = "block text-sm font-medium text-ink";

async function sha256Hex(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function Card({ title, children, n }: { title: string; children: ReactNode; n: number }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-5 sm:p-6" data-order-section={n}>
      <h2 className="flex items-center gap-3 text-lg font-semibold text-ink">
        <span className="inline-flex size-7 items-center justify-center rounded-full bg-ink text-sm font-bold text-bg">{n}</span>
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function OrderPage({ lookId }: { lookId: string }) {
  const brand = useBrand();
  const [config, setConfig] = useState<Config | null>(null);
  const [name, setName] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  // r93: names that are free, offered when the one typed is taken.
  const [ideas, setIdeas] = useState<{ for: string; state: "looking" | "done"; names: Quote[] } | null>(null);
  const [checking, setChecking] = useState(false);
  const [quoteError, setQuoteError] = useState("");
  // r93: "tell me about your business or what kind of domain you want" → names that are free.
  const [about, setAbout] = useState("");
  // r94 (Bob: "a domain only box they can check and a $99 hosting box"): the name alone, or the name with hosting.
  const [withHosting, setWithHosting] = useState(true);

  async function suggestFromAbout(event?: FormEvent) {
    event?.preventDefault();
    const text = about.trim();
    if (text.length < 3) return;
    const key = `about:${text}`;
    setQuote(null);
    setQuoteError("");
    setIdeas({ for: key, state: "looking", names: [] });
    try {
      const res = await fetch(`/portal/api/shop/suggest?about=${encodeURIComponent(text)}`, { credentials: "same-origin" });
      const got = (await res.json()) as { names?: Quote[]; error?: string };
      if (!res.ok) {
        setIdeas(null);
        setQuoteError(got.error ?? "We could not look for names just now.");
      } else setIdeas((now) => (now?.for === key ? { for: key, state: "done", names: got.names ?? [] } : now));
    } catch {
      setIdeas(null);
      setQuoteError("We could not look for names just now. Try again in a moment.");
    }
  }
  const [buyer, setBuyer] = useState({ firstName: "", lastName: "", company: "", email: "", street: "", city: "", state: "", zip: "", country: "US", phone: "" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [card, setCard] = useState("");
  const [expiry, setExpiry] = useState("");
  const [code, setCode] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const [codeFor, setCodeFor] = useState("");
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  /** Does the typed email already have a login (asked when they leave the email box). */
  const [known, setKnown] = useState(false);
  async function checkEmail(value: string) {
    const email = value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setKnown(false);
    try {
      const res = await fetch(`/portal/api/shop/account?email=${encodeURIComponent(email)}`, { credentials: "same-origin" });
      const data = (await res.json()) as { exists?: boolean };
      setKnown(data.exists === true);
      if (data.exists) setConfirm("");
    } catch {
      /* treated as a new email; the server checks again when they pay */
    }
  }
  useEffect(() => {
    if (config?.me?.email) setBuyer((b) => ({ ...b, email: config.me!.email }));
  }, [config?.me?.email]);

  useEffect(() => {
    let live = true;
    fetch(`/portal/api/shop/config?look=${encodeURIComponent(lookId)}`, { credentials: "same-origin" })
      .then((r) => r.json())
      .then((c: Config) => live && setConfig(c))
      .catch(() => live && setConfig({ open: false, why: "We could not load this page. Try again in a moment." }));
    return () => {
      live = false;
    };
  }, [lookId]);

  async function check(event?: FormEvent) {
    event?.preventDefault();
    const typed = name.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    if (!typed) return;
    const full = typed.includes(".") ? typed : `${typed}.com`;
    setName(full);
    setChecking(true);
    setQuoteError("");
    setQuote(null);
    try {
      const res = await fetch(`/portal/api/shop/quote?domain=${encodeURIComponent(full)}`, { credentials: "same-origin" });
      const data = (await res.json()) as Quote & { error?: string };
      if (!res.ok) setQuoteError(data.error ?? "We could not check that name.");
      else {
        setQuote(data);
        setIdeas(null);
        if (!data.available) {
          setIdeas({ for: full, state: "looking", names: [] });
          void fetch(`/portal/api/shop/suggest?domain=${encodeURIComponent(full)}`, { credentials: "same-origin" })
            .then((r) => r.json())
            .then((got: { names?: Quote[] }) => setIdeas((now) => (now?.for === full ? { for: full, state: "done", names: got.names ?? [] } : now)))
            .catch(() => setIdeas((now) => (now?.for === full ? { for: full, state: "done", names: [] } : now)));
        }
      }
    } catch {
      setQuoteError("We could not check that name. Try again in a moment.");
    }
    setChecking(false);
  }

  async function pay(event: FormEvent) {
    event.preventDefault();
    if (!quote?.available || busy) return;
    setError("");
    if (fresh) {
      if (password.length < 10) return setError("Choose a password of at least 10 characters for your control panel.");
      if (password !== confirm) return setError("The two passwords do not match.");
    } else if (!me && !password) return setError("Type the password for your account.");
    if (!agree) return setError("Tick the box to agree to the terms.");
    const digits = cardDigits(card);
    if (digits.length < 12) return setError("Type the card number.");
    setBusy(true);
    try {
      const res = await fetch("/portal/api/shop/place", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-rmg-order": "1", "x-rmg-portal": "1" },
        body: JSON.stringify({ look_id: lookId, domain: quote.domain, buyer, password, confirm, agree, hosting: hostingOn, total: dueNow, card_digest: await sha256Hex(digits) }),
      });
      const data = (await res.json()) as { ok?: boolean; order?: Done; error?: string; total?: number; confirm_email?: string };
      if (!res.ok || !data.order) {
        setError(data.error ?? "The order did not go through. Nothing was charged.");
        if ((data as { needs_password?: boolean }).needs_password) setKnown(true);
        if (res.status === 409) void check();
      } else {
        setDone(data.order);
        // r75: a first-time buyer confirms their email here, in a popup, without leaving the page.
        if (data.confirm_email) setCodeFor(data.confirm_email);
        setCard("");
        setPassword("");
        setConfirm("");
        window.scrollTo({ top: 0 });
      }
    } catch {
      setError("We could not reach the server. Nothing was charged. Try again.");
    }
    setBusy(false);
  }

  const set = (key: keyof typeof buyer) => (e: { target: { value: string } }) => setBuyer((b) => ({ ...b, [key]: e.target.value }));
  const siteName = config?.site?.name || "your new site";
  const match = passwordMatch(password, confirm);
  /** r73: the email is the customer. Signed in, or an email that already has a login, does not choose a new password. */
  const me = config?.me;
  const fresh = !me && !known;
  /** r71: no site chosen = "Domain and Hosting, build later". */
  const later = !lookId;
  // r94: a site always has hosting; with no site yet the buyer may take the name alone.
  const hostingOn = !later || withHosting;
  const dueNow = Math.round(((quote?.domain_price ?? 0) + (hostingOn ? quote?.hosting_price ?? 0 : 0)) * 100) / 100;

  return (
    <SiteShell>
      <div className="mx-auto max-w-3xl px-5 py-10 sm:px-8 sm:py-14" data-order-page>
        {codeFor ? (
          <CodePopup
            mode="verify"
            email={codeFor}
            onClose={() => setCodeFor("")}
            onDone={() => {
              setCodeFor("");
              setEmailConfirmed(true);
            }}
          />
        ) : null}
        <p className="text-xs font-medium uppercase tracking-eyebrow text-faint">{later ? "Domain and hosting" : "Your own domain"}</p>
        <h1 className="mt-3 font-display text-3xl leading-tight sm:text-5xl">{done ? "Thank you. Your order is in." : later ? "Get your domain and hosting. Build later." : `Put ${siteName} on your own name.`}</h1>
        <p className={`mt-4 text-base leading-relaxed text-muted ${done ? "hidden" : ""}`}>
          {later
            ? "Pick a domain. We register it in your name and set up a year of hosting. It shows a simple holding page until you build your site, which you can do here any time."
            : "Pick a domain. We register it in your name, put your site on it and keep it running for a year."}
          {config?.site?.address ? (
            <>
              {" "}Your site is at <a className="underline underline-offset-4" href={config.site.address}>{config.site.address.replace(/^https:\/\/|\/$/g, "")}</a> right now, and it stays there too.
            </>
          ) : null}
        </p>

        {!config ? (
          <p className="mt-10 text-muted">Loading…</p>
        ) : done ? (
          <div className="mt-10 rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-6 text-black" data-order-done={done.status}>
            <h2 className="text-2xl font-bold">{done.status === "done" ? `Done. ${done.domain} is yours.` : `Paid. We are finishing ${done.domain} for you.`}</h2>
            {done.practice ? <p className="mt-2 rounded-md bg-amber-100 px-3 py-2 text-sm">Practice mode: the name is not really registered and no money was taken.</p> : null}
            <ul className="mt-4 space-y-1.5 text-base">
              <li>{done.progress.registered ? "✓" : "…"} The name is registered in your name</li>
              <li>{done.progress.pointed ? "✓" : "…"} The name points at your site</li>
              <li>{done.progress.live ? "✓" : "…"} {done.build_later ? "Your hosting is ready (a holding page shows for now)" : "Your site is on it"}</li>
              <li>{done.progress.login ? "✓" : "…"} Your control panel login is ready</li>
              <li>{done.progress.emailed ? "✓" : "…"} A confirmation is in your email</li>
            </ul>
            {emailConfirmed ? <p className="mt-3 rounded-md bg-emerald-100 px-3 py-2 text-sm" data-order-confirmed>✓ Your email is confirmed.</p> : null}
            {done.status === "done" ? (
              <p className="mt-4 text-base">
                A brand-new name can take from a few minutes to a few hours to start working everywhere. Then it is at{" "}
                <a className="font-semibold underline" href={`https://${done.domain}/`}>{done.domain}</a>. {done.build_later ? <>When you are ready, <a className="font-semibold underline" href="/">build your site here</a>. Your account is at{" "}</> : <>To see your site and ask for changes, sign in to{" "}</>}
                <a className="font-semibold underline" href="/portal">your control panel</a>{done.build_later ? ": sign in" : ""} with your email and the password you just chose.
              </p>
            ) : (
              <p className="mt-4 text-base">One step needs a person. You do not have to do anything: we have your order ({done.id.slice(0, 8)}) and will email you when it is finished.</p>
            )}
          </div>
        ) : !config.open ? (
          <p className="mt-10 rounded-2xl border border-border bg-surface p-6 text-base" data-order-closed>{config.why}</p>
        ) : !later && (!/^[a-f0-9]{16}$/.test(lookId) || !config.site) ? (
          <p className="mt-10 rounded-2xl border border-border bg-surface p-6 text-base" data-order-closed>
            We could not tell which site this is for. Open the link in the email we sent you, or build your site first and choose a look.
          </p>
        ) : (
          <div className="mt-8 space-y-6">
            {config.practice ? <p className="rounded-md bg-amber-100 px-4 py-3 text-sm text-black" data-order-practice>Practice mode: names are not really registered and no money is taken.</p> : null}
            {config.tester && !config.practice ? <p className="rounded-md border-2 border-black bg-white px-4 py-3 text-sm text-black" data-order-tester><strong>You are a tester: this registers the name for real.</strong> It is yours for a year and cannot be undone. The payment below is still practice (the test card), so you are not charged.</p> : null}

            <Card title="Find your name" n={1}>
              <form onSubmit={suggestFromAbout} className="mb-5 rounded-xl border border-border bg-white p-4 text-black" data-order-about-form>
                {/* Bob, 5 Dec: "Put a Bob and have him say with a bubble: We will find you a good one". */}
                <div className="mb-3 flex items-center gap-5" data-order-says>
                  {brand.iconUrl ? <img src={brand.iconUrl} alt="" width={56} height={56} className="size-14 shrink-0 rounded-2xl" /> : null}
                  <span className="says-bubble text-base font-extrabold sm:text-lg">We will find you a good one</span>
                </div>
                <label className="block text-sm font-semibold" htmlFor="order-about">Not sure what to call it? Tell us about your idea, or the kind of name you want.</label>
                <textarea id="order-about" rows={2} maxLength={300} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="A bakery in Edmond that does sourdough and cinnamon rolls. Something short and friendly." className="mt-2 w-full rounded-md border-2 border-black/15 px-3 py-2 text-sm focus:border-black focus:outline-none" data-order-about />
                <button type="submit" disabled={about.trim().length < 3 || (ideas?.state === "looking" && ideas.for.startsWith("about:"))} className="mt-2 h-10 rounded-md bg-black px-4 text-sm font-semibold disabled:opacity-50" style={{ color: "#fff" }} data-order-suggest>
                  {ideas?.state === "looking" && ideas.for.startsWith("about:") ? "Thinking of names…" : "Suggest names"}
                </button>
              </form>
              <p className="mb-2 text-sm font-semibold">Already know the name? Type it here.</p>
              <form onSubmit={check} className="flex flex-col gap-3 sm:flex-row">
                <input className={`${field} sm:mt-0`} value={name} onChange={(e) => setName(e.target.value)} placeholder="yourbusiness.com" aria-label="Domain name" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-order-domain />
                <button type="submit" disabled={checking || !name.trim()} className="h-11 shrink-0 rounded-md bg-ink px-5 text-sm font-semibold text-bg disabled:opacity-50" data-order-check>
                  {checking ? "Checking…" : "Check this name"}
                </button>
              </form>
              {quoteError ? <p className="mt-3 text-sm text-red-700" role="alert">{quoteError}</p> : null}
              {quote && !quote.available ? <p className="mt-3 text-sm text-red-700" data-order-taken>{quote.domain}: {quote.reason}</p> : null}
              {ideas && ((quote && !quote.available && ideas.for === quote.domain) || (!quote && ideas.for.startsWith("about:"))) ? (
                <div className="mt-3 rounded-xl border border-border bg-white p-4 text-black" data-order-ideas={ideas.state}>
                  {ideas.state === "looking" ? (
                    <p className="flex items-center gap-2.5 text-sm font-medium"><span aria-hidden className="inline-block size-2 animate-pulse rounded-full bg-black" />Finding names that are free…</p>
                  ) : ideas.names.length ? (
                    <>
                      <p className="text-sm font-semibold">These are free right now. Pick one:</p>
                      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                        {ideas.names.map((n) => (
                          <li key={n.domain}>
                            <button type="button" onClick={() => { setName(n.domain); setQuote(n); setIdeas(null); setQuoteError(""); }} className="flex w-full items-baseline justify-between gap-3 rounded-md border-2 border-black/15 px-3 py-2 text-left hover:border-black" data-order-idea={n.domain}>
                              <span className="min-w-0 truncate font-semibold">{n.domain}</span>
                              <span className="shrink-0 text-sm text-black/70">{dollars(n.domain_price ?? 0)} first year</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 text-xs text-black/60">Or type another name above.</p>
                    </>
                  ) : (
                    <p className="text-sm">{ideas.for.startsWith("about:") ? "We could not find a free name from that. Say it another way, or add your town or your own name." : "We could not find a close name that is free. Try another name, or another ending (.net, .co, .org)."}</p>
                  )}
                </div>
              ) : null}
              {quote?.available ? (
                <div className="mt-4 rounded-xl border border-border bg-white p-4 text-black" data-order-quote>
                  <p className="font-semibold text-emerald-700">✓ {quote.domain} is available.</p>
                  <dl className="mt-3 space-y-1.5 text-base">
                    <div className="flex justify-between"><dt>{quote.domain}, first year</dt><dd>{dollars(quote.domain_price ?? 0)}</dd></div>
                    {hostingOn ? <div className="flex justify-between"><dt>Hosting, one year{config.gas ? <span className="block text-sm text-black/70">Includes {dollars(config.gas)} of gas for website development</span> : null}</dt><dd>{dollars(quote.hosting_price ?? 0)}</dd></div> : null}
                    <div className="flex justify-between border-t border-black/15 pt-2 text-lg font-bold"><dt>Total today</dt><dd data-order-total>{dollars(dueNow)}</dd></div>
                  </dl>
                  {later ? (
                    <div className="mt-4 grid gap-2 border-t border-black/15 pt-4 sm:grid-cols-2" role="group" aria-label="What to buy" data-order-choice={hostingOn ? "hosting" : "domain"}>
                      <label className={`flex cursor-pointer items-start gap-3 rounded-md border-2 px-3 py-2.5 ${hostingOn ? "border-black" : "border-black/15"}`}>
                        <input type="checkbox" className="mt-1 size-4" checked={hostingOn} onChange={() => setWithHosting(true)} data-order-with-hosting />
                        <span>
                          <span className="block font-semibold">Hosting, {dollars(quote.hosting_price ?? 0)} a year</span>
                          <span className="block text-sm text-black/70">{config.gas ? `Includes ${dollars(config.gas)} of gas for website development. ` : ""}Your site lives here.</span>
                        </span>
                      </label>
                      <label className={`flex cursor-pointer items-start gap-3 rounded-md border-2 px-3 py-2.5 ${!hostingOn ? "border-black" : "border-black/15"}`}>
                        <input type="checkbox" className="mt-1 size-4" checked={!hostingOn} onChange={() => setWithHosting(false)} data-order-domain-only />
                        <span>
                          <span className="block font-semibold">Domain only</span>
                          <span className="block text-sm text-black/70">Just the name, registered to you. Add hosting any time.</span>
                        </span>
                      </label>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </Card>

            {quote?.available ? (
              <form onSubmit={pay} className="space-y-6">
                <Card title="Who owns the name" n={2}>
                  <p className="text-sm text-muted">The domain is registered in this name. Your address is kept private where the registry allows it.</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <label className={label}>First name<input className={field} required value={buyer.firstName} onChange={set("firstName")} autoComplete="given-name" /></label>
                    <label className={label}>Last name<input className={field} required value={buyer.lastName} onChange={set("lastName")} autoComplete="family-name" /></label>
                    <label className={label}>Company (optional)<input className={field} value={buyer.company} onChange={set("company")} autoComplete="organization" /></label>
                    <label className={label}>Email{me ? " (your account)" : ""}<input className={`${field} ${me ? "opacity-70" : ""}`} required type="email" value={buyer.email} readOnly={Boolean(me)} onChange={(e) => { set("email")(e); setKnown(false); }} onBlur={(e) => void checkEmail(e.target.value)} autoComplete="email" data-order-email /></label>
                    <label className={label}>Street address<input className={field} required value={buyer.street} onChange={set("street")} autoComplete="address-line1" /></label>
                    <label className={label}>City<input className={field} required value={buyer.city} onChange={set("city")} autoComplete="address-level2" /></label>
                    <label className={label}>State<input className={field} required value={buyer.state} onChange={set("state")} autoComplete="address-level1" /></label>
                    <label className={label}>ZIP<input className={field} required value={buyer.zip} onChange={set("zip")} autoComplete="postal-code" /></label>
                    <label className={label}>Country (two letters)<input className={field} required maxLength={2} value={buyer.country} onChange={set("country")} autoComplete="country" /></label>
                    <label className={label}>Phone<input className={field} required type="tel" value={buyer.phone} onChange={(e) => setBuyer((b) => ({ ...b, phone: e.target.value.length < b.phone.length ? e.target.value : formatPhone(e.target.value, b.country) }))} placeholder="+1 405 555 0123" autoComplete="tel" data-order-phone /></label>
                  </div>
                </Card>

                {me ? (
                  <Card title="Your account" n={3}>
                    <p className="text-base text-fg" data-order-signedin>Signed in as <strong>{me.email}</strong>. This name and site go on your account with your others.</p>
                  </Card>
                ) : known ? (
                  <Card title="Welcome back" n={3}>
                    <p className="text-sm text-muted">{buyer.email} already has an account. Type its password and this goes on the same account, with your other sites.</p>
                    <label className={`${label} mt-4 sm:max-w-sm`}>Password<input className={field} required type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" data-order-password-existing /></label>
                    <p className="mt-2 text-sm text-muted">Forgot it? Reply to any email from us and we will help you back in.</p>
                  </Card>
                ) : (
                <Card title="Your control panel password" n={3}>
                  <p className="text-sm text-muted">{later ? "You sign in with your email and this password to manage your name and hosting." : "You sign in with your email and this password to see your site and ask for changes."}</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <label className={label}>Password (10 or more characters)<input className={field} required type="password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>
                    <label className={label}>Type it again<input className={field} required type="password" minLength={10} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></label>
                  </div>
                  {/* r72 (Bob: "test whether the passwords match when they type them"). */}
                  <p className="mt-3 min-h-5 text-sm font-medium" aria-live="polite" data-order-pwmatch={match || "none"}>
                    {password && password.length < 10 ? <span className="text-red-700">{10 - password.length} more character{10 - password.length === 1 ? "" : "s"} needed.</span> : match === "match" ? <span className="text-emerald-700">✓ The passwords match.</span> : match === "differ" ? <span className="text-red-700">✗ The passwords do not match yet.</span> : null}
                  </p>
                </Card>
                )}

                <Card title="Pay" n={4}>
                  {config.test_card ? (
                    <p className="rounded-md bg-amber-100 px-4 py-3 text-sm text-black" data-order-testcard>
                      Test mode. No money is taken. The only card that works is <strong>{config.test_card}</strong> (any date and code).
                    </p>
                  ) : null}
                  <div className="mt-4 grid gap-4 sm:grid-cols-4">
                    <label className={`${label} sm:col-span-2`}>Card number<input className={field} required inputMode="numeric" maxLength={23} value={card} onChange={(e) => setCard(formatCard(e.target.value))} placeholder="1234 5678 4321 8765" autoComplete="off" data-order-card /></label>
                    <label className={label}>Expires<input className={field} inputMode="numeric" maxLength={5} value={expiry} onChange={(e) => setExpiry(e.target.value.length < expiry.length ? e.target.value : formatExpiry(e.target.value.length === 2 && !e.target.value.includes("/") ? `${e.target.value}/` : e.target.value))} placeholder="MM/YY" autoComplete="off" data-order-expiry /></label>
                    <label className={label}>Code<input className={field} inputMode="numeric" maxLength={4} value={code} onChange={(e) => setCode(cardDigits(e.target.value).slice(0, 4))} placeholder="123" autoComplete="off" data-order-code /></label>
                  </div>
                  <label className="mt-5 flex items-start gap-3 text-sm text-fg">
                    <input type="checkbox" className="mt-1 size-4" checked={agree} onChange={(e) => setAgree(e.target.checked)} data-order-agree />
                    <span>
                      I agree to the <a className="underline" href="/terms" target="_blank" rel="noreferrer">terms</a>. {hostingOn ? "The domain and hosting are" : "The domain is"} for one year; we will email you before {hostingOn ? "they are" : "it is"} due again.
                    </span>
                  </label>
                  {error ? <p className="mt-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-800" role="alert" data-order-error>{error}</p> : null}
                  <button type="submit" disabled={busy} className="mt-5 h-12 w-full rounded-md bg-ink px-6 text-base font-bold text-bg disabled:opacity-60" data-order-pay>
                    {busy ? "Registering your name… this takes up to a minute" : `Pay ${dollars(dueNow)} and register ${quote.domain}`}
                  </button>
                </Card>
              </form>
            ) : null}
          </div>
        )}
      </div>
    </SiteShell>
  );
}
