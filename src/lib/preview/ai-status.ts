/**
 * Round 16c — visitor-facing AI homepage status.
 *
 * "Your Site, Improved" is composed from a faithful-refresh library by design,
 * even when AI is configured. That is not a failure: the look card must not
 * invent a "Section-library / AI is not configured" banner just because the
 * homepage did not come from the section model. Only a real AI attempt that
 * failed produces a note, and the note never mentions server keys or env names.
 */

/** Shown on a look card when the AI homepage actually failed (timeout, bad reply, etc.). */
export const FRIENDLY_AI_FAILURE =
  "We couldn't finish an AI version of this homepage this time, so this is a solid design-library version. You can retry, or choose this look as-is.";

/** Shown if "Retry with AI" cannot run (or still fails) — no key or env names. */
export const FRIENDLY_AI_RETRY =
  "We couldn't run AI right now. Try again in a moment, or choose the look as-is.";

export const FRIENDLY_AI_STILL_FAILED =
  "We still couldn't finish an AI version of this page. You can try again, or continue with the design-library version.";

const LEAKS_CONFIG =
  /XAI_API_KEY|REIMAGO_GROK_API_KEY|AI is not configured|PREVIEW_MOCK|(?:API |xAI )?key is (?:not set|missing)|not configured on this server/i;

/**
 * Map a buildLook AI error onto the visitor card.
 * No error (including the Improved look's intentional library homepage, or a
 * mock run) means no banner. Never fall back to "AI is not configured on this
 * server" just because `ai` is false.
 */
export function visitorAiError(opts: { mock?: boolean; error?: string }): string | undefined {
  if (opts.mock) return undefined;
  if (!(opts.error ?? "").trim()) return undefined;
  return FRIENDLY_AI_FAILURE;
}

/** Sanitize a retry/handler error so visitors never see key or env names. */
export function visitorRetryError(message: string | undefined): string {
  const t = (message ?? "").trim();
  if (!t) return FRIENDLY_AI_RETRY;
  if (/too many|not found|try again shortly/i.test(t) && !LEAKS_CONFIG.test(t)) return t;
  return FRIENDLY_AI_RETRY;
}

/** Short note after a retry that still could not write the page. */
export function visitorRetryNote(_pageLabel?: string, reason?: string): string {
  void _pageLabel;
  void reason;
  return FRIENDLY_AI_STILL_FAILED;
}

/** True when visitor-facing copy still leaks a server-config or key phrase. */
export function leaksAiConfig(text: string | undefined): boolean {
  return Boolean(text && LEAKS_CONFIG.test(text));
}
