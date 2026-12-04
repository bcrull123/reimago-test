import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyOpenprovider, openproviderCheckList, resetOpenproviderToken, splitForOpenprovider } from "./openprovider.server.ts";
import { registrarName } from "./index.server.ts";

const realFetch = globalThis.fetch;
const KEYS = ["REGISTRAR", "OPENPROVIDER_USERNAME", "OPENPROVIDER_PASSWORD", "OPENPROVIDER_API_URL"];
function clear() {
  for (const k of KEYS) delete process.env[k];
  resetOpenproviderToken();
  globalThis.fetch = realFetch;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("registrar slot", () => {
  afterEach(clear);
  it("stays on WebHero until the wholesale login is set, and an explicit choice wins", () => {
    clear();
    assert.equal(registrarName(), "webhero");
    process.env.OPENPROVIDER_USERNAME = "u";
    process.env.OPENPROVIDER_PASSWORD = "p";
    assert.equal(registrarName(), "openprovider");
    process.env.REGISTRAR = "webhero";
    assert.equal(registrarName(), "webhero");
    process.env.REGISTRAR = "nonsense";
    assert.equal(registrarName(), "openprovider");
  });
});

describe("Openprovider: reading its answers", () => {
  afterEach(clear);
  it("splits a domain at the first dot", () => {
    assert.deepEqual(splitForOpenprovider("Bright-Kettle.CO.UK"), { name: "bright-kettle", extension: "co.uk", domain: "bright-kettle.co.uk" });
    assert.equal(splitForOpenprovider("nodot"), undefined);
    assert.equal(splitForOpenprovider("-bad.com"), undefined);
    assert.equal(splitForOpenprovider("x."), undefined);
  });
  it("never calls a premium or unclear name available", () => {
    assert.equal(classifyOpenprovider({ status: "free" }), "available");
    assert.equal(classifyOpenprovider({ status: "free", is_premium: true }), "premium");
    assert.equal(classifyOpenprovider({ status: "active" }), "taken");
    assert.equal(classifyOpenprovider({ status: "something-new" }), "unknown");
    assert.equal(classifyOpenprovider(null), "unknown");
  });
  it("signs in once, reuses the token, and keeps the order asked", async () => {
    process.env.OPENPROVIDER_USERNAME = "user@example.com";
    process.env.OPENPROVIDER_PASSWORD = "pw";
    const calls: { url: string; auth: string | null; body: any }[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      const body = JSON.parse(init.body);
      calls.push({ url: String(url), auth: new Headers(init.headers).get("authorization"), body });
      if (String(url).endsWith("/auth/login")) return json({ code: 0, data: { token: "tok-1", reseller_id: 1 } });
      return json({ code: 0, data: { results: [{ domain: "taken.com", status: "active" }, { domain: "free.com", status: "free" }, { domain: "gold.com", status: "free", is_premium: true }] } });
    }) as typeof fetch;
    const first = await openproviderCheckList(["free.com", "taken.com", "gold.com", "missing.net", "not a domain"]);
    assert.deepEqual(first, [
      { domain: "free.com", state: "available" },
      { domain: "taken.com", state: "taken" },
      { domain: "gold.com", state: "premium" },
      { domain: "missing.net", state: "unknown" },
    ]);
    await openproviderCheckList(["free.com"]);
    assert.equal(calls.filter((c) => c.url.endsWith("/auth/login")).length, 1);
    const checks = calls.filter((c) => c.url.endsWith("/domains/check"));
    assert.equal(checks.length, 2);
    assert.equal(checks[0]!.auth, "Bearer tok-1");
    assert.deepEqual(checks[0]!.body.domains[0], { name: "free", extension: "com" });
    assert.ok(checks[0]!.url.startsWith("https://api.openprovider.eu/v1beta/"));
  });
  it("signs in again when the token ran out, and says so plainly when refused", async () => {
    process.env.OPENPROVIDER_USERNAME = "user@example.com";
    process.env.OPENPROVIDER_PASSWORD = "pw";
    let logins = 0;
    let checks = 0;
    globalThis.fetch = (async (url: any) => {
      if (String(url).endsWith("/auth/login")) return json({ code: 0, data: { token: `tok-${++logins}` } });
      return ++checks === 1 ? json({ code: 196, desc: "Authentication/Authorization Failed" }, 401) : json({ code: 0, data: { results: [{ domain: "a.com", status: "free" }] } });
    }) as typeof fetch;
    assert.deepEqual(await openproviderCheckList(["a.com"]), [{ domain: "a.com", state: "available" }]);
    assert.equal(logins, 2);
    resetOpenproviderToken();
    globalThis.fetch = (async () => json({ code: 196, desc: "bad login" }, 401)) as typeof fetch;
    await assert.rejects(openproviderCheckList(["a.com"]), /refused the sign-in/);
  });
  it("is plain about not being set up, and never falls back to a guess", async () => {
    clear();
    await assert.rejects(openproviderCheckList(["a.com"]), /not configured/);
  });
});
