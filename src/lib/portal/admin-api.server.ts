/**
 * Admin "Customers" API. Hosted under the secret admin path. Hosting passwords
 * are accepted only here, encrypted at rest, and never returned.
 */
import { env } from "@/lib/env.server";
import { requestOrigin } from "@/lib/admin-setup.server";
import { credKeyFrom, encryptSecret } from "./crypto.ts";
import { credKeyProblem, portalSessionProblem, providersStatus, requestLoginCode } from "./auth.server.ts";
import { portalStoreProblem } from "./db.server.ts";
import {
  assertSiteOwner, countRequestsSince, createCustomer, createSite, deleteAccount, getAccount, getCustomer, linkAccount, listAccounts, listAudit, listCustomers, listRequests, listSites, listVersions,
  parseCustomerInput, parseSiteInput, setAccountDisabled, setAccountMustChange, unlinkAccount, updateAccountPassword, updateCustomer, updateSite, writeAudit,
} from "./db.server.ts";
import { testCustomerConnection, importFromHost } from "./publish.server.ts";
import type { CustomerPublic, SitePublic } from "./types.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

/** "house" (the engine's own storefront) or the id of an existing reseller site; undefined for anything else. */
async function cleanOwner(raw: unknown): Promise<string | undefined> {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value || value === "house") return "house";
  try {
    const site = await (await import("../reseller/sites.server.ts")).getSite(value);
    return site ? site.id : undefined;
  } catch {
    return undefined;
  }
}

/** A reseller's public address (its first domain), or "" for the engine's own customers. */
async function ownerOrigin(owner: string | undefined): Promise<string> {
  if (!owner || owner === "house") return "";
  try {
    const site = await (await import("../reseller/sites.server.ts")).getSite(owner);
    const domain = site?.domains?.[0];
    return domain ? `https://${domain}` : "";
  } catch {
    return "";
  }
}

/** The choices for "belongs to" in the control panel: the engine's own site first, then each reseller. */
async function ownerChoices(): Promise<{ id: string; name: string }[]> {
  const own = { id: "house", name: (await import("../site-brand.ts")).houseBrandFromEnv(process.env).name || "This site" };
  try {
    const sites = await (await import("../reseller/sites.server.ts")).listSites();
    return [own, ...sites.filter((s) => s.status !== "revoked").map((s) => ({ id: s.id, name: s.name }))];
  } catch {
    return [own];
  }
}

function publicOnly(c: CustomerPublic & { password_cipher?: string }): CustomerPublic {
  const { password_cipher: _drop, ...rest } = c as CustomerPublic & { password_cipher?: string };
  return rest;
}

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

async function withUsage(c: CustomerPublic) {
  const now = new Date();
  const used_today = await countRequestsSince(c.id, chicagoStart(now, "day"));
  const used_month = await countRequestsSince(c.id, chicagoStart(now, "month"));
  return { ...publicOnly(c), used_today, used_month };
}

function encryptPassword(password: string | undefined): { ok: true; cipher: string | undefined } | { ok: false; error: string } {
  if (!password) return { ok: true, cipher: undefined };
  const problem = credKeyProblem();
  if (problem) return { ok: false, error: problem };
  const key = credKeyFrom(env("SITE_CRED_KEY"));
  if (!key) return { ok: false, error: credKeyProblem() ?? "SITE_CRED_KEY is missing." };
  return { ok: true, cipher: encryptSecret(password, key) };
}

export async function handleCustomersAdmin(request: Request, route: string, method: string): Promise<Response> {
  const store = portalStoreProblem();
  if (store && method !== "GET") return json({ error: store }, 503);
  if (store && route === "customers") {
    return json({
      customers: [],
      accounts: [],
      store_problem: store,
      session_problem: portalSessionProblem(),
      cred_problem: credKeyProblem(),
      providers: providersStatus(),
    });
  }

  if (route === "customers" && method === "GET") {
    const rows = await listCustomers();
    return json({
      customers: await Promise.all(rows.map(withUsage)),
      accounts: await listAccounts(),
      owners: await ownerChoices(),
      store_problem: store,
      session_problem: portalSessionProblem(),
      cred_problem: credKeyProblem(),
      providers: providersStatus(),
    });
  }

  if (route === "customers" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = parseCustomerInput(body);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const enc = encryptPassword(parsed.data.password);
    if (!enc.ok) return json({ error: enc.error }, 503);
    try {
      const owner = await cleanOwner(body.owner);
      if (!owner) return json({ error: "Choose which site this customer belongs to." }, 400);
      const customer = publicOnly(await createCustomer(parsed.data, enc.cipher ?? "", owner));
      await writeAudit(customer.id, "admin", "customer.create", customer.email);
      return json({ ok: true, customer: await withUsage(customer) });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : "Could not create the customer." }, 400);
    }
  }

  const accRoute = /^account\/([a-z0-9]{8,32})(?:\/(link|unlink|reset|disable|enable|delete))?$/.exec(route);
  if (route === "accounts" && method === "GET") {
    return json({ accounts: await listAccounts() });
  }
  if (accRoute) {
    const accountId = accRoute[1]!;
    const action = accRoute[2];
    const account = await getAccount(accountId);
    if (!account) return json({ error: "No such account." }, 404);
    const pub = (() => { const { password_hash: _d, ...rest } = account; return rest; })();
    if (!action && method === "GET") return json({ account: pub });
    if (action === "link" && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { customer_id?: unknown };
      const customerId = typeof body.customer_id === "string" ? body.customer_id : "";
      const target = customerId ? await getCustomer(customerId) : undefined;
      if (target && (target.owner ?? "house") !== (account.owner ?? "house")) {
        return json({ error: "That login and that customer belong to different sites, so they cannot be linked." }, 400);
      }
      try {
        const next = await linkAccount(accountId, customerId);
        if (!next) return json({ error: "No such account." }, 404);
        await writeAudit(customerId, "admin", "account.link", account.email, "", "");
        return json({ ok: true, account: next });
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : "Could not link the account." }, 400);
      }
    }
    if (action === "unlink" && method === "POST") {
      const next = await unlinkAccount(accountId);
      if (!next) return json({ error: "No such account." }, 404);
      await writeAudit(account.customer_id || "", "admin", "account.unlink", account.email);
      return json({ ok: true, account: next });
    }
    if (action === "reset" && method === "POST") {
      const { hashPassword } = await import("@/lib/admin-password");
      const { randomBytes } = await import("node:crypto");
      let temp = "";
      while (temp.length < 12) temp = randomBytes(12).toString("base64url").replace(/[^A-Za-z0-9]/g, "");
      temp = temp.slice(0, 16);
      await updateAccountPassword(accountId, await hashPassword(temp), false);
      await setAccountMustChange(accountId, true);
      await writeAudit(account.customer_id || "", "admin", "account.reset", account.email);
      return json({ ok: true, temporary_password: temp, message: "One-time temporary password issued. It will not be shown again. The account must change it at the next sign-in." });
    }
    if (action === "disable" && method === "POST") {
      const next = await setAccountDisabled(accountId, true);
      await writeAudit(account.customer_id || "", "admin", "account.disable", account.email);
      return json({ ok: true, account: next });
    }
    if (action === "enable" && method === "POST") {
      const next = await setAccountDisabled(accountId, false);
      await writeAudit(account.customer_id || "", "admin", "account.enable", account.email);
      return json({ ok: true, account: next });
    }
    if (action === "delete" && method === "POST") {
      await deleteAccount(accountId);
      await writeAudit(account.customer_id || "", "admin", "account.delete", account.email);
      return json({ ok: true });
    }
    return json({ error: "Not found." }, 404);
  }

  const siteRoute = /^customer\/([a-z0-9]{8,32})\/sites$/.exec(route);
  if (siteRoute && method === "GET") {
    const cid = siteRoute[1]!;
    const row = await getCustomer(cid);
    if (!row) return json({ error: "No such customer." }, 404);
    return json({ sites: await listSites(cid) });
  }
  if (siteRoute && method === "POST") {
    const cid = siteRoute[1]!;
    const row = await getCustomer(cid);
    if (!row) return json({ error: "No such customer." }, 404);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = parseSiteInput(body);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const enc = encryptPassword(parsed.data.password);
    if (!enc.ok) return json({ error: enc.error }, 503);
    try {
      const site = await createSite(cid, parsed.data, enc.cipher ?? "");
      await writeAudit(cid, "admin", "site.create", site.live_domain || site.made_site_id || site.id, "", site.id);
      return json({ ok: true, site });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : "Could not link the site." }, 400);
    }
  }

  const oneSite = /^customer\/([a-z0-9]{8,32})\/site\/([a-z0-9]{8,32})(?:\/(test|import))?$/.exec(route);
  if (oneSite) {
    const customerId = oneSite[1]!;
    const siteId = oneSite[2]!;
    const siteAction = oneSite[3];
    const site = await assertSiteOwner(siteId, customerId);
    if (!site) return json({ error: "No such site." }, 404);
    if (!siteAction && method === "GET") return json({ site });
    if (!siteAction && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const parsed = parseSiteInput(body);
      if (!parsed.ok) return json({ error: parsed.error }, 400);
      const enc = encryptPassword(parsed.data.password);
      if (!enc.ok) return json({ error: enc.error }, 503);
      const next = await updateSite(siteId, parsed.data, enc.cipher);
      if (!next) return json({ error: "No such site." }, 404);
      await writeAudit(customerId, "admin", "site.update", next.live_domain || next.id, "", siteId);
      return json({ ok: true, site: next });
    }
    if (siteAction === "test" && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { password?: string };
      const override = typeof body.password === "string" && body.password ? body.password : undefined;
      const result = await testCustomerConnection(customerId, override, siteId);
      return result.ok ? json({ ok: true, entries: result.entries }) : json({ error: result.error }, 400);
    }
    if (siteAction === "import" && method === "POST") {
      const result = await importFromHost(customerId, undefined, siteId);
      return result.ok ? json({ ok: true, versionId: result.versionId, files: result.files }) : json({ error: result.error }, 400);
    }
    return json({ error: "Not found." }, 404);
  }

  const one = /^customer\/([a-z0-9]{8,32})(?:\/(code|test|import|audit))?$/.exec(route);
  if (!one) return json({ error: "Not found." }, 404);
  const id = one[1]!;
  const action = one[2];

  if (!action && method === "GET") {
    const row = await getCustomer(id);
    if (!row) return json({ error: "No such customer." }, 404);
    const versions = await listVersions(id);
    const requests = await listRequests(id);
    const sites = await listSites(id);
    return json({ customer: { ...(await withUsage(row)), sites, site_count: sites.length }, versions, requests, sites });
  }

  if (!action && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = parseCustomerInput(body);
    if (!parsed.ok) return json({ error: parsed.error }, 400);
    const enc = encryptPassword(parsed.data.password);
    if (!enc.ok) return json({ error: enc.error }, 503);
    const customer = await updateCustomer(id, parsed.data, enc.cipher);
    if (!customer) return json({ error: "No such customer." }, 404);
    await writeAudit(id, "admin", "customer.update", customer.email);
    return json({ ok: true, customer: await withUsage(publicOnly(customer)) });
  }

  if (action === "code" && method === "POST") {
    const row = await getCustomer(id);
    if (!row) return json({ error: "No such customer." }, 404);
    // A reseller's customer signs in on the reseller's own domain, so the link points there.
    const origin = (await ownerOrigin(row.owner)) || requestOrigin(request);
    const result = await requestLoginCode({ email: row.email, ip: "admin", origin, admin: true, owner: row.owner });
    if (!result.ok) return json({ error: result.error }, result.status);
    return json({ ok: true, message: result.message, code: result.adminCode, link: result.adminLink, channel: result.channel });
  }

  if (action === "test" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { password?: string };
    const override = typeof body.password === "string" && body.password ? body.password : undefined;
    const result = await testCustomerConnection(id, override);
    return result.ok ? json({ ok: true, entries: result.entries }) : json({ error: result.error }, 400);
  }

  if (action === "import" && method === "POST") {
    const result = await importFromHost(id);
    return result.ok ? json({ ok: true, versionId: result.versionId, files: result.files }) : json({ error: result.error }, 400);
  }

  if (action === "audit" && method === "GET") {
    const events = await listAudit(id, 80);
    return json({ events });
  }

  return json({ error: "Not found." }, 404);
}
