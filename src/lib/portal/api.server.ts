/**
 * Customer portal HTTP API at /portal/api/*. Sessions are cookie-based.
 * Mutating routes require the x-rmg-portal: 1 header and a same-origin check.
 */
import { chicagoShort } from "@/lib/leads";
import {
  changePassword, clearedSessionCookie, clientIp, csrfOk, passwordLogin, portalLoginMode, portalSessionProblem,
  providersStatus, registerAccount, requestLoginCode, requestSecure, resolveActor, sessionFromRequest, verifyLoginCode,
} from "./auth.server.ts";
import { portalStoreProblem, getAccountByEmail, updateAccountPassword } from "./db.server.ts";
import {
  assertSiteOwner, countRequestsSince, getCustomer, getRequest, listRequests, listSites, listVersions, loadFile, primarySite, saveRequest,
  saveRequestImage, updateRequest, writeAudit,
} from "./db.server.ts";
import { applyChange, clipRequest, ensureBaseline } from "./edit.server.ts";
import { isPrepareFail, prepareUploadedImage } from "./request-image.ts";
import { publishVersion, rollbackTo } from "./publish.server.ts";
import { DEFAULT_DAILY_LIMIT, DEFAULT_MONTHLY_LIMIT, PORTAL_PATH, REQUEST_MAX_IMAGE_BYTES, type CustomerPublic, type SitePublic } from "./types.ts";

const json = (body: unknown, status = 200, cookies: string[] = []) => {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "x-robots-tag": "noindex, nofollow" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(JSON.stringify(body), { status, headers });
};

function chicagoStart(now: Date, kind: "day" | "month"): string {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });
  const [y, m, d] = fmt.format(now).split("-").map(Number);
  const day = kind === "month" ? 1 : d!;
  for (let h = 5; h <= 8; h++) {
    const cand = new Date(Date.UTC(y!, m! - 1, day, h, 0, 0));
    const want = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (fmt.format(cand) === want && fmt.format(new Date(cand.getTime() - 3_600_000)) !== want) return cand.toISOString();
  }
  return new Date(Date.UTC(y!, m! - 1, day, 6)).toISOString();
}

function homeCustomer(c: CustomerPublic) {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    phone: c.phone,
    live_domain: c.live_domain,
    daily_limit: c.daily_limit || DEFAULT_DAILY_LIMIT,
    monthly_limit: c.monthly_limit || DEFAULT_MONTHLY_LIMIT,
  };
}

function publicSite(s: SitePublic) {
  return {
    id: s.id,
    made_site_id: s.made_site_id,
    live_domain: s.live_domain,
    host: s.host,
    // r90 (Bob: "Is the username and password supposed to be blank when you click on Edit FTP"): the owner sees
    // the server, port, username and folder they saved. The password is never sent back, only whether one is saved.
    port: s.port,
    username: s.username,
    web_root: s.web_root,
    has_password: s.has_password,
    preview_only: s.preview_only,
    daily_limit: s.daily_limit || DEFAULT_DAILY_LIMIT,
    monthly_limit: s.monthly_limit || DEFAULT_MONTHLY_LIMIT,
  };
}

/** r85: the login's token balance, for every screen. The free amount is given here once the email is confirmed. */
async function tokenInfo(accountId: string) {
  if (!accountId) return {};
  try {
    const tokens = await import("./tokens.server.ts");
    const { tokenName } = await import("./tokens.ts");
    const verified = await (await import("./email-code.server.ts")).emailVerified(accountId);
    if (verified) await tokens.grantWelcome(accountId);
    const prices = await (await import("@/lib/shop/shop.server")).getPrices();
    const { paymentModeOf } = await import("@/lib/shop/pricing");
    return { offer: (await import("./hosting-plan.ts")).planOffer(prices), tokens: { name: tokenName(), balance: await tokens.balanceOf(accountId), verified, free: prices.freeTokens, deposit: prices.deposit, practice: paymentModeOf(process.env.PAYMENT_MODE) === "test", full: await tokens.fullMark(accountId), design_estimate: await tokens.designEstimate(), autofill: await tokens.getAutoFill(accountId), recent: await tokens.recentLedger(accountId, 12) } };
  } catch {
    return {};
  }
}

/** A site's page, with what each change cost this login. */
async function homeFor(accountId: string, customer: CustomerPublic, site: SitePublic) {
  const home = await siteHome(customer, site);
  if (!accountId) return home;
  const spent = await (await import("./tokens.server.ts")).chargesFor(accountId, home.requests.map((r) => r.id)).catch(() => ({}) as Record<string, number>);
  return { ...home, requests: home.requests.map((r) => ({ ...r, charged: spent[r.id] ?? 0 })) };
}

async function withCopies(customerId: string, sites: SitePublic[]) {
  const of = await (await import("./working-copy.server.ts")).copiesOf(customerId).catch(() => ({}) as Record<string, string>);
  // r94: a built site on a free address is asked to start hosting; one that has shows the day it is paid until.
  const plans = await (await import("./hosting-plan.server.ts")).plansFor(sites.map((s) => s.id)).catch(() => ({}) as Record<string, string>);
  const { onFreeAddress } = await import("./hosting-plan.ts");
  const { OWN_HOST } = await import("@/lib/hosting/hosted");
  const base = (await import("@/lib/hosting/hosted.server")).baseDomain();
  // A name bought alone ("Domain only") is offered hosting the same way.
  const nameOnly = await (await import("@/lib/shop/shop.server")).domainOnlyOf(sites.filter((s) => s.host === OWN_HOST && !plans[s.id]).map((s) => s.live_domain)).catch(() => new Set<string>());
  return sites.map((s) => ({ ...publicSite(s), copy_of: of[s.id] ?? "", hosting_until: plans[s.id] ?? "", domain_only: nameOnly.has(s.live_domain) && !plans[s.id], needs_hosting: !plans[s.id] && !of[s.id] && (onFreeAddress(s, OWN_HOST, base) || nameOnly.has(s.live_domain)) }));
}

/** r84: where this site stands with a working copy, and the designs on the account that could go on it. */
async function copyInfo(customer: CustomerPublic, site: SitePublic) {
  try {
    const { OWN_HOST } = await import("@/lib/hosting/hosted");
    const copy = await (await import("./working-copy.server.ts")).copyForSite(site.id, customer.id);
    const { copyHeadline } = await import("./working-copy.ts");
    const outside = Boolean(site.host) && site.host !== OWN_HOST;
    // r88: only designs the design builder made from this same site (never the look of another site they have).
    const designs: { look_id: string; label: string }[] = [];
    if (outside) {
      const { designFits } = await import("./working-copy.ts");
      const { readSite } = await import("@/lib/pages.server");
      for (const s of (await listSites(customer.id)).filter((x) => x.made_site_id).slice(0, 40)) {
        const made = await readSite(s.made_site_id).catch(() => undefined);
        if (!made || !designFits(made, site.live_domain)) continue;
        const when = made.createdAt ? new Date(made.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }) : "";
        designs.push({ look_id: s.made_site_id, label: `${made.name || site.live_domain}${when ? `, made ${when}` : ""}` });
      }
    }
    return {
      designs,
      copy: copy
        ? {
            role: copy.working_site_id === site.id ? ("working" as const) : ("target" as const),
            status: copy.status, note: copy.note, headline: copyHeadline(copy.status, copy.target_domain), target_domain: copy.target_domain, working_domain: copy.working_domain,
            working_site_id: copy.working_site_id, target_site_id: copy.target_site_id, kept: copy.kept, files: copy.files, backup_folder: copy.backup_folder,
          }
        : null,
    };
  } catch {
    return { designs: [], copy: null };
  }
}

async function siteHome(customer: CustomerPublic, site: SitePublic) {
  const now = new Date();
  const used_today = await countRequestsSince(customer.id, chicagoStart(now, "day"), site.id);
  const used_month = await countRequestsSince(customer.id, chicagoStart(now, "month"), site.id);
  const baseline = await ensureBaseline(customer.id, site.id).catch((err) => ({ ok: false as const, error: err instanceof Error ? err.message : "export failed" }));
  const versions = await listVersions(customer.id, site.id);
  const requests = await listRequests(customer.id, site.id);
  const latest = versions.find((v) => v.kind === "published") || versions.find((v) => v.kind === "baseline") || versions[0];
  return {
    customer: homeCustomer(customer),
    site: publicSite(site),
    used_today,
    used_month,
    providers: { email: providersStatus().email, sms: providersStatus().sms && Boolean(customer.phone) },
    baseline: baseline.ok ? { ok: true, versionId: baseline.versionId } : { ok: false, error: baseline.error },
    latest,
    versions: versions.filter((v) => v.kind === "published" || v.kind === "baseline" || v.kind === "import"),
    requests: requests.filter((r) => r.status !== "removed").map((r) => ({ ...r, created_label: chicagoShort(r.created_at) })),
    ...(await copyInfo(customer, site)),
  };
}

const codeHits = new Map<string, number[]>();
/** A small in-memory limit for the code routes: true when `key` has been used more than `max` times in the window. */
function codeLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (codeHits.get(key) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  codeHits.set(key, list);
  if (codeHits.size > 5000) codeHits.clear();
  return list.length > max;
}

export async function handlePortalApi(request: Request, splat: string): Promise<Response> {
  const method = request.method.toUpperCase();
  const route = splat.replace(/^\/+|\/+$/g, "");
  const store = portalStoreProblem();
  const sessionProblem = portalSessionProblem();

  if (method !== "GET" && method !== "HEAD" && !csrfOk(request)) return json({ error: "Bad request." }, 400);

  // r73: the shop, reached under /portal so it can see who is signed in (the sign-in cookie only travels here).
  if (route === "shop" || route.startsWith("shop/")) {
    let me: { accountId: string; email: string; name: string } | undefined;
    try {
      const s = sessionFromRequest(request);
      if (s.ok && !store) {
        const a = await resolveActor(s);
        if (a && !a.disabled && a.accountId) me = { accountId: a.accountId, email: a.email, name: a.name };
      }
    } catch {
      /* not signed in */
    }
    const { handleOrderApi } = await import("@/lib/shop/api.server");
    return handleOrderApi(request, route.slice(5), me);
  }

  if (route === "login" && method === "POST") {
    if (store) return json({ error: store }, 503);
    if (sessionProblem) return json({ error: sessionProblem }, 503);
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; channel?: unknown };
    const email = typeof body.email === "string" ? body.email : "";
    const channel = body.channel === "sms" ? "sms" : "email";
    const result = await requestLoginCode({ email, channel, ip: clientIp(request), origin: (await (await import("./owner.server.ts")).storefrontOrigin()) || new URL(request.url).origin });
    if (!result.ok) return json({ error: result.error }, result.status);
    return json({ ok: true, message: result.message, channel: result.channel, sms_available: providersStatus().sms });
  }

  if (route === "verify" && method === "POST") {
    if (store) return json({ error: store }, 503);
    if (sessionProblem) return json({ error: sessionProblem }, 503);
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; code?: unknown };
    const result = await verifyLoginCode({
      email: typeof body.email === "string" ? body.email : "",
      code: typeof body.code === "string" ? body.code : "",
      ip: clientIp(request),
      secure: requestSecure(request),
    });
    if (!result.ok) return json({ error: result.error }, result.status);
    return json({ ok: true }, 200, [result.cookie]);
  }

  if (route === "config" && method === "GET") {
    return json({ login_mode: portalLoginMode(), session: !sessionProblem, store: !store });
  }

  if (route === "register" && method === "POST") {
    if (store) return json({ error: store }, 503);
    if (sessionProblem) return json({ error: sessionProblem }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const result = await registerAccount({
      name: typeof body.name === "string" ? body.name : "",
      email: typeof body.email === "string" ? body.email : "",
      password: typeof body.password === "string" ? body.password : "",
      confirm: typeof body.confirm === "string" ? body.confirm : "",
      marketingConsent: body.marketing_consent === true || body.marketing_consent === "true",
      marketingConsentText: typeof body.marketing_consent_text === "string" ? body.marketing_consent_text : "",
      marketingConsentVersion: typeof body.marketing_consent_version === "string" ? body.marketing_consent_version : "",
      ip: clientIp(request),
      secure: requestSecure(request),
    });
    if (!result.ok) return json({ error: result.error }, result.status);
    return json({ ok: true, must_change_password: result.mustChange }, 200, [result.cookie]);
  }

  if (route === "password-login" && method === "POST") {
    if (store) return json({ error: store }, 503);
    if (sessionProblem) return json({ error: sessionProblem }, 503);
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; password?: unknown };
    const result = await passwordLogin({
      email: typeof body.email === "string" ? body.email : "",
      password: typeof body.password === "string" ? body.password : "",
      ip: clientIp(request),
      secure: requestSecure(request),
    });
    if (!result.ok) return json({ error: result.error }, result.status);
    return json({ ok: true, must_change_password: result.mustChange }, 200, [result.cookie]);
  }

  // r75: forgot my password. A six-digit code goes to the email if it has a login; the answer is the same either
  // way, so this cannot be used to find out who has an account. The code plus a new password signs them in.
  if (route === "forgot" && method === "POST") {
    if (store) return json({ error: store }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Type the email address you sign in with." }, 400);
    if (codeLimited(`forgot:${clientIp(request)}`, 8, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    const account = await getAccountByEmail(email, await (await import("./owner.server.ts")).portalOwner());
    if (account && !account.disabled) await (await import("./email-code.server.ts")).sendCode({ accountId: account.id, email: account.email, purpose: "reset" }).catch(() => undefined);
    return json({ ok: true });
  }
  if (route === "reset" && method === "POST") {
    if (store) return json({ error: store }, 503);
    if (sessionProblem) return json({ error: sessionProblem }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";
    if (codeLimited(`reset:${clientIp(request)}`, 12, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    const { passwordProblem } = await import("./password.ts");
    const weak = passwordProblem(password);
    if (weak) return json({ error: weak }, 400);
    if (password !== body.confirm) return json({ error: "The two passwords do not match." }, 400);
    const account = await getAccountByEmail(email, await (await import("./owner.server.ts")).portalOwner());
    const codes = await import("./email-code.server.ts");
    const checked = account && !account.disabled ? await codes.checkCode({ accountId: account.id, purpose: "reset", code: body.code }) : { ok: false as const, error: "That is not the code we sent. Check the newest email and try again." };
    if (!checked.ok || !account) return json({ error: checked.ok ? "Try again." : checked.error }, 400);
    const { hashPassword } = await import("@/lib/admin-password");
    await updateAccountPassword(account.id, await hashPassword(password));
    await codes.markVerified(account.id);
    const auth = await import("./auth.server.ts");
    return json({ ok: true }, 200, [auth.sessionCookie(auth.issueSession(account.id, Date.now(), "account"), requestSecure(request))]);
  }

  // r85 (Bob: "allow someone who builds or modifies a site to get a login to the portal instantly after they
  // confirm their email"). An email asks for a code; the code signs them in, making the login if there was none.
  // The answer to "start" is the same whether or not the email has a login.
  if (route === "start" && method === "POST") {
    if (store) return json({ error: store }, 503);
    if (sessionProblem) return json({ error: sessionProblem }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) return json({ error: "Type your email address." }, 400);
    if (codeLimited(`start:${clientIp(request)}`, 8, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    const owner = await (await import("./owner.server.ts")).portalOwner();
    let account = await getAccountByEmail(email, owner);
    if (!account) {
      // No password yet: nobody can sign in with one until the owner of the email chooses it (Forgot password).
      const { hashPassword } = await import("@/lib/admin-password");
      const { randomBytes } = await import("node:crypto");
      const { createAccount } = await import("./db.server.ts");
      await createAccount({ name: String(body.name ?? "").trim().slice(0, 80) || email.split("@")[0]!, email, passwordHash: await hashPassword(randomBytes(32).toString("hex")), owner }).catch(() => undefined);
      account = await getAccountByEmail(email, owner);
    }
    if (account && !account.disabled) await (await import("./email-code.server.ts")).sendCode({ accountId: account.id, email: account.email, purpose: "verify" }).catch(() => undefined);
    return json({ ok: true });
  }
  if (route === "start/verify" && method === "POST") {
    if (store) return json({ error: store }, 503);
    if (sessionProblem) return json({ error: sessionProblem }, 503);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email ?? "").trim().toLowerCase();
    if (codeLimited(`startv:${clientIp(request)}`, 15, 15 * 60_000) || codeLimited(`startv:${email}`, 15, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    const owner = await (await import("./owner.server.ts")).portalOwner();
    const account = await getAccountByEmail(email, owner);
    const codes = await import("./email-code.server.ts");
    const checked = account && !account.disabled ? await codes.checkCode({ accountId: account.id, purpose: "verify", code: body.code }) : { ok: false as const, error: "That is not the code we sent. Check the newest email and try again." };
    if (!checked.ok || !account) return json({ error: checked.ok ? "Try again." : checked.error }, 400);
    await codes.markVerified(account.id);
    await (await import("./tokens.server.ts")).grantWelcome(account.id).catch(() => false);
    let added = 0;
    try {
      added = await (await import("@/lib/shop/shop.server")).syncBuiltSites(account.email, owner);
    } catch {
      /* the list is extended at their next visit */
    }
    const auth = await import("./auth.server.ts");
    return json({ ok: true, added }, 200, [auth.sessionCookie(auth.issueSession(account.id, Date.now(), "account"), requestSecure(request))]);
  }

  if (route === "logout" && method === "POST") {
    const session = sessionFromRequest(request);
    if (session.ok) await writeAudit(session.customerId || "", "customer", "logout", "").catch(() => undefined);
    const { clearedStepupCookie } = await import("@/portal-shell/stepup.ts");
    return json({ ok: true }, 200, [clearedSessionCookie(requestSecure(request)), clearedStepupCookie(requestSecure(request))]);
  }

  const session = sessionFromRequest(request);
  if (!session.ok) return json({ error: "Sign in required." }, 401);
  if (store) return json({ error: store }, 503);

  const actor = await resolveActor(session);
  if (!actor || actor.disabled) return json({ error: "Sign in required." }, 401, [clearedSessionCookie(requestSecure(request))]);

  const { isPortalShellRoute, handlePortalShellApi } = await import("@/portal-shell/api.server.ts");
  if (isPortalShellRoute(route)) {
    const allowedWhileMustChange = route === "account/password" || (route === "account" && method === "GET");
    if (actor.mustChange && !allowedWhileMustChange) {
      return json({ error: "Please choose a new password before continuing.", must_change_password: true }, 403);
    }
    return handlePortalShellApi(request, route, method, actor);
  }

  // r75: prove the email is theirs with a six-digit code, typed into a popup without leaving the site.
  if (route === "code/status" && method === "GET") {
    return json({ verified: actor.accountId ? await (await import("./email-code.server.ts")).emailVerified(actor.accountId) : true, email: actor.email });
  }
  if (route === "code/send" && method === "POST") {
    if (!actor.accountId) return json({ error: "This is for registered accounts." }, 400);
    const sent = await (await import("./email-code.server.ts")).sendCode({ accountId: actor.accountId, email: actor.email, purpose: "verify" });
    return sent.ok ? json({ ok: true }) : json({ error: sent.error }, 429);
  }
  if (route === "code/verify" && method === "POST") {
    if (!actor.accountId) return json({ error: "This is for registered accounts." }, 400);
    if (codeLimited(`verify:${actor.accountId}`, 15, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const codes = await import("./email-code.server.ts");
    const checked = await codes.checkCode({ accountId: actor.accountId, purpose: "verify", code: body.code });
    if (!checked.ok) return json({ error: checked.error }, 400);
    await codes.markVerified(actor.accountId);
    await (await import("./tokens.server.ts")).grantWelcome(actor.accountId).catch(() => false);
    let added = 0;
    try {
      added = await (await import("@/lib/shop/shop.server")).syncBuiltSites(actor.email, await (await import("./owner.server.ts")).portalOwner());
    } catch {
      /* the list is extended at their next visit */
    }
    return json({ ok: true, added });
  }

  // r78: a site the customer hosts somewhere else. First its name is added to their list; then, on the site's
  // own page, its server details ("Edit FTP"). Only for a login whose email is confirmed.
  // r85: add tokens. Practice money only for now: the one test card, sent as its SHA-256, never the number.
  if (route === "tokens/deposit" && method === "POST") {
    if (!actor.accountId) return json({ error: "This is for registered accounts." }, 400);
    if (codeLimited(`deposit:${actor.accountId}`, 10, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const { cleanDeposit, tokenName } = await import("./tokens.ts");
    const { paymentModeOf, testCardOk, TEST_CARD_DISPLAY } = await import("@/lib/shop/pricing");
    if (paymentModeOf(process.env.PAYMENT_MODE) !== "test") return json({ error: "Adding tokens online is not open yet." }, 400);
    const amount = cleanDeposit(body.amount);
    if (!amount) return json({ error: "Choose an amount between $5 and $500." }, 400);
    if (!testCardOk(body.card_digest)) return json({ error: `This is practice mode: only the test card ${TEST_CARD_DISPLAY} is accepted. No real card is charged.` }, 400);
    const tokens = await import("./tokens.server.ts");
    await tokens.addDeposit(actor.accountId, amount, "Deposit (practice card)");
    await writeAudit(actor.customerId || "", "customer", "tokens.deposit", `$${amount} practice`).catch(() => undefined);
    return json({ ok: true, balance: await tokens.balanceOf(actor.accountId), name: tokenName() });
  }

  // r89: a pass to run the design builder inside the portal against this login's balance.
  if (route === "tokens/pass" && method === "POST") {
    if (!actor.accountId) return json({ error: "This is for registered accounts." }, 400);
    const tokens = await import("./tokens.server.ts");
    const { canSpend, outOfTokens, tokenName } = await import("./tokens.ts");
    const verified = await (await import("./email-code.server.ts")).emailVerified(actor.accountId);
    if (verified) await tokens.grantWelcome(actor.accountId);
    const balance = await tokens.balanceOf(actor.accountId);
    if (!canSpend(balance)) return json({ error: outOfTokens(tokenName(), verified), tokens_needed: true }, 402);
    const pass = tokens.issueGasPass(actor.accountId);
    if (!pass) return json({ error: "The design builder cannot be opened from here just now." }, 503);
    return json({ ok: true, pass, balance, name: tokenName() });
  }

  if (route === "tokens/autofill" && method === "POST") {
    if (!actor.accountId) return json({ error: "This is for registered accounts." }, 400);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return json({ ok: true, autofill: await (await import("./tokens.server.ts")).setAutoFill(actor.accountId, body) });
  }

  // r94: start hosting for a site on a free address and put the deposit in the tank (Bob: "ask them to put in a
  // hosting charge and deposit of say $20"). Practice money only: the one test card, sent as its SHA-256.
  const keepRoute = /^sites\/([a-z0-9]{8,32})\/keep$/.exec(route);
  if (keepRoute && method === "POST") {
    if (!actor.accountId || !actor.customerId) return json({ error: "This is for registered accounts." }, 400);
    if (codeLimited(`keep:${actor.accountId}`, 10, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    if (!(await (await import("./email-code.server.ts")).emailVerified(actor.accountId))) return json({ error: "Confirm your email first (Your sites → Email me a code)." }, 403);
    const mySite = await assertSiteOwner(keepRoute[1]!, actor.customerId);
    if (!mySite) return json({ error: "That site is not on this account." }, 404);
    const { onFreeAddress, planLabel, planOffer } = await import("./hosting-plan.ts");
    const { OWN_HOST } = await import("@/lib/hosting/hosted");
    const nameOnly = mySite.host === OWN_HOST && (await (await import("@/lib/shop/shop.server")).domainOnlyOf([mySite.live_domain])).has(mySite.live_domain);
    if (!nameOnly && !onFreeAddress(mySite, OWN_HOST, (await import("@/lib/hosting/hosted.server")).baseDomain())) return json({ error: "This site does not need a hosting plan from here." }, 400);
    const plan = await import("./hosting-plan.server.ts");
    if ((await plan.plansFor([mySite.id]))[mySite.id]) return json({ error: "Hosting is already started for this site." }, 409);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const { paymentModeOf, testCardOk, TEST_CARD_DISPLAY } = await import("@/lib/shop/pricing");
    if (paymentModeOf(process.env.PAYMENT_MODE) !== "test") return json({ error: "Paying online is not open yet." }, 400);
    if (!testCardOk(body.card_digest)) return json({ error: `This is practice mode: only the test card ${TEST_CARD_DISPLAY} is accepted. No real card is charged.` }, 400);
    const offer = planOffer(await (await import("@/lib/shop/shop.server")).getPrices());
    const until = await plan.startPlan(mySite.id, actor.accountId, offer.hosting, true);
    const tokens = await import("./tokens.server.ts");
    if (offer.deposit > 0) await tokens.addDeposit(actor.accountId, offer.deposit, "Gas included with hosting (practice card)");
    await writeAudit(actor.customerId, "customer", "site.keep", `$${offer.total} practice`, "", mySite.id).catch(() => undefined);
    return json({ ok: true, hosting_until: until, label: planLabel(until), balance: await tokens.balanceOf(actor.accountId) });
  }

  // r94: take a site off this login's list. Nothing on an outside server is touched; a site we host goes offline
  // with its files kept beside the sites folder.
  const removeRoute = /^sites\/([a-z0-9]{8,32})\/remove$/.exec(route);
  if (removeRoute && method === "POST") {
    if (!actor.accountId || !actor.customerId) return json({ error: "This is for registered accounts." }, 400);
    if (codeLimited(`remove:${actor.accountId}`, 20, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    const mySite = await assertSiteOwner(removeRoute[1]!, actor.customerId);
    if (!mySite) return json({ error: "That site is not on this account." }, 404);
    const wc = await import("./working-copy.server.ts");
    const copy = await wc.copyForSite(mySite.id, actor.customerId).catch(() => undefined);
    const db = await import("./db.server.ts");
    if (copy && copy.working_site_id && (await db.getSite(copy.working_site_id)) && (await db.getSite(copy.target_site_id))) {
      if (copy.status === "copying" || copy.status === "pushing") return json({ error: "This site is being copied right now. Try again in a few minutes." }, 409);
      if (copy.working_site_id !== mySite.id) return json({ error: "This site has a working copy. Remove the working copy from your list first." }, 409);
      // A copy that is live on their server is what "Put my old site back" works from: it stays.
      if (copy.status === "live") return json({ error: `This working copy is live on ${copy.target_domain}. It stays on your list so you can put your old site back.` }, 409);
    }
    const busy = (await db.listRequests(actor.customerId, mySite.id)).some((r) => r.status === "received" && Date.now() - new Date(r.created_at).getTime() < 10 * 60_000);
    if (busy) return json({ error: "A change is being made on this site right now. Try again in a minute." }, 409);
    const { removeKind } = await import("./hosting-plan.ts");
    const { OWN_HOST } = await import("@/lib/hosting/hosted");
    const hosted = await import("@/lib/hosting/hosted.server");
    const kind = removeKind(mySite, OWN_HOST, hosted.baseDomain());
    let kept = "";
    if (kind !== "outside" && mySite.live_domain) kept = (await hosted.shelve(mySite.live_domain)).kept;
    await db.removeSite(mySite.id);
    if (copy && copy.working_site_id === mySite.id) await wc.dropCopy(copy.id).catch(() => undefined);
    await writeAudit(actor.customerId, "customer", "site.remove", `${mySite.live_domain || mySite.id} (${kind})${kept ? ` kept at ${kept}` : ""}`, "", mySite.id).catch(() => undefined);
    return json({ ok: true, kind, domain: mySite.live_domain });
  }

  // r84: the working copy of a site hosted elsewhere. Each answers at once; the work goes on in the background.
  const copyRoute = /^sites\/([a-z0-9]{8,32})\/(copy|golive|putback)$/.exec(route);
  if (copyRoute && method === "POST") {
    if (!actor.accountId || !actor.customerId) return json({ error: "This is for registered accounts." }, 400);
    if (!(await (await import("./email-code.server.ts")).emailVerified(actor.accountId))) return json({ error: "Confirm your email first (Your sites → Email me a code)." }, 403);
    const wc = await import("./working-copy.server.ts");
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const siteId = copyRoute[1]!;
    const started =
      copyRoute[2] === "copy"
        ? await wc.startCopy({ customerId: actor.customerId, targetSiteId: siteId, lookId: String(body.look ?? ""), owner: await (await import("./owner.server.ts")).portalOwner(), accountId: actor.accountId })
        : copyRoute[2] === "golive"
          ? await wc.startGoLive(actor.customerId, siteId)
          : await wc.startPutBack(actor.customerId, siteId);
    if (!started.ok) return json({ error: started.error }, 400);
    void started.run;
    return json({ ok: true });
  }

  if ((route === "sites/add" || /^sites\/[a-z0-9]{8,32}\/ftp$/.test(route)) && method === "POST") {
    if (!actor.accountId) return json({ error: "This is for registered accounts." }, 400);
    if (!(await (await import("./email-code.server.ts")).emailVerified(actor.accountId))) return json({ error: "Confirm your email first (Your sites → Email me a code)." }, 403);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const own = await import("./own-sites.ts");
    const { OWN_HOST } = await import("@/lib/hosting/hosted");
    const owner = await (await import("./owner.server.ts")).portalOwner();
    if (route === "sites/add") {
      const domain = own.cleanSiteDomain(body.domain);
      if (!domain) return json({ error: "Type the site's address, like yourbusiness.com." }, 400);
      let mine = actor.customerId ? await getCustomer(actor.customerId) : undefined;
      if (mine?.sites.some((x) => x.live_domain === domain)) return json({ error: "That site is already in your list." }, 409);
      if ((mine?.sites.length ?? 0) >= 25) return json({ error: "That is a lot of sites. Reply to any email from us and we will make room." }, 400);
      const blank = { made_site_id: "", live_domain: domain, host: "", protocol: "sftp" as const, port: 22, username: "", web_root: "/public_html", daily_limit: DEFAULT_DAILY_LIMIT, monthly_limit: DEFAULT_MONTHLY_LIMIT };
      const db = await import("./db.server.ts");
      if (!mine) {
        await db.createCustomer({ name: actor.name || actor.email, email: actor.email, phone: "", ...blank }, "", owner);
        mine = await db.getCustomerByEmail(actor.email, owner);
        if (mine) await db.linkAccount(actor.accountId, mine.id);
      } else {
        await db.createSite(mine.id, blank, "");
        mine = await getCustomer(mine.id);
      }
      const made = mine?.sites.find((x) => x.live_domain === domain);
      if (!mine || !made) return json({ error: "The site could not be added. Try again." }, 500);
      await writeAudit(mine.id, "customer", "site.add", made.id, domain, made.id);
      return json({ ok: true, site_id: made.id });
    }
    const siteId = route.split("/")[1]!;
    if (!actor.customerId) return json({ error: "That site is not on this account." }, 404);
    const mySite = await assertSiteOwner(siteId, actor.customerId);
    if (!mySite) return json({ error: "That site is not on this account." }, 404);
    if (mySite.host === OWN_HOST) return json({ error: "This site is on our hosting, so it needs no server details." }, 400);
    if (codeLimited(`ftp:${actor.accountId}`, 10, 15 * 60_000)) return json({ error: "Too many tries. Wait a few minutes." }, 429);
    const typed = own.cleanFtp(body, mySite.has_password);
    if (!typed.ok) return json({ error: typed.error }, 400);
    const { credKeyProblem } = await import("./auth.server.ts");
    const { credKeyFrom, encryptSecret } = await import("./crypto.ts");
    const key = credKeyProblem() ? undefined : credKeyFrom(process.env.SITE_CRED_KEY ?? "");
    if (!key) return json({ error: "Server details cannot be stored on this site yet. Tell us and we will switch it on." }, 503);
    const pub = await import("./publish.server.ts");
    // Password left empty with one already saved: the saved one is tried and kept. It never leaves the server.
    const { decryptSecret } = await import("./crypto.ts");
    const saved = typed.keep ? decryptSecret(mySite.password_cipher, key) ?? "" : "";
    if (typed.keep && !saved) return json({ error: "Type the password for the server." }, 400);
    const tried = await pub.tryServer(typed.keep ? { ...typed.data, password: saved } : typed.data);
    if (!tried.ok) return json({ error: tried.error }, 400);
    const db = await import("./db.server.ts");
    await db.updateSite(mySite.id, { made_site_id: mySite.made_site_id, live_domain: mySite.live_domain, host: typed.data.host, protocol: "sftp", port: typed.data.port, username: typed.data.username, web_root: typed.data.web_root, daily_limit: mySite.daily_limit, monthly_limit: mySite.monthly_limit }, typed.keep ? undefined : encryptSecret(typed.data.password, key));
    await writeAudit(actor.customerId, "customer", "site.ftp", mySite.id, "", mySite.id);
    // The site's files as they are now become the starting point, unless it already has one.
    let copied = 0;
    let note = "";
    if (!(await db.latestVersion(actor.customerId, undefined, mySite.id))) {
      const got = await pub.importFromHost(actor.customerId, undefined, mySite.id);
      if (got.ok) copied = got.files;
      else note = got.error;
    }
    return json({ ok: true, found: tried.entries.length, copied, note });
  }

  if (route === "password" && method === "POST") {
    if (!actor.accountId) return json({ error: "Password changes are for registered accounts." }, 400);
    const body = (await request.json().catch(() => ({}))) as { current?: unknown; next?: unknown; confirm?: unknown };
    const result = await changePassword({
      accountId: actor.accountId,
      current: typeof body.current === "string" ? body.current : "",
      next: typeof body.next === "string" ? body.next : "",
      confirm: typeof body.confirm === "string" ? body.confirm : "",
    });
    if (!result.ok) return json({ error: result.error }, result.status);
    return json({ ok: true });
  }

  if (actor.mustChange && route !== "me" && route !== "") {
    return json({ error: "Please choose a new password before continuing.", must_change_password: true }, 403);
  }

  // r73: one email, many sites. Sites this email built since the last visit are listed before the answer is made.
  let customerId = actor.customerId;
  if ((route === "me" || route === "") && method === "GET" && actor.accountId && !actor.mustChange) {
    try {
      const added = await (await import("@/lib/shop/shop.server")).syncBuiltSites(actor.email, await (await import("./owner.server.ts")).portalOwner());
      if (added && !customerId) customerId = (await resolveActor(session))?.customerId;
    } catch {
      /* the list is simply not extended this time */
    }
  }
  const customer = customerId ? await getCustomer(customerId) : undefined;

  if ((route === "me" || route === "") && method === "GET" && !customer) {
    return json({
      empty: true,
      must_change_password: actor.mustChange,
      account: { name: actor.name, email: actor.email },
      ...(await tokenInfo(actor.accountId || "")),
      customer: { id: "", name: actor.name, email: actor.email, phone: "", live_domain: "", daily_limit: DEFAULT_DAILY_LIMIT, monthly_limit: DEFAULT_MONTHLY_LIMIT },
      sites: [],
      used_today: 0,
      used_month: 0,
      versions: [],
      requests: [],
      providers: { email: providersStatus().email, sms: providersStatus().sms },
    });
  }

  if (!customer) return json({ error: "No sites yet. Your account manager will connect your site." }, 403);

  const sites = await listSites(customer.id);

  // r94: the last site was taken off the list. Same screen as a login that has none yet.
  if ((route === "me" || route === "") && method === "GET" && !sites.length) {
    return json({
      empty: true,
      must_change_password: actor.mustChange,
      account: { name: actor.name, email: actor.email },
      ...(await tokenInfo(actor.accountId || "")),
      customer: homeCustomer(customer),
      sites: [],
      used_today: 0,
      used_month: 0,
      versions: [],
      requests: [],
      providers: { email: providersStatus().email, sms: providersStatus().sms },
    });
  }

  if ((route === "me" || route === "") && method === "GET") {
    const url = new URL(request.url);
    const qSite = url.searchParams.get("site") || "";
    if (qSite) {
      const site = await assertSiteOwner(qSite, customer.id);
      if (!site) return json({ error: "That site is not on this account." }, 404);
      return json({ ...(await homeFor(actor.accountId || "", customer, site)), ...(await tokenInfo(actor.accountId || "")), sites: await withCopies(customer.id, sites), empty: false, must_change_password: actor.mustChange });
    }
    if (sites.length === 1) return json({ ...(await homeFor(actor.accountId || "", customer, sites[0]!)), ...(await tokenInfo(actor.accountId || "")), sites: await withCopies(customer.id, sites), empty: false, must_change_password: actor.mustChange });
    return json({
      customer: homeCustomer(customer),
      sites: await withCopies(customer.id, sites),
      ...(await tokenInfo(actor.accountId || "")),
      pick: sites.length > 1,
      empty: false,
      must_change_password: actor.mustChange,
      used_today: 0,
      used_month: 0,
      versions: [],
      requests: [],
      providers: { email: providersStatus().email, sms: providersStatus().sms && Boolean(customer.phone) },
    });
  }

  const siteRoute = /^site\/([a-z0-9]{8,32})$/.exec(route);
  if (siteRoute && method === "GET") {
    const site = await assertSiteOwner(siteRoute[1]!, customer.id);
    if (!site) return json({ error: "That site is not on this account." }, 404);
    return json({ ...(await homeFor(actor.accountId || "", customer, site)), ...(await tokenInfo(actor.accountId || "")), empty: false, must_change_password: actor.mustChange });
  }

  async function readSiteId(request: Request, extra?: Record<string, unknown>): Promise<string> {
    const url = new URL(request.url);
    const fromQuery = url.searchParams.get("site") || "";
    if (fromQuery) return fromQuery;
    if (typeof extra?.site === "string") return extra.site;
    if (typeof extra?.site_id === "string") return extra.site_id;
    if (sites.length === 1) return sites[0]!.id;
    return "";
  }

  if (route === "request" && method === "POST") {
    const ctype = request.headers.get("content-type") || "";
    let text = "";
    let posted: Record<string, unknown> = {};
    const extraFiles: { name: string; type: string; bytes: Buffer }[] = [];
    if (ctype.includes("multipart/form-data")) {
      const form = await request.formData();
      text = String(form.get("text") ?? "");
      posted = { site: String(form.get("site") ?? form.get("site_id") ?? "") };
      // r74: several files with one request (the + button and drag-and-drop): pictures and PDFs, 10 MB each.
      // A picture is re-encoded and shrunk before it is kept; a PDF is kept as it is. Nothing else is accepted.
      const picked = [...form.getAll("files"), form.get("image")].filter((f): f is File => Boolean(f) && typeof f === "object" && "arrayBuffer" in (f as object));
      if (picked.length > 8) return json({ error: "Up to 8 files at a time, please." }, 400);
      for (const file of picked) {
        const buf = Buffer.from(await file.arrayBuffer());
        if (!buf.length) continue;
        if (buf.length > 10_000_000) return json({ error: `${file.name || "That file"} is too large (10 MB max).` }, 400);
        if (buf.subarray(0, 5).toString("latin1") === "%PDF-") {
          extraFiles.push({ name: (file.name || "document.pdf").slice(0, 80), type: "application/pdf", bytes: buf });
          continue;
        }
        const prepared = prepareUploadedImage({ name: file.name || "upload", type: file.type || "", bytes: buf });
        if (isPrepareFail(prepared)) return json({ error: `${file.name || "That file"}: ${prepared.error}` }, 400);
        extraFiles.push({ name: prepared.name, type: prepared.type, bytes: prepared.bytes });
      }
    } else {
      posted = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      text = typeof posted.text === "string" ? posted.text : "";
    }
    const wish = clipRequest(text);
    if (!wish) return json({ error: "Tell us what you would like to change." }, 400);
    const siteId = await readSiteId(request, posted);
    const site = siteId ? await assertSiteOwner(siteId, customer.id) : undefined;
    if (!site) return json({ error: "Choose a site first." }, 400);
    const now = new Date();
    const used_today = await countRequestsSince(customer.id, chicagoStart(now, "day"), site.id);
    const used_month = await countRequestsSince(customer.id, chicagoStart(now, "month"), site.id);
    if (used_today >= (site.daily_limit || DEFAULT_DAILY_LIMIT)) return json({ error: `You have made ${used_today} changes to this site today, which is the most we allow in one day. It opens up again tomorrow. Need more today? Reply to any email from us.` }, 429);
    if (used_month >= (site.monthly_limit || DEFAULT_MONTHLY_LIMIT)) return json({ error: "You have reached this month's change limit." }, 429);
    // r85: a login builds against its token balance. (Customers set up by hand, with no login of their own, are not metered.)
    const payer = actor.accountId || "";
    if (payer) {
      const tokens = await import("./tokens.server.ts");
      const { canSpend, outOfTokens, tokenName } = await import("./tokens.ts");
      const verified = await (await import("./email-code.server.ts")).emailVerified(payer);
      if (verified) await tokens.grantWelcome(payer);
      if (!canSpend(await tokens.balanceOf(payer))) return json({ error: outOfTokens(tokenName(), verified), tokens_needed: true, verified }, 402);
    }
    /** Run the change, and take what its AI calls cost (times the markup) off the balance when something came of it. */
    const runMetered = async () => {
      const { metered } = await import("@/lib/cost-meter.server");
      const { result, millis } = await metered(() => applyChange(customer.id, rec.id, wish, site.id));
      if (payer && millis > 0 && (result.ok || result.question)) await (await import("./tokens.server.ts")).chargeUse(payer, millis, wish.slice(0, 120), rec.id).catch(() => 0);
      return result;
    };
    const rec = await saveRequest(customer.id, wish, site.id);
    for (const f of extraFiles) await saveRequestImage(rec.id, f.name, f.type, f.bytes);
    await writeAudit(customer.id, "customer", "request", rec.id, "", site.id);
    // r74: with the builder the work takes a minute or two, so the answer comes back at once and the page watches
    // the request: each step is written to it as it happens. (On a host that stops work when the answer is sent,
    // or without Claude, the work is done before answering, as before.)
    const background = !process.env.VERCEL && !process.env.GROK_PROJECT_ID && (await (await import("./claude-edit.server.ts")).builderAvailable());
    if (background) {
      // (The storefront this request came through stays attached to the work: Node carries it along.)
      void (async () => {
        try {
          const done = await runMetered();
          if (!done.ok && done.question) await updateRequest(rec.id, { status: "question", summary: done.question.ask, options: done.question.options });
          else if (!done.ok) await updateRequest(rec.id, { status: "failed", summary: done.error });
        } catch (error) {
          console.error(`[builder] request ${rec.id} broke: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
          await updateRequest(rec.id, { status: "failed", summary: "Something went wrong on our side. Nothing on your site was changed. Please try again." }).catch(() => undefined);
        }
      })();
      return json({ ok: true, working: true, request: { ...rec, summary: "Starting" } });
    }
    const result = await runMetered();
    if (!result.ok && result.question) {
      await updateRequest(rec.id, { status: "question", summary: result.question.ask, options: result.question.options });
      return json({ ok: true, request: { ...rec, status: "question", summary: result.question.ask, options: result.question.options } });
    }
    if (!result.ok) {
      await updateRequest(rec.id, { status: "failed", summary: result.error });
      return json({ error: result.error, request: { ...rec, status: "failed", summary: result.error } }, 400);
    }
    const updated = await getRequest(rec.id);
    if (updated && updated.customer_id !== customer.id) return json({ error: "Not found." }, 404);
    return json({ ok: true, request: updated, summary: result.summary, previewId: result.previewId, previewPath: result.previewPath, changed: result.changed });
  }

  const one = /^(request|rollback|preview)\/([a-z0-9]{8,32})(?:\/(approve|discard|remove))?$/.exec(route);
  if (one) {
    const kind = one[1]!;
    const id = one[2]!;
    const action = one[3];
    if (kind === "request") {
      const rec = await getRequest(id);
      if (!rec || rec.customer_id !== customer.id) return json({ error: "No such request." }, 404);
      if (action === "approve" && method === "POST") {
        if (!rec.preview_version_id) return json({ error: "This request has no preview to publish yet." }, 400);
        const site = rec.site_id ? await assertSiteOwner(rec.site_id, customer.id) : await primarySite(customer.id);
        if (!site) return json({ error: "That site is not on this account." }, 404);
        if (site.preview_only) return json({ error: "This site is preview only until hosting details are added." }, 400);
        const result = await publishVersion({ customerId: customer.id, versionId: rec.preview_version_id, requestId: rec.id, siteId: site.id });
        if (!result.ok) return json({ error: result.error }, 400);
        await writeAudit(customer.id, "customer", "publish.approve", rec.id, "", site.id);
        // r77: changes made before this one and still waiting were part of what was just published.
        for (const other of await listRequests(customer.id, site.id)) {
          if (other.id !== rec.id && other.status === "preview") await updateRequest(other.id, { status: "published", published_version_id: rec.preview_version_id }).catch(() => undefined);
        }
        return json({ ok: true, uploaded: result.uploaded.length, liveOk: result.liveOk, backupN: result.backupN });
      }
      if (action === "discard" && method === "POST") {
        await updateRequest(rec.id, { status: "discarded" });
        await writeAudit(customer.id, "customer", "request.discard", rec.id);
        return json({ ok: true });
      }
      // r80 "Delete this change" on something that never reached the site: off the list. (It still counts as used.)
      if (action === "remove" && method === "POST") {
        if (rec.status !== "failed" && rec.status !== "discarded" && rec.status !== "question") return json({ error: "That change is part of your site. Ask for it to be taken out instead." }, 400);
        await updateRequest(rec.id, { status: "removed" });
        await writeAudit(customer.id, "customer", "request.remove", rec.id);
        return json({ ok: true });
      }
      if (!action && method === "GET") return json({ request: rec });
    }
    if (kind === "rollback" && method === "POST") {
      const { getVersion } = await import("./db.server.ts");
      const ver = await getVersion(id);
      if (!ver || ver.customer_id !== customer.id) return json({ error: "No such version." }, 404);
      const site = ver.site_id ? await assertSiteOwner(ver.site_id, customer.id) : await primarySite(customer.id);
      if (!site) return json({ error: "That site is not on this account." }, 404);
      if (site.preview_only) return json({ error: "This site is preview only until hosting details are added." }, 400);
      const result = await rollbackTo({ customerId: customer.id, versionId: id, siteId: site.id });
      if (!result.ok) return json({ error: result.error }, 400);
      await writeAudit(customer.id, "customer", "rollback", id, "", site.id);
      return json({ ok: true, uploaded: result.uploaded.length, backupN: result.backupN });
    }
  }

  return json({ error: "Not found." }, 404);
}

/** Authenticated file preview: /portal/preview/:versionId/... */
export async function handlePortalPreview(request: Request, versionId: string, rel: string): Promise<Response> {
  const session = sessionFromRequest(request);
  if (!session.ok) return new Response("Sign in required.", { status: 401, headers: { "x-robots-tag": "noindex" } });
  const store = portalStoreProblem();
  if (store) return new Response(store, { status: 503 });
  const { getVersion } = await import("./db.server.ts");
  const ver = await getVersion(versionId);
  const actor = await resolveActor(session);
  if (!ver || !actor || actor.disabled || actor.customerId !== ver.customer_id) return new Response("Not found.", { status: 404, headers: { "x-robots-tag": "noindex" } });
  const path = (rel || "index.html").replace(/^\/+/, "");
  if (path.includes("..")) return new Response("Not found.", { status: 404 });
  const file = await loadFile(versionId, path) || (!path.endsWith(".html") ? await loadFile(versionId, `${path.replace(/\/$/, "")}/index.html`) : undefined);
  if (!file) {
    // r84: a working copy keeps its pictures and other files on disk only (the builder is given pages and style
    // sheets). The preview reads those from the site's own folder on this server.
    const { getSite } = await import("./db.server.ts");
    const { OWN_HOST } = await import("@/lib/hosting/hosted");
    const site = ver.site_id ? await getSite(ver.site_id) : undefined;
    const disk = site?.host === OWN_HOST ? await (await import("@/lib/hosting/hosted.server")).diskFsFor(site.live_domain) : undefined;
    const bytes = disk ? await disk.fs.get(`${disk.root}/${path}`).catch(() => undefined) : undefined;
    if (!bytes) return new Response("Not found.", { status: 404, headers: { "x-robots-tag": "noindex" } });
    return new Response(new Uint8Array(bytes), { headers: { "content-type": (await import("./publish.server.ts")).typeOf(path), "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "x-frame-options": "SAMEORIGIN" } });
  }
  const type = file.type || (path.endsWith(".css") ? "text/css" : path.endsWith(".html") ? "text/html; charset=utf-8" : "application/octet-stream");
  return new Response(new Uint8Array(file.bytes), { headers: { "content-type": type, "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "x-frame-options": "SAMEORIGIN" } });
}

void PORTAL_PATH;
