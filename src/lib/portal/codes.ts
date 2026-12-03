/**
 * One-time login codes: 6 digits, 10-minute expiry, single use, attempt limits.
 * Pure helpers (no I/O) so tests can cover expiry/reuse/attempts without a DB.
 */
import { randomInt } from "node:crypto";
import { CODE_LENGTH, CODE_MAX_ATTEMPTS, CODE_TTL_MS, type PortalChannel } from "./types.ts";
import { equalSecret, hashCode } from "./crypto.ts";

export type IssuedCode = {
  customerId: string;
  channel: PortalChannel;
  hash: string;
  expiresAt: number;
  usedAt: number | null;
  attempts: number;
};

export function generateCode(): string {
  const max = 10 ** CODE_LENGTH;
  return String(randomInt(0, max)).padStart(CODE_LENGTH, "0");
}

export function issueCode(secret: string, customerId: string, channel: PortalChannel, now = Date.now()): { code: string; record: IssuedCode } {
  const code = generateCode();
  return {
    code,
    record: {
      customerId,
      channel,
      hash: hashCode(secret, customerId, code),
      expiresAt: now + CODE_TTL_MS,
      usedAt: null,
      attempts: 0,
    },
  };
}

export type RedeemResult =
  | { ok: true; record: IssuedCode }
  | { ok: false; reason: "expired" | "used" | "locked" | "mismatch"; record: IssuedCode };

/**
 * Try to redeem a code. On success the record is marked used. On mismatch the
 * attempt count goes up; at CODE_MAX_ATTEMPTS the code is locked.
 */
export function redeemCode(secret: string, record: IssuedCode, code: string, now = Date.now()): RedeemResult {
  if (record.usedAt) return { ok: false, reason: "used", record };
  if (now > record.expiresAt) return { ok: false, reason: "expired", record };
  if (record.attempts >= CODE_MAX_ATTEMPTS) return { ok: false, reason: "locked", record };
  const expected = hashCode(secret, record.customerId, code.trim());
  if (!equalSecret(expected, record.hash)) {
    const next = { ...record, attempts: record.attempts + 1 };
    return { ok: false, reason: next.attempts >= CODE_MAX_ATTEMPTS ? "locked" : "mismatch", record: next };
  }
  return { ok: true, record: { ...record, usedAt: now, attempts: record.attempts + 1 } };
}

/** Generic message — never reveals whether the email exists or why a code failed. */
export const LOGIN_GENERIC = "If that email is on file, we sent a sign-in code. It expires in 10 minutes.";
export const VERIFY_GENERIC = "That code is not valid. Request a new one if it has expired.";
export const RATE_GENERIC = "Too many tries. Wait a few minutes and try again.";
