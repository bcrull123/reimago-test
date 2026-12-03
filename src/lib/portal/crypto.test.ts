import assert from "node:assert/strict";
import { test } from "node:test";
import { credKeyFrom, decryptSecret, encryptSecret, equalSecret, hmacCheck, hmacSign, normalizeEmail, normalizePhone } from "./crypto.ts";

test("AES-GCM hosting-password encryption round-trips and rejects a wrong key or a tweak", () => {
  const key = credKeyFrom("test-site-cred-key-32ok!!")!;
  const other = credKeyFrom("a-different-site-cred-key!!")!;
  const token = encryptSecret("s3cret-pass", key);
  assert.match(token, /^v1\./);
  assert.equal(token.includes("s3cret-pass"), false);
  assert.equal(decryptSecret(token, key), "s3cret-pass");
  assert.equal(decryptSecret(token, other), undefined);
  assert.equal(decryptSecret(token.slice(0, -2) + "ab", key), undefined);
  assert.equal(decryptSecret("v1.AAAA", key), undefined);
  // two encryptions are not equal (random IV)
  assert.notEqual(encryptSecret("s3cret-pass", key), token);
});

test("credKeyFrom accepts hex, 32-byte base64, or a long secret", () => {
  const hex = "ab".repeat(32);
  assert.equal(credKeyFrom(hex)?.length, 32);
  const b64 = Buffer.alloc(32, 7).toString("base64");
  assert.equal(credKeyFrom(b64)?.equals(Buffer.alloc(32, 7)), true);
  assert.equal(credKeyFrom("short"), undefined);
  assert.equal(credKeyFrom(undefined), undefined);
});

test("HMAC check rejects a tampered signature", () => {
  const sig = hmacSign("secret", "payload");
  assert.equal(hmacCheck("secret", "payload", sig), true);
  assert.equal(hmacCheck("secret", "payload", sig.replace(/.$/, "x")), false);
  assert.equal(hmacCheck("other", "payload", sig), false);
});

test("equalSecret and normalizers", () => {
  assert.equal(equalSecret("abc", "abc"), true);
  assert.equal(equalSecret("abc", "abd"), false);
  assert.equal(normalizeEmail("  Bob@Example.COM "), "bob@example.com");
  assert.equal(normalizePhone("+1 (405) 555-0100"), "+14055550100");
  assert.equal(normalizePhone(""), "");
  assert.equal(normalizePhone("123"), "");
});
