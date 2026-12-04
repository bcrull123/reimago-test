import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { blockedForStorefront, cleanStorefrontBase } from "./storefront.server.ts";
import { usageSummary } from "./sites.ts";
import { usageKinds } from "./relayed-names.ts";
import { costMillis, priceFor } from "../usage-meter.server.ts";
import { engineOrigin, outgoingHeaders, publicOrigin } from "../../../storefront/src/lib/forward.ts";

describe("thin storefront: what the engine refuses and trusts", () => {
  it("never serves the control panel, setup or APIs through a storefront, and does serve the portal", () => {
    for (const path of ["/setup", "/api/site/v1/brand", "/Secret-Panel", "/secret-panel/api/leads"]) assert.equal(blockedForStorefront(path, "secret-panel"), true, path);
    for (const path of ["/", "/contact", "/terms", "/made/abc", "/_engine/fn/xyz", "/assets/app.js", "/portal", "/portal/api/me", "/portal/preview/x"]) assert.equal(blockedForStorefront(path, "secret-panel"), false, path);
    assert.equal(blockedForStorefront("/anything", ""), false);
  });
  it("only accepts a reseller's real https address for links", () => {
    assert.equal(cleanStorefrontBase("https://reimago.ai"), "https://reimago.ai");
    assert.equal(cleanStorefrontBase("https://reimago.ai/some/path?x=1"), "https://reimago.ai");
    assert.equal(cleanStorefrontBase("http://reimago.ai"), "");
    assert.equal(cleanStorefrontBase("https://thing.vercel.app"), "");
    assert.equal(cleanStorefrontBase("javascript:alert(1)"), "");
    assert.equal(cleanStorefrontBase(null), "");
  });
});

describe("thin storefront: what it sends", () => {
  const request = new Request("http://internal/contact?x=1", { headers: { "x-forwarded-host": "reimago.ai", "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.9, 10.0.0.1", "user-agent": "UA", "x-wl-site-key": "visitor-sent", "x-wl-visitor-ip": "1.2.3.4", cookie: "a=b" } });
  it("speaks for the site itself and ignores anything a visitor sends in its place", () => {
    const h = outgoingHeaders(request, "wl_real_key");
    assert.equal(h.get("x-wl-site-key"), "wl_real_key");
    assert.equal(h.get("x-wl-visitor-ip"), "203.0.113.9");
    assert.equal(h.get("x-wl-public-base"), "https://reimago.ai");
    assert.equal(h.get("cookie"), "a=b");
    assert.equal(h.get("host"), null);
  });
  it("knows its own public address and the engine's", () => {
    assert.equal(publicOrigin(request), "https://reimago.ai");
    assert.equal(engineOrigin(""), "https://engine.onesite.com");
    assert.equal(engineOrigin("http://evil.example"), "https://engine.onesite.com");
    assert.equal(engineOrigin("https://engine2.example.com/x"), "https://engine2.example.com");
  });
});

describe("usage: counting what a site costs", () => {
  it("prices a call from list prices and leaves unknown models unpriced", () => {
    assert.deepEqual(priceFor("claude-sonnet-5-5", undefined), [2, 10]);
    assert.deepEqual(priceFor("grok-4.5", undefined), [2, 6]);
    assert.equal(priceFor("some-new-model", undefined), undefined);
    assert.deepEqual(priceFor("some-new-model", '{"some-new-model":[1,3]}'), [1, 3]);
    assert.deepEqual(priceFor("grok-4.5", "not json"), [2, 6]);
    // 100k in + 20k out on Sonnet: $0.20 + $0.20 = $0.40 = 400 thousandths.
    assert.equal(costMillis("claude-sonnet-5-5", 100_000, 20_000), 400);
    assert.equal(costMillis("mystery", 1, 1), undefined);
  });
  it("counts a chosen site and sums the month up in plain words", () => {
    assert.deepEqual(usageKinds("previewFinish"), ["calls", "chosen"]);
    const line = usageSummary({ ai_calls: 12, ai_cost_millis: 1030, claude_cost_millis: 760, xai_cost_millis: 270, claude_tokens_in: 90_000, claude_tokens_out: 52_000, xai_tokens_in: 40_000, xai_tokens_out: 9000, chosen: 1, images: 2, site_reads: 1, photo_searches: 5 });
    assert.match(line, /\$1\.03 est\. AI text \(Grok \$0\.27, Claude \$0\.76\)/);
    assert.match(line, /130k in \/ 61k out tokens/);
    assert.match(line, /1 chosen · 2 AI images · 1 site read · 5 photo searches/);
    assert.equal(usageSummary({}), "");
  });
});
