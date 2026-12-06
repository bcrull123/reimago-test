/**
 * Round 70 — the public order API behind /order (a domain plus a year of hosting for a finished site).
 *
 *   GET  /order/api/config?look=<id>   what is open, the prices, and the site this order is for
 *   GET  /order/api/quote?domain=…     is the name free and what does it cost here
 *   POST /order/api/place              place a paid order and do the work
 *   GET  /order/api/status?id=…        how the order is getting on (asked by the page that placed it)
 *
 * Only the install's own storefront sells for now; through a reseller's storefront the page says so.
 * No card number is ever accepted here: the browser sends the SHA-256 of the test card (see pricing.ts).
 */
import { cleanDomain } from "../hosting/hosted.ts";
import { orderProblems, testCardOk, TEST_CARD_DISPLAY } from "./pricing.ts";

const json = (body: unknown, status = 200, cookies: string[] = []) => {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers });
};

/** r73: who is signed in to the control panel in this browser, when the request came through /portal/api/shop. */
export type Shopper = { accountId: string; email: string; name: string };

const hits = new Map<string, number[]>();
function tooMany(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length > max;
}

const ipOf = (request: Request) => (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || request.headers.get("x-real-ip") || "anonymous";

function originOf(request: Request): string {
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(",")[0]!.trim();
  if (host && !/^(127\.|localhost)/.test(host)) return `https://${host}`;
  return new URL(request.url).origin;
}

/** Same-site posts only: the page sends this header, and a different site's page cannot. */
function sameSite(request: Request): boolean {
  if (request.headers.get("x-rmg-order") !== "1" && request.headers.get("x-rmg-portal") !== "1") return false;
  const source = request.headers.get("origin") || request.headers.get("referer") || "";
  if (!source) return true;
  try {
    const from = new URL(source).host.toLowerCase();
    const hosts = [request.headers.get("x-forwarded-host"), request.headers.get("host")].flatMap((h) => (h ?? "").split(",")).map((h) => h.trim().toLowerCase()).filter(Boolean);
    return hosts.includes(from);
  } catch {
    return false;
  }
}

export async function handleOrderApi(request: Request, splat: string, me?: Shopper): Promise<Response> {
  // r85: a signed-in tester Bob has named, with a confirmed email, orders against the real registrar.
  if (me?.accountId) {
    try {
      const reg = await import("../registrar/register.server.ts");
      if (reg.isLiveTester(me.email) && !reg.runningAsLive() && (await (await import("../portal/email-code.server.ts")).emailVerified(me.accountId))) return reg.runAsLive(() => handleOrderApiNow(request, splat, me, true));
    } catch {
      /* practice, like everyone else */
    }
  }
  return handleOrderApiNow(request, splat, me, false);
}

async function handleOrderApiNow(request: Request, splat: string, me: Shopper | undefined, tester: boolean): Promise<Response> {
  const method = request.method.toUpperCase();
  const route = splat.replace(/^\/+|\/+$/g, "");
  const url = new URL(request.url);
  const ip = ipOf(request);
  try {
    const { currentSite } = await import("../reseller/context.server.ts");
    if (currentSite()) return json({ open: false, why: "Ordering a domain is not available on this site yet. Reply to your email and we will help." }, route === "config" ? 200 : 403);
    const shop = await import("./shop.server.ts");

    if (route === "config" && method === "GET") {
      const open = await shop.shopOpen();
      const prices = await shop.getPrices();
      const lookId = url.searchParams.get("look") ?? "";
      let site: { name: string; address: string } | undefined;
      if (/^[a-f0-9]{16}$/.test(lookId)) {
        const { readSite } = await import("../pages.server.ts");
        const stored = await readSite(lookId);
        if (stored) {
          const { listHosted, baseDomain } = await import("../hosting/hosted.server.ts");
          // r73: "where it is now" is the free address under this install's own domain, never another name
          // that was bought for the same site. A name that is itself a web address is not used as a title.
          const base = baseDomain();
          const hosted = (await listHosted()).find((h) => h.look_id === lookId && h.status === "live" && base && h.domain.endsWith(`.${base}`));
          const s = stored as unknown as { name?: unknown };
          const raw = String(s.name || "").trim().slice(0, 80);
          site = { name: /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(raw) ? "" : raw, address: hosted ? `https://${hosted.domain}/` : "" };
        }
      }
      return json({ open: open.open, why: open.why, tester, practice: open.practice, payment: open.payment, hosting_year: prices.hostingYear, gas: Math.min(prices.deposit, prices.hostingYear), site, test_card: open.payment === "test" ? TEST_CARD_DISPLAY : undefined, me: me ? { email: me.email, name: me.name } : undefined });
    }

    // r73: does this email already have a login? Then checkout asks for its password instead of a new one.
    if (route === "account" && method === "GET") {
      if (tooMany(`account:${ip}`, 30, 10 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
      const email = (url.searchParams.get("email") ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ exists: false });
      const { getAccountByEmail } = await import("../portal/db.server.ts");
      return json({ exists: Boolean(await getAccountByEmail(email)) });
    }

    if (route === "quote" && method === "GET") {
      if (tooMany(`quote:${ip}`, 40, 10 * 60_000)) return json({ error: "That is a lot of names in a short time. Wait a few minutes and try again." }, 429);
      const open = await shop.shopOpen();
      if (!open.open) return json({ error: open.why }, 403);
      const quote = await shop.quoteDomain(url.searchParams.get("domain") ?? "");
      if (!quote.ok) return json({ error: quote.error }, 400);
      if (!quote.available) return json({ domain: quote.domain, available: false, reason: quote.reason });
      return json({ domain: quote.domain, available: true, domain_price: quote.money.domainPrice, hosting_price: quote.money.hostingPrice, total: quote.money.total });
    }

    // r93: other names, when the one typed is taken.
    if (route === "suggest" && method === "GET") {
      if (tooMany(`suggest:${ip}`, 12, 10 * 60_000)) return json({ error: "That is a lot of names in a short time. Wait a few minutes and try again." }, 429);
      const open = await shop.shopOpen();
      if (!open.open) return json({ error: open.why }, 403);
      const found = await shop.suggestDomains(url.searchParams.get("domain") ?? "", url.searchParams.get("about") ?? "");
      return json({ names: found.map((f) => ({ domain: f.domain, available: true, domain_price: f.money.domainPrice, hosting_price: f.money.hostingPrice, total: f.money.total })) });
    }

    if (route === "place" && method === "POST") {
      if (!sameSite(request)) return json({ error: "Bad request." }, 400);
      if (tooMany(`place:${ip}`, 8, 60 * 60_000)) return json({ error: "Too many tries. Wait a little and try again, or reply to your email and we will help." }, 429);
      const open = await shop.shopOpen();
      if (!open.open) return json({ error: open.why }, 403);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const domain = cleanDomain(String(body.domain ?? ""));
      const lookId = String(body.look_id ?? "");
      const password = typeof body.password === "string" ? body.password : "";
      const buyerIn = (body.buyer && typeof body.buyer === "object" ? body.buyer : {}) as Record<string, unknown>;
      // r73: the email is the customer. Signed in: the order is for that login. Not signed in but the email has
      // a login: its password is asked for (and they are signed in). A new email chooses a password.
      if (me) buyerIn.email = me.email;
      const email = String(buyerIn.email ?? "").trim().toLowerCase();
      const portal = await import("../portal/db.server.ts");
      const existing = me ? undefined : await portal.getAccountByEmail(email);
      const fresh = !me && !existing;
      const problems = orderProblems({ domain, lookId, password: fresh ? password : "not-needed-here", confirm: fresh ? (typeof body.confirm === "string" ? body.confirm : "") : "not-needed-here", agree: body.agree === true });
      if (problems.length) return json({ error: problems.join(" ") }, 400);
      if (fresh) {
        const { passwordProblem } = await import("../portal/password.ts");
        const weak = passwordProblem(password);
        if (weak) return json({ error: `Password: ${weak}` }, 400);
      }
      if (lookId) {
        const owners = await (await import("../leads.server.ts")).emailsForLook(lookId).catch(() => [] as string[]);
        if (owners.length && !owners.includes(email)) {
          return json({ error: "This site was built under a different email address. Use that email here, or go back and choose Domain and Hosting to buy a name on its own.", wrong_email: true }, 403);
        }
      }
      const cookies: string[] = [];
      const secure = !/^(127\.|localhost)/.test((request.headers.get("host") ?? "").trim());
      if (existing) {
        const { passwordLogin } = await import("../portal/auth.server.ts");
        const login = await passwordLogin({ email, password, ip, secure });
        if (!login.ok) return json({ error: login.status === 401 ? "That email already has an account, and that is not its password. Try again, or reply to any email from us and we will help you back in." : login.error, needs_password: true }, login.status === 401 ? 401 : login.status);
        cookies.push(login.cookie);
      }
      // Payment. Test mode: the one known test card, by its fingerprint. Anything else is declined.
      if (open.payment !== "test" || !testCardOk(body.card_digest)) {
        return json({ error: open.payment === "test" ? `That card was declined. This site is in test mode and takes only the test card ${TEST_CARD_DISPLAY}.` : "Online payment is not open yet." }, 402);
      }
      // The total the buyer saw must still be the total: prices can change between looking and paying.
      const quote = await shop.quoteDomain(domain);
      if (!quote.ok) return json({ error: quote.error }, 400);
      if (!quote.available) return json({ error: quote.reason }, 409);
      // r94: "Domain only" leaves hosting off. A site (a look) always has hosting.
      const withHosting = Boolean(lookId) || body.hosting !== false;
      const due = Math.round((quote.money.domainPrice + (withHosting ? quote.money.hostingPrice : 0)) * 100) / 100;
      if (Math.abs(Number(body.total) - due) > 0.005) return json({ error: `The price changed while you were filling this in. It is now $${due.toFixed(2)}. Check the name again and press the button once more.`, total: due }, 409);
      const placed = await shop.placeOrder({ lookId, domain, buyer: buyerIn, password: fresh ? password : "", payment: "test card", hosting: withHosting });
      if (!placed.ok) return json({ error: placed.error }, 400, cookies);
      const done = await shop.fulfilOrder(placed.order.id, originOf(request));
      let codeSent = false;
      // A first-time buyer is signed in to their new control panel straight away.
      if (fresh && done?.progress.login) {
        try {
          const account = await portal.getAccountByEmail(email);
          const auth = await import("../portal/auth.server.ts");
          if (account && !auth.portalSessionProblem()) {
            cookies.push(auth.sessionCookie(auth.issueSession(account.id, Date.now(), "account"), secure));
            // r75: and a six-digit code is on its way, for the popup on the finished page.
            const sent = await (await import("../portal/email-code.server.ts")).sendCode({ accountId: account.id, email: account.email, purpose: "verify" }).catch(() => ({ ok: false }));
            codeSent = sent.ok === true;
          }
        } catch {
          /* they can sign in by hand */
        }
      }
      return json({ ok: true, order: shop.orderForBuyer(done ?? placed.order), confirm_email: codeSent ? email : undefined }, 200, cookies);
    }

    // r74: "Get a business like this". Someone who wants their own storefront leaves their details; they arrive
    // as an email at the install's own address (control panel → Mail), with the visitor as the reply address.
    if (route === "interest" && method === "POST") {
      if (!sameSite(request)) return json({ error: "Bad request." }, 400);
      if (tooMany(`interest:${ip}`, 5, 60 * 60_000)) return json({ error: "We already have your note. We will be in touch." }, 429);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const t = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
      if (t(body._gotcha, 50)) return json({ ok: true });
      const who = { name: t(body.name, 80), email: t(body.email, 200).toLowerCase(), business: t(body.business, 100), note: t(body.note, 800) };
      if (!who.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who.email)) return json({ error: "We need your name and a working email address." }, 400);
      const { resendProvider, resendFrom, resendConfigured } = await import("../portal/mail.ts");
      if (!resendConfigured()) return json({ error: "We could not take that just now. Email us instead." }, 503);
      const { siteBrand } = await import("../site-brand.server.ts");
      const brand = await siteBrand();
      const to = /<([^>]+)>/.exec(resendFrom())?.[1] ?? resendFrom().trim();
      const sent = await resendProvider.send({
        to,
        subject: `${brand.name}: ${who.name} wants a business like this`,
        text: [`Someone filled in "Get a business like this" on ${brand.name}.`, "", `Name: ${who.name}`, `Email: ${who.email}`, `Business name they want: ${who.business || "(not given)"}`, `Note: ${who.note || "(none)"}`, "", "Reply to this email to answer them."].join("\n"),
        fromName: brand.name,
        replyTo: who.email,
      });
      console.info(`[shop] business interest: ${sent.ok ? "sent to the install's address" : "NOT sent"}`);
      if (!sent.ok) return json({ error: "We could not take that just now. Try again in a moment." }, 502);
      return json({ ok: true });
    }

    if (route === "status" && method === "GET") {
      const order = await shop.getOrder(url.searchParams.get("id") ?? "");
      if (!order) return json({ error: "Not found." }, 404);
      return json({ order: shop.orderForBuyer(order) });
    }
    return json({ error: "Not found." }, 404);
  } catch (error) {
    console.error(`[shop] order api ${route}: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
    return json({ error: "Something went wrong on our side. Nothing was charged. Try again in a moment." }, 500);
  }
}
