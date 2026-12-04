/**
 * Round 18 — MASTER side of keyless reseller mode: /api/site/v1/...
 *
 *   GET  /api/site/v1/brand        → the calling site's public branding (name, color, logo, contact, legal name)
 *   POST /api/site/v1/fn/<name>    → run one relayed server step for the calling site; body {"data": …}
 *
 * Every request needs `Authorization: Bearer <site key>`; the key is looked up by its hash. Paused → 403,
 * revoked / unknown → 401. Per-site rate limits and the monthly cap apply before the step runs. The step runs
 * inside the site context (context.server.ts) so rate limits key on the reseller's visitor, customer links use
 * the reseller's domain, and leads / emails carry the site. Keys and values are never logged.
 */
import { capState, publicBrand, type SiteRecord } from "./sites.ts";
import { isRelayedName, relayHeader, STARTS_REDESIGN, usageKinds } from "./relayed-names.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });

export const SITE_CALLS_PER_HOUR = 3000;
export const SITE_REDESIGNS_PER_HOUR = 60;

function bearer(request: Request): string {
  const raw = request.headers.get("authorization") ?? "";
  const m = raw.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1]! : "";
}

/** The authenticated site for this request, or an error response. */
export async function authSite(request: Request): Promise<{ site: SiteRecord } | { response: Response }> {
  const key = bearer(request);
  if (!key) return { response: json({ ok: false, error: "Missing site key." }, 401) };
  const { siteForKey } = await import("./sites.server.ts");
  let site: SiteRecord | null = null;
  try {
    site = await siteForKey(key);
  } catch (error) {
    console.error(`[site-api] site lookup failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`);
    return { response: json({ ok: false, error: "The design service could not check this site right now." }, 503) };
  }
  if (!site || site.status === "revoked") {
    console.warn("[site-api] refused: unknown or revoked site key");
    return { response: json({ ok: false, error: "Site key not accepted." }, 401) };
  }
  if (site.status === "paused") {
    console.info(`[site-api] refused: site ${site.slug} is paused`);
    return { response: json({ ok: false, error: `${site.name} is paused right now. Please contact us.` }, 403) };
  }
  return { site };
}

function cleanBase(raw: string | null): string {
  const text = (raw ?? "").trim();
  if (!text) return "";
  try {
    const url = new URL(text);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return "";
    if (/(^|\.)vercel\.(app|com)$/i.test(url.hostname)) return "";
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    return "";
  }
}

// eslint-disable-next-line no-control-regex -- strip control characters from untrusted text
const clip = (v: string | null, max: number) => (v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max);

export async function handleSiteApi(request: Request, splat: string): Promise<Response> {
  const route = splat.replace(/^\/+|\/+$/g, "");
  const method = request.method.toUpperCase();

  if (route === "brand" && method === "GET") {
    const auth = await authSite(request);
    if ("response" in auth) return auth.response;
    return json({ ok: true, brand: publicBrand(auth.site) });
  }

  const fn = /^fn\/([A-Za-z]{1,40})$/.exec(route);
  if (!fn || method !== "POST") return json({ ok: false, error: "Not found." }, 404);
  const name = fn[1]!;
  if (!isRelayedName(name)) return json({ ok: false, error: "Not found." }, 404);
  const auth = await authSite(request);
  if ("response" in auth) return auth.response;
  const site = auth.site;

  const { rateLimited } = await import("../reimagine.server.ts");
  if (rateLimited(`site-calls:${site.id}`, SITE_CALLS_PER_HOUR, false)) {
    console.warn(`[site-api] ${site.slug} ${name}: site rate limit`);
    return json({ ok: false, error: "This site is very busy right now. Please try again shortly." }, 429);
  }
  const { bumpUsage, monthUsage } = await import("./sites.server.ts");
  if (STARTS_REDESIGN.has(name)) {
    const used = await monthUsage(site.id, "redesigns").catch(() => 0);
    const cap = capState(site, used);
    if (cap === "hard") {
      console.warn(`[site-api] ${site.slug} ${name}: monthly hard cap reached (${used}/${site.hard_cap})`);
      return json({ ok: true, value: { ok: false, error: "This site has reached its redesign limit for this month. Please contact us." } });
    }
    if (cap === "soft") console.warn(`[site-api] ${site.slug}: over the monthly soft cap (${used + 1}/${site.soft_cap}) — still allowed`);
    if (rateLimited(`site-redesigns:${site.id}`, SITE_REDESIGNS_PER_HOUR, false)) {
      return json({ ok: true, value: { ok: false, error: "Too many redesigns on this site in the last hour. Try again shortly." } });
    }
  }

  let body: { data?: unknown } | null = null;
  try {
    body = (await request.json()) as { data?: unknown };
  } catch {
    return json({ ok: false, error: "Bad request." }, 400);
  }

  const { runAsSite } = await import("./context.server.ts");
  const { relayedFunction } = await import("./registry.server.ts");
  const ctx = {
    siteId: site.id,
    slug: site.slug,
    name: site.name,
    publicBase: cleanBase(relayHeader(request.headers, "publicBase")),
    visitorIp: clip(relayHeader(request.headers, "visitorIp"), 80) || "anonymous",
    userAgent: clip(relayHeader(request.headers, "userAgent"), 300),
    country: /^[A-Za-z]{2}$/.test(clip(relayHeader(request.headers, "country"), 4)) ? clip(relayHeader(request.headers, "country"), 4) : "",
  };
  const started = Date.now();
  void bumpUsage(site.id, usageKinds(name));
  try {
    const run = await relayedFunction(name);
    const value = await runAsSite(ctx, () => run({ data: body?.data ?? {} }));
    console.info(`[site-api] ${site.slug} ${name}: ok in ${Date.now() - started} ms`);
    return json({ ok: true, value: value ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : "That step failed.";
    console.warn(`[site-api] ${site.slug} ${name}: error after ${Date.now() - started} ms (${message.slice(0, 120)})`);
    return json({ ok: false, error: message.slice(0, 400) }, 422);
  }
}

/** Master: the reseller name for "Preview by …" on /made pages requested by a reseller (else undefined). */
export async function bylineFor(request: Request): Promise<string | undefined> {
  // A preview page asked for through a thin storefront carries that reseller's name.
  const viaStorefront = (await import("./context.server.ts")).currentSite();
  if (viaStorefront?.storefront) return viaStorefront.name;
  if (!bearer(request)) {
    // The master's own previews: its house name when it is not wearing the Reimago look (e.g. ONEsite).
    const { siteBrand } = await import("@/lib/site-brand.server");
    const { isReimagoLook } = await import("@/lib/site-brand");
    const brand = await siteBrand().catch(() => undefined);
    return brand && !brand.reseller && !isReimagoLook(brand) && brand.name ? brand.name : undefined;
  }
  const auth = await authSite(request).catch(() => undefined);
  return auth && "site" in auth ? auth.site.name : undefined;
}
