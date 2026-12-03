import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STEPUP_COOKIE,
  STEPUP_TTL_MS,
  _resetStepupLimits,
  clearedStepupCookie,
  issueStepupToken,
  stepupCookie,
  stepupRateKey,
  stepupRateLimited,
  verifyStepupToken,
} from "./stepup.ts";

test("step-up tokens are bound to an account, expire, and reject a bad signature", () => {
  const now = Date.now();
  const token = issueStepupToken("acct-1", now);
  assert.equal(verifyStepupToken(token, "acct-1", now + 1000), true);
  assert.equal(verifyStepupToken(token, "acct-2", now + 1000), false);
  assert.equal(verifyStepupToken(token, "acct-1", now + STEPUP_TTL_MS + 1000), false);
  const [payload, sig] = token.split(".");
  assert.equal(verifyStepupToken(`${payload}.${sig}x`, "acct-1", now), false);
  assert.equal(verifyStepupToken(undefined, "acct-1", now), false);
});

test("the step-up cookie is httpOnly, path-scoped to /portal, and not Secure on http", () => {
  const cookie = stepupCookie("tok", false);
  assert.match(cookie, new RegExp(`^${STEPUP_COOKIE}=tok; Path=/portal; Max-Age=600; HttpOnly; SameSite=Lax$`));
  assert.match(stepupCookie("tok", true), /Secure/);
  assert.match(clearedStepupCookie(false), new RegExp(`${STEPUP_COOKIE}=; Path=/portal; Max-Age=0; HttpOnly`));
});

test("failed-attempt rate limit trips after 5 tries in the window", () => {
  _resetStepupLimits();
  const key = stepupRateKey("acct-1", "127.0.0.1");
  for (let i = 0; i < 5; i++) assert.equal(stepupRateLimited(key), false, `attempt ${i + 1}`);
  assert.equal(stepupRateLimited(key), true);
  _resetStepupLimits();
  assert.equal(stepupRateLimited(key), false);
});
