/**
 * Round 70 — the shop: prices Bob sets, orders, and what happens after an order is paid.
 *
 * An order is "a domain plus a year of hosting for one finished site". After payment the engine does the rest by
 * itself, one step at a time, and writes down each step on the order so a step that failed can be run again from
 * the control panel without repeating the ones that worked:
 *
 *   register the name in the buyer's name  →  point it at this server  →  put the site's files on it
 *   →  make the buyer's control-panel login  →  email them.
 *
 * Payment: PAYMENT_MODE=test accepts the one known test card (see pricing.ts) and nothing else. There is no real
 * processor yet. A test payment is never allowed to buy a real name: with OPENPROVIDER_REGISTER=live the checkout
 * is closed until a real processor exists.
 *
 * Log lines are `[shop] …`: order id, domain, step. Never a password, a card or the buyer's address.
 */
import { randomBytes } from "node:crypto";
import { cleanDomain, OWN_HOST } from "../hosting/hosted.ts";
import { buyerProblems, cleanBuyer, type Buyer } from "../registrar/register.ts";
import { cleanPrices, DEFAULT_PRICES, dollars, endingSold, orderMoney, paymentModeOf, sellEndings, type OrderMoney, type PaymentMode, type ShopPrices } from "./pricing.ts";

export type OrderStep = { step: "paid" | "register" | "dns" | "site" | "login" | "email"; ok: boolean; note: string; at: string };
export type OrderStatus = "paid" | "working" | "done" | "needs_attention";
export type Order = {
  id: string;
  owner: string;
  look_id: string;
  domain: string;
  email: string;
  buyer: Buyer;
  money: OrderMoney;
  status: OrderStatus;
  payment: string;
  register_mode: string;
  handle: string;
  progress: { registered?: boolean; pointed?: boolean; live?: boolean; login?: boolean; emailed?: boolean; gas?: boolean };
  steps: OrderStep[];
  created_at: string;
  updated_at: string;
};

let ready: Promise<void> | null = null;
async function db() {
  // Node's test runner cannot load the app's own database module; the portal's test database stands in there.
  const testStore = process.env.PORTAL_TEST_STORE === "pglite" && !process.env.DATABASE_URL && !process.env.GROK_PROJECT_ID && !process.env.VERCEL;
  const sql = testStore ? await (await import("../portal/db.server.ts")).portalSql() : await (await import("../db.ts")).getSql();
  ready ??= (async () => {
    await sql.query(`create table if not exists shop_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now())`);
    await sql.query(`create table if not exists shop_orders (
      id text primary key,
      owner text not null default 'house',
      look_id text not null,
      domain text not null,
      email text not null,
      buyer jsonb not null,
      money jsonb not null,
      status text not null default 'paid',
      payment text not null default '',
      register_mode text not null default '',
      handle text not null default '',
      password_hash text not null default '',
      progress jsonb not null default '{}'::jsonb,
      steps jsonb not null default '[]'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )`);
    await sql.query(`create index if not exists shop_orders_created on shop_orders (created_at desc)`);
  })();
  await ready;
  return sql;
}

const parse = <T>(v: unknown, fallback: T): T => {
  if (v && typeof v === "object") return v as T;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
};

const toOrder = (r: Record<string, unknown>): Order => ({
  id: String(r.id),
  owner: String(r.owner ?? "house"),
  look_id: String(r.look_id),
  domain: String(r.domain),
  email: String(r.email),
  buyer: parse<Buyer>(r.buyer, {} as Buyer),
  money: parse<OrderMoney>(r.money, { domainCost: 0, domainPrice: 0, hostingPrice: 0, total: 0 }),
  status: (["paid", "working", "done", "needs_attention"] as const).includes(r.status as OrderStatus) ? (r.status as OrderStatus) : "needs_attention",
  payment: String(r.payment ?? ""),
  register_mode: String(r.register_mode ?? ""),
  handle: String(r.handle ?? ""),
  progress: parse<Order["progress"]>(r.progress, {}),
  steps: parse<OrderStep[]>(r.steps, []),
  created_at: new Date(String(r.created_at)).toISOString(),
  updated_at: new Date(String(r.updated_at)).toISOString(),
});

/* ───────── prices ───────── */

let priceCache: { at: number; prices: ShopPrices } | null = null;

export async function getPrices(): Promise<ShopPrices> {
  if (priceCache && Date.now() - priceCache.at < 30_000) return priceCache.prices;
  let prices = DEFAULT_PRICES;
  try {
    const sql = await db();
    const rows = (await sql.query("select value from shop_settings where key = 'prices'")) as { value: unknown }[];
    if (rows[0]) prices = cleanPrices(parse(rows[0].value, {}));
  } catch (error) {
    console.info(`[shop] prices could not be read, using the defaults (${error instanceof Error ? error.message.slice(0, 100) : "error"})`);
  }
  priceCache = { at: Date.now(), prices };
  return prices;
}

export async function setPrices(input: unknown): Promise<ShopPrices> {
  const prices = cleanPrices(input, await getPrices());
  const sql = await db();
  await sql.query(`insert into shop_settings (key, value) values ('prices', $1::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`, [JSON.stringify(prices)]);
  priceCache = { at: Date.now(), prices };
  console.info(`[shop] prices set: domain x${prices.domainMarkup}, hosting ${dollars(prices.hostingYear)}/yr, AI x${prices.aiMarkup}`);
  return prices;
}

/* ───────── what is open ───────── */

export function paymentMode(): PaymentMode {
  return paymentModeOf(process.env.PAYMENT_MODE);
}

/** Can a visitor order right now, and if not, why (in words for the page). */
export async function shopOpen(): Promise<{ open: boolean; why: string; payment: PaymentMode; practice: boolean }> {
  const reg = await import("../registrar/register.server.ts");
  const mode = reg.registerMode();
  const payment = paymentMode();
  const { serverIp, baseDomain } = await import("../hosting/hosted.server.ts");
  if (!serverIp() || !baseDomain()) return { open: false, why: "Ordering is not switched on for this site yet.", payment, practice: mode === "sandbox" };
  const ready = reg.registerReady();
  if (!ready.ready) return { open: false, why: "Domain ordering is not switched on for this site yet.", payment, practice: false };
  if (payment === "off") return { open: false, why: "Online payment is not open yet. Reply to your email and we will set it up with you.", payment, practice: mode === "sandbox" };
  // r85: a listed tester registers for real while paying with the practice card (Bob's Openprovider balance pays).
  if (payment === "test" && mode === "live" && reg.runningAsLive()) return { open: true, why: "", payment, practice: false };
  if (payment === "test" && mode === "live") return { open: false, why: "Online payment is not open yet. Reply to your email and we will set it up with you.", payment, practice: false };
  return { open: true, why: "", payment, practice: mode === "sandbox" };
}

/* ───────── quoting a name ───────── */

export type Quote =
  | { ok: true; domain: string; available: true; money: OrderMoney }
  | { ok: true; domain: string; available: false; reason: string }
  | { ok: false; error: string };

const quotes = new Map<string, { at: number; quote: Quote }>();

/** Is the name free, and what do we charge for it plus a year of hosting. */
export async function quoteDomain(input: string): Promise<Quote> {
  const domain = cleanDomain(input);
  if (!domain || domain.split(".").length !== 2) return { ok: false, error: "Type a name like yourbusiness.com (letters, numbers and dashes, then the ending)." };
  const endings = sellEndings(process.env.SHOP_ENDINGS);
  if (!endingSold(domain, endings)) return { ok: false, error: `We sell names ending in ${endings.map((e) => `.${e}`).join(", ")}. Try one of those.` };
  const held = quotes.get(domain);
  if (held && Date.now() - held.at < 60_000) return held.quote;
  const reg = await import("../registrar/register.server.ts");
  const [state, price, prices] = await Promise.all([reg.domainAvailable(domain), reg.domainPrice(domain), getPrices()]);
  let quote: Quote;
  if (!state.ok) quote = { ok: false, error: "We could not check that name just now. Try again in a moment." };
  else if (!state.free) quote = { ok: true, domain, available: false, reason: state.reason || "That name is already taken." };
  else if (!price.ok) quote = { ok: false, error: "We could not get a price for that name. Try another ending." };
  else if (price.premium || state.premium) quote = { ok: true, domain, available: false, reason: "That is a specially priced (premium) name. We do not sell those online yet." };
  else if (price.currency !== "USD") quote = { ok: false, error: "We could not get a price for that name. Try another ending." };
  else quote = { ok: true, domain, available: true, money: orderMoney(price.price, prices) };
  if (quote.ok) quotes.set(domain, { at: Date.now(), quote });
  if (quotes.size > 500) quotes.clear();
  return quote;
}

/**
 * r93 (Bob: "If I enter a domain and it is taken there are no options. Use some AI and come up with something
 * good and return them."): ideas from the AI and from plain rules, each one checked with the registrar and
 * priced; only names that are free and sold online come back, best first, at most six.
 */
export async function suggestDomains(taken: string, aboutText = ""): Promise<{ domain: string; money: OrderMoney }[]> {
  const domain = cleanDomain(taken);
  const endings = sellEndings(process.env.SHOP_ENDINGS);
  const { aboutIdeas, aboutPrompt, cleanAbout, cleanIdeas, ideasPrompt, mergeIdeas, ruleIdeas } = await import("./suggest.ts");
  // Two ways in: a name that turned out to be taken, or a few words about the idea (no name typed yet).
  const about = domain ? "" : cleanAbout(aboutText);
  if (!domain && about.length < 3) return [];
  let ai: string[] = [];
  try {
    const provider = await import("@/lib/ai-provider.server");
    const prompt = domain ? ideasPrompt(domain, endings) : aboutPrompt(about, endings);
    const answer = await provider.chatJson<{ names?: unknown }>({ provider: "claude", model: provider.CLAUDE_PAGES_DEFAULT_MODEL, messages: [{ role: "system", content: prompt.system }, { role: "user", content: prompt.user }], maxTokens: 400, temperature: 0.8, timeoutMs: 12_000, retry: false });
    ai = cleanIdeas(answer.names, endings, domain ?? "");
  } catch (error) {
    console.info(`[shop] name ideas: AI not used (${error instanceof Error ? error.message.slice(0, 100) : "error"})`);
  }
  const ideas = mergeIdeas(ai, domain ? ruleIdeas(domain, endings) : aboutIdeas(about, endings), 16);
  const found: { domain: string; money: OrderMoney }[] = [];
  for (let i = 0; i < ideas.length && found.length < 6; i += 4) {
    const batch = await Promise.all(ideas.slice(i, i + 4).map((d) => quoteDomain(d).catch(() => undefined)));
    for (const q of batch) if (q?.ok && q.available && found.length < 6) found.push({ domain: q.domain, money: q.money });
  }
  console.info(`[shop] name ideas for ${domain ?? "a description"}: ${ai.length} from AI, ${ideas.length} checked, ${found.length} free`);
  return found;
}

/** r94: of these names, the ones bought alone ("domain only"), which have no hosting yet. */
export async function domainOnlyOf(domains: string[]): Promise<Set<string>> {
  const names = domains.filter(Boolean);
  if (!names.length) return new Set();
  const sql = await db();
  const rows = (await sql.query("select domain, money from shop_orders where domain = any($1::text[])", [names])) as { domain: string; money: unknown }[];
  return new Set(rows.filter((r) => parse<OrderMoney>(r.money, {} as OrderMoney).hosting === false).map((r) => String(r.domain)));
}

/* ───────── orders ───────── */

export async function listOrders(limit = 100): Promise<Order[]> {
  const sql = await db();
  const rows = (await sql.query("select * from shop_orders order by created_at desc limit $1", [Math.min(500, Math.max(1, limit))])) as Record<string, unknown>[];
  return rows.map(toOrder);
}

export async function getOrder(id: string): Promise<Order | undefined> {
  if (!/^[a-f0-9]{16}$/.test(id)) return undefined;
  const sql = await db();
  const rows = (await sql.query("select * from shop_orders where id = $1", [id])) as Record<string, unknown>[];
  return rows[0] ? toOrder(rows[0]) : undefined;
}

async function save(order: Order): Promise<void> {
  const sql = await db();
  await sql.query(`update shop_orders set status=$2, handle=$3, progress=$4::jsonb, steps=$5::jsonb, updated_at=now() where id=$1`, [order.id, order.status, order.handle, JSON.stringify(order.progress), JSON.stringify(order.steps.slice(-40))]);
}

const stamp = () => new Date().toISOString();

export type PlaceInput = { lookId: string; domain: string; buyer: unknown; password: string; payment: string; owner?: string; /** r94: false = the name alone. A site (a look) always has hosting. */ hosting?: boolean };

/**
 * Record a paid order. The caller has already checked the payment. The price is worked out again here from the
 * registrar's price and Bob's markup: nothing the browser sent about money is used.
 */
export async function placeOrder(input: PlaceInput): Promise<{ ok: true; order: Order } | { ok: false; error: string }> {
  const buyer = cleanBuyer(input.buyer && typeof input.buyer === "object" ? (input.buyer as Record<string, unknown>) : {});
  const problems = buyerProblems(buyer);
  if (problems.length) return { ok: false, error: problems.join(" ") };
  const quote = await quoteDomain(input.domain);
  if (!quote.ok) return { ok: false, error: quote.error };
  if (!quote.available) return { ok: false, error: quote.reason };
  if (input.lookId) {
    const { readSite } = await import("../pages.server.ts");
    if (!(await readSite(input.lookId))) return { ok: false, error: "We could not find the site this order is for. Open the link from your email again." };
  }
  // r94: the name alone, or the name with hosting (which includes the gas). Worked out here, not taken from the browser.
  const withHosting = Boolean(input.lookId) || input.hosting !== false;
  const money = orderMoney(quote.money.domainCost, await getPrices(), withHosting);
  const sql = await db();
  const dup = (await sql.query("select id from shop_orders where domain = $1 limit 1", [quote.domain])) as unknown[];
  if (dup.length) return { ok: false, error: "That name has already been ordered here. If that was you, check your email, or reply to it and we will help." };
  const { hashPassword } = await import("../admin-password.ts");
  const reg = await import("../registrar/register.server.ts");
  const id = randomBytes(8).toString("hex");
  const steps: OrderStep[] = [{ step: "paid", ok: true, note: `${dollars(money.total)} paid (${input.payment}).`, at: stamp() }];
  await sql.query(
    `insert into shop_orders (id, owner, look_id, domain, email, buyer, money, status, payment, register_mode, password_hash, steps)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,'paid',$8,$9,$10,$11::jsonb)`,
    [id, input.owner || "house", input.lookId, quote.domain, buyer.email, JSON.stringify(buyer), JSON.stringify(money), input.payment, reg.registerMode(), input.password ? await hashPassword(input.password) : "", JSON.stringify(steps)],
  );
  quotes.delete(quote.domain);
  console.info(`[shop] order ${id}: ${quote.domain} for ${input.lookId ? `look ${input.lookId}` : "no site yet (build later)"}${withHosting ? "" : ", domain only"}, ${dollars(money.total)} (${input.payment}, registrar ${reg.registerMode()})`);
  const order = await getOrder(id);
  return order ? { ok: true, order } : { ok: false, error: "The order could not be saved. You have not been charged." };
}

const running = new Set<string>();

/**
 * Do everything that is still to do on a paid order. Each step that worked is remembered, so calling this again
 * (control panel → "Try again") only does what is left. Stops at the first step that fails.
 */
export async function fulfilOrder(id: string, origin: string): Promise<Order | undefined> {
  // r85: an order a tester placed for real is finished for real, whoever presses "Try again" later.
  const reg = await import("../registrar/register.server.ts");
  const first = await getOrder(id);
  if (first?.register_mode === "live" && reg.registerMode() !== "live" && reg.isLiveTester(first.buyer.email)) return reg.runAsLive(() => fulfilOrderNow(id, origin));
  return fulfilOrderNow(id, origin);
}

async function fulfilOrderNow(id: string, origin: string): Promise<Order | undefined> {
  const order = await getOrder(id);
  if (!order) return undefined;
  if (running.has(id) || order.status === "done") return order;
  running.add(id);
  const note = (step: OrderStep["step"], ok: boolean, text: string) => {
    order.steps.push({ step, ok, note: text.slice(0, 500), at: stamp() });
    console.info(`[shop] order ${id} (${order.domain}): ${step} ${ok ? "ok" : "FAILED"}${ok ? "" : `: ${text.slice(0, 160)}`}`);
  };
  const stop = async () => {
    order.status = "needs_attention";
    await save(order);
    running.delete(id);
    return order;
  };
  try {
    order.status = "working";
    await save(order);
    const hosting = await import("../hosting/hosted.server.ts");
    const reg = await import("../registrar/register.server.ts");

    if (!order.progress.registered) {
      if (reg.registerMode() !== order.register_mode) {
        note("register", false, `This order was placed in "${order.register_mode}" mode and the server is now in "${reg.registerMode()}" mode. Nothing was registered.`);
        return await stop();
      }
      const result = await reg.registerDomainFor({ domain: order.domain, buyer: order.buyer, serverIp: hosting.serverIp(), privacy: true, handle: order.handle });
      if (result.handle) order.handle = result.handle;
      const domainStep = result.steps.find((s) => s.step === "domain");
      const last = result.steps[result.steps.length - 1];
      if (!result.registered) {
        note("register", false, last?.note ?? "The name was not registered.");
        return await stop();
      }
      order.progress.registered = true;
      note("register", true, domainStep?.note ?? "Registered.");
      if (result.ok) {
        order.progress.pointed = true;
        note("dns", true, `The name and www point at ${hosting.serverIp()}.`);
      }
      await save(order);
    }

    if (!order.progress.pointed) {
      const dns = await reg.pointDomain(order.domain, hosting.serverIp());
      if (!dns.ok) {
        note("dns", false, `The name is registered but was not pointed at this server: ${dns.error}`);
        return await stop();
      }
      order.progress.pointed = true;
      note("dns", true, `The name and www point at ${hosting.serverIp()}.`);
      await save(order);
    }

    if (!order.progress.live) {
      // r71: an order with no site ("build later") gets a holding page; a look put live later replaces it.
      const brandNow = order.look_id ? undefined : await (await import("../site-brand.server.ts")).siteBrand();
      // r73: a site already live on its free address moves over as it is now, changes included.
      const put = order.look_id
        ? await hosting.moveToDomain({ domain: order.domain, lookId: order.look_id, owner: order.owner })
        : await hosting.putHolding({ domain: order.domain, owner: order.owner, host: { name: brandNow!.name, url: origin } });
      if (!put.ok) {
        note("site", false, put.error);
        return await stop();
      }
      order.progress.live = true;
      note("site", true, order.look_id ? `The site's files are on this server for ${order.domain} (${put.site.files} files).` : `${order.domain} shows a holding page until a site is built.`);
      await save(order);
    }

    if (!order.progress.login) {
      const made = await makeLogin(order);
      if (!made.ok) {
        note("login", false, made.error);
        return await stop();
      }
      order.progress.login = true;
      note("login", true, made.note);
      await save(order);
    }

    // r94: hosting includes gas for building. It goes into the buyer's tank once, when their login exists.
    if (order.money.hosting !== false && (order.money.gas ?? 0) > 0 && !order.progress.gas) {
      try {
        const portal = await import("../portal/db.server.ts");
        const account = await portal.getAccountByEmail(order.email, order.owner);
        if (account) {
          await (await import("../portal/tokens.server.ts")).addDeposit(account.id, order.money.gas!, `Gas included with hosting for ${order.domain}`);
          order.progress.gas = true;
          note("login", true, `${dollars(order.money.gas!)} of gas added to their tank (included with hosting).`);
          await save(order);
        }
      } catch (error) {
        note("login", false, `The gas included with hosting was not added: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
        return await stop();
      }
    }

    if (!order.progress.emailed) {
      const sent = await sendOrderMail(order, origin);
      if (!sent.ok) {
        note("email", false, sent.error);
        return await stop();
      }
      order.progress.emailed = true;
      note("email", true, `Confirmation sent to ${order.email}.`);
    }

    order.status = "done";
    await save(order);
    running.delete(id);
    return order;
  } catch (error) {
    note("register", false, `Something broke while working on this order: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
    return await stop();
  }
}

/** A portal site that lives on this install's own server: no SFTP login, changes are written to its folder. */
const OWN_CIPHER = "own-hosting";
function ownSite(lookId: string, domain: string) {
  return { made_site_id: lookId, live_domain: domain, host: OWN_HOST, protocol: "sftp" as const, port: 22, username: "", web_root: "/", daily_limit: 40, monthly_limit: 300 };
}

/**
 * r73 — one email, many sites. Every look this email chose that is live on a free address here is listed in
 * their control panel. Only for an email that already has a login (a login is made by the first purchase);
 * building a site never creates one. Safe to call again: sites already listed are left alone.
 */
export async function syncBuiltSites(emailInput: string, owner = "house"): Promise<number> {
  const email = emailInput.trim().toLowerCase();
  const portal = await import("../portal/db.server.ts");
  if (portal.portalStoreProblem()) return 0;
  const account = await portal.getAccountByEmail(email, owner);
  if (!account) return 0;
  // Sites listed before r73 had no host; one that is live on this server becomes a site the portal can publish to.
  try {
    const mine = await portal.getCustomerByEmail(email, owner);
    const hostingNow = await import("../hosting/hosted.server.ts");
    for (const s of mine?.sites ?? []) {
      if (!s.host && s.live_domain && (await hostingNow.isHosted(s.live_domain))) await portal.updateSite(s.id, ownSite(s.made_site_id, s.live_domain), OWN_CIPHER);
    }
  } catch {
    /* left as it was */
  }
  // SAFETY (r74): nothing more is attached by email alone. A login can be made for any address without proving
  // the inbox is theirs (the portal's own "create account", or a checkout), so listing every site built under an
  // email would hand those sites to whoever registered that email first. Until an email is confirmed by a link
  // sent to it, a site reaches a control panel only through its own order.
  // r75: an email is proven when its owner typed in a six-digit code we sent to it. Only then is the list extended.
  if (process.env.PORTAL_ATTACH_BY_EMAIL !== "1" && !(await (await import("../portal/email-code.server.ts")).emailVerified(account.id).catch(() => false))) return 0;
  const sql = await db();
  const leads = (await sql.query("select picks from leads where lower(email) = $1 order by created_at desc limit 50", [email]).catch(() => [])) as { picks: unknown }[];
  const looks = [...new Set(leads.flatMap((l) => parse<{ look_id?: string }[]>(l.picks, []).map((p) => String(p.look_id ?? ""))).filter((id) => /^[a-f0-9]{16}$/.test(id)))];
  if (!looks.length) return 0;
  const hosting = await import("../hosting/hosted.server.ts");
  let customer = await portal.getCustomerByEmail(email, owner);
  let added = 0;
  // r94: a site its owner removed from the list stays removed.
  const gone = new Set(customer ? await portal.removedLooks(customer.id).catch(() => [] as string[]) : []);
  for (const lookId of looks) {
    if (gone.has(lookId)) continue;
    const free = await hosting.freeAddressOf(lookId);
    if (!free) continue;
    if (customer?.sites.some((s) => s.made_site_id === lookId)) continue;
    if (!customer) {
      await portal.createCustomer({ name: account.name || email, email, phone: "", ...ownSite(lookId, free) }, OWN_CIPHER, owner);
      customer = await portal.getCustomerByEmail(email, owner);
      if (customer && !account.customer_id) await portal.linkAccount(account.id, customer.id);
    } else {
      await portal.createSite(customer.id, ownSite(lookId, free), OWN_CIPHER);
    }
    added += 1;
  }
  if (added) console.info(`[shop] ${added} built site${added === 1 ? "" : "s"} added to a customer's control panel`);
  return added;
}

/** The buyer's control-panel login: an account with the password they chose, a customer record, and this site on it. */
async function makeLogin(order: Order): Promise<{ ok: true; note: string } | { ok: false; error: string }> {
  try {
    const portal = await import("../portal/db.server.ts");
    const problem = portal.portalStoreProblem();
    if (problem) return { ok: false, error: problem };
    const sql = await db();
    const rows = (await sql.query("select password_hash from shop_orders where id = $1", [order.id])) as { password_hash: string }[];
    const hash = rows[0]?.password_hash ?? "";
    const name = `${order.buyer.firstName} ${order.buyer.lastName}`.trim() || order.email;
    const site = ownSite(order.look_id, order.domain);
    let customer = await portal.getCustomerByEmail(order.email, order.owner);
    if (customer) {
      // The same site they already had on a free address moves to its new name; anything else is a new site.
      const same = customer.sites.find((s) => s.live_domain === order.domain) ?? (order.look_id ? customer.sites.find((s) => s.made_site_id === order.look_id) : undefined);
      if (same) await portal.updateSite(same.id, site, OWN_CIPHER);
      else await portal.createSite(customer.id, site, OWN_CIPHER);
    } else {
      await portal.createCustomer({ name, email: order.email, phone: "", ...site }, OWN_CIPHER, order.owner);
      customer = await portal.getCustomerByEmail(order.email, order.owner);
    }
    if (!customer) return { ok: false, error: "The customer record could not be made." };
    let account = await portal.getAccountByEmail(order.email, order.owner);
    let how = "They sign in with the password they already had.";
    if (!account) {
      if (!hash) return { ok: false, error: "The password chosen at checkout is no longer stored. Make the login by hand in Customers." };
      const created = await portal.createAccount({ name, email: order.email, passwordHash: hash, owner: order.owner });
      account = { ...created, password_hash: hash };
      how = "They sign in with the password they chose at checkout.";
    }
    if (!account.customer_id) await portal.linkAccount(account.id, customer.id);
    await syncBuiltSites(order.email, order.owner).catch(() => undefined);
    await sql.query("update shop_orders set password_hash = '' where id = $1", [order.id]);
    return { ok: true, note: `Control-panel login ready for ${order.email}. ${how}` };
  } catch (error) {
    return { ok: false, error: `The control-panel login could not be made: ${error instanceof Error ? error.message.slice(0, 200) : "error"}` };
  }
}

async function sendOrderMail(order: Order, origin: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { resendProvider, resendFrom, resendConfigured } = await import("../portal/mail.ts");
    if (!resendConfigured()) return { ok: false, error: "Email is not set up on this server, so no confirmation was sent." };
    const { siteBrand } = await import("../site-brand.server.ts");
    const brand = await siteBrand();
    const { orderMail } = await import("./order-mail.ts");
    const mail = orderMail({ buildLater: !order.look_id, buildUrl: origin, brandName: brand.name, domain: order.domain, money: order.money, portalUrl: `${origin.replace(/\/+$/, "")}/portal`, email: order.email, practice: order.register_mode === "sandbox", firstName: order.buyer.firstName });
    const replyTo = /<([^>]+)>/.exec(resendFrom())?.[1] ?? resendFrom().trim();
    const sent = await resendProvider.send({ to: order.email, subject: mail.subject, text: mail.text, html: mail.html, fromName: brand.name, replyTo });
    return sent.ok ? { ok: true } : { ok: false, error: `The confirmation email was not sent: ${sent.error}` };
  } catch (error) {
    return { ok: false, error: `The confirmation email was not sent: ${error instanceof Error ? error.message.slice(0, 160) : "error"}` };
  }
}

/** What the buyer is shown about their own order: steps in plain words, no cost price, no address. */
export function orderForBuyer(order: Order) {
  return {
    id: order.id,
    domain: order.domain,
    status: order.status,
    total: order.money.total,
    practice: order.register_mode === "sandbox",
    build_later: !order.look_id,
    progress: order.progress,
  };
}
