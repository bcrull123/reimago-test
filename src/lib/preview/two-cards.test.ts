import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { keepApart, twoCardBrief, twoCards } from "./two-cards.ts";
import type { DesignDirection } from "./types.ts";

const look = (name: string, extra: Partial<DesignDirection> = {}): DesignDirection =>
  ({ id: "x", name, mood: "", archetype: "playful", palette: { primary: "#ff3399", accent: "#c9a227", background: "#fff0f6", surface: "#ffffff", text: "#2b0a1e", muted: "#6b4a5a" }, fonts: { heading: "Fredoka", body: "Nunito" }, heroStyle: "collage", hero: "photo", ...extra }) as DesignDirection;

describe("r54: two cards, both designed by Claude", () => {
  it("shows both of Claude's designs, in order, and nothing else", () => {
    const cards = twoCards([look("Your Site, Improved", { improved: true }), look("Dark Premium"), look("Sunlit Cut")], [look("Candy Stripe"), look("Quiet Blush", { heroStyle: "panorama" })])!;
    assert.deepEqual(cards.map((c) => [c.id, c.name, c.directedBy, c.writer]), [["look-1", "Candy Stripe", "Claude", "claude"], ["look-2", "Quiet Blush", "Claude", "claude"]]);
  });
  it("falls back to one of Claude's beside the refresh, or to the old looks", () => {
    const templates = [look("Your Site, Improved", { improved: true }), look("Dark Premium"), look("Sunlit Cut")];
    const one = twoCards(templates, [undefined, look("Quiet Blush")])!;
    assert.deepEqual(one.map((c) => [c.id, c.name, c.directedBy]), [["look-1", "Your Site, Improved", undefined], ["look-2", "Quiet Blush", "Claude"]]);
    assert.equal(twoCards(templates, [undefined, undefined]), undefined);
  });
  it("keeps card 2 apart from card 1: top section and name", () => {
    const second = keepApart(look("Candy Stripe"), look("candy stripe"));
    assert.notEqual(second.heroStyle, "collage");
    assert.equal(second.name, "candy stripe II");
    assert.equal(keepApart(look("A"), look("B", { heroStyle: "poster" })).heroStyle, "poster");
  });
  it("gives each designer a different assignment and shows card 2 what card 1 chose", () => {
    const fresh = { mode: "create" as const, sourceUrl: "" };
    const redo = { mode: "reimagine" as const, sourceUrl: "https://x.com" };
    assert.match(twoCardBrief(fresh, 1), /most expressive/);
    assert.match(twoCardBrief(fresh, 2), /polished version/);
    assert.match(twoCardBrief(redo, 1), /their brand at its best/);
    const told = twoCardBrief(redo, 2, look("Candy Stripe"));
    assert.match(told, /new direction/);
    assert.match(told, /“Candy Stripe”; colors #ff3399 and #c9a227 on #fff0f6; Fredoka headlines; a "collage" top section/);
    assert.match(told, /visibly different at a glance/);
  });
});
