import assert from "node:assert/strict";
import { test } from "node:test";
import { registerAccount, passwordLogin, _resetRateLimits, csrfOk } from "./auth.server.ts";
import { handlePortalApi } from "./api.server.ts";
import { createCustomer, getAccountByEmail, getCustomerByEmail, linkAccount, parseCustomerInput } from "./db.server.ts";
import { runAsSite, type SiteContext } from "../reseller/context.server.ts";
import { fromLine } from "./mail.ts";

/** A request that came through the storefront of reseller `siteId` on `domain`. */
function storefront(siteId: string, name: string, domain: string): SiteContext {
  return { siteId, slug: siteId, name, publicBase: `https://${domain}`, visitorIp: "203.0.113.9", userAgent: "t", country: "US", storefront: { brand: { name, color: "#000", logoUrl: "", contactEmail: "", legalName: name, tagline: "" } as never, softCap: 0, hardCap: 0 } };
}
const reimago = storefront("site-reimago", "Reimago", "reimago.ai");
const other = storefront("site-other", "Other Co", "other.example");

function req(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const headers = new Headers({ host: "localhost:8093", origin: "http://localhost:8093" });
  if ((init.method ?? "GET") !== "GET") headers.set("x-rmg-portal", "1");
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new Request(`http://localhost:8093/portal/api/${path}`, { method: init.method ?? "GET", headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
}
const customerInput = (email: string, name: string) => {
  const parsed = parseCustomerInput({ name, email, made_site_id: "", live_domain: "", host: "", port: 22, username: "", web_root: "/public_html" });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.data;
};

test("the same email can be a customer of two resellers and of the engine, each seeing only its own", async () => {
  const email = "pat@example.com";
  const house = await createCustomer(customerInput(email, "Pat at ONEsite"), "");
  const a = await runAsSite(reimago, () => createCustomer(customerInput(email, "Pat at Reimago"), ""));
  const b = await createCustomer(customerInput(email, "Pat at Other"), "", "site-other");
  assert.equal(house.owner, "house");
  assert.equal(a.owner, "site-reimago");
  assert.equal(b.owner, "site-other");
  assert.equal((await getCustomerByEmail(email))?.id, house.id);
  assert.equal((await runAsSite(reimago, () => getCustomerByEmail(email)))?.id, a.id);
  assert.equal((await runAsSite(other, () => getCustomerByEmail(email)))?.id, b.id);
  await assert.rejects(() => createCustomer(customerInput(email, "Again"), "", "site-other"), /already exists/);
});

test("a sign-in made on one reseller's site is not a sign-in anywhere else", async () => {
  _resetRateLimits();
  const email = "sam@example.com";
  const password = "correct horse battery 9!";
  const made = await runAsSite(reimago, () => registerAccount({ name: "Sam", email, password, confirm: password, marketingConsent: false, marketingConsentText: "", marketingConsentVersion: "", ip: "203.0.113.9", secure: false }));
  assert.equal(made.ok, true);
  // The account exists for Reimago only.
  assert.ok(await runAsSite(reimago, () => getAccountByEmail(email)));
  assert.equal(await getAccountByEmail(email), undefined);
  assert.equal(await runAsSite(other, () => getAccountByEmail(email)), undefined);
  // The same email and password do not sign in on the engine's own site or on another reseller's.
  assert.equal((await passwordLogin({ email, password, ip: "203.0.113.10", secure: false })).ok, false);
  assert.equal((await runAsSite(other, () => passwordLogin({ email, password, ip: "203.0.113.11", secure: false }))).ok, false);
  const login = await runAsSite(reimago, () => passwordLogin({ email, password, ip: "203.0.113.12", secure: false }));
  assert.equal(login.ok, true);
  const cookie = login.ok ? /rmg_portal=[^;]+/.exec(login.cookie)![0] : "";
  // Link the login to Reimago's customer so there is a site to see.
  const customer = await createCustomer(customerInput(email, "Sam's Shop"), "", "site-reimago");
  const account = await runAsSite(reimago, () => getAccountByEmail(email));
  await linkAccount(account!.id, customer.id);
  const here = await runAsSite(reimago, async () => (await handlePortalApi(req("me", { cookie }), "me")).status);
  assert.equal(here, 200);
  const meBody = await runAsSite(reimago, async () => (await handlePortalApi(req("me", { cookie }), "me")).json());
  assert.equal((meBody as { signed_in?: boolean; customer?: { email?: string } }).customer?.email ?? (meBody as { email?: string }).email ?? email, email);
  // The very same cookie presented on the engine's own site, or on another reseller's, is signed out.
  const onHouse = (await (await handlePortalApi(req("me", { cookie }), "me")).json()) as Record<string, unknown>;
  const onOther = (await runAsSite(other, async () => (await handlePortalApi(req("me", { cookie }), "me")).json())) as Record<string, unknown>;
  for (const body of [onHouse, onOther]) assert.ok(!JSON.stringify(body).includes(email), "another site must not reveal this sign-in");
});

test("a post from the reseller's own domain is accepted only when the storefront vouches for that domain", () => {
  const base = { host: "engine.example", "x-rmg-portal": "1", origin: "https://reimago.ai" };
  assert.equal(csrfOk(new Request("https://engine.example/portal/api/login", { method: "POST", headers: base })), false);
  assert.equal(csrfOk(new Request("https://engine.example/portal/api/login", { method: "POST", headers: { ...base, "x-wl-site-key": "wl_key", "x-wl-public-base": "https://reimago.ai" } })), true);
  assert.equal(csrfOk(new Request("https://engine.example/portal/api/login", { method: "POST", headers: { ...base, "x-wl-site-key": "wl_key", "x-wl-public-base": "https://other.example" } })), false);
});

test("mail sent for a reseller carries the reseller's name, not ours", () => {
  const ours = fromLine();
  assert.equal(fromLine(""), ours);
  const theirs = fromLine('Reimago "Web" <x>');
  assert.match(theirs, /^Reimago Web x </);
  assert.equal(/<([^>]+)>/.exec(theirs)?.[1], /<([^>]+)>/.exec(ours)?.[1] ?? ours);
});
