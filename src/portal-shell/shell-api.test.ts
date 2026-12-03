import assert from "node:assert/strict";
import { test } from "node:test";
import { handlePortalApi } from "../lib/portal/api.server.ts";
import { createCustomer, linkAccount, parseCustomerInput, portalSql } from "../lib/portal/db.server.ts";
import { _resetRateLimits } from "../lib/portal/auth.server.ts";
import { createMemoryDnsProvider } from "./dns-memory.ts";
import { noneDnsProvider } from "./dns-none.ts";
import { setDnsProviderForTests } from "./dns-provider.ts";
import { STEPUP_COOKIE, _resetStepupLimits } from "./stepup.ts";

const strong = "correct-horse-battery";

function req(path: string, init: { method?: string; body?: unknown; cookie?: string; csrf?: boolean } = {}) {
  const headers = new Headers({ host: "localhost:8093", origin: "http://localhost:8093" });
  const method = init.method ?? "GET";
  if (method !== "GET" && init.csrf !== false) headers.set("x-rmg-portal", "1");
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new Request(`http://localhost:8093/portal/api/${path}`, {
    method,
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

function cookiesFrom(res: Response): string[] {
  return typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
}

function cookieNamed(res: Response, name: string): string {
  for (const line of cookiesFrom(res)) {
    const m = new RegExp(`${name}=[^;]+`).exec(line);
    if (m) return m[0];
  }
  return "";
}

async function signIn(email: string) {
  _resetRateLimits();
  _resetStepupLimits();
  await portalSql();
  const res = await handlePortalApi(
    req("register", {
      method: "POST",
      body: { name: "Pat", email, password: strong, confirm: strong, marketing_consent: false },
    }),
    "register",
  );
  assert.equal(res.status, 200, await res.clone().text());
  return cookieNamed(res, "rmg_portal");
}

async function linkDomain(email: string, domain: string) {
  const parsed = parseCustomerInput({ name: "Cafe 510", email, live_domain: domain });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error(parsed.error);
  const customer = await createCustomer(parsed.data, "");
  const { getAccountByEmail } = await import("../lib/portal/db.server.ts");
  const acc = await getAccountByEmail(email);
  assert.ok(acc);
  await linkAccount(acc!.id, customer.id);
  return customer;
}

test("account GET/POST: name and phone save; email change requires the current password", async () => {
  const email = `r25-acct-${Date.now()}@example.com`;
  const cookie = await signIn(email);
  const got = await handlePortalApi(req("account", { cookie }), "account");
  assert.equal(got.status, 200, await got.clone().text());
  const body = (await got.json()) as { account: { email: string; phone: string }; billing: { connected: boolean; label: string; note: string } };
  assert.equal(body.account.email, email);
  assert.equal(body.billing.connected, false);
  assert.match(body.billing.label, /not set up/i);
  assert.match(body.billing.note, /never pass through/i);
  const noPw = await handlePortalApi(req("account", { method: "POST", cookie, body: { email: "new-r25@example.com", name: "Pat" } }), "account");
  assert.equal(noPw.status, 400);
  const badPw = await handlePortalApi(req("account", { method: "POST", cookie, body: { email: "new-r25@example.com", name: "Pat", current_password: "wrong-password-xx" } }), "account");
  assert.equal(badPw.status, 400);
  const ok = await handlePortalApi(
    req("account", { method: "POST", cookie, body: { email, name: "Patricia", phone: "405-555-0100", current_password: strong } }),
    "account",
  );
  // email unchanged so password is not required; still ok if sent
  assert.equal(ok.status, 200, await ok.clone().text());
  const saved = (await ok.json()) as { account: { name: string; phone: string } };
  assert.equal(saved.account.name, "Patricia");
  assert.ok(saved.account.phone.includes("405"));
  const changed = await handlePortalApi(
    req("account", { method: "POST", cookie, body: { email: `r25-new-${Date.now()}@example.com`, current_password: strong } }),
    "account",
  );
  assert.equal(changed.status, 200, await changed.clone().text());
});

test("billing setup and cancel are not connected; consent is stored without card data", async () => {
  const email = `r25-bill-${Date.now()}@example.com`;
  const cookie = await signIn(email);
  const setup = await handlePortalApi(req("billing/setup", { method: "POST", cookie, body: {} }), "billing/setup");
  assert.equal(setup.status, 501);
  const cancel = await handlePortalApi(req("billing/cancel", { method: "POST", cookie, body: {} }), "billing/cancel");
  assert.equal(cancel.status, 501);
  const consent = await handlePortalApi(
    req("billing/consent", { method: "POST", cookie, body: { renewal_terms: "Monthly plan, cancel any time.", consented: true } }),
    "billing/consent",
  );
  assert.equal(consent.status, 200, await consent.clone().text());
  const again = await handlePortalApi(req("account", { cookie }), "account");
  const body = (await again.json()) as { billing: { consent: { consented: boolean; renewal_terms: string } } };
  assert.equal(body.billing.consent.consented, true);
  assert.match(body.billing.consent.renewal_terms, /Monthly plan/);
  assert.equal(JSON.stringify(body).includes("4242"), false);
});

test("Manage DNS requires a server-side step-up cookie, rate-limits failures, and only lists the user's domains", async () => {
  const email = `r25-dns-${Date.now()}@example.com`;
  const cookie = await signIn(email);
  await linkDomain(email, "cafe510.example");
  const dns = createMemoryDnsProvider([
    { id: "rec-a", zone: "cafe510.example", name: "@", type: "A", value: "203.0.113.10", ttl: 3600 },
    { id: "rec-mx", zone: "cafe510.example", name: "@", type: "MX", value: "10 mail.cafe510.example", ttl: 3600, priority: 10 },
  ]);
  setDnsProviderForTests(dns);
  try {
    const locked = await handlePortalApi(req("dns", { cookie }), "dns");
    assert.equal(locked.status, 200);
    const lockedBody = (await locked.json()) as { needs_stepup: boolean; zones: string[]; records?: unknown };
    assert.equal(lockedBody.needs_stepup, true);
    assert.deepEqual(lockedBody.zones, ["cafe510.example"]);
    assert.equal(lockedBody.records, undefined);

    const denied = await handlePortalApi(req("dns", { method: "POST", cookie, body: { op: "add", zone: "cafe510.example", name: "www", type: "A", value: "203.0.113.11" } }), "dns");
    assert.equal(denied.status, 403);

    for (let i = 0; i < 5; i++) {
      const fail = await handlePortalApi(req("stepup", { method: "POST", cookie, body: { password: "wrong-password-xx" } }), "stepup");
      assert.equal(fail.status, 400, `fail ${i}`);
    }
    const limited = await handlePortalApi(req("stepup", { method: "POST", cookie, body: { password: strong } }), "stepup");
    assert.equal(limited.status, 429);
    _resetStepupLimits();
    const ok = await handlePortalApi(req("stepup", { method: "POST", cookie, body: { password: strong } }), "stepup");
    assert.equal(ok.status, 200, await ok.clone().text());
    const stepLine = cookiesFrom(ok).find((l) => l.startsWith(`${STEPUP_COOKIE}=`)) ?? "";
    assert.match(stepLine, /HttpOnly/);
    assert.match(stepLine, /Path=\/portal/);
    assert.doesNotMatch(stepLine, /Secure/);
    const both = `${cookie}; ${cookieNamed(ok, STEPUP_COOKIE)}`;

    const open = await handlePortalApi(req("dns", { cookie: both }), "dns");
    const openBody = (await open.json()) as { needs_stepup: boolean; records: { type: string }[]; zone: string };
    assert.equal(openBody.needs_stepup, false);
    assert.equal(openBody.zone, "cafe510.example");
    assert.ok(openBody.records.some((r) => r.type === "A"));

    const foreign = await handlePortalApi(req("dns", { method: "POST", cookie: both, body: { op: "add", zone: "other.example", name: "@", type: "A", value: "203.0.113.9" } }), "dns");
    assert.equal(foreign.status, 403);

    const add = await handlePortalApi(req("dns", { method: "POST", cookie: both, body: { op: "add", zone: "cafe510.example", name: "www", type: "CNAME", value: "cafe510.example" } }), "dns");
    assert.equal(add.status, 200, await add.clone().text());

    const mxDel = await handlePortalApi(req("dns", { method: "POST", cookie: both, body: { op: "delete", zone: "cafe510.example", id: "rec-mx" } }), "dns");
    assert.equal(mxDel.status, 409);
    const mxBody = (await mxDel.json()) as { needs_confirm: boolean };
    assert.equal(mxBody.needs_confirm, true);
    const mxOk = await handlePortalApi(req("dns", { method: "POST", cookie: both, body: { op: "delete", zone: "cafe510.example", id: "rec-mx", confirm_sensitive: true } }), "dns");
    assert.equal(mxOk.status, 200, await mxOk.clone().text());

    const logout = await handlePortalApi(req("logout", { method: "POST", cookie: both, body: {} }), "logout");
    const cleared = cookiesFrom(logout).some((l) => l.startsWith(`${STEPUP_COOKIE}=`) && /Max-Age=0/.test(l));
    assert.equal(cleared, true);
  } finally {
    setDnsProviderForTests(noneDnsProvider);
    _resetStepupLimits();
  }
});

test("the memory DNS provider is off unless selected; default is not connected", async () => {
  setDnsProviderForTests(null);
  const { resolveDnsProvider } = await import("./dns-provider.ts");
  const prev = process.env.DNS_PROVIDER;
  delete process.env.DNS_PROVIDER;
  try {
    assert.equal(resolveDnsProvider().connected, false);
    assert.equal(resolveDnsProvider().id, "none");
  } finally {
    if (prev !== undefined) process.env.DNS_PROVIDER = prev;
  }
});
