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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" } });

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
  if (request.headers.get("x-rmg-order") !== "1") return false;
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

export async function handleOrderApi(request: Request, splat: string): Promise<Response> {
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
          const { listHosted } = await import("../hosting/hosted.server.ts");
          const hosted = (await listHosted()).find((h) => h.look_id === lookId && h.status === "live");
          const s = stored as unknown as { brand?: { name?: unknown }; title?: unknown };
          site = { name: String(s.brand?.name ?? s.title ?? "your site").slice(0, 80), address: hosted ? `https://${hosted.domain}/` : "" };
        }
      }
      return json({ open: open.open, why: open.why, practice: open.practice, payment: open.payment, hosting_year: prices.hostingYear, site, test_card: open.payment === "test" ? TEST_CARD_DISPLAY : undefined });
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

    if (route === "place" && method === "POST") {
      if (!sameSite(request)) return json({ error: "Bad request." }, 400);
      if (tooMany(`place:${ip}`, 8, 60 * 60_000)) return json({ error: "Too many tries. Wait a little and try again, or reply to your email and we will help." }, 429);
      const open = await shop.shopOpen();
      if (!open.open) return json({ error: open.why }, 403);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const domain = cleanDomain(String(body.domain ?? ""));
      const lookId = String(body.look_id ?? "");
      const password = typeof body.password === "string" ? body.password : "";
      const problems = orderProblems({ domain, lookId, password, confirm: typeof body.confirm === "string" ? body.confirm : "", agree: body.agree === true });
      if (problems.length) return json({ error: problems.join(" ") }, 400);
      const { passwordProblem } = await import("../portal/password.ts");
      const weak = passwordProblem(password);
      if (weak) return json({ error: `Password: ${weak}` }, 400);
      // Payment. Test mode: the one known test card, by its fingerprint. Anything else is declined.
      if (open.payment !== "test" || !testCardOk(body.card_digest)) {
        return json({ error: open.payment === "test" ? `That card was declined. This site is in test mode and takes only the test card ${TEST_CARD_DISPLAY}.` : "Online payment is not open yet." }, 402);
      }
      // The total the buyer saw must still be the total: prices can change between looking and paying.
      const quote = await shop.quoteDomain(domain);
      if (!quote.ok) return json({ error: quote.error }, 400);
      if (!quote.available) return json({ error: quote.reason }, 409);
      if (Math.abs(Number(body.total) - quote.money.total) > 0.005) return json({ error: `The price changed while you were filling this in. It is now $${quote.money.total.toFixed(2)}. Check the name again and press the button once more.`, total: quote.money.total }, 409);
      const placed = await shop.placeOrder({ lookId, domain, buyer: body.buyer, password, payment: "test card" });
      if (!placed.ok) return json({ error: placed.error }, 400);
      const done = await shop.fulfilOrder(placed.order.id, originOf(request));
      return json({ ok: true, order: shop.orderForBuyer(done ?? placed.order) });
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
