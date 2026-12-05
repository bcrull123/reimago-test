import test from "node:test";
import assert from "node:assert/strict";
import { cleanCode, codeMail } from "./email-code.ts";

process.env.PORTAL_SESSION_SECRET ||= "test-secret-for-email-codes-0123456789";

test("r75: a code is six digits however it is typed, and the email says what it is for", () => {
  assert.equal(cleanCode("123456"), "123456");
  assert.equal(cleanCode(" 123 456 "), "123456");
  assert.equal(cleanCode("123-456"), "123456");
  assert.equal(cleanCode("12345"), "");
  assert.equal(cleanCode("1234567"), "");
  assert.equal(cleanCode("abcdef"), "");
  const mail = codeMail({ brandName: "bob.me", code: "042917", purpose: "verify" });
  assert.equal(mail.subject, "042 917 is your bob.me code");
  assert.match(mail.text, /confirm this is your email/);
  assert.match(codeMail({ brandName: "bob.me", code: "042917", purpose: "reset" }).text, /choose a new password/);
});

test("r75: a code works once, only for its login and purpose, and dies after wrong tries", async () => {
  const { portalSql, createAccount } = await import("./db.server.ts");
  await portalSql();
  const codes = await import("./email-code.server.ts");
  const a = await createAccount({ name: "Ann", email: `ann-${Date.now()}@example.com`, passwordHash: "x" });
  const b = await createAccount({ name: "Bo", email: `bo-${Date.now()}@example.com`, passwordHash: "x" });
  let got = "";
  const send = async (mail: { text: string }) => {
    got = /code is (\d{3}) (\d{3})/.exec(mail.text)!.slice(1).join("");
    return true;
  };
  assert.equal(await codes.emailVerified(a.id), false);
  assert.deepEqual(await codes.sendCode({ accountId: a.id, email: a.email, purpose: "verify", send }), { ok: true });
  assert.match(got, /^\d{6}$/);
  assert.equal((await codes.checkCode({ accountId: b.id, purpose: "verify", code: got })).ok, false, "not another login's code");
  assert.equal((await codes.checkCode({ accountId: a.id, purpose: "reset", code: got })).ok, false, "not for another purpose");
  const wrong = got === "000000" ? "000001" : "000000";
  assert.equal((await codes.checkCode({ accountId: a.id, purpose: "verify", code: wrong })).ok, false);
  assert.deepEqual(await codes.checkCode({ accountId: a.id, purpose: "verify", code: `${got.slice(0, 3)} ${got.slice(3)}` }), { ok: true });
  assert.equal((await codes.checkCode({ accountId: a.id, purpose: "verify", code: got })).ok, false, "used once");
  await codes.markVerified(a.id);
  assert.equal(await codes.emailVerified(a.id), true);
  assert.equal(await codes.emailVerified(b.id), false);

  await codes.sendCode({ accountId: b.id, email: b.email, purpose: "reset", send });
  const real = got;
  for (let i = 0; i < 5; i += 1) await codes.checkCode({ accountId: b.id, purpose: "reset", code: real === "111111" ? "222222" : "111111" });
  assert.equal((await codes.checkCode({ accountId: b.id, purpose: "reset", code: real })).ok, false, "dead after five wrong tries");
  // A newer code replaces an older one, and only a few are sent in a short time.
  await codes.sendCode({ accountId: a.id, email: a.email, purpose: "reset", send });
  const first = got;
  await codes.sendCode({ accountId: a.id, email: a.email, purpose: "reset", send });
  if (first !== got) assert.equal((await codes.checkCode({ accountId: a.id, purpose: "reset", code: first })).ok, false);
  await codes.sendCode({ accountId: a.id, email: a.email, purpose: "reset", send });
  await codes.sendCode({ accountId: a.id, email: a.email, purpose: "reset", send });
  assert.equal((await codes.sendCode({ accountId: a.id, email: a.email, purpose: "reset", send })).ok, false, "a fifth in 15 minutes is refused");
});
