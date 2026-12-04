# Claude's card, cost and speed

**Update 4 December 2026: items 1 to 5 below shipped in r39 (see LIVE_PREVIEW.md, Round 39). Still to do: measure
the new cost and time on the live site, and try `CLAUDE_PAGES_MODEL`.**

Saved 3 December 2026 at Bob's request, so this work can be resumed. State of the code: release **r36**
(`4e619cb`, branch `live-preview`, tag `r36-stable`). Bob was running r36 on engine.onesite.com when this was written.

## Where things stand

- **Three cards.** 1 "Your Site, Improved": assembled by rules from the customer's own site, no AI page writer.
  2 "Dark Premium": a fixed template (set colors, fonts, layout), pages written by Grok.
  3 Claude's card (needs `ANTHROPIC_API_KEY`): Claude picks the design, writes the homepage from scratch (HTML and
  CSS), and, only when the card is chosen, writes each page one level under the homepage in the same design.
  Nothing deeper is built.
- Bob's verdict on r35/r36: "very nice, I like it." Photos are fixed (r33): a mood such as "make it yummy" no
  longer triggers a web photo search, and free-license photos must pass the vision check.
- Code map: `LIVE_PREVIEW.md` rounds 30 to 36. Main files: `src/lib/ai-provider.server.ts` (Claude calls),
  `src/lib/preview/builder.server.ts` (`claudeDirection`, `assignWriters`, `gateWebPhotos`),
  `src/lib/preview/custom-design.server.ts` (`designCustom`, `designCustomPages`), `src/lib/preview/render.ts`
  (`customShell`), `src/lib/preview.functions.ts` (`previewCustomPages`), `src/components/home-page.tsx`.

## What Bob measured on r36 (cafe501.com, Anthropic console)

- Claude's card on every run: about **$0.27**.
- Sub-pages when Claude's card is chosen: about **$0.76 more**, so about **$1.03** for a chosen site.
- The three cards took **almost 4 minutes** to appear. Sub-pages "took a while" after choosing.
- Grok (xAI), Firecrawl and photo-search costs per run are **not measured yet**. Bob was going to check his xAI console.

## Agreed direction (not built yet): proposed r37

Building sub-pages for every run would cost the full $1.03 each time, so they stay "only when chosen".

1. **Flag the homepage for reuse** (Anthropic prompt caching) on the sub-page requests. Each one re-sends the whole
   homepage. Estimated saving 10 to 20 cents per chosen site. No quality change.
2. **Tighten sub-page length.** Limit is "html under 16000 characters, css under 8000" in `innerPagePrompt`
   (`custom-design.ts`); `maxTokens` 14,000 in `designCustomPages`. Lower both. Guess: a quarter off cost and time.
3. **Show each card as it finishes.** Today `home-page.tsx` waits for all three (`Promise.allSettled`). Cards 1 and 2
   should appear when ready, with card 3 showing a "Claude is designing" state.
4. **Stop having Claude write the safety-net version of card 3.** `buildLook` runs the AI page writer and the copy
   pass for the template homepage before the from-scratch one replaces it. Compose that fallback from the section
   library instead (no AI call). Roughly a minute and several cents saved per run; plainer fallback when the
   from-scratch page fails.
5. **Experiment, behind a setting:** the smaller Claude model for sub-pages only (`claude-haiku-5-5`; add something
   like `CLAUDE_PAGES_MODEL`). Biggest cost and speed lever; Bob judges the quality by eye.

Bob had not yet said "go" on r37 when he moved to the white-label project.

## Other open items from this session

- Give Grok the same freedom on card 2 (today its design is a fixed template; its second-level pages are template
  pages Bob called "terrible").
- Gemini as a third AI: would replace a card or become a fourth.
- Record real token counts per call (the API returns them) so cost per run is measured, not estimated. This overlaps
  with usage tracking for white-label sites.
- Not verified on the live site: the Sunlit Cut headline sizes (card 3 is now Claude's, so only seen without the key).
- Still open from earlier: reseller sign-up at checkout, provisioning fee and the "$0 to start" wording, repo is
  public, admin password was pasted in chat (rotate), Grok's "Download backup" button fails on size.
