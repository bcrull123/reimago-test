import { test } from "node:test";
import assert from "node:assert/strict";

/** r85 — the ledger: one free amount per login, charges at the markup, deposits, and the AI cost meter. */
test("r85: free once, charged at 3x, deposits add up", async () => {
  const db = await import("./db.server.ts");
  await db.portalSql();
  const tokens = await import("./tokens.server.ts");
  const acct = await db.createAccount({ name: "Ann", email: `tok-${Date.now()}@example.com`, passwordHash: "x", owner: "house" });
  assert.equal(await tokens.balanceOf(acct.id), 0);
  assert.equal(await tokens.grantWelcome(acct.id), true);
  assert.equal(await tokens.grantWelcome(acct.id), false, "only once");
  assert.equal(await tokens.balanceOf(acct.id), 10_000);
  assert.equal(await tokens.chargeUse(acct.id, 41, "Change the heading", "req00001"), 130);
  assert.equal(await tokens.chargeUse(acct.id, 0, "nothing used", "req00002"), 0);
  assert.equal(await tokens.balanceOf(acct.id), 9_870);
  await tokens.addDeposit(acct.id, 20, "Deposit (practice card)");
  assert.equal(await tokens.balanceOf(acct.id), 29_870);
  assert.deepEqual(await tokens.chargesFor(acct.id, ["req00001", "req00002", "nope"]), { req00001: 130 });
  const recent = await tokens.recentLedger(acct.id);
  assert.deepEqual(recent.map((r) => r.kind).sort(), ["deposit", "use", "welcome"]);
  assert.equal(await tokens.balanceOf("someone-else"), 0);
  assert.equal(await tokens.fullMark(acct.id), 29_870, "full is what the tank held after the last fill-up");
  // Auto fill-up: when a charge takes the balance under the line, practice money is added.
  process.env.PAYMENT_MODE = "test";
  assert.deepEqual(await tokens.setAutoFill(acct.id, { on: true, below: 29, add: 20 }), { on: true, below: 29, add: 20 });
  await tokens.chargeUse(acct.id, 300, "A big change", "req00003");
  assert.equal(await tokens.balanceOf(acct.id), 29_870 - 900 + 20_000);
  assert.equal((await tokens.recentLedger(acct.id))[0]!.note, "Auto fill-up (practice)");
  process.env.PAYMENT_MODE = "off";
  await tokens.setAutoFill(acct.id, { on: true, below: 100, add: 20 });
  await tokens.chargeUse(acct.id, 10, "small", "req00004");
  assert.equal(await tokens.balanceOf(acct.id), 29_870 - 900 + 20_000 - 30, "no auto fill-up when nothing real can be charged");
});

test("r85: AI calls made inside a piece of work are added up for it, and only for it", async () => {
  const { metered, addCost } = await import("@/lib/cost-meter.server");
  addCost(500); // outside any work: counted nowhere
  const [a, b] = await Promise.all([
    metered(async () => {
      addCost(12);
      await new Promise((r) => setTimeout(r, 5));
      addCost(30);
      return "a";
    }),
    metered(async () => {
      addCost(7);
      return "b";
    }),
  ]);
  assert.deepEqual([a.result, a.millis, a.calls], ["a", 42, 2]);
  assert.deepEqual([b.result, b.millis, b.calls], ["b", 7, 1]);
});

test("r89: a gas pass names its login, expires, and cannot be forged or altered", async () => {
  const tokens = await import("./tokens.server.ts");
  const now = 1796500000000;
  const pass = tokens.issueGasPass("acct_1234abcd", now)!;
  assert.deepEqual(Object.keys(tokens.checkGasPass(pass, now + 1000)!), ["accountId", "run"]);
  assert.equal(tokens.checkGasPass(pass, now + 1000)!.accountId, "acct_1234abcd");
  assert.match(tokens.checkGasPass(pass, now + 1000)!.run, /^design:[a-f0-9]{16}$/);
  assert.equal(tokens.checkGasPass(pass, now + 4 * 60 * 60_000), undefined, "expired");
  assert.equal(tokens.checkGasPass(pass.replace("acct_1234abcd", "acct_someoneel"), now + 1000), undefined, "another login's name");
  assert.equal(tokens.checkGasPass(`${pass.slice(0, -1)}${pass.endsWith("0") ? "1" : "0"}`, now + 1000), undefined, "altered signature");
  assert.equal(tokens.checkGasPass("nonsense", now), undefined);
});

test("r89: one design-builder run shows as one line of activity", async () => {
  const db = await import("./db.server.ts");
  const tokens = await import("./tokens.server.ts");
  const acct = await db.createAccount({ name: "Dee", email: `gas-${Date.now()}@example.com`, passwordHash: "x", owner: "house" });
  await tokens.grantWelcome(acct.id);
  for (const cost of [100, 40, 260]) await tokens.chargeUse(acct.id, cost, "New designs for rocketsalsa.com", "design:0a1b2c3d4e5f6071");
  await tokens.chargeUse(acct.id, 20, "Change the heading", "req00009");
  const recent = await tokens.recentLedger(acct.id);
  assert.equal(recent.length, 3);
  const run = recent.find((r) => r.note === "New designs for rocketsalsa.com")!;
  assert.equal(run.millis, -(300 + 120 + 780));
  assert.equal(await tokens.balanceOf(acct.id), 10_000 - 1200 - 60);
  // The estimate shown before a run is the average of real runs, to the next 50 cents.
  assert.equal(await tokens.designEstimate(), 1500);
});
