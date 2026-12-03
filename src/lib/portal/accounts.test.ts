import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, verifyPassword } from "../admin-password.ts";
import { issueSession, registerAccount, passwordLogin, changePassword, _resetRateLimits } from "./auth.server.ts";
import { handlePortalApi, handlePortalPreview } from "./api.server.ts";
import { handleCustomersAdmin } from "./admin-api.server.ts";
import { createCustomer, getCustomer, getAccountByEmail, linkAccount, listAccounts, listSites, parseCustomerInput, portalSql, saveRequest, saveVersion } from "./db.server.ts";
import { fileSha256 } from "./crypto.ts";
import { PASSWORD_LOGIN_GENERIC, REGISTER_DUP, ACCOUNT_DISABLED, passwordProblem, passwordsMatch } from "./password.ts";

function req(path: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string>; csrf?: boolean } = {}) {
  const headers = new Headers({ host: "localhost:8093", origin: "http://localhost:8093", ...(init.headers ?? {}) });
  const method = init.method ?? "GET";
  const csrf = init.csrf !== false;
  if (method !== "GET" && csrf) headers.set("x-rmg-portal", "1");
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new Request(`http://localhost:8093/portal/api/${path}`, {
    method,
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

function adminReq(path: string, init: { method?: string; body?: unknown } = {}) {
  const headers = new Headers({ host: "localhost:8093", origin: "http://localhost:8093", "content-type": "application/json" });
  return new Request(`http://localhost:8093/admin/api/${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

function cookieFrom(res: Response): string {
  const lines = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  for (const line of lines) {
    const m = /rmg_portal=[^;]+/.exec(line);
    if (m) return m[0];
  }
  return "";
}

async function makeCustomer(email: string, name = "Cust") {
  await portalSql();
  const parsed = parseCustomerInput({ name, email, live_domain: `${name.replace(/\s+/g, "-").toLowerCase()}.example` });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error(parsed.error);
  return createCustomer(parsed.data, "");
}

const strong = "correct-horse-battery";
const strong2 = "correct-horse-staple1";

test("password hashing is salted scrypt and never equals the plaintext", async () => {
  const a = await hashPassword(strong);
  const b = await hashPassword(strong);
  assert.match(a, /^scrypt\$/);
  assert.notEqual(a, b);
  assert.equal(a.includes(strong), false);
  assert.equal(await verifyPassword(strong, a), true);
  assert.equal(await verifyPassword("wrong-password-xx", a), false);
});

test("password rules: min length, common passwords, and confirm match", () => {
  assert.match(passwordProblem("short") ?? "", /at least 10/i);
  assert.match(passwordProblem("password123") ?? "", /less common/i);
  assert.equal(passwordProblem(strong), null);
  assert.equal(passwordsMatch(strong, strong), true);
  assert.equal(passwordsMatch(strong, strong2), false);
});

test("register creates an account, signs in, and GET /me is an empty state with no sites", async () => {
  _resetRateLimits();
  await portalSql();
  const res = await handlePortalApi(
    req("register", { method: "POST", body: { name: "Ann", email: "ann-reg@example.com", password: strong, confirm: strong, marketing_consent: false } }),
    "register",
  );
  assert.equal(res.status, 200, await res.clone().text());
  const cookie = cookieFrom(res);
  assert.match(cookie, /rmg_portal=/);
  const body = (await res.json()) as { ok?: boolean };
  assert.equal(body.ok, true);
  const raw = JSON.stringify(body);
  assert.equal(raw.toLowerCase().includes(strong.toLowerCase()), false);
  assert.equal(raw.includes("scrypt$"), false);

  const me = await handlePortalApi(req("me", { cookie }), "me");
  assert.equal(me.status, 200, await me.clone().text());
  const home = (await me.json()) as { empty?: boolean; sites?: unknown[]; account?: { email: string }; must_change_password?: boolean };
  assert.equal(home.empty, true);
  assert.deepEqual(home.sites, []);
  assert.equal(home.account?.email, "ann-reg@example.com");
  assert.equal(home.must_change_password, false);
  assert.equal(JSON.stringify(home).includes("scrypt$"), false);
  assert.equal(JSON.stringify(home).toLowerCase().includes(strong.toLowerCase()), false);

  const listed = await listAccounts();
  const row = listed.find((a) => a.email === "ann-reg@example.com");
  assert.ok(row);
  assert.equal(row!.linked, false);
  assert.equal("password_hash" in row!, false);
});

test("registering an email that already has a customer with sites still grants no access until admin links", async () => {
  _resetRateLimits();
  await portalSql();
  const customer = await makeCustomer("has-sites@example.com", "Has Sites");
  const sites = await listSites(customer.id);
  assert.ok(sites.length >= 1);

  const reg = await handlePortalApi(
    req("register", { method: "POST", body: { email: "has-sites@example.com", password: strong, confirm: strong } }),
    "register",
  );
  assert.equal(reg.status, 200, await reg.clone().text());
  const cookie = cookieFrom(reg);
  const me = await handlePortalApi(req("me", { cookie }), "me");
  const home = (await me.json()) as { empty?: boolean; sites?: unknown[]; customer?: { id: string } };
  assert.equal(home.empty, true);
  assert.deepEqual(home.sites, []);
  assert.notEqual(home.customer?.id, customer.id);

  const rec = await saveRequest(customer.id, "change the headline", sites[0]!.id);
  const sneak = await handlePortalApi(req(`request/${rec.id}`, { cookie }), `request/${rec.id}`);
  assert.ok(sneak.status === 403 || sneak.status === 404, `expected 403/404, got ${sneak.status}`);

  const files = [{ path: "index.html", type: "text/html", bytes: Buffer.from("<h1>x</h1>"), sha256: fileSha256(Buffer.from("<h1>x</h1>")) }];
  const ver = await saveVersion(customer.id, "preview", "preview", files, undefined, sites[0]!.id);
  const preview = await handlePortalPreview(req(`preview/${ver.id}/index.html`, { cookie }), ver.id, "index.html");
  assert.equal(preview.status, 404);

  const account = await getAccountByEmail("has-sites@example.com");
  assert.ok(account);
  const link = await handleCustomersAdmin(adminReq(`account/${account!.id}/link`, { method: "POST", body: { customer_id: customer.id } }), `account/${account!.id}/link`, "POST");
  assert.equal(link.status, 200, await link.clone().text());

  const linkedMe = await handlePortalApi(req("me", { cookie }), "me");
  assert.equal(linkedMe.status, 200, await linkedMe.clone().text());
  const after = (await linkedMe.json()) as { empty?: boolean; sites?: { id: string }[]; customer?: { email: string } };
  assert.equal(after.empty, false);
  assert.ok((after.sites ?? []).some((s) => s.id === sites[0]!.id));
  assert.equal(after.customer?.email, "has-sites@example.com");

  const own = await handlePortalApi(req(`request/${rec.id}`, { cookie }), `request/${rec.id}`);
  assert.equal(own.status, 200, await own.clone().text());
});

test("duplicate register returns a clear message; wrong password is generic; CSRF is required", async () => {
  _resetRateLimits();
  await portalSql();
  const first = await registerAccount({
    name: "",
    email: "dup@example.com",
    password: strong,
    confirm: strong,
    marketingConsent: false,
    marketingConsentText: "",
    marketingConsentVersion: "",
    ip: "10.22.0.1",
    secure: false,
  });
  assert.equal(first.ok, true);

  const dup = await handlePortalApi(
    req("register", { method: "POST", body: { email: "dup@example.com", password: strong, confirm: strong } }),
    "register",
  );
  assert.equal(dup.status, 409);
  const dupBody = (await dup.json()) as { error?: string };
  assert.equal(dupBody.error, REGISTER_DUP);

  const wrong = await handlePortalApi(
    req("password-login", { method: "POST", body: { email: "dup@example.com", password: "definitely-wrong-xx" } }),
    "password-login",
  );
  assert.equal(wrong.status, 401);
  const wrongBody = (await wrong.json()) as { error?: string };
  assert.equal(wrongBody.error, PASSWORD_LOGIN_GENERIC);

  const missing = await handlePortalApi(
    req("password-login", { method: "POST", body: { email: "no-such-portal@example.com", password: strong } }),
    "password-login",
  );
  assert.equal(missing.status, 401);
  const missingBody = (await missing.json()) as { error?: string };
  assert.equal(missingBody.error, PASSWORD_LOGIN_GENERIC);

  const csrf = await handlePortalApi(
    req("register", { method: "POST", body: { email: "csrf@example.com", password: strong, confirm: strong }, csrf: false }),
    "register",
  );
  assert.equal(csrf.status, 400);
  const csrfBody = (await csrf.json()) as { error?: string };
  assert.equal(csrfBody.error, "Bad request.");
});

test("password login works; a linked account cannot see another customer's site", async () => {
  _resetRateLimits();
  await portalSql();
  const aCust = await makeCustomer("alice-sites@example.com", "Alice Co");
  const bCust = await makeCustomer("bob-sites@example.com", "Bob Co");
  const aSites = await listSites(aCust.id);
  const bSites = await listSites(bCust.id);
  const recB = await saveRequest(bCust.id, "bob change", bSites[0]!.id);

  const aReg = await handlePortalApi(req("register", { method: "POST", body: { email: "alice-acc@example.com", password: strong, confirm: strong } }), "register");
  const bReg = await handlePortalApi(req("register", { method: "POST", body: { email: "bob-acc@example.com", password: strong, confirm: strong } }), "register");
  assert.equal(aReg.status, 200);
  assert.equal(bReg.status, 200);
  const aAcc = await getAccountByEmail("alice-acc@example.com");
  const bAcc = await getAccountByEmail("bob-acc@example.com");
  assert.ok(await linkAccount(aAcc!.id, aCust.id));
  assert.ok(await linkAccount(bAcc!.id, bCust.id));

  const login = await handlePortalApi(req("password-login", { method: "POST", body: { email: "alice-acc@example.com", password: strong } }), "password-login");
  assert.equal(login.status, 200, await login.clone().text());
  const cookie = cookieFrom(login);
  const me = await handlePortalApi(req("me", { cookie }), "me");
  const home = (await me.json()) as { customer?: { email: string }; sites?: { id: string }[] };
  assert.equal(home.customer?.email, "alice-sites@example.com");
  assert.ok((home.sites ?? []).some((s) => s.id === aSites[0]!.id));

  const sneak = await handlePortalApi(req(`me?site=${bSites[0]!.id}`, { cookie }), "me");
  assert.equal(sneak.status, 404);
  const sneakReq = await handlePortalApi(req(`request/${recB.id}`, { cookie }), `request/${recB.id}`);
  assert.equal(sneakReq.status, 404);
});

test("admin reset forces a password change; disable blocks login; delete removes the account only", async () => {
  _resetRateLimits();
  await portalSql();
  const customer = await makeCustomer("reset-cust@example.com", "Reset Cust");
  const reg = await handlePortalApi(req("register", { method: "POST", body: { email: "reset-acc@example.com", password: strong, confirm: strong } }), "register");
  assert.equal(reg.status, 200);
  const account = await getAccountByEmail("reset-acc@example.com");
  assert.ok(account);
  await linkAccount(account!.id, customer.id);

  const reset = await handleCustomersAdmin(adminReq(`account/${account!.id}/reset`, { method: "POST", body: {} }), `account/${account!.id}/reset`, "POST");
  assert.equal(reset.status, 200, await reset.clone().text());
  const resetBody = (await reset.json()) as { temporary_password?: string };
  const temp = resetBody.temporary_password ?? "";
  assert.ok(temp.length >= 10);
  assert.equal(JSON.stringify(resetBody).includes("scrypt$"), false);

  const old = await passwordLogin({ email: "reset-acc@example.com", password: strong, ip: "10.22.0.8", secure: false });
  assert.equal(old.ok, false);

  const next = await handlePortalApi(req("password-login", { method: "POST", body: { email: "reset-acc@example.com", password: temp } }), "password-login");
  assert.equal(next.status, 200, await next.clone().text());
  const cookie = cookieFrom(next);
  const me = await handlePortalApi(req("me", { cookie }), "me");
  const home = (await me.json()) as { must_change_password?: boolean };
  assert.equal(home.must_change_password, true);

  const blocked = await handlePortalApi(req("request", { method: "POST", body: { text: "please change the hero" }, cookie }), "request");
  assert.equal(blocked.status, 403);
  const blockedBody = (await blocked.json()) as { must_change_password?: boolean; error?: string };
  assert.equal(blockedBody.must_change_password, true);

  const changed = await handlePortalApi(req("password", { method: "POST", body: { current: temp, next: strong2, confirm: strong2 }, cookie }), "password");
  assert.equal(changed.status, 200, await changed.clone().text());

  const after = await handlePortalApi(req("me", { cookie }), "me");
  const afterBody = (await after.json()) as { must_change_password?: boolean; empty?: boolean };
  assert.equal(afterBody.must_change_password, false);
  assert.equal(afterBody.empty, false);

  const disable = await handleCustomersAdmin(adminReq(`account/${account!.id}/disable`, { method: "POST", body: {} }), `account/${account!.id}/disable`, "POST");
  assert.equal(disable.status, 200, await disable.clone().text());
  _resetRateLimits();
  const disabled = await handlePortalApi(req("password-login", { method: "POST", body: { email: "reset-acc@example.com", password: strong2 } }), "password-login");
  assert.equal(disabled.status, 403);
  const disabledBody = (await disabled.json()) as { error?: string };
  assert.equal(disabledBody.error, ACCOUNT_DISABLED);

  const enable = await handleCustomersAdmin(adminReq(`account/${account!.id}/enable`, { method: "POST", body: {} }), `account/${account!.id}/enable`, "POST");
  assert.equal(enable.status, 200);
  const del = await handleCustomersAdmin(adminReq(`account/${account!.id}/delete`, { method: "POST", body: {} }), `account/${account!.id}/delete`, "POST");
  assert.equal(del.status, 200, await del.clone().text());
  assert.equal(await getAccountByEmail("reset-acc@example.com"), undefined);
  const still = await getCustomer(customer.id);
  assert.ok(still);
  assert.equal((await listSites(customer.id)).length >= 1, true);
  _resetRateLimits();
  const gone = await handlePortalApi(req("password-login", { method: "POST", body: { email: "reset-acc@example.com", password: strong2 } }), "password-login");
  assert.equal(gone.status, 401);
  const goneBody = (await gone.json()) as { error?: string };
  assert.equal(goneBody.error, PASSWORD_LOGIN_GENERIC);
});

test("register and login are rate limited per email", async () => {
  _resetRateLimits();
  const email = "rate-limit@example.com";
  for (let i = 0; i < 5; i++) {
    const res = await registerAccount({
      name: "",
      email,
      password: "short",
      confirm: "short",
      marketingConsent: false,
      marketingConsentText: "",
      marketingConsentVersion: "",
      ip: "10.22.1.1",
      secure: false,
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 400);
  }
  const sixth = await registerAccount({
    name: "",
    email,
    password: "short",
    confirm: "short",
    marketingConsent: false,
    marketingConsentText: "",
    marketingConsentVersion: "",
    ip: "10.22.1.1",
    secure: false,
  });
  assert.equal(sixth.ok, false);
  if (!sixth.ok) assert.equal(sixth.status, 429);

  _resetRateLimits();
  for (let i = 0; i < 10; i++) {
    const res = await passwordLogin({ email: "rate-login@example.com", password: "no-such-pass1", ip: "10.22.1.2", secure: false });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.status, 401);
  }
  const eleventh = await passwordLogin({ email: "rate-login@example.com", password: "no-such-pass1", ip: "10.22.1.2", secure: false });
  assert.equal(eleventh.ok, false);
  if (!eleventh.ok) assert.equal(eleventh.status, 429);
});

test("a v1 typ-less session still signs in as a customer (break-glass code login)", async () => {
  _resetRateLimits();
  const customer = await makeCustomer("code-legacy@example.com", "Legacy");
  const token = issueSession(customer.id);
  const me = await handlePortalApi(req("me", { cookie: `rmg_portal=${token}` }), "me");
  assert.equal(me.status, 200, await me.clone().text());
  const home = (await me.json()) as { customer?: { email: string }; empty?: boolean };
  assert.equal(home.customer?.email, "code-legacy@example.com");
  assert.notEqual(home.empty, true);
});

void changePassword;
