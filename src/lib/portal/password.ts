/**
 * Portal password rules (pure). Min 10 characters, max 200, plus a short
 * common-password check. No other composition rules. Never logs a password.
 */
import { MAX_PASSWORD, MIN_PASSWORD } from "@/lib/admin-constants";

export const PORTAL_MIN_PASSWORD = MIN_PASSWORD;
export const PORTAL_MAX_PASSWORD = MAX_PASSWORD;
export const PASSWORD_LOGIN_GENERIC = "Email or password is wrong.";
export const REGISTER_DUP = "That email already has an account, sign in instead.";
export const ACCOUNT_DISABLED = "This account is disabled.";
export const MUST_CHANGE = "Please choose a new password before continuing.";

/** Lowercased common passwords / short patterns. Keep this list modest. */
const COMMON = new Set([
  "password", "password1", "password12", "password123", "password1234",
  "1234567890", "12345678901", "0123456789", "1111111111", "0000000000",
  "qwertyuiop", "qwerty1234", "qwerty12345", "letmein123", "letmein1234",
  "welcome123", "welcome12", "adminadmin", "admin12345", "iloveyou12",
  "iloveyou123", "abc1234567", "passw0rd12", "passw0rd123", "changeme12",
  "changeme123", "monkey1234", "dragon1234", "master1234", "login12345",
  "princess12", "sunshine12", "football12", "baseball12", "superman12",
  "trustno12", "trustno123",
]);

export function passwordProblem(password: string): string | null {
  if (typeof password !== "string" || password.length < PORTAL_MIN_PASSWORD) {
    return `Use at least ${PORTAL_MIN_PASSWORD} characters.`;
  }
  if (password.length > PORTAL_MAX_PASSWORD) return "That password is too long.";
  if (COMMON.has(password.toLowerCase())) return "Choose a less common password.";
  return null;
}

export function passwordsMatch(password: string, confirm: string): boolean {
  return password === confirm;
}
