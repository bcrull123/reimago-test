/**
 * Portal crypto: AES-256-GCM for hosting passwords at rest, HMAC for sessions,
 * SHA-256 for one-time codes. Never logs or returns a secret or password.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function equalSecret(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** 32-byte key from SITE_CRED_KEY (32-byte base64/hex, or any long secret hashed). */
export function credKeyFrom(secret: string | undefined): Buffer | undefined {
  if (!secret || secret.trim().length < 16) return undefined;
  const raw = secret.trim();
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
  try {
    const b = Buffer.from(raw, "base64");
    if (b.length === 32) return b;
  } catch {
    /* fall through */
  }
  return createHash("sha256").update(raw).digest();
}

/**
 * Encrypt a hosting password. Returns a compact token "v1." + base64url(iv + tag + cipher).
 * The plaintext is not retained.
 */
export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${Buffer.concat([iv, tag, enc]).toString("base64url")}`;
}

export function decryptSecret(token: string, key: Buffer): string | undefined {
  if (!token.startsWith("v1.")) return undefined;
  try {
    const raw = Buffer.from(token.slice(3), "base64url");
    if (raw.length < 12 + 16) return undefined;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const enc = raw.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
  } catch {
    return undefined;
  }
}

export function hmacSign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function hmacCheck(secret: string, payload: string, sig: string): boolean {
  const expected = hmacSign(secret, payload);
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function fileSha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function newId(bytes = 8): string {
  return randomBytes(bytes).toString("hex");
}

export function hashCode(secret: string, customerId: string, code: string): string {
  return sha256Hex(`portal-code:v1:${secret}:${customerId}:${code}`);
}

export function hashIp(ip: string): string {
  return sha256Hex(`portal-ip:${ip}`).slice(0, 16);
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Loose E.164: optional +, 8–15 digits. Empty stays empty. */
export function normalizePhone(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  const digits = t.replace(/[^\d+]/g, "");
  const core = digits.startsWith("+") ? `+${digits.slice(1).replace(/\D/g, "")}` : digits.replace(/\D/g, "");
  if (core.startsWith("+")) return /^\+[1-9]\d{7,14}$/.test(core) ? core : "";
  return /^\d{8,15}$/.test(core) ? core : "";
}

export const EMAIL_RE = /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/i;
