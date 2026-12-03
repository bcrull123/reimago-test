import assert from "node:assert/strict";
import { test } from "node:test";
import { CODE_MAX_ATTEMPTS, CODE_TTL_MS } from "./types.ts";
import { issueCode, LOGIN_GENERIC, redeemCode, VERIFY_GENERIC } from "./codes.ts";

const SECRET = "test-portal-session-secret-ok";

test("a fresh 6-digit code redeems once and then cannot be reused", () => {
  const now = 1_700_000_000_000;
  const { code, record } = issueCode(SECRET, "cust1", "email", now);
  assert.match(code, /^\d{6}$/);
  const first = redeemCode(SECRET, record, code, now + 1_000);
  assert.equal(first.ok, true);
  const again = redeemCode(SECRET, first.ok ? first.record : record, code, now + 2_000);
  assert.equal(again.ok, false);
  if (!again.ok) assert.equal(again.reason, "used");
});

test("an expired code does not redeem", () => {
  const now = 1_700_000_000_000;
  const { code, record } = issueCode(SECRET, "cust1", "email", now);
  const result = redeemCode(SECRET, record, code, now + CODE_TTL_MS + 1);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, "expired");
});

test("too many wrong attempts lock the code even if the right code is tried later", () => {
  const now = 1_700_000_000_000;
  const { code, record } = issueCode(SECRET, "cust1", "admin", now);
  let rec = record;
  for (let i = 0; i < CODE_MAX_ATTEMPTS; i++) {
    const r = redeemCode(SECRET, rec, "000000", now + i);
    assert.equal(r.ok, false);
    rec = r.record;
  }
  const last = redeemCode(SECRET, rec, code, now + 10);
  assert.equal(last.ok, false);
  if (!last.ok) assert.equal(last.reason, "locked");
});

test("a wrong code before the limit is a mismatch, not a used or expired reason", () => {
  const now = 1_700_000_000_000;
  const { record } = issueCode(SECRET, "cust1", "email", now);
  const r = redeemCode(SECRET, record, "111111", now);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "mismatch");
  assert.equal(r.record.attempts, 1);
});

test("generic messages do not mention whether the email exists", () => {
  assert.match(LOGIN_GENERIC, /If that email is on file/);
  assert.equal(LOGIN_GENERIC.toLowerCase().includes("no customer"), false);
  assert.equal(VERIFY_GENERIC.toLowerCase().includes("expired") || VERIFY_GENERIC.includes("not valid"), true);
});
