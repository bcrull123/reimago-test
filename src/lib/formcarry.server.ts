/**
 * "Choose this look" lead delivery, server-side.
 *
 * Formcarry: the browser used to POST to https://formcarry.com/s/NipZS0fF4w4 itself. Ad blockers and
 * a 15-second-per-IP limit can fail that, and a Formcarry 200 only means "stored" — it does not
 * guarantee an email to bob@reimago.ai (notifications can be off, over-quota submissions are held
 * until next month, and spam-flagged ones are not emailed by default).
 *
 * This module posts to Formcarry from the app server (form id only, no secret), retries on 429 / 5xx /
 * network errors, and also sends an independent owner notification through FormSubmit to
 * bob@reimago.ai (override with LEAD_NOTIFY_EMAIL) so the inbox is not solely dependent on Formcarry.
 * Status codes and outcomes only are logged ([formcarry], [owner-notify]); never emails or field values.
 */
import { env } from "./env.server.ts";

/** Same public form id the generated preview contact forms use (src/lib/preview/render.ts). No secret. */
export const FORMCARRY_ENDPOINT = "https://formcarry.com/s/NipZS0fF4w4";

export type LeadFields = Record<string, string>;

export type PostResult = {
  ok: boolean;
  status: number;
  message: string;
  attempts: number;
  error?: string;
  /** FormSubmit's first post to a new origin asks the recipient to click Activate Form. */
  needsActivation?: boolean;
};

export const DEFAULT_LEAD_NOTIFY_EMAIL = "bob@reimago.ai";
export const FORMSUBMIT_AJAX = "https://formsubmit.co/ajax";

const RETRY_WAIT_MS = 16_000;

export type PostOptions = {
  endpoint?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
};

function sleepDefault(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Owner inbox for the backup notification. Must be one of our addresses, never a visitor field. */
export function leadNotifyEmail(): string {
  const raw = env("LEAD_NOTIFY_EMAIL")?.trim().toLowerCase() ?? "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) ? raw : DEFAULT_LEAD_NOTIFY_EMAIL;
}

export function formcarryEndpoint(): string {
  const raw = env("FORMCARRY_ENDPOINT")?.trim() ?? "";
  if (!raw) return FORMCARRY_ENDPOINT;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(parsed.hostname))) return FORMCARRY_ENDPOINT;
    return raw;
  } catch {
    return FORMCARRY_ENDPOINT;
  }
}

/**
 * Round 18: optional LEAD_NOTIFY_ENDPOINT replaces the FormSubmit URL (https, or http on localhost) so local tests
 * never email the real inbox. Unset in production: the default FormSubmit address is used, exactly as in r17a.
 */
export function leadNotifyEndpointOverride(): string {
  const raw = env("LEAD_NOTIFY_ENDPOINT")?.trim() ?? "";
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || (parsed.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(parsed.hostname))) return raw;
  } catch {
    /* ignored */
  }
  return "";
}

function formBody(fields: LeadFields): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== "") data.append(key, value);
  }
  // Always send the honeypot, empty unless the visitor form actually filled it.
  if (!("_gotcha" in fields)) data.append("_gotcha", "");
  return data;
}

type Parsed = { status: number; message: string; ok: boolean; needsActivation?: boolean };

function parseAnswer(httpStatus: number, json: unknown, kind: "formcarry" | "notify"): Parsed {
  const body = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const code = typeof body.code === "number" ? body.code : httpStatus;
  const message = typeof body.message === "string" && body.message.trim() ? body.message.trim() : typeof body.title === "string" ? body.title : "";
  if (kind === "formcarry") {
    return { status: code, message: message || (code === 200 ? "stored" : `status ${code}`), ok: code === 200 };
  }
  const success = body.success === true || body.success === "true" || code === 200;
  const text = message || (success ? "sent" : `status ${httpStatus}`);
  const needsActivation = /activat|confirm (this|your) form|check your email/i.test(`${text} ${body.title ?? ""}`);
  return { status: httpStatus || code, message: text, ok: success || needsActivation, needsActivation };
}

async function postOnce(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<{ http: number; json: unknown }> {
  const response = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  const json = await response.json().catch(() => null);
  return { http: response.status, json };
}

function shouldRetry(result: PostResult): boolean {
  if (result.ok) return false;
  if (result.status === 429 || result.status >= 500) return true;
  return result.error === "network error" || result.error === "timed out";
}

async function withRetries(
  label: string,
  run: () => Promise<PostResult>,
  options: { sleep: (ms: number) => Promise<void>; retries: number; retryWaitMs: number },
): Promise<PostResult> {
  let last: PostResult = { ok: false, status: 0, message: "no attempt", attempts: 0 };
  const max = Math.max(1, options.retries + 1);
  for (let attempt = 1; attempt <= max; attempt += 1) {
    try {
      last = { ...(await run()), attempts: attempt };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      const timedOut = name === "TimeoutError" || name === "AbortError";
      last = { ok: false, status: 0, message: timedOut ? "timed out" : "network error", attempts: attempt, error: timedOut ? "timed out" : "network error" };
    }
    if (last.ok) {
      console.info(`[${label}] sent ${last.status}${last.needsActivation ? " (activation email sent)" : ""}`);
      return last;
    }
    const retry = attempt < max && shouldRetry(last);
    console.warn(`[${label}] failed: ${last.status || last.error || "no answer"} (attempt ${attempt})${retry ? "; retrying" : ""}`);
    if (!retry) return last;
    if (last.status === 429) await options.sleep(options.retryWaitMs);
  }
  return last;
}

/** POST the lead fields to Formcarry. 200 means stored, not necessarily emailed. */
export async function postFormcarry(fields: LeadFields, options: PostOptions = {}): Promise<PostResult> {
  const endpoint = options.endpoint ?? formcarryEndpoint();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const sleep = options.sleep ?? sleepDefault;
  const retries = options.retries ?? 2;
  return withRetries(
    "formcarry",
    async () => {
      const { http, json } = await postOnce(
        endpoint,
        { method: "POST", headers: { Accept: "application/json" }, body: formBody(fields) },
        timeoutMs,
        fetchImpl,
      );
      const parsed = parseAnswer(http, json, "formcarry");
      return { ok: parsed.ok, status: parsed.status, message: parsed.message, attempts: 1 };
    },
    { sleep, retries, retryWaitMs: RETRY_WAIT_MS },
  );
}

/** Independent inbox copy via FormSubmit (no new keys). First use may require the recipient to activate. */
export async function postOwnerNotify(fields: LeadFields, options: PostOptions & { email?: string } = {}): Promise<PostResult> {
  const email = options.email ?? leadNotifyEmail();
  const endpoint = options.endpoint ?? (leadNotifyEndpointOverride() || `${FORMSUBMIT_AJAX}/${encodeURIComponent(email)}`);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const sleep = options.sleep ?? sleepDefault;
  const retries = options.retries ?? 1;
  const body = {
    ...fields,
    _subject: fields._subject || `Reimago lead: ${fields.website || fields.business_name || "new submission"}`,
    _template: "box",
    _captcha: "false",
    // FormSubmit should not auto-reply to the visitor; this is an owner copy.
    _autoresponse: "",
  };
  return withRetries(
    "owner-notify",
    async () => {
      const { http, json } = await postOnce(
        endpoint,
        { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(body) },
        timeoutMs,
        fetchImpl,
      );
      const parsed = parseAnswer(http, json, "notify");
      return { ok: parsed.ok, status: parsed.status, message: parsed.message, attempts: 1, needsActivation: parsed.needsActivation };
    },
    { sleep, retries, retryWaitMs: RETRY_WAIT_MS },
  );
}

export function deliveryStatus(result: PostResult): string {
  if (result.needsActivation) return `needs activation ${result.status || ""}`.trim();
  if (result.ok) return `sent ${result.status || 200}`;
  const reason = result.status || result.error || result.message || "no answer";
  return `failed ${reason}`.slice(0, 60);
}
