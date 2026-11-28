import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FRIENDLY_AI_FAILURE,
  FRIENDLY_AI_RETRY,
  FRIENDLY_AI_STILL_FAILED,
  leaksAiConfig,
  visitorAiError,
  visitorRetryError,
  visitorRetryNote,
} from "./ai-status.ts";

describe("visitor AI status (r16c)", () => {
  it("does not invent a 'not configured' banner when Improved used the library on purpose", () => {
    // This is the published-app path that r16b got wrong: AI is on, Improved
    // returns ai=false with no error, and the old card filled in
    // "AI is not configured on this server".
    assert.equal(visitorAiError({ mock: false, error: undefined }), undefined);
    assert.equal(visitorAiError({ mock: false, error: "" }), undefined);
  });

  it("hides the banner in mock mode even if a leftover error string is present", () => {
    assert.equal(visitorAiError({ mock: true, error: "AI is not configured on this server" }), undefined);
    assert.equal(visitorAiError({ mock: true }), undefined);
  });

  it("shows a friendly note (never key or env names) when AI genuinely failed", () => {
    const note = visitorAiError({ mock: false, error: "AI is not configured on this server" });
    assert.equal(note, FRIENDLY_AI_FAILURE);
    assert.equal(leaksAiConfig(note), false);
    assert.doesNotMatch(note ?? "", /Section-library|AI homepage failed|XAI_API_KEY|REIMAGO_GROK_API_KEY|on this server/i);

    const timeout = visitorAiError({
      mock: false,
      error: "grok-4: timed out after 45s; then grok-4-fast: only 1 of 4 sections were usable",
    });
    assert.equal(timeout, FRIENDLY_AI_FAILURE);
    assert.equal(leaksAiConfig(timeout), false);
  });

  it("keeps retry errors friendly and never mentions keys", () => {
    assert.equal(
      visitorRetryError("AI is not configured on this server (XAI_API_KEY or REIMAGO_GROK_API_KEY is missing)."),
      FRIENDLY_AI_RETRY,
    );
    assert.equal(visitorRetryError("AI is off (PREVIEW_MOCK=1)."), FRIENDLY_AI_RETRY);
    assert.equal(visitorRetryError("Too many retries from this network in the last hour. Try again shortly."), "Too many retries from this network in the last hour. Try again shortly.");
    assert.equal(visitorRetryError("That look was not found on this server. Run the site again."), "That look was not found on this server. Run the site again.");
    assert.equal(leaksAiConfig(visitorRetryError("XAI_API_KEY is not set")), false);
    assert.equal(visitorRetryNote("home", "AI is not configured on this server"), FRIENDLY_AI_STILL_FAILED);
    assert.equal(leaksAiConfig(FRIENDLY_AI_STILL_FAILED), false);
  });
});
