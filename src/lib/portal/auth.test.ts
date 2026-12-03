import assert from "node:assert/strict";
import { test } from "node:test";
import { issueSession, verifySession, csrfOk, requestLoginCode, verifyLoginCode, _resetRateLimits } from "./auth.server.ts";
import { encryptSecret, credKeyFrom, decryptSecret } from "./crypto.ts";
import { createCustomer, getCustomer, parseCustomerInput, portalSql, saveRequest, getRequest } from "./db.server.ts";
import { handlePortalApi, handlePortalPreview } from "./api.server.ts";
import { LOGIN_GENERIC, VERIFY_GENERIC } from "./codes.ts";
import { fileSha256 } from "./crypto.ts";
import { saveVersion } from "./db.server.ts";

async function makeCustomer(email: string, name = "Bob") {
  await portalSql();
  const parsed = parseCustomerInput({ name, email, live_domain: "example.com" });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error(parsed.error);
  const key = credKeyFrom(process.env.SITE_CRED_KEY)!;
  const cipher = encryptSecret("not-a-real-host-password", key);
  return createCustomer(parsed.data, cipher);
}

function req(path: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ host: "localhost:8093", origin: "http://localhost:8093", ...(init.headers ?? {}) });
  if (init.method && init.method !== "GET") headers.set("x-rmg-portal", "1");
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new Request(`http://localhost:8093/portal/api/${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

test("portal session tokens expire and reject tampering", () => {
  const now = 1_700_000_000_000;
  const token = issueSession("custA", now);
  assert.equal(verifySession(token, now + 1000).ok, true);
  assert.equal(verifySession(token, now + 8 * 86_400_000).ok, false);
  const parts = token.split(".");
  assert.equal(verifySession(`${parts[0]}.AAAA`, now + 1000).ok, false);
  assert.equal(verifySession(token.slice(0, -2) + "zz", now + 1000).ok, false);
  assert.equal(verifySession(undefined).ok, false);
});

test("CSRF requires the portal header and a same-origin check", () => {
  const ok = new Request("http://localhost/portal/api/x", { method: "POST", headers: { "x-rmg-portal": "1", origin: "http://localhost", host: "localhost" } });
  assert.equal(csrfOk(ok), true);
  const missing = new Request("http://localhost/portal/api/x", { method: "POST", headers: { origin: "http://localhost", host: "localhost" } });
  assert.equal(csrfOk(missing), false);
  const cross = new Request("http://localhost/portal/api/x", { method: "POST", headers: { "x-rmg-portal": "1", origin: "https://evil.example", host: "localhost" } });
  assert.equal(csrfOk(cross), false);
});

test("CSRF accepts a grok.me Origin when Host is rewritten behind a Vercel/Grok proxy", () => {
  const header = { "x-rmg-portal": "1", origin: "https://reimago-test.grok.me" };
  // Exact bug Bob hit: browser Origin is the public grok.me host; the function
  // sees a *.vercel.app Host (and sometimes a comma list or :443).
  const rewritten = new Request("https://app-xxx.vercel.app/portal/api/login", {
    method: "POST",
    headers: { ...header, host: "app-xxx.vercel.app", "x-forwarded-host": "app-xxx.vercel.app" },
  });
  assert.equal(csrfOk(rewritten), true, "Origin grok.me vs Host vercel.app");

  const listed = new Request("https://app-xxx.vercel.app/portal/api/login", {
    method: "POST",
    headers: { ...header, host: "app-xxx.vercel.app", "x-forwarded-host": "reimago-test.grok.me, app-xxx.vercel.app" },
  });
  assert.equal(csrfOk(listed), true, "comma-separated X-Forwarded-Host");

  const ported = new Request("https://reimago-test.grok.me/portal/api/login", {
    method: "POST",
    headers: { ...header, host: "reimago-test.grok.me:443", "x-forwarded-host": "reimago-test.grok.me:443" },
  });
  assert.equal(csrfOk(ported), true, "default port on forwarded host");

  const evil = new Request("https://app-xxx.vercel.app/portal/api/login", {
    method: "POST",
    headers: { "x-rmg-portal": "1", origin: "https://evil.example", host: "app-xxx.vercel.app", "x-forwarded-host": "app-xxx.vercel.app" },
  });
  assert.equal(csrfOk(evil), false, "cross-site Origin is still rejected");
});

test("login codes: unknown emails use the generic message; a real code works once, then fails; expired and wrong attempts fail generically", async () => {
  _resetRateLimits();
  await portalSql();
  const unknown = await requestLoginCode({ email: "nobody@example.com", ip: "10.0.0.1", origin: "http://localhost:8093" });
  assert.equal(unknown.ok, true);
  if (unknown.ok) assert.equal(unknown.message, LOGIN_GENERIC);
  assert.equal("adminCode" in unknown && unknown.adminCode, false);

  const customer = await makeCustomer("bob@example.com");
  const issued = await requestLoginCode({ email: customer.email, ip: "10.0.0.2", origin: "http://localhost:8093", admin: true });
  assert.equal(issued.ok, true);
  if (!issued.ok || !issued.adminCode) throw new Error("expected admin code");
  const code = issued.adminCode;

  const bad = await verifyLoginCode({ email: customer.email, code: "000000", ip: "10.0.0.2", secure: false });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.equal(bad.error, VERIFY_GENERIC);
    assert.equal(bad.status, 401);
  }

  const good = await verifyLoginCode({ email: customer.email, code, ip: "10.0.0.2", secure: false });
  assert.equal(good.ok, true);
  if (!good.ok) throw new Error(good.error);
  assert.match(good.cookie, /rmg_portal=/);
  assert.match(good.cookie, /HttpOnly/);
  assert.match(good.cookie, /SameSite=Lax/);
  assert.match(good.cookie, /Path=\/portal/);

  const reuse = await verifyLoginCode({ email: customer.email, code, ip: "10.0.0.2", secure: false });
  assert.equal(reuse.ok, false);
  if (!reuse.ok) assert.equal(reuse.error, VERIFY_GENERIC);
});

test("POST /portal/api/login with bob@crull.com behind a fake grok.me/Vercel proxy is not a 400, and an unknown email gets the generic message", async () => {
  _resetRateLimits();
  const { handlePortalApi } = await import("./api.server.ts");
  const { LOGIN_GENERIC } = await import("./codes.ts");
  const request = new Request("https://app-xxx.vercel.app/portal/api/login", {
    method: "POST",
    headers: {
      "x-rmg-portal": "1",
      origin: "https://reimago-test.grok.me",
      host: "app-xxx.vercel.app",
      "x-forwarded-host": "app-xxx.vercel.app",
      "content-type": "application/json",
    },
    body: JSON.stringify({ email: "bob@crull.com" }),
  });
  const res = await handlePortalApi(request, "login");
  assert.notEqual(res.status, 400, await res.clone().text());
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ok?: boolean; message?: string; error?: string };
  assert.equal(body.ok, true);
  assert.equal(body.message, LOGIN_GENERIC);
  assert.equal(JSON.stringify(body).toLowerCase().includes("no customer"), false);
});

test("a missing PORTAL_SESSION_SECRET on login is a clear 503, not a Bad request 400", async () => {
  _resetRateLimits();
  const prev = process.env.PORTAL_SESSION_SECRET;
  delete process.env.PORTAL_SESSION_SECRET;
  try {
    const { handlePortalApi } = await import("./api.server.ts");
    const request = new Request("https://reimago-test.grok.me/portal/api/login", {
      method: "POST",
      headers: {
        "x-rmg-portal": "1",
        origin: "https://reimago-test.grok.me",
        host: "reimago-test.grok.me",
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "bob@crull.com" }),
    });
    const res = await handlePortalApi(request, "login");
    assert.equal(res.status, 503);
    const body = (await res.json()) as { error?: string };
    assert.match(body.error ?? "", /PORTAL_SESSION_SECRET/);
    assert.equal((body.error ?? "").includes("Bad request"), false);
  } finally {
    if (prev !== undefined) process.env.PORTAL_SESSION_SECRET = prev;
  }
});

test("hosting password is stored encrypted and never returned on the public customer record", async () => {
  const customer = await makeCustomer("cipher@example.com");
  assert.equal(customer.has_password, true);
  assert.equal("password_cipher" in customer && Boolean((customer as { password_cipher?: string }).password_cipher), true);
  const row = await getCustomer(customer.id);
  assert.ok(row);
  const key = credKeyFrom(process.env.SITE_CRED_KEY)!;
  assert.equal(decryptSecret(row!.password_cipher, key), "not-a-real-host-password");
  assert.equal(JSON.stringify(customer).includes("not-a-real-host-password"), false);
  assert.equal(row!.password_cipher.includes("not-a-real-host-password"), false);
});

test("authorization: a signed-in customer cannot read or approve another customer's request or preview", async () => {
  _resetRateLimits();
  await portalSql();
  const a = await makeCustomer("a@example.com", "A");
  const b = await makeCustomer("b@example.com", "B");
  const files = [{ path: "index.html", type: "text/html", bytes: Buffer.from("<h1>B site</h1>"), sha256: fileSha256(Buffer.from("<h1>B site</h1>")) }];
  const ver = await saveVersion(b.id, "preview", "b preview", files);
  const rec = await saveRequest(b.id, "change the headline");
  const cookieA = `rmg_portal=${issueSession(a.id)}`;
  const me = await handlePortalApi(req("me", { cookie: cookieA }), "me");
  assert.equal(me.status, 200);
  const body = (await me.json()) as { customer: { email: string }; requests: unknown[] };
  assert.equal(body.customer.email, "a@example.com");
  assert.equal(Array.isArray(body.requests) && body.requests.length === 0, true);

  const sneak = await handlePortalApi(req(`request/${rec.id}`, { cookie: cookieA }), `request/${rec.id}`);
  assert.equal(sneak.status, 404);
  const approve = await handlePortalApi(req(`request/${rec.id}/approve`, { method: "POST", body: {}, cookie: cookieA }), `request/${rec.id}/approve`);
  assert.equal(approve.status, 404);

  const preview = await handlePortalPreview(req(`preview/${ver.id}/index.html`, { cookie: cookieA }), ver.id, "index.html");
  assert.equal(preview.status, 404);

  const anon = await handlePortalApi(req("me"), "me");
  assert.equal(anon.status, 401);

  const otherReq = await getRequest(rec.id);
  assert.equal(otherReq?.customer_id, b.id);
});
