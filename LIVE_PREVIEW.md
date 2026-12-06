# Live preview: creative looks

Visitor enters a URL (or finishes the Create a New Site wizard) and sees, step by step:

1. **Reading your site…**: the homepage plus up to 8 same-site pages are scraped for facts: name, phone, email, address, hours, services, real testimonials, photos, logo and brand colors. Wizard runs build the facts from the brief instead. "Sites to emulate" are lightly scanned for colors, fonts and headings.
2. **Dreaming up looks…**: two AI calls run in parallel:
   - the page plan;
   - **three design directions**. Each direction has a name, mood, archetype (editorial / dark premium / bold photo-led / playful / minimal luxury / warm craft), a hex palette (contrast-checked), a font pair from a curated Google Fonts list, imagery style, hero subject, signature motifs, and hero/header/footer styles.
3. **Painting images and homepages…**: all three looks are built in parallel. Each look:
   - stores the business's real photos first. They are downloaded and kept with the site record, never hotlinked;
   - generates only the missing hero/feature photos. Generated images never contain text, logos or the business name;
   - composes its homepage from the section library.

   The visitor gets **three picker cards** under a large "Choose your favorite look" banner. Each card has a live thumbnail, name, mood, swatches and fonts.
   - The main button on each card is a large, full-width **Choose this look**.
   - **Preview** is a smaller secondary button.
   - The full preview below the cards has a sticky **Choose this look** bar.
4. **Building pages…** and **Polishing the homepage…** (after "Choose this look"): one request builds the remaining pages (and service photos if needed). In parallel it runs a **critique-and-revise pass**:
   - it screenshots the homepage with headless Chrome when available, and an art-director AI critiques the screenshot (or the section list) and revises once;
   - the revision is validated like any other output, and the original is kept if the revision is unusable.

   The other looks stay homepage-only, and their inner pages say "built when you choose this look".

If the AI cannot write a homepage, the look falls back to the section library and its card shows the **exact reason**, for example "grok-4.5 timed out after 55s", "xai API error 400 from grok-4.5: …" or "ran out of tokens". A **Retry with AI** button re-runs only the AI step for that look, with no images or critique, so the AI gets the whole step budget. For a finished site it also retries any inner pages that fell back. The reasons are stored in the site record (`aiErrors`).

### How the AI calls are made

- **Reasoning effort.** Grok 4.5 and later always reason, and they default to `reasoning_effort: "high"`, which is slow for page writing. The app sends `reasoning_effort: "low"` (`AI_REASONING_EFFORT`).
- **Token room.** `max_tokens` is set generously (16k for pages), because thinking tokens count against it.
- **JSON output.** Every JSON call asks for `response_format: {"type": "json_object"}`. If the API rejects either optional parameter, it is dropped and the call is retried once.
- **Fallback model.** Each page call gets the main model first. If that fails or times out, one retry goes to a faster non-reasoning model (`AI_FALLBACK_MODEL`, default `grok-4.20-0309-non-reasoning`) within the same step budget.
- **Robust parsing.** JSON is extracted even from fenced code or prose and tolerates trailing commas. Cut-off answers are reported as such.

### Reading the AI's sections tolerantly

Real models drift from the documented shape, so `checkSections` in `sections.ts` reads what they actually send:

- **Section types** can sit under `type`, `section`, `kind` or `component`.
- **Type names** can be `HeroPhoto`, `hero_photo`, `"Hero photo section"` or an alias like `testimonials`.
- **Fields** can be nested under `props`, `content` or `data`.
- **Field aliases** are mapped: `headline`→heading, `body`/`subtitle`→text, `cards`/`steps`/`faqs`→items, `button`/`href`→cta.
- **Coercions:** a CTA can be a plain string, text can be an array, and sections can be keyed by type or wrapped in `{"page": {...}}`.
- **Partially valid sections are kept.** A list section without items but with copy becomes text, and a second hero becomes a feature split.

The safety rules still apply: stats must use real numbers, reviews must be real quotes, and contacts are never invented. The prompt now includes one valid JSON example per section type.

When sections are dropped, each one gets a reason, for example `#3 unknown section type kind="pricing-table"`.

- If too few remain, the first reasons appear in the look card's amber note.
- If the AI page was still used, a small grey note lists what was skipped.
- The preview record (`aiDebug`, per page) keeps the reasons plus about 2 KB of the raw AI answer, with secrets masked.

### Reloading starts fresh

Results, look cards, previews and wizard answers are kept only in memory; a page reload starts over. Old saved copies (`reimago-reimagine-v*` and `reimago-create-brief-v*` in localStorage) are deleted on load. Each preview stays reachable at its `/made/<id>` link.

### Logos

The scraped logo is downloaded and analysed in pure JS (`pngjs` / `jpeg-js`, Vercel-safe):

- **Background detection.** Its own background is found: transparent, a plain box, or busy. The padding is trimmed and a copy is stored with the site, so the logo is no longer hotlinked.
- **White or light boxes** are keyed out to transparent.
- **Dark surfaces.** For dark headers and footers, colors that would disappear are recolored white, while brand colors that already read well stay. For example, the navy "bob" turns white and the red ".me" stays red.
- **Single-color marks** are simply knocked out white (or black on light surfaces).
- **Fallbacks:**
  - logos in a colored box get a rounded plate in that color;
  - unreadable formats (SVG, WebP) get a light rounded plate on dark surfaces and `mix-blend-mode: multiply` on light ones.

Details:

- **Choosing the logo file.** The scraper picks the real logo with `logo-pick.ts`:
  - it reads lazy-load `data-src`/`srcset` instead of placeholders;
  - it skips tracking pixels, 1×1 images and partner badges;
  - it prefers a logo inside `<header>`, or one whose alt text matches the business name;
  - `http` logo links are upgraded to `https`.
- **Fetching it.** The logo is fetched asking for PNG/JPEG first. Image CDNs such as Squarespace would otherwise send WebP, which the pure-JS analyser can't read; that is what blanked Cafe 501's white logo.
- **SVG logos** are styled from their declared colors and stay at their own URL.
- **When a logo can't be used.** If it can't be loaded or read, the site shows the business name as a text wordmark, never an empty chip.
- **No blank silhouettes.** A logo is only recolored or knocked out when it stays recognizable. A two-tone mark, such as white lettering in a dark disc, gets a contrasting plate instead.

This applies to the header and footer of every look and page.

### The owner's request and "Not quite right?"

**The form's note ("What should change?") goes into every AI step.** `owner-request.ts` cleans it and caps it at 800 characters (no markup, control characters or code fences). It then reaches the AI in two ways:
- **Instruction:** every system prompt gets an "OWNER'S REQUEST — HIGH PRIORITY" block. This covers the page plan, the three design directions, the homepage sections, the inner pages and the critique pass. The block tells the AI to follow the wishes visibly unless they conflict with the safety rules (no invented facts, contact details, prices, statistics or reviews; JSON only).
- **Data:** the note is also sent as `requested_changes`, alongside the facts.

**Mock mode** reads simple wishes from the note so they can be tested without AI:
- colors (for example red, navy or gold) lead every palette;
- "dark" or "light" sets the backgrounds;
- tone words (playful, bold, warm, minimal, editorial, dark) put those styles first;
- requested sections (gallery, reviews, how-it-works steps, a promise statement) are added when real facts can fill them.

Negations such as "no red" or "too dark" are ignored.

**Each card shows** "Based on your request: “…”". In mock mode it also shows what was applied.

**One name per look** (Bob: "Just name them one thing"). Each look goes by its style only: Editorial, Dark Premium, Bold Photo, Playful, Minimal Luxury or Warm Craft (`archetype-label.ts`). The AI's concept names are not shown. The name is the same on the card, in the preview banner and in the `chosen_look` form/webhook field. An edited look keeps it, with the variant after a dot: "Dark Premium · lighter". The three looks of a round always have different styles, so the names are unique on screen.

**The refine box** sits under the cards: "Not quite right? What would you like to see different?" with a **Make this change** button. If the request names a look, only that look changes (next section). Otherwise:
- It makes three new looks, using the same browser-orchestrated steps as the first looks, so each request stays inside the step budget.
- They are built from the original note plus every feedback round so far: up to 5 rounds, each capped at 400 characters, with the newest round mattering most.
- The new looks replace the old cards, with an overlay that reads "Making 3 new looks from your feedback…" and a "3 new looks from your feedback (round N of 5)" line.
- The rounds travel as `facts.feedback` and are passed to the AI as `change_requests`.
- The preview's sticky bar has a **Change something** link that scrolls to the box.
- **Refining never sends the form.**

### Photos the owner asks for

Bob wrote "use the brick streets" and got pipes. On the Pauls Valley site he wrote "Use a photo of the downtown brick streets as background" and got the site's own photos (people reading, the airport). There were three causes:
- the image prompts never saw the note;
- a usable scraped photo always beat generation;
- the hero was the largest scraped photo, whatever it showed.

**The scene.** `requestedScene()` in `owner-request.ts` reads the photo subject. Sources, best first:
1. The AI planner's `photoSubject`. The plan prompt asks for 2–6 plain words, with the place when known (for example "red brick streets downtown"), or "" when the note names no subject. `normalizePlan` cleans it with `cleanSubject()`, and `withPlanSubject()` copies it into the facts for every look. This covers wording the rules below can't read, such as "it would be great to see those old red bricks downtown".
2. The newest feedback, then the note, sentence by sentence. Any "picture/photo/image/pic of X" counts, as does "put/use/show/add/want/make X as/in/for/behind the background/hero/header/banner/top", "make the background X", "the background should be X", "background: X" and plain "use/show X". The slot words, "please", "instead" and "a/our/my" are trimmed.

Examples: Bob's "put a picture of the red bricks as the background" gives "the red bricks", and "use the brick streets" gives "the brick streets". A subject is rejected only if it is *nothing but* design words. "use orange", "navy and gold colors", "add a gallery", "make the font bigger" and "red please" give no subject, and negated phrases ("no pictures of pipes") are skipped. Before pt95u, any color word anywhere killed the subject, so "red bricks" was read as a color request. The trace shows who read the subject (`request.subjectFrom`: "AI planner" or "note wording"). `wantsBackground()` treats "background" (or "behind the headline", "full-width") as the hero background, so those looks switch to the full-bleed `hero-photo`.

**Finding the hero photo.** When there is a subject it is the hero of all three looks. Each look gets a different matching photo when there are several (`photoRank`; the full-bleed cinematic look gets the best). `buildLook` looks in this order:
1. **The site's own photo of it.** The scrape now keeps each image's alt and title text as `facts.imageText`. `matchScraped()` needs most of the scene words (or close synonyms) in that text or the file name. "Brick and stone facade" or "reading a book" does not count.
2. **A free-license web photo.** `web-photo.server.ts` searches Openverse and Wikimedia Commons (no keys) for the scene plus the town from the address. It also searches the town name alone and the town with each scene word. Only CC0, public-domain, CC BY and CC BY-SA photos are used; NC and ND are skipped. A photo must be at least 1200 px wide and landscape (at least 1.2:1), and its title or description must name the town and a telling scene word. "Street" alone is noise, because every address has one. A title naming the town's downtown or historic district counts double for a downtown scene. The whole search is time-boxed to about 8 seconds. The photo is downloaded and stored with the preview (same origin, so the lead picture can capture it). Its credit (title, author, license link, source) is recorded on the image and shown in the footer as "Photo: “…” by …, CC BY-SA 3.0, via Wikimedia Commons". Set `PREVIEW_WEB_PHOTOS=0` to skip this step.
   **Search words** (`webQueries()`): color words only describe, so "the red bricks" searches on "brick". Bricks on a town site usually mean brick streets. For "the red bricks" in Pauls Valley the queries run in this order:
   1. "Pauls Valley red bricks"
   2. "Pauls Valley brick street"
   3. "Pauls Valley brick"
   4. "Pauls Valley Oklahoma"
   5. "red brick street" (anywhere)
   6. "brick paved street" (anywhere)

   Town results rank above results from anywhere. A Commons photo titled with the town and found by a "<town> <subject>" query counts as a match even when its short description doesn't say so, because Commons search also reads the file page. That is how "Pauls Valley Historic District" (which shows the brick streets) is found. Photos from anywhere must contain most of the subject words. Streets *named* after the subject ("Brick Street, Derby", "Street signs in Brick Lane") are rejected.
3. **An AI photo of it.** It is generated even when the site has enough photos. The hero prompt starts "The photo MUST clearly show: the downtown brick streets in Pauls Valley, Oklahoma. Make … the main subject" and adds photorealistic, golden-hour and "no text". For trades it also says "not plumbing company tools or equipment". The look's own hero idea is used only if it already shows the scene. The business name is removed, but the town is kept.

### Google Images preview photos (Serper)

When `SERPER_API_KEY` is set (or a white-label clone has `PHOTO_SEARCH_PROXY_URL` + `PHOTO_SEARCH_PROXY_KEY`), Google Images via [Serper](https://serper.dev) becomes the **first web source**. The full order for a *find* subject is: the site's own matching photo → **Google Images** → Openverse / Wikimedia Commons (only to fill up to three) → an AI photo. A *keep* request ("Keep the rocket") never searches anything; the e2e checks that the mock Serper gets zero queries for it. With neither setting the app behaves exactly as before.

It is also used for the hero when there is no subject and the site has no good photo of its own (or, with `PHOTO_SEARCH_WEAK_HEROES=1`, only a small or weak one). The search is then the business type in its town ("plumber Oklahoma City Oklahoma"), or "downtown <town>" for a town site.

- **Queries** (`googleQueries()` in `google-photo.ts`): at most two, and the second only when the first gives fewer than five usable results. For Bob's note the queries are "red bricks Pauls Valley Oklahoma", then "red brick street". Requests ask for large images (`tbs: isz:l`, `num: 20`).
- **Filtering** (`rejectReason()`): skips watermarked-stock domains (Shutterstock, Getty, iStock, Alamy, Dreamstime, Adobe Stock/ftcdn, 123RF, Depositphotos and a few more), logos and graphics (logo, icon, vector, clipart, map, poster, seal, .svg…), anything under 1000 px wide, non-landscape shapes (outside 1.2–2.8:1) and gifs.
- **Download**: candidates are downloaded server-side by the same SSRF-guarded fetcher as the site's photos (public hosts only, 3.5 MB cap, jpeg/png/webp). The real size is checked, so broken and too-small images drop out. Picks are saved with the preview and served same-origin. The originals are also allowlisted in that preview's image proxy (`/made/<id>/img/remote`), and for no other preview.
- **Picking**: with real AI on, Grok vision looks at up to 8 candidates and keeps only those that clearly show the subject and work as a hero (no watermark, text or logo), best first. Without AI (or if vision fails) the title/size/aspect score is used, and the title or page must name the subject. Each look takes a different photo (`photoRank`).
- **Temporary**: these photos belong to someone else, so they are preview-only. The stored image has `source: "web"` and `temporary: { provider: "Google Images", via, title, imageUrl, sourcePage, domain, query, pickedBy }`, so the build step can find and replace them. The card says "Photo: from Google Images (preview only, replaced when your site is built)". The footer carries a tiny note: "Preview photo from <domain, linked to the page> via Google Images, temporary: replaced when your site is built" (`span.photo-temporary[data-temporary-photo]`). The trace status is "preview photo (Google Images)", and its search line lists the queries and what was skipped.
- **Limits**: each Serper call has a 6 s timeout. The whole photo search stays inside the step budget (it runs alongside the page writer). Results are cached per query for 30 minutes, and picks per site + subject, so the three looks share one search. Failures are logged by status only; the key is never logged, returned or sent to the browser.
- **White-label clones**: the Serper key lives only on the master server. A clone without `SERPER_API_KEY` sets `PHOTO_SEARCH_PROXY_URL=https://<master>/api/photo-search` and `PHOTO_SEARCH_PROXY_KEY=<shared key>`. The master's `POST /api/photo-search` (`photo-search-endpoint.server.ts`) works as follows:
  - it exists only when the master has both `SERPER_API_KEY` and `PHOTO_SEARCH_PROXY_KEY` (404 otherwise);
  - it needs `Authorization: Bearer <PHOTO_SEARCH_PROXY_KEY>` (timing-safe compare, 401 otherwise);
  - it takes `{"q": "…"}` (1–200 characters, 400 otherwise);
  - it is rate-limited per caller IP (`PHOTO_SEARCH_RATE_PER_MINUTE`, default 30; `PHOTO_SEARCH_RATE_PER_HOUR`, default 300; 429 otherwise);
  - it returns only `{"images": [...]}`, never the key.
  A server that has its own key never proxies.
4. **Nothing found** (for example, mock mode with no web match). The hero gets a plain background, never an unrelated scraped photo.

**"Keep the rocket": the owner's own picture.** On bob.me, Bob wrote "Keep the rocket" and every look got a different Wikimedia "rocket" (the Success Rockets logo, the Tesla Roadster in orbit, a NASA lab photo). His rocket is a 440×360 transparent PNG illustration: a pink rocket with people and clouds, in an Elementor image box on the homepage. Its alt text is "Blast off" and its title and file name are `rocket_transparent-bg…png`. It was missed for two reasons: the old scrape dropped images under 640 px, and "keep" was read as "find a photo of".

How a keep request is read:
- `requestedPhoto()` (`owner-request.ts`) returns `{ subject, intent }`.
- `keep` is detected from words like keep, retain, preserve, reuse, "don't lose", "don't remove", leave, "still use", "stick with", "the same X", "our existing X", "X from my site", "our X" / "my X" (but not "our town"/"our city"), and "I like my X, keep it".
- The planner also returns `photoIntent: "keep" | "find" | "none"`. A keep reading from either side wins, because keep never fetches anything from outside the site.
- "keep it simple", "keep the same colors" and "keep the logo" are not photo subjects.
- `sceneToFind()` gives image prompts and look directions only the *find* subjects. For a keep subject, the prompts also leave out the owner's words, so no AI rocket gets painted.

Where kept art can come from: only the scraped site. The scrape now keeps `facts.siteArt` (`site-art.ts`): every picture on the homepage first, then the other scraped pages. Each entry carries the words that describe it:
- `<img>`: alt, title, aria-label, class, id, the file name (with CDN hashes and size suffixes removed) and the srcset file names;
- `<picture><source>`;
- inline SVG: title, desc, ids, classes, data-name (drawings 64 px or larger);
- CSS backgrounds: inline styles, data-bg, `<style>` blocks and the site's stylesheets;
- og:image and the logo.

`matchSiteArt()` needs the subject's words in those words. If nothing matches and AI is on, `keep-art.server.ts` shows up to 8 of the site's pictures to the vision model (same model as the rest, or `PREVIEW_VISION_MODEL`), as data URLs, and asks which one shows the subject. The result is cached per site and subject, so all three looks keep the same picture.

How it is shown: the same picture is the hero of every look, in that look's treatment. Transparent PNGs (`analyzeLogo` reports a transparent background), drawings on a flat color and SVGs are marked `cutout`. They are never cropped full-bleed or duotoned; `arrangeSections(…, cutout)` shows them whole on a color panel (`x-cutout`):
- caption: a light panel;
- collage: a tilted white card on the brand color block;
- cinematic: a dark stage with an accent glow.

The card's layout line says "your art shown whole". Inline and remote SVGs are sanitized (`sanitizeSvg`: no scripts, handlers, foreignObject or outside links). `/made/<id>/img/<name>` now also serves `image/svg+xml`, with a CSP that blocks scripts.

On the card:
- found: "Photo: kept your rocket from your site, as you asked";
- not found: "Couldn't find a rocket on your site to keep, and no web or AI rocket was swapped in · …". The hero then falls back to the normal choice (your site's best photo, else the look's own AI photo, which never shows the kept subject).

The trace says how the picture was matched (the words, or AI vision) and where it was on the site.

**No subject named: hero suitability.** Bob asked why pipes showed up on a town website. With no subject, the hero used to be the *largest* scraped photo. Now `heroSuitability()` (`web-photo.ts`) scores each scraped photo from its alt text, file name and URL. There is no extra AI call.
- **Preferred:** places and landmarks (downtown, streets, parks, lakes, courthouse, historic, storefront, exterior, welcome sign, depot, museum …), then people and events.
- **Demoted everywhere:** logos, icons, documents/PDFs, forms, flyers, maps, agendas, bids, headshots/staff portraits and placeholders.
- **Also demoted on civic sites** (`isCivic`): pipes, valves, meters, pumps, utility, sewer, treatment plants, tanks, equipment, machinery, infrastructure, and photos from utility, water, public-works, department, staff, bids or forms pages. A plumber's site may still show its pipes.

How the scores are used:
- Photos scoring below −3 are dropped from the preview.
- The rest are stored best-first (`photo-1` is the best).
- Each look leads with a different suitable photo (score > 0).
- If a civic site has no suitable hero-sized photo, the hero shows the town instead: the subject becomes "downtown <town>" (`trace.request.autoScene`), and the same search runs, finding a free-license photo of the town or else an AI photo of it.

On paulsvalley.com the pipes photo scores −9, "Open Bids" −4, the welcome sign 4, people reading 2 and the airport 0.

Every image prompt also carries the owner's words as "The business owner's request (top priority …)". The look-directions prompt asks the AI to make each look's `heroSubject` the requested scene and adds a `featureScene`. Refine rounds that mention photos, images, scenes or backgrounds regenerate the images.

**On the card.** A small line says what happened:
- "Photo: “Pauls Valley Historic District” by Crimsonedge34 (CC BY-SA 3.0) from Wikimedia Commons";
- "Photo: your site's photo of …";
- "AI photo of “the brick streets”";
- "Photos: no photo of … found; would generate one (mock mode / AI images off)".

"How your request was used" (`look.trace`, saved with the preview as `trace`) lists:
- each AI step and whether it got the OWNER'S REQUEST block;
- each image's status and source;
- the web search words and result;
- the credit;
- the AI image prompt.

It contains no secrets.

### Proactive Google Images on the first round (no note needed)

When photo search is on (`SERPER_API_KEY` on the master, or the photo-search proxy), round 1 gets Google photos even with no note:
- The AI planner returns 2-3 `imageQueries` from the scrape, aimed at what makes the place or business look its best, never its name alone: a town -> downtown, main street, historic district, landmark, courthouse, skyline or aerial ("downtown Pauls Valley Oklahoma", "Pauls Valley historic district", "Pauls Valley Oklahoma main street"); a business -> its work, product, storefront or team in its setting. `cleanImageQueries` (`photo-queries.ts`) drops queries that return signs, logos, seals or maps ("welcome to …", "city limits sign"). Without AI, `defaultImageQueries` builds them by site type (town: downtown / historic district / main street; business: "<worker> at work", "<kind> storefront <city>", "<worker> team <city>").
- `previewDirections` starts the searches as soon as the plan is ready, in parallel with the directions (`prefetchForPlan`). The queries run in parallel; candidates are downloaded and ranked (Grok vision when AI is on, which also labels each photo's subject and whether it is mainly a sign; otherwise title/size/aspect). The site's own hero-sized photos are added as candidates too.
- **Hero score** (`hero-pick.ts`, measured from the downloaded pixels and the photo's words): wide scenes with streets, buildings, landmarks or people, in good light and with contrast, score high; signs, plaques and text (`welcome sign`, `city limits`, `entrance sign`, logos) get -5; dim (brightness < 0.22), flat (contrast < 0.12), mostly-sky or mostly-grass photos are demoted. A night street is dark by design and is not treated as dim. Site photos are scored the same way and win only when they beat the Google photos.
- **Three different subjects**: the three looks are assigned together (`assignHeroes`, best total of hero score + mood fit), with no two photos of the same subject (same subject bucket such as "sign", "depot", "night street", "building", or a near-duplicate picture by perceptual hash, ≤ 10 bits apart). A near-duplicate of a sign is a sign whatever its title says, so a welcome sign is used at most once. Mood fit: dark premium prefers a dusk/night scene, editorial a daytime historic building, playful/bold a lively street or festival, warm craft warm light, minimal luxury a calm landmark. The assignment is made once, when the directions' archetypes are known, and stored with the search (server-side, 6 h) so every look reads the same picks; if a look is built before it is stored, it recomputes the same assignment without moods.
- A look whose assigned photo can't be downloaded falls back to the next photo in the pool.
- Not used when the owner asked to keep something ("Keep the rocket"): keep requests stay site-only and never search. Not used either when the note names a subject (that search runs instead).
- Logs: `[photo-search] proactive [queries]: N results, M usable (ranking); skipped {...}; K site photos competing` once per round, then one `[photo-search]   candidate google|site score S [SIGN] subject "…" “title” brightness B contrast C` line per candidate and one `[photo-search] pick look N (archetype): google|site “title” · score … · mood … · beat “runner-up” … · subject: …` line per look, and one line per look: `[photo] look N "Name": hero = Google Images (domain) · query "..." | your site (photo-n) | AI photo | none · status · search ...`. The same text is in the card's "How your request was used". When search is off, the trace says "Google Images: off on this server (no SERPER_API_KEY or photo-search proxy)".

### Hero quality gate (any kind of business)

Bob's round 1 on paulsvalley.com showed the airport, a library interior and a murky gravel lot / RV park as heroes ("Not very appealing"). Every hero candidate now has to pass a designer bar before it can be used. Nothing in the gate is specific to towns:
- **Business type** (`hero-brief.ts`, pure): `heroBrief(facts)` reads the site (name, industry, tagline, services, description) and picks a brief: town/city, restaurant/cafe/bakery, trades (plumber, HVAC, roofer, contractor…), law/finance, medical/dental, salon/spa, real estate, retail, fitness, auto, hotel/venue, nonprofit/church, tech/SaaS, or general. Each brief says what a beautiful hero looks like for that kind of business (`good`), what to avoid (`avoid`), off-topic words (`offTopic`, e.g. a town: airport, runway, meetings, library interior, people sitting; a restaurant: menu boards, parking; a plumber: vans, diagrams, clogged drains) and search scenes. `briefQueries(facts, brief)` fills the scenes with the city, state and main service ("Pauls Valley Oklahoma landmark", "Drain cleaning technician at work in a home", "restaurant dining room Edmond"). These 2 queries are added to the planner's queries on round 1. `LOW_QUALITY` is the generic bad list for every type: clutter, debris, screenshots, diagrams, clipart, watermarks, blur, power lines, gravel or parking lots, RV parks, empty lots, chain-link fences, storage rooms, documents, maps.
- **Vision rating** (`rateHeroes`, `google-photo.server.ts`): one extra Grok vision call per round rates EVERY candidate (Google and site photos, up to 16) from 1 to 10: "would a designer use this as the hero of a beautiful homepage for THIS kind of business" (the brief's good/avoid text is in the prompt). Bar: **7/10** (`HERO_BAR`). The rating moves the hero score by (rating - 6) x 1.5; an off-topic title is -6; a `LOW_QUALITY` title is -4. Without AI (or if the call fails) the title words and pixel stats decide.
- **Only passing photos are used** (`assignHeroes`): when at least one photo passes, failing photos are never picked. If fewer than three pass, a passing photo is reused rather than show a bad one (reason "reused: only N photos passed the quality bar"). If fewer than 3 pass, free-license photos (Openverse/Wikimedia, `findWebPhotos`) for the first brief query are rated too. If nothing passes and AI images are on, the look gets an AI photo instead.
- Photos narrower than **1200 px** are rejected ("too small"; was 1000). Dark Premium still prefers a dusk/night scene (mood fit), but only among photos that passed.
- Logs: `[photo-search] quality gate (category: kind): vision-rated, bar 7/10 · N passed, M failed`, then each candidate line has `PASS|FAIL rating X/10 “note”` and `OFF-TOPIC` when it matches the brief's off-topic words; `[photo-search] quality gate: only N candidates passed; free-license search “…”: K found` when the fallback runs. The `[photo] look N` line includes the quality gate in its search text.

**Hero layouts fixed**: the big-type (panorama) headline had an invisible word ("ADVENTURE, FUN, AND … PRIDE"): the outlined accent word used a transparent fill with a `currentColor` stroke, so it drew nothing. It now has a 30% accent fill and a stroke in the text color (white on photo heroes). The panorama's photo strip had a reveal-on-scroll class and too much height above it, so it didn't show in the first screen or in thumbnails. It has no reveal class now, a smaller headline (max 5rem, 20ch) and a 21:7 strip. Checked at 1280x800 and 1024x640 for panorama, poster and framed with Editorial, Dark Premium and Playful.

### Custom Design: one look designed from scratch (round 5)

Bob on bob.me (round 5): "These are basically the same as the other sites. We need to add something more creative." So, as the owner asked, there is **one** look per round that Grok designs from scratch. The other two stay template looks so you can compare. It is always the **third card**, named **"Custom Design"**.

- **Creative brief** (`creativeBrief`, `custom-design.server.ts`): it runs in parallel inside `previewDirections` (30s cap). Grok writes the concept, a visual metaphor, mood, composition, typography (two Google Fonts), motion (CSS only) and a palette. If the call fails or times out, `fallbackBrief` picks a concept by business type: town "Front Porch", restaurant "The Long Table", trades "Blueprint", startup community "The Launchpad", other "Signature". Fonts outside the curated list are swapped for curated ones. The third direction becomes the custom direction (`asCustomDirection`). Its sub-pages, and the fallback homepage, use the template archetype with the brief's colors and fonts.
- **The page** (`designCustom`): a separate server call `previewCustom`, chained after that look's template build in `home-page.tsx`. It has its own step budget. Grok writes the full homepage as freeform HTML + CSS (draft cap 75s, 16k tokens). It gets the real content (name, tagline, services, phone, pages, CTA, the look's quality-gated photos as `@img:` tokens, and the keep flag). Inline SVG and CSS art are encouraged when the photos are weak.
- **Guardrails** (`custom-design.ts`, pure):
  - `sanitizeCustomHtml` / `sanitizeCss` remove scripts, `on*` handlers, forms and iframes, external images, links and fonts, `@import`, `@font-face`, `expression()` and `javascript:`. Off-site links become the CTA page. Only the business's own tel/mailto and https social links survive.
  - The preview CSP (`script-src 'none'`) still applies.
  - `validateCustom` checks:
    - the name/logo is there;
    - the header nav links every page;
    - a CTA sits in the hero;
    - there is a tel link, exactly one h1, ≥3 sections, a footer, and enough text;
    - keep → the kept picture is shown whole;
    - an `@media` rule, and no fixed width over 600px outside media queries;
    - WCAG AA contrast per CSS rule (same-rule color/background 4.5:1; colors on an ancestor rule's background 3:1; the palette's text on background/surface 4.5:1).
  - `render.ts` adds the preview ribbon and the legal/photo-credit line ("Preview by Reimago · designed from scratch (“concept”)"), and it places the logo with the same per-surface treatment as the templates (`@brand:light|dark`).
- **One repair pass, then fallback**: when a check fails, Grok gets the problem list once (`REPAIR`). If the page still fails, or the draft times out or errors, the card shows the template homepage under its style name (e.g. "Playful"), with an amber note on the card. The page is never blank and never broken.
- **Render check**: there is no browser render check on the server (Vercel has no Chrome); the server runs the static checks above. `scripts/custom-look-check.mjs <base> <id> <outDir>` is the real browser check for tests. At 1280 and 390 it checks: non-blank, no horizontal overflow, no unresolved tokens or broken images, ribbon and legal line, no scripts, one h1, CTA in the hero, and per-element contrast. It writes `custom-{1280,390}-top.png` and `custom-check.json`.
- **Refine**: "make the custom one darker" (also "custom design", "from-scratch", "bespoke") targets only that card. The palette is retuned deterministically first, then Grok edits the page's HTML/CSS (`editCustom`, `EDIT`). The edit is checked like the draft; if it fails, the retuned colors alone are kept. The card keeps its name ("Custom Design · darker"). A refine with no look named makes a new round, again with one Custom Design.
- **Keep**: "keep the rocket" stays site-only (no web search and no AI image), and the custom page must show `@img:hero` whole.
- **Card line**: `Designed from scratch by Grok: “concept”` and `(fixed after our checks)` after a repair. Layout line: `Layout: designed from scratch · concept “X” · metaphor`.
- **Logs**:
  - `[design] brief (category: kind) by Grok|fallback in Ns: “concept” · metaphor · fonts A / B · #primary on #background`
  - `[design] look 3 is the from-scratch “Custom Design”: …`
  - `[design] “X” draft: N chars html + M chars css in Ns`
  - `[design] checks “X”: pass | N problem(s): … · sanitized: …`
  - `[design] repair pass: …`, `[design] checks after repair: …`
  - `[design] “X” ready (ok|repaired) in Ns · … · images …`, or `[design] fallback: look 3 shows its template homepage as “Playful” (reason)`
  - `[design] edit “…” by Grok in Ns: html+css · background A -> B`
- **Off switch**: `PREVIEW_CUSTOM_LOOK=0` (then three template looks as before). Mock mode has no custom look.

### Wolf River Bob fix (relevance is business fit, not a shared word)

On bob.me, both Dark Premium and Bold Photo showed Wikimedia's "Wolf River Bob 10-1974" (an old cowboy). Root cause:
1. The scraped "services" were merch and page furniture ("Bob.me Golf Hat", "Specs", "Report"), so the business kind became "Bob.me Golf Hat" and the category was "general".
2. The free-license fallback query became "bob golf hat" (a brand word plus merch). Wikimedia and Openverse answer that with people named Bob in hats.
3. The vision rating judged photos against "Bob.me Golf Hat", so a man in a hat looked on-topic. When unrated, the general brief's keyword fallback only rejected logos and signs.
4. With few passing photos, the "reuse a passing photo" rule put it on two looks.

Fixes:
- `realServices` drops merch, page furniture and "brand + product" items.
- A **startup-community** category (founders, entrepreneurs, coworking) has its own scenes.
- `briefQueries` strips brand and name words, and the brief text no longer contains the business name.
- `brandOnlyMatch` flags a candidate whose title only shares a word with the name as OFF-TOPIC.
- Every non-town brief rejects vintage, archival, 19xx and portrait-of-an-unrelated-person titles.
- The rating prompt says "judge BUSINESS FIT first; a photo that only shares a word with the business NAME, a vintage/archival photo, or a portrait of an unrelated person rates 1-3".
- `passesBar` now needs appeal ≥7 **and** not off-topic, and an unrated free-license (web) photo never passes.

### Imagine first, then Grok builds (Custom Design, round 6)

Bob tested the from-scratch look on bob.me. Editorial got a Vecteezy stock photo with its watermark, Dark Premium got a stock office photo, and the custom "Founder Launchpad" page looked generic. With "include a rocket", the custom page failed one contrast check after repair (`.cta-nav #ffffff on #e85d04 = 3.50:1`) and fell back, and all three looks ended up as a rocket on a panel ("These are pretty weak"). The owner chose: Imagine designs it first, then Grok builds it.

- **Flow for the third card** (`home-page.tsx` chains `previewLook` → `previewImagine` → `previewCustom`):
  1. Grok writes the creative brief (unchanged, `creativeBrief`).
  2. `previewLook` builds the template version, which picks the photos (site photos first, see below).
  3. `previewImagine` (`imagineMockup`, `custom-design.server.ts`): Grok Imagine paints a full desktop homepage mockup. The prompt (`mockupPrompt`, `custom-design.ts`, at most 3600 chars) holds the real name, the nav labels, the exact headline, the button and the services. It also has the brief's concept, metaphor, mood, composition, fonts and palette hexes, the owner's request ("include a rocket"), and a description of the photos the page will really use, marked as the business's own photos. "Keep" asks for the owner's own picture shown whole. The mockup is stored with the look as image `mockup`, served at `/made/<id>/img/mockup`.
  4. `previewCustom` (`designCustom` with the mockup): Grok vision gets the mockup image (`image_url`, detail high), the site content, the photos that passed the gate (`@img:` names, own photos first) and the rules (`mockupBuildPrompt`, marker "Build this homepage to MATCH THE DESIGN MOCKUP"). It writes HTML/CSS that matches the mockup's layout, colors and type, using the real photo files and never the mockup's pixels. It may ask for up to 2 extra Grok Imagine artworks for decorative areas (`"assets"` → `art-1`, `art-2`, made in parallel, at most 45s, stored like the other AI images). Cropping parts of the mockup itself is not done.
- **Model / endpoint**: `grok-imagine-image-2.0` (`IMAGE_MODEL`). It uses `POST https://api.x.ai/v1/images/edits` with the site's logo as the reference image when there is a logo (`PREVIEW_IMAGINE_LOGO=0` turns that off), otherwise `POST /v1/images/generations`; an edits error retries as generations. Settings: `aspect_ratio 16:9`, `resolution 1k` (`PREVIEW_IMAGINE_RESOLUTION` = 1k|1.5k|2k), `quality low`, `n 1`. The key is the same server-only `XAI_API_KEY` (or the alias `REIMAGO_GROK_API_KEY` when that is unset). The vision build uses `PREVIEW_VISION_MODEL` or `AI_MODEL`.
- **Cost per round** (xAI pricing page, docs.x.ai/developers/pricing, read Nov 2026): the mockup is $0.04 at 1K low (+$0.01 for the logo as input image on the edits path; 1.5K low $0.05, 2K low $0.06). Up to 2 art assets are $0.04 each. The vision build is about 6–10k input tokens plus the image and about 5–8k output tokens (≈ $0.05–0.07 at grok-4.7's ≈ $2 / $6 per 1M tokens). So about **$0.10–0.25 extra per round**, on top of the existing brief, template looks and photos.
- **Timeouts and fallback**: mockup 60s (`PREVIEW_IMAGINE_TIMEOUT_MS`), vision build 90s (`PREVIEW_CUSTOM_BUILD_TIMEOUT_MS`), custom step budget 150s (`PREVIEW_CUSTOM_BUDGET_MS`). The two template cards don't wait for it. Chain: Imagine fails → the text-brief design (round 5 flow; the card says "no Imagine mockup this time; designed from the text brief") → structural failure → the template homepage. The vision build also falls back to the text-brief design when it fails and over 60s are left. `PREVIEW_IMAGINE_DESIGN=0` skips the mockup.
- **Automatic contrast fix** (`autoFixContrast`, `custom-design.ts`, deterministic): before any check, each rule below WCAG AA has its own background shifted toward black/white (same hue) until it passes, or its text color is shifted when the background is inherited. Examples: `.top .btn.small: background #e85d04 -> #c34e03 (4.76:1)` (the stand-in run of Bob's case), and an `@media` copy of the rule is fixed too. The card says "N colors adjusted for readability". Contrast alone never causes a repair or a fallback (`isStructuralProblem`); only structural breakage does (nav, h1, CTA, keep, widths, unsafe markup).
- **Card**: the Custom Design card shows the mockup and the built page side by side (`DesignVsBuilt` in `looks-picker.tsx`; the mockup links to full size), with "Designed by Grok Imagine, built by Grok: “concept”". After a refine it reads "Design · Grok Imagine (before your edit)". The Formcarry/email `picture` stays the built page screenshot; Formcarry and the reply webhook get `design_mockup_url` too.
- **Refine**: "make the custom one darker" still edits the built HTML/CSS in place (`editCustom`); the mockup is not regenerated (marked stale).
- **Logs**:
  - `[imagine] mockup for “X” by grok-imagine-image-2.0 (edits (from the logo)|generations, 16:9, 1k, quality low) in Ns · 1 image · KB · WxH · designed around N of the site's own photos · request|keep · prompt N chars`
  - `[imagine] mockup … failed after Ns (…); falling back to the text-brief design`
  - `[design] “X” build from mockup: N chars html + M chars css in Ns · built from the Imagine mockup by <model> (vision)`
  - `[imagine] art for the custom page: k/n made in Ns (model) · art-1 1:1 “…”`
  - `[design] checks “X”: pass | auto-fixed contrast: …`, and `[design] “X” ready (ok, from the Imagine mockup) in Ns · … images … (N of the site's own) · Imagine art …`

### Custom Design art: the site's own assets first, then Imagine; Google only as a last resort (round 7)

Bob ran 52fb142 on bob.me. The Imagine mockup was bold, but the built Custom Design page was plain, with a Google Images photo of two people at a laptop ("Photo: from Google Images"). Bob asked: "why did we use google images and not imagine". Bob also said: "Imagine used to make some cool sites out of the rocket" and "let imagine be creative with what they have on their site first".

**Why Google won**: the order of the steps. The custom card runs `previewLook` (the template build) first, then `previewImagine`, then `previewCustom`. The template step ran the normal hero pipeline for look 3 too: no site photo passed, so it took a Google Images photo and stored it as `hero`. The custom page then had to use `@img:hero` (the validator requires the hero photo when there is one), and the card kept the template step's "Photo: from Google Images" line. Imagine was never asked for art.

**Now**:
- **Template step for the Custom Design look** (`buildLook`, `imagineFirst` when Imagine design is on): only the site's own photos (or the kept picture) are taken. There is no Google pick, no free-license photo, no plain AI photo and no AI feature photo for this look. The trace says "Custom Design: Grok Imagine makes this look's imagery from your site's own assets (no Google Images)". The round's shared Google search still runs once for the two template looks.
- **The site's assets** (`prepareCustomPhotos` / `customContext`):
  - The template's own-photo hero is copied to `@img:hero`.
  - Photos that passed the gate are used as before. Photos that failed only the hero bar (not signs, lettering, logos, documents, maps, watermarks or the brief's off-topic words) come along as **secondary** material (collage tiles, textures).
  - The **signature graphic** (`signatureArt`, `site-art.ts` `signatureCandidates` / `isSignatureArt`) is stored as `@img:brand-art`. It is a mascot or illustration placed in the page: a transparent PNG/WebP or SVG of at least 200 px, not the logo, not an icon, not a banner strip or wide wordmark (wider than 2:1), and not a decorative shape (circle, blob, divider, dots). Example: bob.me's 440x360 "Blast off" rocket. This needs no note.
- **Imagine gets the real assets**: `/v1/images/edits` with up to 5 reference images as data URIs (`images: [...]`; one image uses `image: {...}`). Order: logo, signature graphic, hero photo, other own photos, then secondary photos. The prompt names each one (`<IMAGE_0>` …) and asks Imagine to design around them and recompose them creatively (collage, duotone, cutouts, framing, color treatments) instead of replacing them. With a signature graphic and no own hero photo, the graphic is the hero centerpiece. Log: `[imagine] site assets sent to Imagine (N reference images, /images/edits): logo “…” · brand-art “…” · …`. `PREVIEW_IMAGINE_REFS=0` sends none; `PREVIEW_IMAGINE_LOGO=0` leaves out the logo.
- **Gap art** (`planArt` / `makeArt`): Imagine art from the mockup (plus the signature graphic) as reference images, made in parallel with the vision build (≤45 s). The build is told the names up front (`kind: "imagine art"`). At most 4 pieces:
  - no own hero and no signature graphic: `hero` (16:9) + 3 supporting pieces;
  - a signature graphic: 2 pieces in its style (its world: trails, scenery; a pattern from its shapes);
  - own photos: 1 decorative piece.
  - Art that fails is removed from the page.
- **Google is the last resort**: only when the hero artwork failed, or when Imagine failed (no mockup) and the site has no picture at all (`googleHero`, logged as `[photo] Custom Design: … Google Images photo (last resort)`).
- **The built page uses the real files** (`@img:brand-art`, `@img:hero`, `@img:photo-N`) with CSS treatments, never the mockup's pixels.
- **Card line** (`photoLineFor`, from what the built page really uses), for example:
  - "Art: your site's own Blast off rocket, with 2 pieces of art created by Grok Imagine for this design"
  - "Art: created by Grok Imagine for this design"
  - "Photos: your site's own (N)"
  - "Photo: your site's own (1) · Art: 2 pieces created by Grok Imagine for this design" (own hero photo plus Imagine gap art)
  - "Photo: from Google Images (Grok Imagine was unavailable; preview only)"
- **Fidelity**:
  - The server samples the mockup's pixels (PNG/JPEG; `mockupColors`): the dominant color and tone of the header (top 10%), hero (10–70%) and below (70–100%) bands, plus the main colors with their shares. These go into the vision prompt ("Colors sampled from the mockup's pixels (match them): …").
  - The prompt asks Grok to describe the mockup region by region first (`"regions": [...]`), then build each region to match: layout (grids, collages), dark/light blocking, headline scale and decorative elements.
  - `fidelityScore` is render-free (0–100): 60% from the header, hero and next section's declared backgrounds vs the bands, 40% from main-color coverage in the CSS.
  - Under 60 (`PREVIEW_FIDELITY_MIN`), there is one repair pass with the differences ("The mockup's hero area is dark (#0b1026) but your section.hero background is light (#ffffff)…"). The repair is kept only if it doesn't break the page or lower the score. Low fidelity alone never falls back to a template.
  - Log: `[design] fidelity N/100 vs the Imagine mockup (header ✓ dark … · hero … · below … · 3/4 main colors)`.
- **Cost per round (Custom Design images)**, from docs.x.ai/developers/pricing (grok-imagine-image-2.0: $0.04 per 1K-low output, $0.01 per input image; edits bill input + output):
  - mockup: $0.04 + $0.01 × reference images (≤5), so $0.04–0.09;
  - each art piece: $0.04 + $0.01 for the mockup reference (+ $0.01 with the signature graphic), so $0.05–0.06 each;
  - totals: bob.me-like (logo + rocket, 2 art pieces) ≈ $0.06 + $0.12 = **$0.18**; no site assets (hero + 3 art) ≈ $0.04 + 4 × $0.05 = **$0.24**; worst case (5 refs, 4 art with 2 refs each) ≈ $0.09 + $0.24 = **$0.33**.
  - The vision build's tokens come on top (not measured; the default `AI_MODEL` rate was not checked).

### The site's own photos first (all looks) and watermarked stock rejected

- **Priority** (Bob: "Make sure you use the actual photos on the site if available"): the business's own photos → Google Images / free-license → AI / Imagine art. A site photo passes at **6/10** (`SITE_BAR`, others 7/10) when it is on-topic, sharp and not a sign or utility shot. It also gets +4 in the hero score and a +15 weight when heroes are assigned, so a site photo rated 7 beats a Google photo rated 9. The card says "Photo: your site's own photo of …". The Custom Design gets only the site photos that passed the round's gate (`StoredImage.gate`, with the vision caption in `shows`). Signs, the airport and utility shots that failed are never offered. The template's hero (e.g. `photo-3`) is copied to `@img:hero` (`prepareCustomPhotos`), so the mockup is drawn around that real photo and the built page uses the real file. Utility words (industrial, pipes, valves, machinery, pump station, storage tanks) are off-topic for a town hero.
- **Watermarked stock** (`WATERMARK_SOURCE` / `watermarkedSource`, `google-photo.ts`): Google and free-license results from vecteezy, shutterstock, istock, gettyimages, alamy, dreamstime, depositphotos, 123rf, adobe stock (ftcdn), bigstock, canstock, agefotostock, pond5, vectorstock, freepik, stocksy, megapixl and photodune are dropped by domain, URL, link or title ("stock / watermarked"). The vision rating also returns `watermark: true` for a visible watermark, and such a photo never passes.
- **Template variety with a note**: kept or cutout art ("include a rocket") is composed differently per look. Panorama is a giant headline over a wide color band with the art whole in it. Poster/cinematic is a dark stage (art right/left). Framed/caption is a light panel (art left/right). Collage uses the brand color. So the two template looks are no longer both a rocket on a panel.

### "Change this look": a box on each card (round 8)

Bob: "I tried to change the middle one and it changed the picture. What I would like to see is a box in each sample site at the bottom so it is more clear to the system which one is being modified."

- **Why the middle card changed style and photo:** "Use Bold Photo and make the image in daylight…" went into the shared box. No card on screen was called "Bold Photo" (the middle one was Dark Premium), so the request named no look and became a whole new round, and the word "bold" steered the new middle look to the Bold Photo style. The planner also read "make the image in daylight" as a request for a different photo ("daylight scene"), so a new Google photo replaced the current one instead of brightening it.
- **The box:** every card has "Change this look" (round 8b: "What would you change?", moved up under the colors) (`CardEditBox` in `looks-picker.tsx`, `data-card-edit`), with the placeholder "e.g. make the photo daylight, more contrast" and a Change button. It is full width on phones.
- **Explicit target:** the box sends `card: {id, index, style}` to `previewRefine`; `planEdit(…, cardId)` uses that card as the target (no name matching), even when the words name another look. A per-card request never turns into three new looks. The global box still works as before, as a fallback.
- **Only that card changes:** the edited copies replace that card only; the other two keep their ids and their homepage HTML byte for byte (the e2e checks this with a hash of each page).
- **Same style, same photo:**
  - the style name stays unless the box text explicitly asks for another style by its full name ("use Bold Photo", "make it Editorial", "switch to Warm Craft style", `requestedStyle`). Then only that card switches: same photo, words, colors and sections, in the new style's fonts, motifs, corners and buttons, and it goes by the new name. Custom Design is never restyled;
  - a new photo is searched only when the owner asks for a different one (`wantsNewPhoto`: "a different photo", "a photo of the depot"). A planner photo that only names lighting ("daylight scene", `lightingOnly`) is ignored and logged: `[refine] planner photo “daylight scene” ignored: …`.
- **New tweak `daylight`** ("make the image daylight", "sunny", "daytime"): the same photo is made brighter and warmer (CSS `brightness`, `saturate`, `sepia`), with a lighter dark overlay that never goes below the WCAG AA floor for the hero text. The palette is not touched. "adjust the text to show contrast" and "raise text contrast" now read as `more-contrast`. When the Grok planner misses a tweak that the wording rules caught, the rules' tweak is added.
- **Custom Design:** its box edits only Custom Design (one version, no chips). Grok edits the page when AI is on. The photo tweaks are applied as CSS filters on the business's own photos (`img[src$="/img/hero"]`, `/img/photo-N`; `customTuneCss`), never on the logo, the signature graphic or Imagine art. The card keeps its round 7 picture line.
- **Variations:** 3 chips for template looks and 1 version for Custom Design, as before.
- **Log:** `[refine] card box: card 2 “Dark Premium” (<id>) asked “…” · style kept | explicit style switch to bold-photo`, then `[refine] "…" -> edit Dark Premium only (its own “Change this look” box (card 2)); unchanged (byte-identical): Editorial, Custom Design · adjustments [...]`.
- **Test:** `scripts/card-edit-e2e.mjs <url> <outdir>` runs round 1 with no note and checks that every card has its box, including on a phone. It then makes three edits:
  - the middle box: "make the image daylight and raise text contrast" gives the same name, the same hero bytes, 3 chips and "daylight" in the Changed line, with no new photo;
  - Custom Design's box: it stays Custom Design, with the same hero;
  - Bob's exact words in the middle box: it switches to Bold Photo with the same photo.

  After every edit, it checks that the other two cards are byte-identical. Unit tests are in `card-edit.test.ts`.

### Round 8b: the box where Bob looks, and a build stamp

Bob on aceee96: "It still doesn't have the what would you change box in the renderings. You can remove the images in the Custom design and place a box there as well."

- **Why he likely missed it:** in aceee96 the box was only on the small cards, at the very bottom of each card, under the long details (photo credits, layout, "How your request was used"). On a tall card it sat below the fold, and the Custom Design card was the tallest because of its two thumbnails. The full-size rendering under the cards (the "Choose this look" bar and the live page) had no box at all, only a "Change something" link to the shared box at the bottom. The box needed no refine, flag or special state: it rendered on every card in round 1, as long as the looks came from a live run (`facts`) and no look had been chosen and sent yet.
- **Placement:** the box is now labelled **"What would you change?"** (with "(<style> only)"). It keeps the placeholder "e.g. make the photo daylight, more contrast", has a 2 px primary border and a light tint, and sits right under each card's description and colors, so it is visible without scrolling. The e2e checks that the box ends within the first 1000 px of each card.
- **Custom Design card:** the two thumbnails ("Design · Grok Imagine" and "Built page · Grok") and their captions are gone. The box takes their place, as on the other cards. `design_mockup_url` still goes to Formcarry and the webhook (`look.custom.mockupUrl`), and the `[imagine]` / `[design]` logs are unchanged.
- **Full-size rendering:** the look being previewed gets the same box (`data-preview-edit`) between its "Choose this look" bar and the live page. It edits only that look, like the card's own box. The preview pages themselves (`/made/<id>`, "Open full site") ship no JavaScript, so they have no box.
- **Phone:** under 420 px wide, the field and the Change button stack. The button is primary-colored, at least 6.5rem wide and 44 px tall, with `whitespace-nowrap`, so its label always shows (the e2e checks the label text and size at 390 px).
- **Build stamp:** the site footer shows `Build <short commit> · <build time> UTC` (`data-build-stamp`). It comes from `BUILD_COMMIT`, `VERCEL_GIT_COMMIT_SHA` or `GITHUB_SHA`, else `git rev-parse --short HEAD`, else the first line of `RELEASE.txt` (currently `r15b`) when the host builds without `.git` or a commit env var, read at build time (`vite.config.ts` `define: __BUILD_STAMP__`). With `npm run dev`, it is read when the server starts.

### Round 9b: photo changes never "change" to the same photo; keys, timings, Google optional

Bob's real run (paulsvalley, no SERPER key) typed "change the photo to one of the brick streets, maybe Pine Street"
in Editorial's box and got "new photo: closest to brick street" with the SAME welcome-sign photo. Causes, in plain
words, and the fixes:

- **The current hero wasn't recognised.** It was a site photo stored without its address, its alt text was just the
  town name, and it was a WebP (no image hash: only JPEG/PNG are hashed). So none of the old checks matched it.
  Now (`sameAsCurrent`, photo-request.server.ts) the current hero is removed **before ranking** by: its exact URL,
  its normalized URL (sizes / query stripped: `?format=750w` = `?format=1500w`), its exact bytes (sha1), its image
  hash, or its specific caption. Site photos now store their `sourceUrl`. A last guard drops a pick whose bytes equal
  the current hero. Unit test "Bob's exact case" reproduces it.
- **"Closest match" swaps are gone.** A photo that doesn't show the request is never used as the "new" photo. With no
  real match the card says "Couldn't find a brick street / Pine Street photo, so I kept your current photo"
  (label "same photo (no brick street found)"), or:
- **An Imagine illustration** of the request when one makes sense (places, scenes, things; not people, logos, signs,
  menus or "our …" things): "Art: brick street, illustrated by Grok Imagine (not a real photo of Pine Street)",
  label "art: brick street (illustrated)". The prompt asks for a clearly illustrated subject and never names the
  street. Off with `PREVIEW_REQUEST_ILLUSTRATION=0`.
- **Weak matches.** A caption whose main subject names the request while vision says "no" is logged as a weak match
  and used only after real matches ("new photo: its caption says brick street …, but it may not show it clearly").
  A passing mention ("a water park with … a brick wall") is not a match.
- **The deep crawl is used for photo changes too**: all usable site photos ≥800px wide (up to 30), not the old 7;
  up to 16 are shown to vision.
- **Round 1 without Google**: a look with no passing site photo now gets the signature graphic / Imagine art even
  when SERPER_API_KEY is unset (before, bob.me's failed blog cover was used on every look in that case).
- **Google is optional for round 1 too.** Before, the round-9 site-photo vision gate and assignment only ran when
  SERPER_API_KEY was set, so Bob's preview never used them. Now they run without Google. When the key is missing
  the server logs once `[photo-search] Google Images disabled: SERPER_API_KEY not set`; nothing in the UI.
- **Keys at a glance**: once per server instance, `[env] keys present (true/false only): XAI_API_KEY=… REIMAGO_GROK_API_KEY=… (using <name>) SERPER_API_KEY=…
  REPLY_WEBHOOK_URL=… REPLY_WEBHOOK_KEY=… PHOTO_SEARCH_PROXY=… · running as: workspace preview | published app`.
  Values are never printed. The xAI key may be set as `XAI_API_KEY` or the alias `REIMAGO_GROK_API_KEY`; the log names which one was used.
- **Time caps and timings**: the site read is hard-capped at 25 s (homepage 15 s max; photo pages only with ≥5 s
  left); the site-photo scan is hard-capped at 12 s (downloads still running are dropped, not waited for). New
  `[timing]` lines: `read <host>` (homepage, linked pages, photo pages, stylesheets), `photos` (site photos, vision
  gate), `directions` (plan, looks, photos), `look N` (photos stored, built in), `photo request`, `refine`.
  Bob's f6c6f14 run never finished: the crawl was budgeted at 35 s (homepage 20 s) with no leftover-time gate on
  the photo pages, and the photo scan (15 s) waited for in-flight downloads. On a slow site those stacked with
  the Custom Design request (up to 150 s) and could hit the host's 180 s limit. The caps above keep the read
  well under that; the `[timing]` lines show which phase used the time.

### Round 9: the first round uses the site's own pictures (any business)

Bob's Pauls Valley run showed Editorial and Dark Premium with Google Images photos even though the site has
plenty of its own; only Custom Design used one. Round 1 now looks through the site first for every look. Nothing
is tied to a particular site, business or keyword: the crawl is generic, and the vision model judges what is
appealing and on-topic for the business type it detected.

- **Crawling deeper** (scrape.server.ts, site-art.ts):
  - Up to 10 key pages (about, gallery, services, menu, events…), then a second hop to up to 4 photo pages
    linked from them (gallery / photos / portfolio / parks / attractions / events / rooms / projects…).
  - Every picture form counts: `img` src and the largest `srcset` entry, `picture/source`, CSS
    `background-image`, `og:image` / `twitter:image`, lazy attributes (`data-src`, `data-lazy-src`,
    `data-original`, `data-bg`, `data-bg-src`…), and links straight to full-size `.jpg/.png/.webp` files.
  - Logos, icons, social badges, sprites, tracking pixels, SVG/GIF/ICO and declared sizes under 200px are skipped.
- **Measuring** (site-photos.ts, site-photos.server.ts `scanSitePhotos`): up to 40 candidates, 6 at a time,
  15 s budget, cached 15 minutes per site. Squarespace / Shopify / WordPress full-size variants are tried first.
  Usable = at least 640x360; hero-sized = at least 800px wide landscape, or 1000px square / portrait.
  Transparent PNGs are cutouts, not photos. Duplicates (same picture at another size) collapse to the biggest.
  Log: `[photo-search] site photos: read N pages, X pictures seen, Y candidates, Z usable photos (≥640px),
  H hero-sized …` plus one `site photo HERO|section WxH “label” url` line each.
- **A lower bar for the site's own photos**: the vision gate passes them at 5/10 (Google needs more) and rejects
  only truly bad ones (blurry, screenshots of text, watermarked stock, blog cover graphics, off-topic).
  A photo under 1400px wide gets the "small" treatment: a light duotone, a gradient overlay and a framed width.
- **A different photo per look**: the site photos are ranked by the vision verdict and shared out between
  Editorial and Dark Premium, one each (the photo the assignment gave the look, else the best free one). When there
  are fewer good site photos than looks, a look is not given a repeat: it gets the signature graphic below or
  Grok Imagine art. The Custom Design builds with Imagine from all the site's own assets, so it may use a photo a
  template look also leads with (a one-photo site). Supporting sections use the remaining site photos.
- **Google Images is the last resort** for template looks: Imagine first, Google only if Imagine fails. Each
  fallback logs why, e.g. `[photo] look 2: no hero-sized photo on your site → Grok Imagine art (Google Images
  only if Imagine fails)`.
- **Signature graphic reimagined** (signature-hero.server.ts): when a site has no hero photo but one strong
  graphic (a mascot, an illustration, a rocket…), Imagine gets it as a reference image and makes a cinematic
  hero version with the same identity and colours. The original is the fallback. Only PNG/JPEG/WebP are used
  (an SVG icon sprite is not a signature). The logo is used this way only when the site has no usable photo at
  all. Card: "Art: your rocket, reimagined by Grok Imagine". Turn it off with `PREVIEW_SIGNATURE_HERO=0`.
- **Card line**: "Photo: your site's own (“label”) · 30 photos found on your site, 4 used here".
- Tests: `site-photos.test.ts` (srcset, page art kinds, filtering, full-size URLs, size classes, cutouts,
  assignment before Google, card lines, signature subject and prompt). e2e with the stand-in AI on a town site,
  a restaurant, bob.me, a plumber and a text-only blog.

### Round 8c: "change the photo to one of the brick streets, maybe Pine Street"

Bob typed that in Editorial's box and got "Editorial · new photo: downtown Pauls Valley", a generic town photo.
The cause had three parts:

- The wording rules didn't see "change the photo to …" as a request for a new photo.
- So the AI planner's one-line summary was used, and it had turned his words into the town's generic subject,
  "downtown Pauls Valley". That is the same query round 1 used.
- The edit's photo search had no subject check and no way to skip the current photo.

Now a new-photo request keeps the owner's own subject. The same logic covers other wordings, e.g. "a photo of
our blue truck", "the patio at night", or "swap the hero image for the courthouse":

- **Reading the request** (`readPhotoRequest`, look-edit.ts): the subject is "brick streets" and the named
  place is "Pine Street". The text after "maybe / like / or" is read as a named place.
  - `mergePhotoRequest` puts the owner's words first. The planner's subject is used only when it shares a
    content word with what the owner typed. Its "downtown Pauls Valley" is logged and dropped.
  - Lighting and contrast tweaks ("a photo with more contrast", "make the image daylight") are still
    adjustments, not new photos.
- **Searching specific first, then looser** (`photoRequestQueries`):
  - `"Pine Street" Pauls Valley brick`
  - `"Pine Street" Pauls Valley Oklahoma`
  - `"brick street" Pauls Valley Oklahoma`
  - `brick street Pauls Valley`
  - `brick street Oklahoma`
  - `brick street`

  It never falls back to the town's generic query. It stops early once a few photos match by their titles.
  Each query writes a `[photo-search] q=…` line.
- **Own photos first** (`findRequestedPhoto`, photo-request.server.ts): the site's own photos and the photos
  the other looks already show are checked too. A matching one beats Google.
- **Vision judges the subject** (`judgeSubject`): for each photo it answers whether the photo shows the named
  place, the subject, or neither, plus a 1-10 hero rating (minimum 5) and a few words on what it shows.
  - A photo that shows the request beats a prettier one that doesn't.
  - Without vision, the caption decides.
- **Never the same photo**: the current hero is excluded by URL and by perceptual hash (≤10 bits). Near-duplicates
  of each other are collapsed.
- **Honest wording**: the change line comes from `photoOutcomeNote` and the card label from `photoVariantLabel`.

  | Result | Card label | Change line |
  |---|---|---|
  | Named place found | `new photo: brick street (Pine St)` | — |
  | Subject found, named place not | `new photo: brick street (no Pine St found)` | "couldn't find Pine Street; used a brick street photo (…)" |
  | Nothing shows the subject | `new photo: closest to brick street` | "no brick street photo found; used the closest match: …" (taken from the subject searches, not a random site photo) |
  | Nothing found at all | — | the current photo is kept, and the line says so |

- **Logs**:
  - `[refine] photo request: subject “brick streets”, named “Pine Street” · planner said “downtown Pauls Valley” (kept the owner's words)`
  - `[photo-search] requested photo …`, then one `q=` line per query
  - `[photo] candidate …` for each photo checked, with its vision verdict
  - `[photo] requested “brick street (Pine St)” -> …` with the pick and the card line
- **Tests**:
  - `src/lib/preview/photo-request.test.ts` covers parsing, the merge, query order, the label, caption
    matching, honest notes, specific-first search, named over prettier, the quality minimum, skipping the
    current photo or a near-duplicate, own photos first, the closest match, and keeping the photo when nothing
    is found.
  - `scripts/card-edit-e2e.mjs` step 5 types Bob's sentence in Editorial's box. The mock search has nothing for
    Pine Street, so the expected result is a different brick-street hero labelled "brick street (no Pine St
    found)", the "couldn't find Pine Street" line, and the other cards byte-identical.

### Editing one look from feedback ("Make Dark Premium lighter", "Use editorials picture on dark premium")

When the refine feedback names a look, that look is EDITED in place instead of making three new ones (`previewRefine`, `look-edit.ts`, `look-edit.server.ts`). **Only that card changes**: same place, same name. The other two cards stay exactly as they were (same ids, same renders). The banner reads "Edited Dark Premium only, as you asked (round n of 5) … The other looks are unchanged."
- A look can be named by:
  - its name or style label, case-insensitive and fuzzy: "DARK PREMIUM", "dark-premium", "premium", "editorials", "editoral", "Playfull", "the bold one". Older sessions with creative names ("Night Courthouse") still resolve by those names AND by the style label;
  - a possessive ("editorial's picture");
  - its position ("the first one", "the middle one", "the last look");
  - a description ("the dark one", "the blue one");
  - "this one" / "the one I'm previewing" (the look open in the preview).
- A style word used as a wish is not a look: "make it more playful" names no look, so it makes 3 new looks.
- `findLookRefs` lists every look mentioned, with its position in the text. `findTargetLook` picks the target. The Grok planner (`planEdit`) can only confirm a look the owner's words refer to (name, label or position); it no longer needs the creative name.
- **Cross-look edits** (`findBorrow`): "Use editorials picture on dark premium", "use the first one's photo on the middle one", "give dark premium the editorial colors", "Dark Premium with the photo from Editorial", "put Playful's fonts on Editorial". The look after on/onto/to/for/into (or after give/make) is edited; the possessive one or the one after "from" lends its asset:
  - **photo:** the lender's hero image bytes and credit are copied; no new search and no AI image;
  - **colors:** the lender's palette becomes the new base, so later tweaks are computed from it;
  - **fonts:** the lender's fonts.

  The edited look keeps its layout, copy and name. Its card says "Changed: photo from “Editorial”". A borrow alone gives one look. A borrow plus a tweak ("…and make it lighter") gives three.
- Supported tweaks (`{type, amount: slight|medium|strong}`): lighten, darken, more/less contrast, saturate/desaturate, warmer/cooler, bigger/smaller text, more/less spacing, more color, less busy, daylight (round 8). The planner returns `{targetLook, adjustments, copy, photo}`; a regex reading handles common phrases ("a little too dark" = lighten slight) and is used when AI is off or fails.
- Everything else is kept: name, layout, fonts, photo, copy, sections. The palette is recomputed from the ORIGINAL palette plus cumulative levels (no drift over rounds): background/surface lightness moves in OKLCH, then text, muted and primary colors are re-picked to keep WCAG AA (text ≥ 7:1 where it was, never < 4.5:1). Over the hero photo, the dark overlay is reduced and the photo filter gets `brightness()`; the overlay never goes below what keeps white text at 4.5:1 over the measured photo (80th-percentile luma of the text area).
- A tweak gives three variations: as asked ("Dark Premium · lighter"), a half step more ("a bit lighter still") and a full step more ("noticeably lighter"). They replace ONLY the target card. The card shows the first one, with three chips to switch between them in place (`data-look-variants`). The name does not change. A green line says what changed ("Changed: lightened backgrounds and photo overlay (slight)").
- When a look is named but nothing applicable is asked ("Night Brick is great"), the box says so and the round is not used. Feedback that names no look keeps the old behavior (3 new looks with the feedback).
- Log lines:
  - `[refine] "<feedback>" -> edit Dark Premium only (style “dark-premium” | named “…” | photo from “Editorial” onto “Dark Premium”); unchanged: Editorial, Playful · adjustments [...] · borrow photo from Editorial · read by AI planner|wording`;
  - one line per edited look: `[refine] edited “Dark Premium” (old -> new id) lighter · borrowed photo from “Editorial” (id): {"lighten":1} · bg #0e1013->#1e2023 · scrim 0.774 (AA floor …) · photo brightness 1.11`.
- Copy/photo changes in an edit ("same but use the depot photo") use Google/web photos only; no AI image is generated in an edit.

### Every round is new (creativity)

Bob: "The first look is the same still. no creativity … all it did was change the order." Each round now draws from a wider pool and avoids what the owner has already seen:
- **Random seed per round** (`previewDirections`):
  - archetypes are picked at random from the business's five best fits (`archetypesFor(facts, variation, {seed, archetypes})`);
  - hero treatments are shuffled; the AI art director's pick is only one candidate, because a real model gives each archetype the same hero every time.
- **Six hero treatments** (`look-variety.ts`, CSS in `theme.ts`):
  - caption: split hero, captioned photo;
  - cinematic: full-bleed photo, side overlay;
  - collage: tilted frame, stamp;
  - **poster:** full-bleed photo, giant centered headline at the bottom;
  - **panorama:** big type first, a 21:8 photo strip under it;
  - **framed:** large photo on the left, copy card overlapping it.

  Header, buttons, footer and the below-the-fold recipe are kept distinct within a round.
- **The previous rounds** (`round-memory.server.ts`): the browser sends the ids of every look shown this session; the server reads them itself and passes them on:
  - the last round's archetypes, hero treatments, names and palettes go to `directionsFor`. A regenerated round prefers at least 2 new styles and new treatments. The AI prompt lists what was already shown ("must look VISIBLY different"). A palette too close to an earlier one gets its hue turned;
  - every earlier hero photo (image URL / source page plus a perceptual hash) goes in `plan.avoidPhotos`. Requested-scene photos ("brick streets") look 6 results deep and put already-shown photos last. A log line reads `[photo] look N: K photos shown in an earlier round moved behind M new ones`. Proactive searches give shown photos −8 ("shown in an earlier round") and add two more town queries (courthouse, landmark, aerial view, park, depot, festival).
- The owner's note is still honored in every round (the requested scene stays the subject).
- Log line per round: `[looks] round (regenerated): “Playful” playful/poster · … · previous round: “Editorial” editorial/caption · …`.

### Three looks that really differ

Bob's Pauls Valley run (on a2b92fb) gave three looks that were the same except for the wording. Each one had the same Wikimedia photo as a full-bleed hero, in the same layout. `look-variety.ts` now keeps the looks apart. `directionsFor` runs `diversifyDirections`, so each look gets its own:
- **hero treatment** (`heroStyle`), chosen by archetype in priority order:
  - **caption** (editorial / minimal): split hero with the text on a light panel and the photo in a frame with a caption (title and credit);
  - **cinematic** (dark premium): full-bleed photo with a strong side overlay, a low focal point and a tighter crop;
  - **collage** (playful / bold / warm): a color-block hero with the photo in a tilted, rounded, duotone frame, a second photo tile and a big stamp.
- **header:** solid bar, transparent overlay, or centered logo with the menu below. An overlay header with no photo behind it becomes a dark bar.
- **button shape:** square, outline or pill.
- **footer:** columns, minimal or statement.
- **below-the-fold recipe** (`layout`), applied by `arrangeSections` (it adds no new copy or facts):
  - *editorial*: statement, then a list of services, then the feature section;
  - *showcase*: feature, then a photo mosaic (gallery) when there are 3 or more photos, then image cards or a bento grid of up to 5 services;
  - *bold*: a services ticker (marquee), icon tiles, then process.

The AI art director is asked for a different `heroStyle`, header, buttons and footer for each look. If two looks still clash, `diversifyDirections` re-rolls. `lookSignature` and `similarities` compare the hero variant, header, buttons, section sequence and photo treatment. The tests require that the three Pauls Valley looks share none of these. The signature is saved in the preview record as `trace.layout`, and the card shows a "Layout: …" line.

**Several photos of the requested scene.** `findWebPhotos` returns up to 3 matching free-license photos (the site's own match counts first). The best match goes to the cinematic look, the next to the caption look, then the collage look (`photoRank`). With fewer photos than looks:
- when AI images are on, the extra look gets an AI photo of the scene;
- otherwise it shows the same photo in its own treatment.

Each look's "Photo:" line and footer credit name its own photo. A photo filed under the town's historic district (title or category) counts as downtown.

### When the form is sent

**Nothing is sent when the looks appear.** The email, website and note are collected up front and held in memory.

**When the visitor presses Choose this look**, the app does three things in order:
1. Builds every page of the chosen look.
2. Takes a picture of that look's homepage.
3. Sends Formcarry **once**.

The overlay reads "Building your site and preparing your picture…". It then switches to a green **"Sent! Check your email."** banner.

**One submission per preview.**
- The send is claimed before the first await, so double clicks are ignored.
- Choosing a different look later builds it, but does not send again.
- If Formcarry fails, the visitor can press Choose this look again to resend.
- If the visitor leaves without choosing, nothing is sent. Bob accepted this.

**What Formcarry receives:**
- `preview_url`: the chosen look's full site.
- `preview_pages`: that site's pages.
- `chosen_look`: the name and style, for example `Front Page (Bold photo-led)`.
- `change_requests`: the numbered feedback rounds, if any. The `note` field still carries the original note.
- `picture`, `picture_url` or `picture_error`: see below.

**The Create New Site wizard** follows the same rule when it shows looks. If no looks could be built, it sends the brief right away, as before, without a picture.

### Email Bot's instant reply (server webhook)

When the visitor presses Choose this look, the **app server** also posts the submission as JSON to Email Bot's instant-reply webhook (Email Bot routine "Instant reply to reimago.ai submissions"). This is in addition to the Formcarry submission, which is unchanged: same fields, still sent from the browser with the picture attached.

How it is sent:
- The browser calls `notifyReplyWebhook` (`src/lib/reply-webhook.functions.ts`) right after the picture is stored. It does not wait for the answer, so "Check your email" never depends on it.
- The server checks that the look exists on it and is rate-limited per IP (20 per hour). It then posts with `sendReplyWebhook()` (`src/lib/reply-webhook.server.ts`).
- The webhook URL and key stay on the server and never reach the browser bundle.

The payload is one JSON object; every value is a string:

| Field | Value |
|---|---|
| `submission_id` | `reimago-<made id>-<look archetype>`, e.g. `reimago-9fbd8da257ef404c-editorial`. Set by the server from the chosen look and the same on every retry, including when the visitor presses Choose again after a Formcarry failure, so Email Bot can dedupe. Also sent as the `Idempotency-Key` header. |
| `email`, `website`, `note` | The form's values; `website` is the bare domain, as in Formcarry. Create mode sends the brief's domain and its "anything else" text. |
| `preview_url`, `preview_pages` | Same text as the Formcarry fields: one `Title: URL` per line. The server rewrites each `/made/<id>` URL to an absolute public host (never `*.vercel.app`, never root-relative). If no public host is known, that host is `DEFAULT_PUBLIC_ORIGIN` (currently `https://reimago-test.grok.me`; change the constant to move to `https://reimago.ai` later). Email Bot should use these URLs as-is and must not prefix them with Origin, Referer, or a Vercel deployment host. |
| `chosen_look`, `change_requests` | Same text as the Formcarry fields: change requests are numbered rounds, `""` when none. |
| `picture_url` | `https://<public host>/made/<id>/img/capture` (or `DEFAULT_PUBLIC_ORIGIN/…`, currently `https://reimago-test.grok.me/…`, if no public host is known), only when the server has the stored picture. |
| `picture_error` | Set when no picture was stored. |
| `submitted_at` | ISO time, set by the server. |

Request rules:
- Headers: `Content-Type: application/json` and `Authorization: Bearer <REPLY_WEBHOOK_KEY>`. If the key already starts with a scheme word and a space (`Bearer …`, `Basic …`), it is sent as-is.
- Timeout: 10 s.
- Retry: once, on a network error, timeout or 5xx. A 4xx is not retried.
- Logs: one line per attempt, with the submission id, the webhook host and the status code (`[reply-webhook] sent … : 200` or `… failed: 503 (attempt 1)`). The key and the URL path are never logged.
- If `REPLY_WEBHOOK_URL` or `REPLY_WEBHOOK_KEY` is unset (or the URL is not https), nothing is sent and nothing is logged. Plain http is accepted only for localhost tests.

Tests:
- `src/lib/reply-webhook.test.ts` runs against a local endpoint and covers the header, the as-is scheme, the payload, skipping, retry rules, the timeout, no key in the logs, and dedupe-id stability.
- `scripts/reply-webhook-e2e.mjs` (with `scripts/mock-reply-webhook.mjs`) runs the real flow: Formcarry is intercepted and fails once, and the visitor presses Choose again. Both webhook posts carry the same `submission_id`, and the mock checks the Authorization header and every field.

### The lead picture (Formcarry `picture`)

The lead email also gets a PNG of the **chosen** look's homepage, as the old flow did. It is taken after the look is built, so it shows the polished homepage.

- **How it's made.** The browser does the capture; no server-side Chrome is used, so it works on Vercel.
  - The page is loaded in a hidden, same-origin, unsandboxed iframe at 1280px wide (`src/lib/preview-picture.ts`). The visible preview iframes are sandboxed, so their DOM can't be read.
  - It waits for images and fonts, and freezes animations so the finished state shows.
  - `modern-screenshot` then draws the top of the page to PNG at 1280×(page height, at most 2400). If that comes out at 9.5 MB or more, it draws 1280×720 instead.
  - The overlay shows "Preparing your picture…" while this runs, usually 1–3 seconds. It gives up after 30 seconds.
- **No tainted canvas.** Preview photos are already same-origin (`/made/$id/img/…`). Anything the page still hotlinks, mainly SVG logos, is fetched through `/made/$id/img/remote?u=…` (`remote-image.server.ts`). Google Fonts are CORS-enabled and embedded by the library.
  - The proxy only fetches URLs that the stored homepage itself shows as `<img src>`. It is not an open proxy.
  - Fetches go through `fetchLogoFile`, which refuses private hosts and caps files at 2 MB.
- **Fields sent.**
  - `picture`: the PNG, named `<domain>.png`.
  - `picture_url`: a stored copy at `/made/$id/img/capture`, when it was 4.2 MB or less as base64. Above that, the file is only attached.
  - `picture_error`: the reason, if the capture failed. The lead is still sent, with the links, and capture never blocks it.
- **Formcarry plan.** The plan must allow file uploads. The old flow already relied on this.

### The section library

The AI never writes HTML. It returns JSON sections, and trusted templates render them:

- hero variants: split, full-bleed photo, oversized type, and the inner-page hero;
- stat bar and marquee;
- icon / image / bento / list service grids;
- feature split and process steps;
- a CSS-only scroll-snap review carousel and before/after;
- gallery, statement quote, `<details>` FAQ, gradient CTA band, and a contact block with a map link and the Formcarry form;
- three footer styles.

Design tokens become body classes: archetype, radius, button style, header, footer and motifs (grain, thin rules, oversized numbers, diagonal cuts, blobs, underline marks, grid lines, glow, outlined type, stamp badges). Scroll-reveal animations are pure CSS (`animation-timeline: view()` inside `@supports`) and are off for `prefers-reduced-motion`. Preview pages still have no JavaScript (`script-src 'none'`).

### Safety (unchanged rules, enforced in `sections.ts`)

- Text is escaped; `*word*` becomes emphasis and is the only markup the AI can use.
- Phone numbers and emails not found on the real site are removed.
- Stat numbers must appear in the scraped facts or the stat is dropped.
- Reviews must match a real testimonial or they are replaced by the real ones (or the section is dropped).
- Images must be stored images for that site. Links must be pages of the preview.
- The contact form posts to Formcarry with `mode=preview_contact`, `preview_site`, `preview_id` and the `_gotcha` honeypot.

### Host time limits

Serverless functions cannot keep working after they respond, so there is no background job. Instead the browser drives four short requests:

1. read;
2. directions;
3. three looks in parallel;
4. finish.

Each request is budgeted to about 85 s (`PREVIEW_STEP_BUDGET_MS`); slow AI or image calls fall back to deterministic sections, real photos or placeholders. On Vercel set the function `maxDuration` to at least 90 s (the Pro plan allows 300 s). The Custom Design steps (`previewImagine`, then `previewCustom`, mockup 60 s + vision build 90 s + art) need **at least 160 s**, so set `maxDuration` to 160–300 s for the server functions when the Custom Design is on. Expected real-AI timing (not yet measured with real keys):

- 20–40 s for looks (dominated by image generation);
- 20–40 s for the finish step.

### Round 10: two big choices, Build a New Site, Stop, the progress ring, submissions you can trace

**A. The two choices (Bob's copy).** The top of the form now has exactly two large orange buttons: **Reimagine My Site** ("Let AI make it Better" / "Lower your cost") and **Build a New Site** ("Use Yours or Get a Domain, Email, Hosting"). A two-sided arrow with "Pick one" sits between them. It turns vertical (↕) on phones, where the buttons stack. They are buttons, not checkboxes: the chosen one turns deep orange (#a65400) with white text, a ring and a shadow, and the other stays light orange (#fdd9a0) with dark ink text. They form a radio group (`role="radiogroup"`, each `role="radio"` + `aria-checked`), and the arrow keys move the selection (`ModeChoices` in `src/components/new-site-form.tsx`). The old "Register a Domain" choice and the long Create-a-New-Site wizard are no longer shown on the home page. Their code is kept.
- **Reimagine My Site** is the URL flow, unchanged, plus the domain check and Stop below.
- **Build a New Site** has no URL. It asks for the business name, what it does and who it serves, the city/area (optional), style notes (optional), a logo (optional; PNG/JPG ≤1.5 MB, stored with the previews by `previewUploadLogo`), and the domain: **"I have a domain"** (a text field) or **"Get me a domain, email & hosting"** (the choice is only recorded; nothing is bought or registered). `briefForFacts` (`src/lib/new-site.ts`) maps the answers to the brief keys `factsFromBrief` already reads. From there it is the same pipeline: the same three looks, with Grok copy, Imagine art and the Custom Design's Imagine-mockup-then-build. Google Images is still the last resort. Card boxes, refine, preview and Choose this look work the same. The card says "Art: made by Grok Imagine for your new site". Nothing is tied to one business type.
- **Formcarry** gets `mode=reimagine` or `mode=new_site`. For a new site it also gets `business_name`, `what_and_who`, `location`, `style`, `domain_choice` (`have_domain` / `get_domain_email_hosting`), `domain`, `logo_url`, the `logo` file and (when there is a logo) `logo_source` (`upload` or `ai`). The reply webhook gets `mode` (and, for a new site, `business_name`, `domain_choice` `have`/`get`, `domain`).
- **Phone layout:** under 768 px the hero section is one column. Before, the form was squeezed to about 100 px beside the 250 px wordmark.

**B. Fix list.**
1. **No file names as captions.** `isFilenameLike` (`site-photos.ts`) spots alts like "background fx dji still004 dji still", "IMG_2041" or "hero-bg-2x.jpg". The card and the hero `alt` then use what Grok vision saw (`visionSubject`), or no caption at all.
2. **Signature-only sites:** the Custom Design plans a hero piece "REIMAGINE THE SIGNATURE" with the signature graphic as the Imagine reference. The page uses that piece instead of the flat file, and the card reads "Art: your rocket, reimagined by Grok Imagine". If Imagine fails, the original file is the hero (never Google).
3. **One-photo sites:** the Custom Design no longer copies the site's only photo, which is already the Editorial hero, into its own hero. Imagine makes its hero art instead (`[design] one usable photo on the site …`). The builder also treats another look's hero photo as taken for the Custom Design when Imagine is on.
4. **Stop:** the overlay has a **Stop** button (round 1, new site, card edits and refines). It aborts the browser's server-function request, and the server sees the request's AbortSignal (`src/lib/abort.server.ts`). Page fetches (`fetchPage`, the scrape queue) and AI/Imagine calls (`ai-provider.server.ts`) stop, and the next steps are never started. The server logs `[cancel] <step>: the visitor pressed Stop after Ns`. The form comes back with every field (and the card's typed change) intact: "Stopped. Nothing was sent…". **Domain check:** before Reimagine starts, `checkSiteReachable` does a DNS lookup plus HEAD/GET within about 3 s. An unknown name gets "We couldn't find <host>. Check the spelling…" (`[domain-check]` log). A site that resolves but answers slowly still goes ahead.
5. **Progress ring:** the clock spinner is replaced by a 24-segment ring with %, filled by elapsed time ÷ the server's rolling average (last 20 finished renders) for that kind: `round1`, `edit` or `newsite` (`render-times.server.ts`; Postgres `render_times` when DATABASE_URL is set, else a JSON file). It is capped at 95% until the work is done. Stopped and failed runs are not recorded. Logged as `[timing] render <kind> finished in Ns`.
6. **Status copy:** stage-tied lines rotate every 3.5 s (`src/lib/status-copy.ts`), for example "Knocking on your site's door…", "Reading your site…", "Hunting down your best photos…", "Sketching three fresh looks…" and "Polishing the details…". New-site variants ("Getting to know your business…") and edit variants ("Making that change…") follow the same rule.
7. **Submissions you can trace:** every Choose this look logs `[submit] Choose this look: look <id> “<name>” (mode=…) → posting to Formcarry`, then `[submit] Formcarry … : 200 sent` or `FAILED <code> (<reason>)`. The browser reports these through `logSubmit`, with status and outcome only. The webhook logs every skip with its reason (`[reply-webhook] skipped look … : not configured (REPLY_WEBHOOK_URL=false REPLY_WEBHOOK_KEY=true)`, rate limited, or look not stored) and every non-delivery with its status. `[env] keys present … REPLY_WEBHOOK_URL=… REPLY_WEBHOOK_KEY=…` is logged on the app's first request (Nitro middleware `server/middleware/env-log.ts`). **Causes found:** (a) the lead was sent only once per visit, so after one look had been sent (or claimed), choosing another look, or the same look after an edit, was silently skipped and still showed "Sent!". Now each chosen look is sent once. (b) A Formcarry failure kept "Sent" hidden but the state stayed "sent". Now a failure shows the error with Formcarry's code and frees that look to be resent. (c) The published app logged nothing when `REPLY_WEBHOOK_URL`/`KEY` were missing, so "never reached the webhook" could not be told apart from "not configured". Now it logs the reason. Note: the stand-in webhook used to reject `design_mockup_url` as an unexpected field. If Email Bot's real webhook checks fields strictly, it must accept the optional `design_mockup_url`, `mode`, `business_name`, `domain_choice` and `domain`.

**Tests:** `src/lib/new-site.test.ts`, `src/lib/status-copy.test.ts`, `src/lib/render-times.test.ts`, and the file-name caption cases in `photo-request.test.ts`. The e2e scripts are `scripts/new-site-e2e.mjs` (both button states on desktop and phone, keyboard, the new-site form with logo, three looks, a card edit, preview, Formcarry fields, webhook `mode=new_site`), `scripts/stop-ring-e2e.mjs` (bad domain, ring filling, rotating copy, Stop with inputs intact and `[cancel]` logged, a card edit stopped with its text kept; `FAKE_SLOW_MS` slows the stand-in AI) and `scripts/reply-webhook-e2e.mjs` (now also checks `mode=reimagine` and that a failure never shows Sent). Screenshots are in `/workspace/live-preview-shots/round10/`.


### Round 10b: Have AI make one (Build a New Site logo)

Beside the optional logo upload is a **Have AI make one** link (`LogoField` in `src/components/new-site-form.tsx`). It uses the answers already on the form (business name, what it does, city/area, style notes, and the domain if they chose "I have a domain") and asks Grok Imagine for about three marks to choose from. Nothing is hard-coded to one business type.
- The first option is a **styled wordmark** of the business name, or of the domain if that is all they entered. The others are a simple **icon + name** and a small **emblem**. Prompts ask for clean, legible marks on a plain or transparent-looking background, with no extra words or mockups (`logoSpecs` in `src/lib/preview/ai-logo.ts`). `previewMakeLogos` stores them and returns their URLs.
- If there is no name and no domain yet, a short hint asks them to enter one first. A compact progress ring (the same segmented ring as Round 10, smaller) and lively lines ("Sketching a wordmark with your name…") show while it runs, with a **Stop** button that cancels the request (`[cancel] logo: …`). **Make more** adds another batch; **Upload a file instead** returns to the file input and clears an AI pick.
- Picking a tile selects that mark as the logo, exactly as if it had been uploaded: it is used in all three looks, sent to Formcarry as the `logo` file and `logo_url`, with `logo_source=ai`. A failed Imagine run shows a clear message and leaves the upload available. If Imagine is not configured, the message says so.
- Logs: `[logo] making 3 options for "Glow Studio" (wordmark, icon_name, emblem)`, one line per option (size, type, KB, seconds, or `failed (…)`), then `[logo] done: 3/3 in 12.4s`. No secrets.
- **Stand-in for tests:** `PREVIEW_MOCK=1` does not call Imagine; it paints lettered stand-in PNGs of the name (`standInLogoPng` in `ai-logo-standin.ts`). The fake AI server answers logo prompts (`FAKE_LOGO=fail` to test a failure) and does not apply the usual "no text / no logos" warning. `PREVIEW_LOGO_DELAY_MS` (optional, tests only) holds the ring on screen long enough to screenshot and press Stop.

**Tests:** `src/lib/preview/ai-logo.test.ts`. E2E: `scripts/ai-logo-e2e.mjs` (hint, ring, three tiles including a wordmark, pick, three looks, Formcarry `logo_source=ai`). Screenshots: `/workspace/live-preview-shots/round10b-logo/`.


### Round 10d: Add more details (optional expander)

Build a New Site stays the **quick single page** (name, what it does, area, style, logo, domain). An **Add more details** link (`MoreDetails` in `src/components/more-details.tsx`) is collapsed by default. Opening it brings back the useful optional fields from the old step-by-step wizard, for anyone with more to enter. Nothing is required, and nothing is tied to one kind of business.
- Fields: services/offerings (one per line), pages you want (chips), phone, business email, address, hours, social links (one per line), photo uploads (PNG/JPG/WebP, up to 12, stored by `previewUploadPhotos`), main goal and features (chips), industry, who you serve, brand color, current website, up to three sites you like plus a note, words you already use, anything else, and optional file/video links.
- Whatever they enter is mapped by `briefForFacts` / `factsFromBrief` into the same `SiteFacts` the looks already use: services and copy, the contact block (phone, email, address, hours), footer social links, planned pages, and their uploaded photos in `facts.images` (preferred over Imagine art, same as a scraped site's own photos). Uploaded and AI logos are recognized as this app's stored images (`own-image.ts`) and read from the store, not over the network.
- Formcarry and the reply webhook get the extra fields only when they are filled (`extraLeadFields`: `services`, `hours`, `pages`, `phone`, `contact_email`, `address`, `social`, `photo_urls`, `goal`, `features`, and the rest). Photo files are attached as `photos` / `photos_N`. The stand-in webhook accepts these as optional strings.

**Tests:** `src/lib/new-site.test.ts` (round 10d), `src/lib/preview/own-image.test.ts`. E2E: `scripts/more-details-e2e.mjs` (collapsed by default, extras + a photo, three looks, Formcarry fields). Screenshots: `/workspace/live-preview-shots/round10d-details/`. The published footer stamp falls back to `RELEASE.txt` (`r10d`) when the host builds without `.git`.


### Round 10e: marketing bubble; white-label header and brand color

The Reimago illustration that sat to the left of the landing form is gone. In its place is a rounded speech-bubble card (`MarketingBubble` in `src/components/marketing-bubble.tsx`) with a short headline and benefit checkmarks. Copy is generic (no product name or logo), so a white-label clone can leave the bubble alone. On a phone the bubble stacks **above** the form; the form is never squeezed beside it. Accents use the brand color.
- Headline: **FREE to start**
- Save cost — lower your website bill
- Update your site automatically, any time you want
- AI-designed in minutes
- Domain, email & hosting available

A clone edits **three keys** in `src/lib/brand.ts` (`BRAND`):
- `name` — domain-name text in the top header (default `"reimago.ai"`, shown as styled text; the last `.…` takes the brand color).
- `logoUrl` — optional small header logo (default `""`). When set, it appears beside the name at a fixed max height of about 36px (`object-fit: contain`). No large logo slot.
- `color` — the single brand color (default `#f89800`, the current orange). `SiteShell` sets the `--brand` CSS variable from this. Dark, light, wash, hover, glow and shadow shades are derived in `src/styles.css`. That variable drives the bubble, the mode buttons (selected / unselected / ring), the progress ring (via `accent`), and accent links. Do not hard-code the orange hex elsewhere.

The header/nav logo is this `name` + optional `logoUrl`. The footer illustration is unchanged. Form behavior is unchanged.

**Tests:** `src/lib/brand.test.ts`. E2E/screenshots: `scripts/marketing-bubble-e2e.mjs`. Screenshots: `/workspace/live-preview-shots/round10e/`. Published footer stamp: `RELEASE.txt` (`r10e`) when the host builds without `.git`.


### Round 10f: card thumbnails never show a broken-image icon

On the published app, cafe501.com and webhero.com came back with three look cards whose titles, descriptions and palettes were fine, but the homepage thumbnail was a blank grey box with a broken-image icon (same symptom as the earlier webhero run). The card thumbnail is a live, scaled-down iframe of the look's homepage. It was loading the **absolute** URL built with `publicBase()`, which trusted the request `Referer`. A Referer from another site (or an `http:` URL on an https app) made the iframe point at the wrong host or get blocked as mixed content, so the grey placeholder showed through. Images inside a page that *did* load could also break (document-relative `id/img/name` hrefs fail if `/made/<id>` is redirected to a trailing slash).
- Card thumbs and the live preview now load a **same-origin** `/made/<id>` path (`displayLookPath` in `src/lib/preview-display-url.ts`), including the path-based preview prefix when needed. `publicBase()` still builds share/email links but **ignores a foreign Referer** and will not downgrade https to http (`src/lib/public-base.ts`).
- Preview page and image links are root-relative (`/made/<id>/…` or `/<prefix>/made/<id>/…`), so they work with or without a trailing slash.
- If the iframe cannot be read, the page is missing, or every image on it failed, the card walks stored fallbacks (hero, Imagine mockup/art, then the owner's photos) and finally a palette placeholder with the look name — never a broken-image icon. Each failure logs a `[thumb] look <id> “Name”: <reason>` line (reason and src only, no secrets) via `logThumb`.
- A card change like **“Make it yummy”** (the card's “What would you change?” box, or the form's style notes) is read as a request for an **appetizing food** hero, even when the owner didn't say “change the photo”. The edited card keeps a visible thumbnail; the hero is replaced with a food photo (search, then Imagine, then a mock stand-in when `PREVIEW_MOCK=1`).

**Tests:** `src/lib/public-base.test.ts`, `src/lib/preview-display-url.test.ts`, `readPhotoRequest("Make it yummy")` in `src/lib/preview/photo-request.test.ts`, style-notes path in `src/lib/preview/owner-request.test.ts`. E2E: `scripts/blank-thumb-e2e.mjs` (cafe501.com / webhero.com, then “Make it yummy” on the first card). Screenshots: `/workspace/live-preview-shots/round10f/`. Published footer stamp: `RELEASE.txt` (`r10f`) when the host builds without `.git`.

### Round 11: "Pick your domain" pop-up (Build a New Site + "Get me a domain, email & hosting")

When the owner chose **Get me a domain, email & hosting**, a **Pick your domain** pop-up opens as the three looks appear (and a chip under the looks reopens it: "Pick your domain" / "Change domain").

- **Flow:** Grok (XAI_API_KEY) invents ~14 short brandable names from the business name, what it does, area and style → one availability call to the Webhero/LogicBoxes proxy → the pop-up lists the **available** ones (.com first, then the other allowed endings); taken and premium names are tucked into a greyed "Not available (n)" list. Select one → **Use this domain**.
- **Nothing is registered or bought.** The pick is stored in the page and sent with the lead as `chosen_domain` + `domain_status=selected_not_registered` (Formcarry and the reply webhook; `domain_choice` stays `get_domain_email_hosting`). With no pick: `chosen_domain=""`, `domain_status=not_selected`. The UI says "We'll reserve it at checkout". There is no registration call anywhere (`domains/register.json` is never sent); `src/lib/domain-checkout.server.ts` stays the future cart hook.
- **Try again** makes a fresh batch and never repeats a name already shown. **Have one in mind? Type it** + **Check**: no ending → `.com` added ("We added .com"); an ending that is not live yet → "`.biz` isn't offered yet. Here's the .com version." (and the .com version is checked); a taken name → close AI variants (checked too).
- **Progress ring + Stop** (brand color) while working; mobile bottom-sheet layout.
- **If the check can't run** (token missing on the published app, proxy down/timeout): the pop-up says **"Can't check availability right now"**, still lists the ideas marked "Not checked", and logs `[domain] check unavailable: <reason>`.
- **The Webhero call** (reused, unchanged contract in `attachments/LOGICBOXES-REMOTE-FOR-BOB.md`): `POST $LOGICBOXES_PROXY_URL` (default `https://secure.webhero.com/api/logicboxes.php`), header `X-API-Key: <token>`, body `{"env":"live","method":"GET","endpoint":"domains/available.json","params":{"domain-name":[…],"tlds":[…]}}` (parallel arrays, all names in one call, 12 s timeout, 2 attempts) — `checkDomainList()` in `src/lib/logicboxes.server.ts`. Only `status: "available"` without `costHash` is offered. The proxy does not return a price, so the pop-up says the price is shown at checkout.
- **Allowed endings: one list.** `src/lib/domain-config.ts` → `DOMAIN_TLDS` (default `com, net, org, co`). Webhero is adding more endings that are not live yet; when one goes live add it there, or set the optional server env var `DOMAIN_TLDS` (comma list, e.g. `com,net,org,co,biz`; it replaces the default, first = preferred). AI ideas and the typed check never go outside the list.
- **Env:** token `Onesite_Domains_API` (also read as `ONESITE_DOMAINS_API` / `LOGICBOXES_PROXY_TOKEN`), optional `LOGICBOXES_PROXY_URL`, optional `DOMAIN_TLDS`; `XAI_API_KEY` or `REIMAGO_GROK_API_KEY` for AI ideas (without it, name-based ideas are used and logged). The once-per-instance `[env]` line now also prints `DOMAIN_CHECK=true|false DOMAIN_TLDS=com,net,org,co(default|env)`.
- **Logs:** `[domain] AI ideas: N valid of M in Xms`, `[domain] proxy attempt 1/2: HTTP 200`, `[domain] checked N name(s) in Xms: A available, T taken, P premium (hidden), U unknown`, `[domain] batch K: …`, `[domain] typed "x.com" is taken; …`, `[domain] check unavailable: <reason>`. Never the token or any key.
- **Local tests:** `PREVIEW_MOCK=1` uses a stand-in check (about one in three taken; names ending taken/google/example… are taken); `PREVIEW_DOMAIN_MOCK=unavailable` simulates "can't check"; `PREVIEW_DOMAIN_MOCK=live` sends the mock run through the real proxy code (point `LOGICBOXES_PROXY_URL` at a fake); `PREVIEW_DOMAIN_DELAY_MS` slows the mock so the ring can be screenshot.

**Tests:** `src/lib/domain-ideas.test.ts`. E2E: `scripts/domain-pick-e2e.mjs` (screenshots in `/workspace/live-preview-shots/round11/`). Footer stamp `r11`.

### Round 12: back-end control panel, first section: Leads (secret admin path)

**How leads flowed before:** the browser posted the form straight to Formcarry (`postFormcarry`) and, in parallel, a server function sent the Email Bot reply webhook (`notifyReplyWebhook`, `REPLY_WEBHOOK_URL`/`KEY`). Nothing was stored on our side except log lines, so the only copies lived in Formcarry and Email Bot.

**Now:** every "Choose this look" first calls `saveLead` (`src/lib/leads.functions.ts`) and stores the lead server-side **before** Formcarry is posted, so a Formcarry or webhook failure never loses a lead. Then the Formcarry outcome (`logSubmit` with the lead id) and the reply-webhook outcome (`notifyReplyWebhook` with the lead id) are written back per pick. One visit = one lead (client-made visit id `lead.current.visitId`); every look chosen in that visit is another pick on the same lead (a re-send of the same look replaces its pick and keeps its delivery statuses). Stored: id, created_at, mode, name (business name for new sites; the form has no person-name field), email, phone (the optional business phone), site address or business, what / area / style, domain choice + picked domain + `domain_status` (`selected_not_registered` / `owned` / `not_selected`), logo source + url, change requests, all looks shown (name + url), picks (look, preview url, pages, time, Formcarry status, webhook status), every "Add more details" extra, utm_* / ref / gclid / fbclid / referrer / landing page (kept for the tab session, `src/lib/attribution.ts`), user agent, country (`x-vercel-ip-country`; the IP itself is not stored), lead status (new / contacted / won / lost) and notes. Spam: the honeypot stores nothing; `saveLead` is rate limited per IP.

**Storage (no new service):** the app's own Postgres through `getSql()` (`src/lib/leads.server.ts`, table `leads`, created on first use like `preview_sites`). On the published app `DATABASE_URL` is injected by the platform, so leads survive republishes and restarts. Without it (workspace preview, local) the embedded PGLite keeps them in memory only and the panel shows a warning. `[env]` shows `LEADS_STORE=postgres(DATABASE_URL)` or `memory(no DATABASE_URL)`.

**The control panel is secret and separate from customer login:**
- It lives only at `/<ADMIN_PATH>` (env `ADMIN_PATH`, 8-80 letters/digits/`-`/`_`, e.g. `cp-` + a long random string). `/admin`, any other path, and any sub-path are the site's normal 404 (the page loader throws `notFound()` before anything admin-shaped renders; the title/meta are only set after the gate passes). If `ADMIN_PATH` or `ADMIN_PASSWORD` is unset or unusable the admin does not exist at all. There is no link to it anywhere, and it is not in a sitemap or `robots.txt` (the site has neither). Pages and the API send `noindex`, `no-store`.
- Auth is its own module: `src/lib/admin-auth.server.ts`. Password = env `ADMIN_PASSWORD` (constant-time compare). Session = HMAC-signed, httpOnly, SameSite=Strict, `Secure` on https cookie **`rmg_admin`**, scoped to `Path=/<ADMIN_PATH>`, 12 hours, signed with `ADMIN_SESSION_SECRET` (16+ chars; if unset, derived from the password + path, so changing either signs everyone out). Login: 5 wrong passwords per client per 15 minutes then 429. POSTs need the `x-rmg-admin: 1` header. The admin API is under the same secret prefix (`/<ADMIN_PATH>/api/...`, `src/routes/$cp.api.$.ts` -> `src/lib/admin-api.server.ts`) and needs the session.
- Customers: `src/lib/customer-auth.server.ts` is only a documented stub (cookie `rmg_customer`, public `/login` and `/account`, its own secret). Nothing is built; the two logins never share a cookie, a secret or a module, and the Better Auth stack in `src/lib/auth/*` is left for customers.
- Panel: left nav (Leads; Orders, Domains, Settings greyed "soon"), leads newest first (America/Chicago), search, mode/status/date filters, row -> detail drawer (thumbnails, preview links, status, notes), CSV export (spreadsheet-formula safe), brand color via `--brand`, phone layout (cards instead of a table).
- Logs (never a value): `[lead] saved <id> mode=… picks=n store=…`, `[lead] <id> formcarry=sent 200` / `webhook=sent 200`, `[admin] enabled at the secret path` or `[admin] disabled: <reason>`, `[admin] login ok|FAILED (client <hash>)`, `[admin] logout`, `[admin] lead <id>: status … -> …`, `[admin] csv export: n leads`. `[env]` also lists `ADMIN_PATH`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `FORMCARRY_API_KEY` true/false.
- **Backfill of older leads (not built):** Formcarry's API can list past submissions (`GET https://api.formcarry.com/v1/forms/NipZS0fF4w4/submissions`, `Authorization: Bearer <key with submissions:read>`, cursor paging). It needs an API key named `FORMCARRY_API_KEY` that Bob would add himself; the import button is not built until that key exists to test against.

**Tests:** `src/lib/leads.test.ts`, `src/lib/admin-auth.test.ts`. E2E: `scripts/admin-e2e.mjs` (start a fresh server with `PREVIEW_MOCK=1`, `ADMIN_PATH`, `ADMIN_PASSWORD`, the mock reply webhook; screenshots in `/workspace/live-preview-shots/round12/`). Footer stamp `r12`.

### Round 12b: first-run /setup (create a password when you install)

White-label customers should not have to set secret env vars just to get a control panel. If the install is **unclaimed** (no complete `ADMIN_PATH` + `ADMIN_PASSWORD` in the environment, and no `admin_settings` row in the database), visiting **/setup** shows a one-time form: owner email, create a password (min 10 characters, confirm), and optional brand name + color (pre-filled from `BRAND`; stored on the admin record, not yet applied to the public site). There is no link to /setup from the site (so a stranger is less likely to find a fresh install). After setup, /setup is the normal 404.

On submit the server hashes the password with Node's built-in **scrypt**, generates a random secret path (`cp-` + 32 hex characters) and a session secret, stores them in Postgres (`admin_settings`, a single row; the first successful insert wins, later attempts 404), signs the owner in, and shows a **Save this address** screen with the full admin URL, a Copy button, and a note to bookmark it. Log: `[admin] setup completed` (never a path, password, or secret).

**Env still wins:** a complete `ADMIN_PATH` + `ADMIN_PASSWORD` on the server always takes precedence over the in-app record (the env path and password are used together; the in-app path is a 404 while env is set). That is also **how an owner recovers** a lost address or password: set those two (and optionally `ADMIN_SESSION_SECRET`) in the environment, republish, sign in at the env path, then remove them to go back to the in-app login. reimago.ai already has the env vars set, so /setup there is a 404 and the existing login keeps working.

**Optional `SETUP_CODE`:** if set, the setup form requires that code (default off). Use it to make a fresh install harder for a stranger to claim.

**No `DATABASE_URL`:** /setup is still reachable while unclaimed, but it refuses with a clear "Setup needs a database" message — a password cannot be saved in the memory store.

**Settings** is now a real section (Orders and Domains stay greyed): it shows the admin address with Copy, Change password, and "Get a new admin address" (the old URL then 404s). While env is in charge those actions are hidden and a short explanation is shown instead.

**Tests:** `src/lib/admin-setup.test.ts` (plus the existing admin-auth tests). E2E: `scripts/admin-setup-e2e.mjs` (unclaimed /setup → save screen → login → change password → regenerate path → /setup 404; memory-store refusal; env override). Screenshots in `/workspace/live-preview-shots/round12b/`. Footer stamp `r12b`.

### Round 13: Jason's test — never a dead end, period looks, no public Cursor hand-off, honest "check your email"

Bob's tester Jason asked Reimagine for "make this site look like it is from the late 90s or early 2000s" and got "that page did not include enough public text to build from"; he also got "Sent, check your email" with no email, and found a public "Hand off to Cursor" button.

**1. Reimagine never stops on a thin site.** The old rule (`scrapeSite`, `scrape.server.ts`) threw when no crawled page had a paragraph of 40+ characters (only `<p>/<li>/<dd>/<blockquote>` counted) and the homepage had no meta description. That wrongly stopped JS shells, text-in-`<td>`/`<font>` table sites (spacejam.com/1996 was a real dead end), image-heavy sites and anything behind a bot wall. Now:
- **Broader text** (`readableLines`): paragraphs first (unchanged for normal sites), then any block text (div/td/section/br lines), then `<noscript>` copy (not "enable JavaScript"), then sentence-like strings inside `__NEXT_DATA__`, `application/json` / JSON-LD blocks and `window.__INITIAL_STATE__` / `__NUXT__` / Squarespace-style assignments (`embeddedStrings`: no urls, css or ids).
- **Deeper crawl** when the pages read hold under 200 characters: `/sitemap.xml` (and the first child sitemap of an index) ranked by about/menu/services/contact, then `/about /about-us /menu /services /contact /our-story /products /gallery`; time-boxed (at most 8 s extra). No paid headless renderer.
- **Still thin** (no readable text anywhere and no description): with a note (or typed details) the looks are built from the note + the site's photos, colors and logo, with a soft notice ("… has very little text we can read, so these looks are built from your request plus the site's photos, colors and logo"). With nothing at all, the form shows an inline **"Tell us a bit about the business"** field with **Build it from this** and **Skip: just use the site's photos and colors** (the visitor never sees an error). The sentence goes into the facts (description/about) and into the lead note.
- **Other dead ends** (a 403/bot wall, empty page, timeout, a domain that doesn't exist) keep their friendly message and now also show **Build from your note instead**: nothing is fetched, the facts come from the address, the note and one typed sentence (`noteOnlyFacts`). A read that ends this way does not use up the visitor's 6-an-hour allowance (`refundRateLimit`).
- `previewRead` takes `details` and `mode` (`normal | allow-thin | note-only`) and returns `needsDetails` / `canBuildFromNote` on failure. `facts.thin` marks these builds.

**2. Period looks** (`src/lib/preview/era-style.ts`). "90s", "late 90s", "early 2000s", "2000s", "Y2K", "Geocities", "retro", "web 1.0", "old internet", "Windows 98", "nineties" (→ `web90s`) and "brutalist" (→ `brutalist`) are read from the note and feedback rounds (latest first; "not retro" is respected). They (a) add an explicit **ERA DIRECTION** block to every AI prompt (`ownerRequestRule`, and the Custom Design brief and page prompts via `withEra`), and (b) are forced onto the three template looks by `applyEra()` after the AI answered, so it works even when the AI ignored the request: each look gets a different variant (Web 1.0 / Geocities Party / Y2K Portal; Raw HTML / Concrete / Hazard), its palette, square buttons, sharp corners and no modern motifs. `eraCss()` paints it under `body.era`: system fonts (Times New Roman, Verdana, Comic Sans, Tahoma, Courier, Impact), Win-98 outset bevel buttons (glossy for Y2K), ridged table-style boxes, a plain title-bar header, a starfield tile for Geocities, no animation, and a "Best viewed in any browser" footer. `DesignDirection.era` survives the browser round trip (`cleanEraTag`). When the owner asks for something vintage (or an era), vintage photos are not off-topic any more (`wantsVintage` in `heroBrief` and the vision rating prompt).

**3. No public Cursor hand-off.** The "Hand off to Cursor" / "Send to Cursor" button and the public `handOffToCursor` / `cursorStatus` server functions are gone. The brief it downloaded contained the preview page links (`https://<published-host>/made/<id>`, public by an unguessable id, not logins) plus scraped page text; with `CURSOR_API_KEY` set, any visitor could have started cloud agents on the owner's account. The hand-off now exists only as `POST /<ADMIN_PATH>/api/cursor-handoff` (admin session required, 5 an hour, 429 after that) so it can move into the lead detail later. Keep `CURSOR_API_KEY` unset unless that is built.

**4. Honest thank-you.** "Sent! Check your email." now appears only when the Email Bot reply webhook answered 2xx (the browser waits up to 6 s for it after Formcarry accepts). Otherwise the banner says **"Got it! We'll email you shortly."** (and upgrades itself if the webhook answers later). In the admin: the Leads list has a **Reply email** column (Sent / Failed / Not sent / Not reported, on phone cards too) and a red banner when `REPLY_WEBHOOK_URL`/`REPLY_WEBHOOK_KEY` are missing or invalid (`reply_webhook` in `GET /<path>/api/leads`).

**Test helpers:** with `PREVIEW_MOCK=1`, hosts ending `.fixture.test` are served from `scripts/fixtures/sites/<host>/` (`blank-shell`, `js-shell`, `wix-like`, `oldtable`; `status403.fixture.test` answers 403). `RATE_LIMIT_SCALE=30` lets one run make many previews. Never set on the published app. `scripts/alias-register.mjs` lets `node --experimental-strip-types` import server modules that use the `@/` alias (used by `thin-read.test.ts`).

**Tests:** `src/lib/preview/era-style.test.ts`, `src/lib/preview/thin-read.test.ts` (`npm test`). E2E: `scripts/round13-e2e.mjs` (Jason's exact sentence; blank shell with and without a note; Skip; 403 → note; unknown domain; Next.js / Wix-like / 1990s-table fixtures; honest thank-you for `WEBHOOK_STATE=ok|missing|failing`; hand-off refused without a session and rate limited; admin Reply column and banner; `REAL_SITES=1` adds spacejam.com/1996). Screenshots: `/workspace/live-preview-shots/round13/`. Footer stamp `r13`.

### Round 14: Freak Show error, lean into the theme, public /made links, durable previews

Bob built a New Site for "freak show resturant" in Liversworth TN, "We serve eyeballs and brains", style "scarry", and got three looks plus a red error: "We read that as about 'Bold Photo', but couldn't tell what to change… This didn't use up a round." The third card (Custom Design, concept "Cabinet of Cravings") fell back to a template. A Preview link opened a Vercel SSO login on a `*.vercel.app` deployment URL. He also felt the looks were less creative than earlier rounds.

**1. The refine parser never dead-ends on the first build (or on a free-form note).** The first-build style notes ("scarry") were already stored as creative direction (`facts.notes = "Style: scarry"`) and were not sent through `previewRefine`. The red error came from the per-card "What would you change?" box: the boxes on Dark Premium and Bold Photo were prefilled with "show ey…" (browser autofill; the placeholder is "e.g. make the photo daylight…"). Submitting that box sends the card's id explicitly, so the parser said "this is about Bold Photo" and, finding no change verb, returned the error. Fixes:
- Change boxes have `autocomplete="off"`, a unique `name`, and stay `readOnly` until focused, so Chrome is less likely to autofill them.
- If the refine parser names a look but finds no tweak, it no longer errors: it applies the text as a free-form note and builds three new looks (`hasEditWork` → mode `"new"`). The same happens from a card box.
- Style notes on the first New Site / Reimagine build still go only through `ownerRequestRule` / the art director, never through the refine parser. Misspellings are glossed for the AI ("scarry" is read as "scary") without rewriting the owner's words on the card.

**2. Looks lean hard into a vivid theme; Custom Design retries before falling back.** The creativity drop had two causes. The from-scratch look (the interesting third card) was failing hard on the published app (`previewCustom` returning `ok: false` — typically a host timeout/kill of a 90–150 s step, swallowed by the client as a generic fallback, with the text-brief retry only running if more than 60 s remained). And even when the templates worked, a typo like "scarry" was a weak signal, so palettes and fonts stayed generic. Fixes:
- `src/lib/preview/theme-lean.ts`: typo-tolerant theme detection (name, offer, and style notes). Horror / sideshow / macabre ("scarry", eyeballs, brains, freak show, …) adds a THEME DIRECTION block to every AI prompt and, after the art director answers, `applyTheme()` gives each look a different dark/carnival variant (Creepster / Eater / Pirata One, dark or blood-red palettes, sharp corners). A period look (Round 13 era) still wins palettes and fonts when both apply; the theme still guides copy and imagery. A normal bakery or plumber is left alone.
- Custom Design logs `[scratch]` (concept, timing, reason). On failure it retries once with the text brief if at least 20 s remain (was 60 s). The client also retries once (`retry: true`, text-brief only) before showing the template, and includes the error in the card note when it has one. Nitro `maxDuration` is 300 s so the host can outlast the budget.

**3. Customer links never point at a protected `*.vercel.app` host.** `publicBase()` used the request host (and a same-host Referer). On Grok Build / Vercel, Envoy rewrites Host to the deployment URL (`VERCEL_URL`, e.g. `01a1d5b9-…-ct1efse89.vercel.app`), which is behind Vercel SSO — exactly the login Bob hit at `/made/bea06de169ccd871`. Card iframes were already same-origin; email, thank-you, lead `preview_url`, the reply webhook (`picture_url`, `design_mockup_url`) and "Open preview" in admin used that absolute URL. Now `publicBaseFrom` (see `src/lib/public-base.ts`) never returns a Vercel system host. Order: the request's own host when it is a real public host (custom domain, localhost); otherwise `PUBLIC_BASE_URL`, then `VITE_PUBLIC_HOSTNAME`. `VERCEL_URL` is ignored. If no public host exists, links are root-relative `/made/<id>` rather than a login-walled URL. Admin thumb and lead links use the same-origin `/made/…` path, so older vercel.app records stay clickable. Own-image reads still accept a legacy `*.vercel.app` host on a stored URL.

**4. `/made/<id>` sites are stored in Postgres when `DATABASE_URL` is set** (`preview_sites` + `preview_images`, already the path in `pages.server.ts`). The file/temp fallback is only for local dev; on a published app without `DATABASE_URL` the pages die on redeploy and will not follow the visitor to another instance. We now log `[store] preview sites: Postgres|files…`, validate the record version on the Postgres read, and show an admin banner when the preview store is not durable. Set `DATABASE_URL` on the published app (same database as leads).

**Tests:** `src/lib/public-base.test.ts` (Vercel host refused, PUBLIC_BASE_URL, white-label request host wins), `src/lib/preview/theme-lean.test.ts`, `hasEditWork` in `look-edit.test.ts`. Screenshots: `/workspace/live-preview-shots/round14/`. Footer stamp `r14`.

### Round 14b: Reply-email links default to https://reimago.ai

Bob clicked a link in the reply email and still landed on a Vercel login (unclear whether that email was sent before r14 was published). Tracing the path: Formcarry and the Email Bot webhook both receive `preview_url` / `preview_pages` from the browser (`look.url` or the finish result). In r14, `picture_url` and `design_mockup_url` were already rebuilt with `publicLookUrl()`, but `preview_url` was forwarded as-is. If `PUBLIC_BASE_URL` / `VITE_PUBLIC_HOSTNAME` were unset and the request host was `*.vercel.app`, `publicBase()` returned empty and `publicLookUrl` was a root-relative `/made/<id>` path — unusable in email, and a client that absolutizes it against a stored Vercel host would recreate the login-walled URL.

Fixes:
- `publicLookUrl()` is always absolute. When no public host is found, it uses `https://reimago.ai` (`publicAbsoluteBaseFrom`, `DEFAULT_PUBLIC_ORIGIN`). Localhost and a real custom domain are unchanged; `PUBLIC_BASE_URL` still wins over the default when the request is a Vercel host.
- The reply webhook rewrites `preview_url` and `preview_pages` on the server (`rewriteCustomerLookUrl`): a `*.vercel.app` or relative `/made/<id>` link is replaced; a real public host is kept. `picture_url` and `design_mockup_url` already went through `publicLookUrl()`.
- Card iframes and admin thumbs stay same-origin (`/made/…`). Email Bot should paste `preview_url` / `picture_url` into the message as given, and should not invent a base from Origin, Referer, or `VERCEL_URL`. Old emails already sent still contain the old URL; only new submissions after this publish are rewritten. Set `PUBLIC_BASE_URL=https://reimago.ai` on the published env so every instance agrees (optional once this fallback is live).

**Tests:** `src/lib/public-base.test.ts` (r14b: empty public host → `https://reimago.ai`, rewrite of vercel.app and relative `/made` links). Footer stamp `r14b`.

### Round 14c: REIMAGO_GROK_API_KEY is an alias for XAI_API_KEY

The reimago.ai project has the xAI key stored as `REIMAGO_GROK_API_KEY` rather than `XAI_API_KEY`. Every server read of the xAI key (chat, Imagine, art director, from-scratch, `aiAvailable`, the `[env]` presence line) now goes through `getXaiKey()` in `src/lib/env.server.ts`: `XAI_API_KEY` if set, otherwise `REIMAGO_GROK_API_KEY`. The `[env]` line reports both names as true/false and which one was used; values are never printed.

**Tests:** `src/lib/env.server.test.ts`. Footer stamp `r14c`.

### Round 14d: absolute-link fallback is TestReimago

Bob is staying on TestReimago (`https://reimago-test.grok.me`) for now and cannot add or change secrets, so `PUBLIC_BASE_URL` may stay unset. The hardcoded fallback in `DEFAULT_PUBLIC_ORIGIN` (`src/lib/public-base.ts`) is now `https://reimago-test.grok.me` instead of `https://reimago.ai`. That is the one constant to flip back to `https://reimago.ai` later. `publicLookUrl()` / `publicAbsoluteBase()` still never use a `*.vercel.app` host; the request's own public host and `PUBLIC_BASE_URL` still win over the default.

**Tests:** `src/lib/public-base.test.ts` (r14d: empty public host → `https://reimago-test.grok.me`; PUBLIC_BASE_URL and a real request host still win). Footer stamp `r14d`.

### Revert point: r14d-stable

Before Round 15, `live-preview` HEAD `dc9f343de127f4a903d28a9a5bd1ec606160fbc5` was tagged `r14d-stable` (annotated) and branched as `backup/r14d`, both pushed to origin. To roll TestReimago back: republish from tag `r14d-stable` or that exact SHA. To move the `live-preview` branch back to it, only with Bob's OK (never force-push without it). Email/webhook, `getXaiKey()`, and `DEFAULT_PUBLIC_ORIGIN` (`https://reimago-test.grok.me`) are unchanged in r15.

### Round 15: staged specialists, self-check loop, shared system prompt

From the xAI cookbook pattern (screenshot-to-component and product-video-ad): instead of one generalist prompt per look, generation is staged, and a bounded QA loop critiques and (when needed) fixes only misses.

1. **Art-direction brief** — `src/lib/preview/stage-brief.ts` builds a small structured JSON brief from the existing direction (`theme.ts` / `theme-lean.ts` / `look-variety.ts` / era). Typo style words ("scarry" → horror) and how this look must differ from the other two travel with the brief. Logged as `[stage] art-direction`.
2. **Layout and sections** — `aiSections` gets the stable `REIMAGO_SYSTEM` prefix (prompt-cache friendly; do not casually rewrite it) plus the brief, not the previous step's reasoning. Logged as `[stage] layout`.
3. **Copy / SEO / conversion** — `src/lib/preview/copy-seo.server.ts` revises the homepage for a unique H1, a short meta description, a clear CTA, and mobile-length headings. Low reasoning effort. Skipped in mock mode, when time is short, and for successful Custom Design HTML. Logged as `[stage] copy`.
4. **Checker** — `src/lib/preview/qa.ts` + `qa.server.ts`. After a look is built (including `/made` pages produced by `finishSite`), score hierarchy, type scale, spacing, contrast, style match to the brief and the owner's style words, mobile layout, and blandness. Up to `PREVIEW_QA_ROUNDS` rounds (default 2, cap 0–3). Keep the best-scoring version. If less than 12s remains or the checker fails, ship the best so far. Custom Design is scored but not rewritten.

**QA mode:** prefer a real rendered screenshot plus Grok vision when Chrome is available and time remains (`PREVIEW_CRITIQUE=auto|vision`). On Vercel / Grok Build, Chrome is usually missing, so the default path is an HTML/CSS structural critique by the model (and a pure structural score in mock mode). The `[qa]` log names the mode (`vision` / `html` / `structural` / `skipped`), scores, rounds, `kept`, and milliseconds. An admin-only `GET /<ADMIN_PATH>/api/look-qa?id=` plus a small "QA 74 · structural · 2r" line under look thumbnails (session required; not shown on public `/made`).

Reasoning effort: **low** on copy, QA, layout, and look-edit refine; **high** only on from-scratch Custom Design chat calls.

Time: extra ~15–30s of model work when AI is on, with hard cutoffs so looks still return well before `maxDuration` 300s. Do not set `PREVIEW_MOCK` or `RATE_LIMIT_SCALE` on the published app.

**Tests:** `src/lib/preview/stage-brief.test.ts`, `src/lib/preview/qa.test.ts`. Footer stamp `r15`.

### Round 15b: hard diversity and Custom Design quality

Bob's r15 Pauls Valley reimagine still looked too similar: all three cards were cream/navy/burnt-orange with serif display headlines and the same civic-proud voice, and Custom Design shipped a cropped tree/sky hero with a tiny corner headline. `differsHow` was only an adjective.

A fixed matrix now assigns each look a hard axis set, then a programmatic check (`src/lib/preview/look-diversity.ts`) rewrites the weaker look if two are still too close: light vs dark vs saturated base; serif vs geometric sans vs condensed/display sans (no two serif display fonts); split vs full-bleed vs bento layout; accent hues at least ~40° apart; a different tone of voice. Theme-lean (horror) and era palettes/fonts are preserved. Logged as `[diversity]`. The QA score adds a `distinctness` dimension against sibling looks.

Custom Design quality (`custom-quality.ts`): if the hero is mostly sky/foliage, the headline is tiny, the CTA is not tappable, or the hero is an empty arc crop, the look gets one repair pass and then falls back to a polished from-scratch layout that uses the site's best photo, large type, and a 44px CTA — rather than shipping the broken page. Custom Design's brief typography and palette are synced so they still differ from the other two.

**Tests:** `src/lib/preview/look-diversity.test.ts`, `src/lib/preview/custom-quality.test.ts`. Footer stamp `r15b`.


### Round 18: keyless reseller sites (white-label clones with no API keys)

A reseller site is a second deployment of this same code (e.g. Bob's SiteSucker project on his personal Grok account) that holds **no API keys and no data**. It sets only two server settings: `WL_MASTER_URL` (the master's address, e.g. `https://reimago-test.grok.me`) and `WL_SITE_KEY` (the site code the master shows once in admin → Sites). The earlier names `REIMAGO_MASTER_URL` and `REIMAGO_SITE_KEY` still work as a fallback; when both are set, the `WL_` name wins. With both set (`[env] … RESELLER_MODE=true master=<host>`):

- **Every server step is relayed to the master.** The 26 relayed server functions (`src/lib/reseller/relayed-names.ts`: read/scrape incl. Firecrawl, directions, looks, refine, Custom Design, logos, uploads, photo search, render timings, domain ideas/checks, lead save, Formcarry + owner copy (`submitLeadDelivery`), Email Bot webhook, submit log) begin with `relayToMaster(name, data)`. On a reseller that POSTs `{data}` to `<master>/api/site/v1/fn/<name>` with `Authorization: Bearer <site key>` plus the visitor's IP, user agent, country and the reseller's public origin, and returns the master's answer. The browser only ever talks to the reseller. Each step is the same short step as before (each well under 300 s); the relay timeout is 285 s and a visitor's Stop cancels the master call.
- **Master side** (`master-api.server.ts`, route `src/routes/api.site.v1.$.ts`): looks the key up by SHA-256 hash, refuses revoked (401) / paused (403) sites, applies per-site limits (60 new redesigns/hour, 3000 calls/hour, hard monthly cap → 429), counts usage per site per month (America/Chicago), then runs the same server function in-process inside a site context (AsyncLocalStorage). In that context `requestIp()` is `site:<slug>:<visitor ip>` (so visitor rate limits stay per visitor), customer links (`publicBase`, `/made/<id>`, emailed `preview_url`) use the reseller's domain, leads get `attribution.site` / `site_name`, Formcarry and the owner copy carry `site_name` / `site_url` (owner-copy subject `<Site> lead (reseller): …`), and the Email Bot webhook payload carries optional `site_id`, `site_name`, `site_url`, `site_contact_email`, `site_lead_email`. Without a site context nothing changes.
- **`/made/<id>` pages and images** are proxied by the reseller from the master (nothing stored on the reseller), so emailed links stay on the reseller's domain. The page byline says "Preview by <site name>".
- **Branding** comes from the site record (`GET /api/site/v1/brand`, cached 5 min; 30 s on failure, then a neutral unbranded look). Reseller pages show the site's name, contact email and generic Terms/Privacy in its name; no Reimago name, phone, address, "Twenty years" story or "Try it on reimago.ai". The master keeps the house brand.
- **No admin on a reseller:** `/setup` and the admin path are 404 (`[admin] off: this is a reseller site`).
- **Master admin → Sites** (`sites-panel.tsx`, admin API `sites`, `site/<id>`, `site/<id>/status`, `site/<id>/rotate`): create a site (name, domains, brand color, logo URL, contact email, lead email, legal name, tagline, monthly soft cap default 100, hard stop default 300). The site code (`rsk_…`) is shown **once** with copy buttons for both settings; only its hash and last 4 characters are stored. Pause/Resume, New code (rotate: old code stops at once), Revoke. Each row shows this month's redesigns / refines / leads / calls and the cap state. Tables `reseller_sites`, `reseller_usage` in the master's Postgres (`DATABASE_URL`).
- **Known limit:** the link-preview card tags (`og:title`, `apple-mobile-web-app-title`, cover image) are written by the Grok Build platform at build time from `src/lib/og/site.json` and `public/og.*`, so a reseller's share card still says "reimago.ai" until that project's cover/title is changed in its own publish settings.

**Tests:** `src/lib/reseller/reseller.test.ts` (14). E2E `scripts/round18-reseller-e2e.mjs` (master + reseller on two local ports, Formcarry/FormSubmit via `scripts/mock-lead-delivery.mjs`, webhook via `scripts/mock-reply-webhook.mjs`). Footer stamp `r18`.

### Round 19: dark home page redesign (Bob's mockup)

Look and feel only; every flow is unchanged. The home page renders inside `SiteShell night` (`.theme-night` in `styles.css`): dark navy page (#171c26) with a soft glow, header with the brand mark + name, centered links (How it works, What we rebuild, 20-Year Legacy (master only), Contact) and an outlined **Start Free** (jumps to the form, `#start`). Hero: "Reimagine Your Site in Minutes with AI" + subline, then a frosted card with the two modes as a pill tab switcher on its top edge (`ModeChoices`, same `data-mode` / radio semantics). **Reimagine My Site is selected on arrival.** Reimagine card: Website URL + "What should change?" on the left; Email, the domain toggle (`DomainToggle`: "Use existing domain" / "Get Domain, Email & Hosting", the latter pre-selected) and the gradient **Reimagine & Build — Free** button on the right; the Terms checkbox and "Try it on reimago.ai" (master only) underneath. The **Build a New Site** tab shows the existing new-site form with the same toggle (it is the brief's `domain_choice`). On Reimagine the toggle is saved in the same lead field (`domain_choice` "have" / "get"; admin Leads + CSV only — Formcarry still sends domain fields for new sites only). Below: 3 steps with line icons and arrows (`#how-it-works`), "Four Things We Rebuild" cards (Website, Customer Service, Life, Business — the existing copy; `#rebuild`), a decorative "20 years of web craft · Oklahoma City" seal (master only; no certification claim) and the 20-year story card (`#legacy`, master only). Reseller sites get the same design in their own name, mark (logo or initial) and color: the night theme re-derives the accent tokens from the site's `--brand` (on light pages the accent tokens still come from `:root`). Other pages keep the light body with the new dark header. Footer stamp `r19`.

## Create a New Site: domain first

(Round 10: the home page no longer shows this wizard; "Build a New Site" replaced it. Kept for reference.)

Step 1 of the wizard asks **"Do you already have a domain?"**

- **Yes.** The visitor types a domain. It is validated and normalized: lowercase, no `https://`, `www.`, path or port. It is stored with `domain_status: "owned"`.
- **No.** The visitor searches a name. The existing LogicBoxes availability check (`checkDomainName` → `logicboxes.server.ts`, read-only) lists .com/.net/… results.
  - **Select** on an available result stores it with `domain_status: "selected-pending-checkout"`. The rest of the flow treats it as theirs.
  - **Nothing is registered or charged.** Real registration will go through the Webhero cart; see `DOMAIN_CHECKOUT_URL` and `TODO(webhero-cart)`.
  - **If LogicBoxes is unreachable,** or when `PREVIEW_MOCK=1` is set or the token is missing, the wizard gets a clearly labelled sample after one quick attempt instead of an error.
- **Let AI decide** suggests three domain ideas, and tapping one checks it.
- **Skip** records "Decide later".

The chosen domain:

- shows as a badge on every later step;
- offers the business name (and, if owned, the existing site);
- appears first on the review screen;
- becomes the preview's site address (`facts.host`);
- is sent with the lead as `domain`, `domain_status` and the `website` field.

The old domain step (step 12) is gone. Wizard answers are kept in memory only (see "Reloading starts fresh").

## Environment variables

| Variable | Needed | What it does |
| --- | --- | --- |
| `XAI_API_KEY` | yes (for AI) | Grok text model (plans, directions, sections, critique) and Grok Imagine images. |
| `REIMAGO_GROK_API_KEY` | alias for `XAI_API_KEY` | Same key, under the name used on the reimago.ai project. Used only when `XAI_API_KEY` is unset. Chat, Imagine, the art director and from-scratch design all go through `getXaiKey()`. The `[env]` log shows which name was used (never the value). |
| `Onesite_Domains_API` | yes | Webhero proxy token for domain search (unchanged); also powers the Round 11 "Pick your domain" pop-up. |
| `LOGICBOXES_PROXY_URL` | no | Webhero proxy URL (default `https://secure.webhero.com/api/logicboxes.php`). |
| `DOMAIN_TLDS` | no | Comma list of the domain endings the pop-up may offer (default `com,net,org,co`; see `src/lib/domain-config.ts`). |
| **`DOMAIN_CHECKOUT_URL`** | no | Unused by default. A future hook for the Webhero cart (alpha.webhero.com) that will register a domain the visitor selected in the wizard. See `src/lib/domain-checkout.server.ts`. Nothing is ever registered today. |
| **`PUBLIC_BASE_URL`** | no (recommended on the published app) | Canonical public origin for customer links (Preview, email, thank-you, webhook, admin). Example: `https://reimago-test.grok.me` or `https://reimago.ai`. Used when the request host is a protected `*.vercel.app` deployment URL. Never set this to a vercel.app host. If unset, `VITE_PUBLIC_HOSTNAME` is used, else the `DEFAULT_PUBLIC_ORIGIN` constant (currently TestReimago). |
| `CURSOR_API_KEY` | no | Leave unset. Only the admin-only `POST /<ADMIN_PATH>/api/cursor-handoff` can use it (Round 13); there is no public hand-off. |
| `AI_PROVIDER` | no | `xai` (default), `openai`, or `mock`. |
| `AI_MODEL` | no | Override the text model (default `grok-4.5`; `gpt-4.1-mini` for openai). |
| `OPENAI_API_KEY` | only for openai text or images | |
| **`AI_REASONING_EFFORT`** | no | `low` (default), `medium`, `high`, or `none` (don't send). Sent to reasoning models (Grok 4.5+). Per-call overrides: Custom Design uses `high`; copy, QA, layout, and look-edit use `low`. |
| **`PREVIEW_QA_ROUNDS`** | no | Bounded self-check rounds after a look is built (default `2`, cap 0–3). `0` scores only. If time runs out, the best version so far is shipped. |
| **`AI_FALLBACK_MODEL`** | no | Faster model for one retry when the main model fails or times out (default `grok-4.20-0309-non-reasoning` for xAI; `none` disables). |
| `AI_BASE_URL` | no | Any OpenAI-compatible text endpoint. |
| **`IMAGE_PROVIDER`** | no | `xai` (default, `grok-imagine-image-2.0`), `openai` (`gpt-image-1`, needs `OPENAI_API_KEY`), or `none` (real photos + placeholders only). Turns into `none` automatically when the key is missing or `PREVIEW_MOCK=1`. |
| **`IMAGE_MODEL`** | no | Override the image model. |
| **`IMAGE_BASE_URL`** | no | OpenAI-compatible image endpoint base (e.g. a proxy). |
| **`PREVIEW_CRITIQUE`** | no | `auto` (default: screenshot + vision when Chrome exists, else HTML/section critique), `vision`, `html`, or `off` to skip the polish pass. |
| **`CRITIQUE_MODEL`** | no | Model for the critique call (must accept images for `vision`; default = `AI_MODEL`). |
| **`CHROME_PATH`** | no | Headless Chrome/Chromium for the screenshot. Standard Linux paths are checked automatically; Vercel has none, so the critique there is text-only. |
| **`PREVIEW_STEP_BUDGET_MS`** | no | Time budget per step (default `85000`). |
| `PREVIEW_MOCK` | no | `1` = no AI calls; looks are composed from the facts with three preset directions, labeled MOCK PREVIEW. |
| `DATABASE_URL` | required for the customer portal; recommended in production for leads and preview sites | Also stores every lead (`leads`, Round 12). Stores preview sites (`preview_sites`) and their images (`preview_images`) in Postgres, created on first use. Without it, files go to `PREVIEW_STORE_DIR` and disappear on serverless restarts. The customer portal **requires** this on a published app and fails clearly if it is missing. Local tests may set `PORTAL_TEST_STORE=pglite` only when `GROK_PROJECT_ID` and `VERCEL` are unset. |
| **`PORTAL_SESSION_SECRET`** | yes (for `/portal` login) | 16+ character secret that signs the customer portal session cookie (`rmg_portal`, Path=/portal, httpOnly, SameSite=Lax, Secure on HTTPS). Its own secret — never derived from admin secrets. Missing: the app still starts; admin can create customers; issuing a code / signing in fails with a clear message. Server-only. |
| **`SITE_CRED_KEY`** | yes (to store hosting passwords) | 16+ character key (or 32-byte hex/base64) used to encrypt hosting passwords at rest (AES-256-GCM). Passwords are entered only in the admin Customers form, never shown again, never logged. Missing: customers can still be created; saving a hosting password or Test connection fails with a clear message. Server-only. |
| **`RESEND_API_KEY`** | no (email codes) | Resend API key for sending the 6-digit login code. Missing: the app starts; public login still issues a code (generic message, no enumeration) but no email is sent; use the admin "Issue login code" path. Server-only. |
| **`RESEND_FROM`** | no | From-address for those emails (not a secret). Default `Reimago <noreply@reimago.ai>`. |
| **`TWILIO_ACCOUNT_SID`**, **`TWILIO_AUTH_TOKEN`**, **`TWILIO_FROM`** | no (SMS codes) | Twilio adapter stays disabled until all three are set. When a customer has a phone on file and SMS is configured, they can choose a text-message code. Server-only secrets (SID/token); `TWILIO_FROM` is the from-number. |
| **`PUBLIC_ORIGIN`** | no | Round 16e. The master's own public address for emailed links when no other public host is known, e.g. `https://www.sitesucker.com`. Order: `PUBLIC_ORIGIN`, `PUBLIC_BASE_URL`, `VITE_PUBLIC_HOSTNAME`, else `https://reimago-test.grok.me`. `*.vercel.app` values are ignored. Not secret. |
| **`REPLY_WEBHOOK_URL`** | no | Email Bot's instant-reply webhook URL (routine "Instant reply to reimago.ai submissions"). The server posts each "Choose this look" submission there as JSON. Unset: not sent. |
| **`REPLY_WEBHOOK_KEY`** | no | That webhook's key; sent as `Authorization: Bearer <key>` (as-is if it already starts with `Bearer `/`Basic `). Server-only secret: set it in the host's environment settings, never in code or chat. Unset: not sent. |
| **`PREVIEW_VISION_MODEL`** | no | Model for the "keep" vision fallback (which of the site's pictures shows the subject). Defaults to the main AI model. |
| **`FIRECRAWL_API_KEY`** | no | Round 17. Firecrawl Cloud key for a JS-rendered map + scrape of the visitor's site (homepage + top ranked pages, 25s cap). Server-only secret: set it in the host's environment settings, never in code or chat. Unset, or any 402/429/timeout/error: the built-in scraper is used unchanged. Optional `FIRECRAWL_HOME_JSON=1` adds a homepage JSON extract (+4 credits).
| **`SERPER_API_KEY`** | no | Serper key ([serper.dev](https://serper.dev)) for Google Images preview photos (first web source for photo requests and for heroes when the site has no good photo). Server-only secret on the **master** server: set it in the host's environment settings, never in code or chat. Unset: no Google Images. |
| **`PHOTO_SEARCH_PROXY_URL`** | no | White-label clones without a Serper key: the master's endpoint, e.g. `https://<master>/api/photo-search`. Used only together with `PHOTO_SEARCH_PROXY_KEY` and only when `SERPER_API_KEY` is not set. |
| **`PHOTO_SEARCH_PROXY_KEY`** | no | Shared key for that endpoint. On the master it switches `/api/photo-search` on (with `SERPER_API_KEY`) and is what callers must send as `Authorization: Bearer <key>`; on a clone it is the key it sends. Server-only secret. |
| **`PHOTO_SEARCH_WEAK_HEROES`** | no | `1` also replaces a small/weak own hero photo with a Google Images one when search is configured. Off by default. |
| **`PHOTO_SEARCH_RATE_PER_MINUTE`** / **`PHOTO_SEARCH_RATE_PER_HOUR`** | no | Master endpoint limits per caller IP (defaults 30 / 300). |
| **`SERPER_BASE_URL`** | no | Tests only: point Serper calls at a mock (`http://localhost:9997`; plain http is allowed for localhost only). Default `https://google.serper.dev`. |
| **`PREVIEW_WEB_PHOTOS`** | no | `0` turns off the free-license web photo search (Openverse, Wikimedia Commons) used when the owner's note asks for a photo of something. On by default, also in mock mode. |
| **`PREVIEW_CUSTOM_LOOK`** | no | `0` turns off the from-scratch "Custom Design" look (third card); on by default when AI is available. |
| `PREVIEW_IMAGINE_DESIGN` | no | `0` skips the Grok Imagine mockup (the custom page is designed from the text brief only). On by default when an image provider is set. |
| `PREVIEW_IMAGINE_TIMEOUT_MS` | no | Mockup time limit (default 60000). |
| `PREVIEW_IMAGINE_RESOLUTION` | no | Mockup resolution: `1k` (default, $0.04), `1.5k` or `2k`. |
| `PREVIEW_IMAGINE_LOGO` | no | `0` draws the mockup without the logo as reference (`/images/generations` instead of `/images/edits`). |
| `PREVIEW_CUSTOM_BUILD_TIMEOUT_MS` | no | Vision build time limit (default 90000). |
| `PREVIEW_CUSTOM_BUDGET_MS` | no | Budget of each Custom Design request (default 150000); keep the host's `maxDuration` above it. |
| `PREVIEW_VISION_MODEL` | no | Model for the vision build (default `AI_MODEL`). |
| `PREVIEW_IMAGINE_REFS` | no | `0` sends no site assets to Imagine as reference images (default: logo, signature graphic and own photos, ≤5). |
| `PREVIEW_FIDELITY_MIN` | no | Custom Design fidelity score (0-100) under which the build gets one repair pass with the differences (default 60). |
| **`ADMIN_PATH`** | optional (overrides /setup) | The secret URL path of the admin. When set together with `ADMIN_PASSWORD`, this env login takes priority over the in-app /setup record (and is how an owner recovers a lost login). Unset: use /setup on a fresh install, or the path saved there. |
| **`ADMIN_PASSWORD`** | optional (overrides /setup) | The admin sign-in password when using env config. Unset: use the password created at /setup. Server-only secret. |
| `ADMIN_SESSION_SECRET` | recommended with env login | 16+ random characters that sign the `rmg_admin` session for the env login. If unset it is derived from `ADMIN_PASSWORD` + `ADMIN_PATH`. Never shared with customer sessions. The in-app setup generates its own secret. |
| `SETUP_CODE` | no | If set, first-run /setup requires this code. Default off. Server-only. |
| `FORMCARRY_API_KEY` | no (future) | Only for a future backfill of old Formcarry submissions into the Leads list. Not used yet. |
| **`BACKUP_DATABASE_URL`** | master only, optional | r27. Connection string of a Postgres database the owner controls. Turns on Settings → Mirror to backup database (full-fidelity copy, server to server). Secret. Must not equal `DATABASE_URL`. See `BACKUP.md`. |
| **`HOUSE_LOOK`** | master only | After round 26. `reimago` (default: nothing changes), `onesite` (plain chrome plus the reseller pitch around the form) or `plain`. With `onesite` or `plain` the master's name, color, logo, contact and legal name come from `HOUSE_NAME`, `HOUSE_COLOR`, `HOUSE_LOGO_URL`, `HOUSE_CONTACT_EMAIL`, `HOUSE_LEGAL_NAME`, `HOUSE_TAGLINE`. Not secret. See `HANDOFF-neutral-master.md`. |
| **`WL_MASTER_URL`** (was `REIMAGO_MASTER_URL`, still accepted) | reseller sites only | Round 18. The master app's address, e.g. `https://reimago-test.grok.me` (https; http only for localhost). Not secret. Never set on the master. |
| **`WL_SITE_KEY`** (was `REIMAGO_SITE_KEY`, still accepted) | reseller sites only | Round 18. The site code from the master's admin → Sites (shown once). Secret. With both set the app is a keyless reseller; every other key may be left unset. Never set on the master. |
| `LEAD_NOTIFY_ENDPOINT` | no | Round 18, tests only: replaces the FormSubmit owner-copy URL (https, or http on localhost) so local runs never email the real inbox. Leave unset on the published app. |
| `PREVIEW_STORE_DIR` | no | File storage folder when there is no `DATABASE_URL` (default: OS temp dir). |
| `CURSOR_API_KEY` | no | When set, "Send to Cursor" starts a Cursor agent with the preview links; otherwise the button downloads a brief. |

## Code map

- Round 12 / 12b leads + control panel: `src/lib/leads.ts`, `src/lib/leads.server.ts`, `src/lib/leads.functions.ts`, `src/lib/attribution.ts`, `src/lib/admin-auth.server.ts` (env or /setup config, cookie, rate limit), `src/lib/admin-settings.server.ts` (`admin_settings` row), `src/lib/admin-password.ts` (scrypt), `src/lib/admin-setup.ts` / `admin-setup.server.ts` + `src/routes/setup.tsx` / `setup.api.ts` (first-run), `src/lib/admin-api.server.ts` + `src/routes/$cp.api.$.ts`, `src/routes/$cp.index.tsx`, `src/components/admin/admin-app.tsx` (Leads + Settings), `src/components/admin/setup-app.tsx`, `src/lib/customer-auth.server.ts` (stub only).
- `src/lib/ai-provider.server.ts`: every AI call: text (`chatJson`, with image parts for vision) and `generateImage`. `src/lib/ai-json.ts`: JSON extraction and error types.
- `src/lib/preview/logo.ts` / `logo.server.ts`: logo background detection, trimming, reversed copies, and per-surface treatment.
- `src/lib/preview/ai-logo.ts` / `ai-logo-standin.ts` / `ai-logo.server.ts`: Build a New Site “Have AI make one” — prompts, and storing the Imagine (or stand-in) options. `previewMakeLogos` in `preview.functions.ts`.
- `src/lib/preview/scrape.server.ts`: crawler, fact extraction, inspiration scan (SSRF-guarded, capped); Round 13: `readableLines` / `embeddedStrings` / `sitemapUrls` / deeper crawl / `ThinSiteError` / `noteOnlyFacts`. `src/lib/preview/era-style.ts`: period looks (detect, AI directive, `applyEra`, `eraCss`). Round 14: `src/lib/preview/theme-lean.ts` (typo-tolerant theme, `applyTheme`); `src/lib/public-base.ts` refuses `*.vercel.app`; `pages.server.ts` preview store + `[store]` / `[scratch]` logs.
- `src/lib/preview/design.ts`: curated fonts, archetype presets, palette contrast fixes, `normalizeDirection`.
- `src/lib/preview/sections.ts`: section types, validation (`normalizeSections`), mock composer, HTML templates.
- `src/lib/preview/theme.ts`: the design-system CSS. `legacy-theme.ts` keeps old (v2) previews rendering.
- `src/lib/preview/images.server.ts`: real-photo selection/storage and generated images. `own-image.ts` recognizes `/made/<id>/img/<name>` URLs this app stored (logos and owner photos) so they are read from the store.
- `src/lib/preview/look-variety.ts`: makes the three looks different (hero treatment, header, buttons, footer, section recipe), plus the distinctness check.
- `src/lib/preview/image-prompts.ts`: image prompts (the owner's scene first) and the card's photo line. `web-photo.ts` handles place, scene words, search words, matching, licenses, ranking and hero suitability of scraped photos (pure). `web-photo.server.ts` runs the Openverse and Commons search and the download. `google-photo.ts` (pure: queries, filters, scoring, the temporary-photo metadata) and `google-photo.server.ts` (Serper or proxy search, cache, download, vision pick) handle Google Images; `photo-search-endpoint.server.ts` + `src/routes/api.photo-search.ts` are the master's endpoint for clones. `site-art.ts` collects and matches all of a site's imagery and sanitizes inline SVG (pure). `keep-art.server.ts` finds the owner's own picture to keep (words, then AI vision) and checks whether it is a cutout.
- `src/lib/preview/critique.server.ts`: screenshot helper + legacy one-shot critique. Round 15 finish uses `qa.server.ts` instead of `polishHome`.
- `src/lib/preview/system-prompt.ts`: stable shared `REIMAGO_SYSTEM` prefix (prompt cache). `stage-brief.ts`: art-direction JSON. `copy-seo.server.ts`: copy/SEO/conversion pass. `qa.ts` / `qa.server.ts`: scored self-check loop (`[stage]` / `[qa]` logs).
- `src/lib/preview/builder.server.ts`: plan, directions, `buildLook`, `finishSite` (copy pass then `polishAndQa`).
- `src/lib/preview.functions.ts`: server functions `previewRead`, `previewFromBrief`, `previewDirections`, `previewLook`, `previewFinish`, `previewUploadLogo`, `previewUploadPhotos`, `previewMakeLogos`.
- `src/lib/preview/photo-queries.ts`: the planner's proactive Google Images queries (clean + no-AI defaults). `hero-brief.ts` (pure: business type -> what a good hero is, off-topic words, search scenes, the generic low-quality list). `hero-pick.ts` (pure: quality bar, pixel stats, perceptual hash, sign/subject words, hero score, mood fit, the three-look assignment) and `hero-pick.server.ts` (decoding photos, the site's photos as candidates).
- `src/lib/preview/look-edit.ts` (pure: which look, which tweaks, OKLCH palette tuning with AA, CSS, labels) and `look-edit.server.ts` (Grok edit planner, photo luma, building the edited looks).
- `src/lib/preview/custom-design.ts` (pure: brief fallback, prompts, HTML/CSS sanitizer, `validateCustom` checks, palette vars) and `custom-design.server.ts` (`creativeBrief`, `designCustom` draft → checks → one repair → fallback, `editCustom`). `render.ts` `customDocument` serves the custom homepage.
- Imagine designer: `mockupPrompt` / `mockupBuildPrompt` / `autoFixContrast` in `custom-design.ts`; `imagineMockup`, `designCustom(site, deadline, mockup)` and the art assets in `custom-design.server.ts`; `previewImagine` / `previewCustom` in `preview.functions.ts`; `generateImage` (`sourceImageUrl`, `guard`, `resolution`) and `imageModelInfo` in `ai-provider.server.ts`. Photo priority: `SITE_BAR` / `barFor` / `assignHeroes` in `hero-pick.ts`; watermark rejection in `google-photo.ts`.
- `src/components/looks-picker.tsx`, `live-preview.tsx`, `home-page.tsx`: UI.
- Routes:
  - `made.$id.ts` and `made.$id.$slug.ts` serve the pages; unfinished looks are sent `no-cache`;
  - `made.$id.img.$name.ts` serves stored images.

## Testing

```
npm run typecheck && npm run build && npm test
# mock mode (no AI):
PREVIEW_MOCK=1 npm run dev
node scripts/live-preview-e2e.mjs https://www.morganplumbingokc.com/ live-preview-shots/morgan 1
# Have AI make one (stand-in marks; delay keeps the ring on screen):
PREVIEW_MOCK=1 PREVIEW_LOGO_DELAY_MS=4000 npm run dev
node scripts/ai-logo-e2e.mjs /workspace/live-preview-shots/round10b-logo
# fake creative AI (text + images) on :9999, no keys needed:
node scripts/fake-ai-server.mjs &
XAI_API_KEY=fake AI_BASE_URL=http://localhost:9999/v1 IMAGE_BASE_URL=http://localhost:9999/v1 npm run dev
CHROME_PATH=/usr/bin/google-chrome node scripts/live-preview-e2e.mjs https://www.morganplumbingokc.com/ live-preview-shots/morgan-ai 1
```

`FAKE_PHOTO_INTENT=keep|find|none` sets the fake planner's `photoIntent`, and `FAKE_VISION_INDEX=<n>` sets its answer to the keep vision question (1-based; 0 = none). `FAKE_PHOTO_SUBJECT="red brick streets downtown"` makes the fake planner return that `photoSubject`, to test the planner path. For example, `NOTE="it would be great to see those old red bricks downtown" node scripts/note-photo-e2e.mjs https://www.paulsvalley.com/ <outDir>`. To simulate real-API failures with the fake server, set `FAKE_FAIL=slow|length|badjson|reject-reasoning` (add `FAKE_FAIL_ALL=1` to make the fallback model fail too). `scripts/live-preview-retry-e2e.mjs` records each card's error and can click "Retry with AI". `FAKE_SHAPE=alt` answers in drifted shapes (type under `section`/`component`, CamelCase names, nested `props`). `scripts/create-wizard-domain-e2e.mjs` screenshots the domain-first wizard steps. `scripts/preview-picture-e2e.mjs reimagine|wizard <url|-> <outDir> [lookIndex]` does the following:
- submits the form and checks that nothing reaches Formcarry before a look is chosen;
- double-clicks **Choose this look** on the given look (default 1, the second);
- checks that exactly one request is sent;
- saves the `picture` from the intercepted body.

Set `BREAK_CANVAS=1` to check the `picture_error` path.

`scripts/refine-looks-e2e.mjs <url> <outDir>` tests the note and the refine box. It checks that:
- the cards show the note;
- "Change something" scrolls to the box;
- "Show me 3 new looks" produces three new looks that reflect the feedback;
- nothing is sent until **Choose this look**, which then sends one request with `note` and `change_requests`.

Set `NOTE` and `FEEDBACK` to change the text it uses.

The last argument picks which look to choose (0–2); `APP_URL` points the script at another port. The e2e scripts intercept Formcarry, so no real lead is sent. The fake AI server deliberately returns an invented phone, email, stats and review so you can see the validators remove them.

**Google Images without a real key**: `node scripts/mock-serper.mjs` (port 9997) answers like Serper's `/images`, checks `X-API-KEY` (`mock-serper-key`), logs queries (`GET /log`, `POST /reset`), and returns real Wikimedia image URLs plus decoys (a Shutterstock result, a logo, a 640 px image, a broken URL, a portrait). Run the app with `SERPER_API_KEY=mock-serper-key SERPER_BASE_URL=http://localhost:9997`, then `NOTE="put a picture of the red bricks as the background" node scripts/note-photo-e2e.mjs https://www.paulsvalley.com/ live-preview-shots/serper-mock/paulsvalley-red-bricks`. For proxy mode, run a second "master" dev server with `SERPER_API_KEY`, `SERPER_BASE_URL` and `PHOTO_SEARCH_PROXY_KEY`, and point the clone at it with `PHOTO_SEARCH_PROXY_URL`/`PHOTO_SEARCH_PROXY_KEY`. With the fake AI server the vision step answers too (`FAKE_GOOGLE_VISION=reverse|none`). Unit tests: `src/lib/preview/google-photo.test.ts`.

`scripts/note-photo-e2e.mjs <url> <outDir>` (`NOTE`, default "use the brick streets") submits the form with a note. It screenshots the cards (photo line and "How your request was used") and each look's top. It also takes a footer shot when there is a photo credit, plus full-page shots and side-by-side boards of the three look tops (`05-tops-side-by-side.png`) and full pages (`06-full-pages-side-by-side.png`). Each look's hero image, hero type and credit go in `summary.json`. Formcarry is intercepted and nothing is chosen. Example: `NOTE="Use a photo of the downtown brick streets as background" node scripts/note-photo-e2e.mjs https://www.paulsvalley.com/ live-preview-shots/note-photo-paulsvalley-mock`.

`scripts/refine-edit-e2e.mjs <url> <outDir>` repeats Bob's steps:
1. Round 1 with his note ("use a photo of downtown pauls valley with the brick streets for the background").
2. "Use editorials picture on dark premium". Checks: only the Dark Premium card changes, it keeps its name and layout, its hero bytes equal Editorial's, and it has a "photo from" line.
3. "Make Dark Premium lighter so you can see the image better." Checks: only Dark Premium changes, there are 3 variation chips, a Changed: line, a brighter hero and the same photo; a chip swaps only that card.
4. "Show me something different" (no look named). Checks: at least 2 new styles, at least 2 new hero treatments and at least 2 hero photos not shown in round 1.

It exits 1 on any failed check, writes before/after boards (`03-borrow-before-after.png`, `04-lighten-before-after.png`, `06-round1-vs-regenerated.png`) and writes `summary.json`. Run it with the fake AI server (`FAKE_BOB_ROUND1=1` makes round 1 Editorial / Dark Premium / Playful like Bob's) and the mock Serper. Unit tests: `src/lib/preview/look-edit.test.ts` and `src/lib/preview/refine-target.test.ts` (Bob's two phrases, labels, positions, borrows, round variety).

Round 1 photos: run the app with the mock Serper and the fake AI server, then `SERVER_LOG=<dev log> EXPECT_DISTINCT_HEROES=1 NOTE="" node scripts/note-photo-e2e.mjs https://www.paulsvalley.com/ live-preview-shots/round1-photos`. The mock's round-1 fixtures for the three town queries mix three welcome signs (one of them the same picture at another size, titled "gateway"), a dim park, the historic district, a downtown night street, a brick main street, the depot and the water tower. The check passes when the three heroes are different pictures with three different subjects and none is a sign. Unit tests: `src/lib/preview/hero-pick.test.ts`.

Quality gate (business types): the mock's Pauls Valley pool also has a gravel lot / RV park ranked first by Google, and the live paulsvalley.com site photos include the airport and a library interior. Plumber queries (plumb/bathroom/technician/home) get a van, a pipe diagram, a finished bathroom and a renovated kitchen. Restaurant queries (restaurant/dining/dish/cafe/food) get two menu boards, a dining room and two plated dishes. The fake AI answers the "Rate EVERY photo as a homepage hero" call from the titles (bad words 3, good 8-9, otherwise 5; `FAKE_RATING=none` gives no answer). Run with `FAKE_BOB_ROUND1=1` on the fake AI, then `SERVER_LOG=<dev log> NOTE="" node scripts/note-photo-e2e.mjs <url> <outDir>` for https://www.paulsvalley.com/ (add `EXPECT_DISTINCT_HEROES=1`), https://www.morganplumbingokc.com/ and https://www.cafe501.com/. Unit tests: `src/lib/preview/hero-brief.test.ts`.

Custom Design (from scratch): the fake AI answers the brief, design, repair and edit calls (`scripts/fake-custom-design.mjs`: a realistic page with SVG art per concept). `FAKE_CUSTOM=broken` returns a broken first draft (header nav missing pages, a script, external image/link, onclick, low contrast, a 1400px width) that the repair pass fixes. `FAKE_CUSTOM=broken-always` keeps it broken, so the card falls back to the template. `FAKE_CUSTOM=slow` sleeps 180s, so the draft times out and falls back. After a round, run `CHROME_PATH=… node scripts/custom-look-check.mjs http://localhost:8080 <third card id> <outDir>`. `scripts/refine-edit-e2e.mjs` adds a "Make the custom one darker" step (`CUSTOM_EDIT`) when a Custom Design card exists. Unit tests: `src/lib/preview/custom-design.test.ts` (also the Wolf River Bob regression).

Imagine designer (stand-ins): the fake AI answers image prompts containing "website homepage design" with a sample mockup PNG (`fakeMockupPng`: the brief's colors, header, headline bars, photo area, a rocket when asked, cards). It answers the "MATCH THE DESIGN MOCKUP" vision build with the realistic page plus one `@img:art-1` asset, and the "Illustration / artwork" prompts with art. `FAKE_IMAGINE=fail` makes the mockup fail (text-brief fallback). `FAKE_CUSTOM=lowcontrast` adds `.btn.small{background:#e85d04;color:#fff}` (3.5:1), which the automatic contrast fix must correct without a fallback. The mock Serper returns a Vecteezy decoy for startup/founder queries, which must be skipped as "stock / watermarked". Unit tests: `custom-design.test.ts` (mockup prompts, contrast auto-fix), `photo-priority.test.ts` (site photos win over Google, watermarks), `keep-art.test.ts` (cutout variety).

Custom Design art (round 7, stand-ins): Imagine edits with an `images` array are logged as "edits (N reference images)". Art prompts ("Illustration / artwork for a website section") on `/images/edits` get art (`FAKE_IMAGINE=artfail` fails only the art, on edits and on the generations retry, which tests dropping planned art and the Google last resort). The vision build (`fakeMockupBuild`) uses the planned `imagine art` and the signature graphic (`@img:brand-art`) and returns `regions`. `FAKE_CUSTOM=plain` makes the first build ignore the mockup's dark blocking, so the fidelity check sends it back once. Unit tests: `custom-design.test.ts` (mockup color sampling, fidelity high/low), `photo-priority.test.ts` (signature graphic detection).

### Round 19a: domain order per tab; change box back in each card

The domain pair follows the tab (`REIMAGINE_DOMAIN_OPTIONS` / `NEW_SITE_DOMAIN_OPTIONS` in `new-site-form.tsx`): Reimagine shows "I have a domain" (selected) then "Get Domain, Email & Hosting"; Build a New Site shows "Explore Domain, Hosting & Email" (selected) then "I have a domain". Switching tabs resets each tab to its default. Stored values are unchanged (`domain_choice` "have" / "get").

The per-look change box ("What would you change? (<look> only)", `CardEditBox`) is shown in every card, and under the full-size preview, in every state, including after a look was chosen and sent (it used to disappear then, leaving only the shared "Not quite right?" box). A change after sending edits only that look; choosing it sends a new pick with `change_requests`. The night theme gets readable tints for the emerald/amber notices on the looks page. Footer stamp `r19a`.


### Round 19c: per-card photo/subject requests and less-formal tone

A per-card "What would you change?" request that names what should be shown ("Show a Banana and smash burger together", or any subject/photo/image/food/product wording) is now treated as a hero-image change, even without the word "photo". New sites and sites with no photos remake the hero via Grok Imagine; real businesses with their own photos swap only among those photos, and the card says which photo was chosen or that none on the site matches. "Less formal" / "more casual" is its own adjustment (casual typography and feel), not "calmer" / decorations-off. The "Changed:" line reports each part of the request honestly. Footer stamp `r19c`.

### Round 19b: per-card change boxes only

The shared "Not quite right?" box under the three looks is gone (`LooksPicker` no longer takes `onRefine`). Every change goes through a card's own "What would you change?" box (`CardEditBox`, also under the full-size preview); the request is still added to `change_requests` and sent with each pick. "Change something" in the preview bar focuses the preview's box. Under the cards: a small "Want 3 brand-new looks? Start over" link (`onStartOver`) that scrolls back to the home form (URL, email and note kept) and focuses the URL; after the 5th request, the "That's all the rounds for this preview…" line. Footer stamp `r19b`.


### Round 20: customer portal

A login-protected portal at `/portal` lets a customer who bought a domain and hosting (first user: managing a live site such as rocketsalsa.com) sign in with a passwordless 6-digit code and request changes to their live site. The admin **Customers** screen (existing secret admin path) creates the customer, links a made site id, stores SFTP hosting details with the password encrypted, can test the connection, issue a one-time login code/link (works without email/SMS), and can conservatively import files from the host (size-capped; protected paths skipped).

Change flow: request → a preview of the edited static export (not live) with a summary of what changed → Approve (publish over SFTP) or Discard / ask again. Publish backs up replaced files first (numbered versions under `.reimago-backup/`), uploads only changed files, never deletes remote files, never touches `.htaccess` / cgi-bin / mail, and puts media under `/media/` (hosts may block `/img/`). One-click rollback re-uploads an earlier version. Audit log of logins, requests, publishes and rollbacks. Customers only ever see their own site. CSRF (`x-rmg-portal`) on mutating routes. On a reseller, the portal uses that site's brand and omits the "Powered by Reimago" line.

Footer stamp `r20`. Screenshots: `/workspace/live-preview-shots/round20/`.


### Round 20a: portal "Bad request." on Send code

The `/portal` sign-in POST was rejected with a generic 400 "Bad request." on the published app because the CSRF same-origin check compared `Origin` (https://reimago-test.grok.me) to the raw `Host` / `X-Forwarded-Host`, which Grok Build / Vercel rewrite to a `*.vercel.app` deployment URL (and may send as a list or with `:443`). The check now normalizes those headers and also accepts this app's public hostname. A missing secret is still a clear 503 that names the setting. The login card and its error banner are centered so the error no longer runs off the right edge. Footer stamp `r20a`.


### Round 21: mailing list and several sites per customer

Signup forms (Reimagine and Build a New Site) keep an optional, unchecked-by-default marketing consent line under the email field: “Email me tips and offers from Reimago. Unsubscribe anytime.” (reseller sites use the reseller's name). The form works without ticking it. Service email about the visitor's own preview or site is separate and always allowed. Consent yes/no, the time, and the exact text version (`v1`) are stored with the lead and tagged with the site when the form is on a reseller. Older leads are “unknown.”

The secret admin path has a **Mailing list** screen: one row per unique lowercased email (first/last seen, lead count, form types, site tags, consent, verified once they entered a portal code). Filters (consent only, verified only), search, and a CSV download. Unsubscribe is a signed-token `/unsubscribe?t=…` page, plus an admin button; unsubscribed emails stay out of the consent-only export until they tick the box again. The list is never public. This round never sends marketing email from the app. Token signing uses the existing `PORTAL_SESSION_SECRET` or `ADMIN_SESSION_SECRET` — no new secrets.

A customer (one email) can own several made sites / domains / hosting targets. Existing r20 single-site customers migrate into `portal_sites` with no data loss. Admin can **link another site** (hosting passwords still encrypted, never returned). The portal shows a site picker when there is more than one site; a single-site customer goes straight in. All portal actions are scoped to the chosen site, and a customer can only touch their own. A site with no hosting is preview only (read-only, no publish), so two previews under the same email work without SFTP details.

The r20a CSRF fix is unchanged. Footer stamp `r21`. Screenshots: `/workspace/live-preview-shots/round21/`.


### Round 22: email-and-password portal accounts

For the testing period, `/portal` uses a traditional email and password instead of a one-time code as the default. The page shows a **Sign in** card first (email + password) and a **Create account** card directly below it; both are always visible, with no tabs. Registration asks for an optional name, email, password and confirm (at least 10 characters, plus a basic common-password check), and the same optional unchecked marketing-consent box as the home-page forms.

Creating an account never grants access to any site, even if a customer or preview was already created with that email — the email is not verified. A new account sees “No sites yet. Your account manager will connect your site.” until an admin links the account to a customer. Admin Customers lists registered accounts and can link or unlink them, issue a one-time temporary password (shown once, must be changed at the next sign-in), disable, or delete the account (the customer and sites stay). Registered emails appear on the mailing list as verified=NO, with consent from the checkbox.

Passwords are hashed with scrypt (same helper as admin passwords) and never logged. The session cookie is still `rmg_portal` (httpOnly, signed with `PORTAL_SESSION_SECRET`). The r20a CSRF check is unchanged. `PORTAL_LOGIN_MODE=code` turns the old code-login UI back on; the endpoints stay in the code. No new secrets. Footer stamp `r22`. Screenshots: `/workspace/live-preview-shots/round22/`.


### Round 23: uploaded logo and salsa photos (not steak)

Bob’s Rocket Salsa run (Build a New Site / Reimagine look set: Your Site, Improved, Dark Premium, Sunlit Cut) showed a generic plane-ish mark instead of the uploaded chili-rocket logo, and Google hero photos of steak, with the card line “no usable photos on your site.”

Root causes: “Make this site awesome and yummy” was read as a request for generic “appetizing food” (which image search often fills with steak) and never included the product (salsa). “I have a domain” (rocketsalsa.com) was recorded but not read, so the live site’s photos and logo were skipped. An uploaded logo could also be dropped when its minted `/made/…/img/upload-logo` URL was root-relative, or when the store read required the URL host to match `PUBLIC_ORIGIN` at look-build time (Grok Build / Vercel host rewrites).

Fixes: “yummy” / “appetizing food” is specialized to the business’s product (appetizing salsa). Default image queries for a salsa maker search for salsa, not downtown or generic food. “I have a domain” now reads that live site for photos and a fallback logo; an uploaded logo always wins. Own-store logo URLs are accepted as relative paths, and the image is read from the store by id without a host match. Footer stamp `r23`. Screenshots: `/workspace/live-preview-shots/round23/`.


### Round 23a: do not scrape “I have a domain” on a new-site build

Bob’s Rocket Salsa run was a **Build a New Site** (not Reimagine My Site). He typed rocketsalsa.com under “I have a domain” as the domain they own. That live site was itself a prior Reimago new build (with the uploaded logo) and is not a source to scrape. r23 had started reading that domain during a new-site brief; that was wrong.

The home form has two paths: **Reimagine My Site** (website URL + “What should change?”) calls `previewRead` and scrapes that URL. **Build a New Site** calls `previewFromBrief`; “I have a domain” is only the new site’s address and is never fetched. Scraping happens only when the visitor explicitly chose to redesign an existing site and supplied a site URL for that purpose.

r23 logo and photo-search fixes stay: relative `/made/…` uploaded logos are kept and read from the store by id; “yummy” / “appetizing food” is specialized to the product (appetizing salsa); default image queries search for salsa (including jalapeños and tomatoes), not generic food or steak. Footer stamp `r23a`. Screenshots: `/workspace/live-preview-shots/round23a/`.


### Round 24: portal change requests can add a page and a photo

Bob asked, from /portal, to “Add this jar to a products page” and attached a 2.3 MB JPEG of the jar. The Review screen summarized the request correctly, but the preview was only the homepage: no Products page, no jar, and the hero still showed the stored “Edmond, Oklahoma” line (that copy is already on the live rocketsalsa.com export; the business is in Pauls Valley). “Launch a message” was an unrelated homepage rewrite the old edit planner could apply.

Root causes: the change form already accepted a photo and stored it, but `applyChange` never loaded it or patched HTML. Photo requests were only noted (“applied on the next publish”). The AI planner could rewrite the homepage headline/lead. And each request re-exported the linked made site instead of editing the customer’s current files, so new pages could not be added and unrelated copy could change. The review iframe always opened `index.html`.

Fixes (portal change flow only; site generation / looks / photo search were not changed): uploaded photos are checked (real image types only), resized to a 1600px edge and compressed, rotated upright from EXIF orientation (phone photos are often orientation 6), and saved under `/media/` (Webhero blocks `/img/`). A request for a products page creates `products/index.html` from an existing page’s header/footer, puts the jar on it, and adds a Products nav link on every page. The review preview opens that page. A guard restores main copy (including city names) the owner did not ask to change. Publish uploads the new page and media; live URL checks include those paths. Tests use a mock host — nothing was published to rocketsalsa.com. Footer stamp `r24`. Screenshots: `/workspace/live-preview-shots/round24/`.

### Round 25: admin lead tools and portal Account / DNS shell

Site generation, looks, photo search and intake are unchanged (frozen). New work is isolated: admin lead dedupe/delete plus a portal-shell module on the existing `/portal` session and CSRF.

**Admin (BUI-16).** The Leads screen has Remove duplicates (same email, case-insensitive, plus the same mode and business/site name; keeps the most recent of each group) and a Delete action on the far right of each row. Both ask for confirmation and show a result count. Dedupe does not unsubscribe anyone. Deleting a lead also marks that email unsubscribed/suppressed on the mailing list (a later form submit does not resubscribe marketing unless they re-consent) and writes an admin audit entry. Customers, portal accounts and sites are never deleted. The old Sites nav and heading are now **White-label**; routes stay `/sites` and the nav id stays `sites`.

**Portal (BUI-17).** A left menu (drawer on mobile) lists Account, Manage sites (the default landing after login; the existing site picker and change flow live here), and Manage DNS, plus Change password and Sign out. The Account page updates name and contact; changing the email requires the current password. Billing is behind a provider adapter with no provider chosen yet (“Billing is not set up yet”), plus renewal-terms and consent storage, a cancel button, and a receipts list. There are no card inputs; card numbers never touch this server or database. Manage DNS opens an “Are you sure?” modal; a correct password sets a 10-minute httpOnly step-up cookie (not a client-only flag). Failed attempts are rate-limited and audit-logged. Records are shown only for domains on sites linked to that user, through a DNS adapter. Production default is not connected (waiting on the Webhero or ONEsite domains API). Tests and screenshots use an in-memory adapter (`DNS_PROVIDER=memory` on a local sidecar only). Deleting MX, NS, or apex records needs an extra confirm. Wiring the real provider is one file.

Footer stamp `r25`. Screenshots: `/workspace/live-preview-shots/round25/`. No new production secrets.

### Round 26: neutral reseller settings and relay headers

Reseller (white-label) deployments now use neutral setting names, `WL_MASTER_URL` and `WL_SITE_KEY`, and relay headers `x-wl-visitor-ip`, `x-wl-visitor-ua`, `x-wl-visitor-country`, `x-wl-public-base`, and `x-wl-build`. A wholesaler does not see the Reimago name in the settings it installs or in the calls its site makes.

The earlier names still work as a fallback: `REIMAGO_MASTER_URL` / `REIMAGO_SITE_KEY`, and the old `x-reimago-*` headers. When both a new and an old setting or header are present, the `WL_` / `x-wl-*` name wins. The current master should set neither pair. Site generation, looks, photo search and intake were not changed. The Reimago-branded house site (master home, footer, “Powered by Reimago”) is unchanged. Footer stamp `r26`.

### Round 26a: admin data backup

A signed-in admin can download a read-only JSON snapshot of the app database from Settings → **Download backup**. The file is named `reimago-backup-YYYY-MM-DD-HHMM.json` (America/Chicago), includes a manifest (release, timestamp, per-table row counts, redaction notes), and covers every app table from the schema code: leads, mailing list, made sites and images, white-label records, admin settings, portal data, and audit logs. Password hashes, session secrets, SITE_CRED_KEY-encrypted hosting passwords, white-label site-key hashes, and one-time login code hashes are cleared in the file and must be re-entered after a restore. API keys, tokens, and card data are not included (card numbers are never stored). The download uses the same secret admin path and session cookie as other admin actions, is rate limited, and is audit-logged by filename and size only. A restore script (`scripts/restore-backup.mjs`, see `BACKUP.md`) loads the file into an empty or matching Postgres database via `DATABASE_URL`. Site generation, looks, photo search and intake were not changed. Footer stamp `r26a`.


### Round 26b: backup download within host size limits

r26a built one JSON file with inlined images and only then set `Content-Disposition`. A non-streamed Vercel response cannot exceed 4.5 MB, and a single made-site image can already be 6 MB (≈8 MB as base64). When that cap is hit, the connection drops before a usable filename is applied, and Chrome saves a failed `backup.txt` with "site wasn't available."

The Settings **Download backup** button now fetches a small index (totals and part list) plus parts each kept under 3 MB, splits large images across parts, assembles one `reimago-backup-YYYY-MM-DD-HHMM.json` in the browser, and shows a clear error if any part fails. The success message repeats row, image, and part totals so you can confirm the file is complete. The restore script still loads that assembled file (and can assemble an index plus part files). Site generation, looks, photo search and intake were not changed. Footer stamp `r26b`.


### Round 26c: backup snapshot is stable mid-download

r26b wrote the "backup started" audit row after the index had already counted `admin_audit`, then rebuilt the part plan from the live database on every part request. The completeness check then saw 1 audit row where the index expected 0 (or a shifted slice) and refused to save the file.

The start audit is now written first, and the index records a cutoff timestamp plus primary keys. Every part exports only that snapshot, so a new lead, mailing-list row, or audit entry during the download cannot change counts or fail the file. A missing part or missing rows still fails. If a table somehow has extra rows, the page saves the file and shows a warning. Footer stamp `r26c`.

### Round 27: ONEsite front, looks, and the database mirror

- **Looks.** A site's chrome follows its `look` (`reimago`, `plain`, `onesite`), not whether it is a tenant. The master reads its brand from `HOUSE_*` settings and stays Reimago when none are set. A Sites record has a Look field (`plain` or `reimago`).
- **ONEsite front.** With `HOUSE_LOOK=onesite` the home page carries the reseller pitch around the working form (`src/components/reseller-pitch.tsx`). Not switched on by this release.
- **Mirror.** Settings → Mirror to backup database copies production into `BACKUP_DATABASE_URL`. See `BACKUP.md`.
- **Backup catalog.** `reseller_sites.look` is included.
- Full notes: `HANDOFF-neutral-master.md`.

### Round 28: ONEsite logo and a daylight home page

- **Logo.** `src/components/onesite-logo.tsx` is the ONEsite wordmark (the 1 in the O, colored dot on the i) redrawn as vector outlines. On the `onesite` look it replaces the initial-and-name mark in the header and footer unless `HOUSE_LOGO_URL` is set. `public/onesite-icon.svg` is the browser tab icon for that look.
- **Daylight.** On the `onesite` look the home page is light: the night theme's tokens are re-pointed in `src/styles.css` under `.theme-night[data-look="onesite"]`. Reimago and plain storefronts are unchanged.
- **One orange button.** The main call to action on the `onesite` look is orange (`--onesite-cta`); everything else is ink, white and the brand blue.
- **Headline.** "AI is here to stay. Start your web design business today."
- To see it, set `HOUSE_LOOK=onesite` on the master. That changes every address the master answers on, including reimago-test.grok.me.

### Round 28a: ONEsite home ends after the three steps

On the `onesite` look the home page now stops after the three steps under the form. The reseller pitch section and "Four Things We Rebuild" are not shown, and their header links are gone. The form layout is unchanged. `reseller-pitch.tsx` stays in the tree for the later design pass.

### Round 28b: republish stamp

No code change. A new stamp so the master can be published again with the setting `HOUSE_LOOK=onesite`, which was left off the r28a publish.

### Round 29: ONEsite white-label line, How it works, Pricing and footer links

ONEsite look only. Reimago and plain storefronts are unchanged.

- **Under the headline:** one line about white label with a jump to that section.
- **How it works:** two tracks side by side, "For your own site" and "White label" (`#how`, `#white-label`).
- **Pricing (`#pricing`):** white label first, then hosting, then domain names. All numbers live in `src/lib/onesite-pricing.ts`.
  - White-label prices are **Claude's proposal, not final** (market check 2026-12-03: Duda White Label $149/mo yearly with 4 sites then $17/site; Brizy $159/mo with 10 sites then $8/site; 10Web Agency Core $80/mo yearly for 20 sites; Simvoly white label from $59/mo). Billing is not built; nothing is charged.
  - Hosting and domain prices are WebHero's published retail prices as read from webhero.com on 2026-12-03. Confirm with WebHero.
- **Footer:** the link groups from the footer of onesite.com (Navigate, Resources, social, legal). Some point at pages on onesite.com that still describe the old product.
- **Header:** White label and Pricing links.
- The page describes the reseller offer; the reseller sign-up itself is not built yet.

### Round 30: Contact page, hero photos chosen for the business, Sunlit Cut headline fit

- **Contact page** at `/contact` with email, phone and address. The master's come from `HOUSE_CONTACT_EMAIL`, `HOUSE_CONTACT_PHONE`, `HOUSE_CONTACT_ADDRESS` (ONEsite's phone and address are the defaults on the `onesite` look). A white-label site's come from its own record: admin → Sites has Contact phone and Contact address. Stored on `reseller_sites`; included in the backup catalog.
- **Hero photos (generator change).** Bob's cafe501.com run gave Dark Premium an old black-and-white photo and Sunlit Cut a staff group photo. Cause: the scene and mood bonuses in `hero-pick.ts` were written for town sites and applied to every business. Now `assignHeroes`, `heroScore` and `moodFit` take a `HeroContext`: town-style bonuses only for the `town` brief; a business gets mood from light and color; a black-and-white photo cannot be a hero unless the owner asked for vintage. The vision rating prompt and the restaurant brief also rate archival and posed group photos low. Tests reproduce the bug in `hero-pick.test.ts`.
- **Sunlit Cut headline.** The bleed hero's type fits 2 to 4 words; a longer headline gets `h-mid` or `h-long` (`sections.ts`, `theme.ts`).
- **Preview banner** says "Built by <site name>" when the master is not wearing the Reimago look.
- **Moving off Grok:** every build step is a keyed API call (Firecrawl, xAI or OpenAI, Serper, Resend, Twilio, Formcarry, SFTP, Postgres). Grok-specific packaging to change on another host: the nitro `vercel` preset in `vite.config.ts`, `grokPwaPlugin` and `server/middleware/grok-pwa.ts`, and the `GROK_PROJECT_ID` / `VERCEL` checks that decide the data store.


### Round 31: photo choices made under old rules are no longer reused; sepia photos; form field order

- **Why r30 looked unchanged for cafe501.com.** The photo ranking for a site, including which photo each look got, is stored for six hours (`plannedPhotos`). A rebuild inside that window reused the choices made before r30. The storage key now includes `PICK_RULES` (`google-photo.server.ts`); bump it whenever the photo rules change.
- **Sepia.** `isMonochrome` only caught gray photos. `PixelStats.spread` measures how much the colors differ from each other; a one-tint photo (sepia) scores under `MONO_SPREAD`. Measured on sample photos: sepia 0.02 to 0.055, color 0.10 and up.
- The builder's fallback assignment now uses the stored site kind (`PlannedPhotos.ctx`), so a business never gets the town rules there either.
- **Home form:** Tab goes website address, email, notes. Layout unchanged.

### Round 32: one look written by Claude

- **New optional secret: `ANTHROPIC_API_KEY`** (from console.anthropic.com; `CLAUDE_API_KEY` also read). With it set, the last AI-written look of a round (Sunlit Cut in the usual order) has its pages and its copy pass written by Claude; Dark Premium stays with the default provider. "Your Site, Improved" is composed from the section library and has no AI writer. Without the key nothing changes.
- `CLAUDE_MODEL` overrides the model (default `claude-sonnet-5-5`). `CLAUDE_WRITER=off` turns it off without removing the key.
- If Claude fails or runs long, the default provider's fast model writes that page, as before. The card shows "Written by Claude" or "Written by Grok" from the model that actually wrote the homepage.
- Code: `chatText({ provider: "claude" })` and `toClaudeRequest` in `ai-provider.server.ts` (Messages API); `assignWriters` and the attempt list in `builder.server.ts`; `DesignDirection.writer` / `writtenBy`; `normalizeDirection` keeps both.
- Planning, art direction, photo rating, critique and images are unchanged (default provider). Not tested against the live Anthropic API from the build sandbox: checked against a stand-in server only.
- **Sunlit Cut headline:** the 5-6 word and 7+ word sizes are smaller again (cafe501.com still clipped "yummy" at r30).

### Round 33: the real cause of the cafe501.com photos

- r30 and r31 fixed the wrong code path. Bob's note was "Make it yummy". The planner turned that into a photo subject, and a named subject takes the `findReal` branch in `buildLook`, which searches Google, then Openverse / Wikimedia, and hands each look the next result with **no quality gate**. Wikimedia matched "food" to a 1918 Food Administration photo and a conference group photo.
- **A mood is not a subject.** `isFoodMoodOnly` (`owner-request.ts`): on a food site that has its own photos, a subject made only of general food and appearance words is dropped, so the normal path runs (the business's own photos first, all gated). A named thing ("salsa", "the brick oven") is still searched.
- **Free-license photos are gated on that branch too.** `gateWebPhotos` (`builder.server.ts`): in color, on-topic, and rated at least `HERO_BAR` for this business by vision; with no vision none are used. Looks left without a real photo get an AI photo, as before.
- r32's Claude writer worked on the live site (the card read "Written by Claude").

### Round 34: Claude art-directs its own card

- Until now cards 2 and 3 were fixed templates ("Dark Premium", "Sunlit Cut": set palette, fonts, hero and headline in `site-improved.ts` / `look-diversity.ts`); the AI art director's choices were overwritten for both. Claude only wrote the words on card 3.
- With `ANTHROPIC_API_KEY` set, `claudeDirection` (`builder.server.ts`) asks Claude for its own direction for card 3: a style name, mood, palette, fonts, hero treatment (caption, cinematic, collage, poster, panorama, framed), buttons, corners, footer, motifs, photo direction and headline. It runs alongside the main art-director call. `normalizeDirection` keeps it within what the renderer draws and fixes unreadable color pairs; hero, header and section recipe follow the chosen treatment (`STYLE_PLAN`).
- The card shows "Designed and written by Claude". If the direction call fails, comes back dark like card 2, or the owner asked for a theme or period style (already forced onto every look), card 3 stays Sunlit Cut and is still written by Claude.
- The card's name is now Claude's own, so anything that keyed on the name "Sunlit Cut" for card 3 does not apply to it; it uses the general renderer. Checked by rendering two stand-in directions (collage and poster) in a browser; not run against the live Anthropic API from the sandbox.

### Round 35: Claude builds its card from scratch, homepage and one level under it

- **Card 3, with `ANTHROPIC_API_KEY` set:** `claudeDirection` now also returns Claude's plan for a from-scratch homepage (`page`: metaphor, composition, any Google Fonts, motion, illustration). That becomes the look's `custom.brief`, which switches on the from-scratch route that has been off since round 16 (`previewCustom` → `designCustom`), with Claude writing the HTML and CSS (`provider: "claude"`, up to 125 s). No Grok Imagine mockup for this card (`previewImagine` returns early); the normal photo rules apply (own photos first), not Imagine-first art.
- **One level under the homepage:** `previewCustomPages` (new server step, relayed like the others) → `designCustomPages`: for each planned page, Claude writes that page's `<main>` and extra CSS in the homepage's design. Stored as `StoredPage.custom`; `renderSitePage` shows it inside the homepage's own header, footer and CSS (`customShell`), with our contact form on the contact page. The browser starts this step without waiting, so the cards are not held up; until a page is ready, and for any page that fails its checks, the page is the template one as before. Nothing deeper than that level is built.
- Safety is unchanged: everything Claude writes goes through `sanitizeCustomHtml`, `sanitizeCss`, the contrast fix and the copy guard; the homepage also gets the full `validateCustom` checks with one repair pass, then the polished fallback, then the template look.
- The per-card edit box uses Claude for this card (`editCustom`). The card keeps its "Designed and written by Claude" line after an edit.
- Expect card 3 to arrive later than the other two (template build, then the from-scratch homepage).
- Checked end to end with stand-in pages returned by a fake API (homepage through the real checks, three inner pages, rendered in a browser). Not run against the live Anthropic API.

### Round 36: Claude's inner pages are written only when its card is chosen

- r35 wrote the pages under Claude's homepage as soon as the cards appeared, for every run. Now the browser calls `previewCustomPages` after `previewFinish`, only when the owner chooses Claude's card (and its from-scratch homepage was used). Runs where another card is chosen, or none, spend nothing on those pages.
- Rough cost per run at list prices for the default model (estimates, not measured): about a quarter of a dollar for Claude's card without inner pages; roughly half a dollar more when it is chosen and the inner pages are written.

### Round 37: thin storefronts and usage per site

**Thin storefront.** A white-label site can now be three small files (`storefront/` in this repo: `src/lib/forward.ts`, `src/routes/index.tsx`, `src/routes/$.ts`). It forwards every request to the engine with one secret, `WL_SITE_KEY`, in the header `x-wl-site-key`. No product code, no database, no other keys. Engine releases reach every storefront at once.

- Engine side: `src/start.ts` (app-wide request middleware) → `storefrontFor` in `src/lib/reseller/storefront.server.ts`. A valid key runs the whole request inside the site context (`runAsSite`), so `siteBrand()` returns that site's brand (the engine renders the reseller's pages itself), links use the reseller's address (`x-wl-public-base`), rate limits key on the reseller's visitor, and leads and email carry the site.
- Refused through a storefront: the control panel path, `/setup`, `/portal`, `/api/*` (404). Unknown or revoked key: 401. Paused: 403. A visitor cannot supply `x-wl-*` headers: the storefront drops them and sets its own.
- Steps are counted and capped in `meterStorefrontStep` (`storefront-usage.server.ts`), called from `relayToMaster` when the engine is serving a storefront: same monthly soft and hard caps and hourly limits as the full-code relay.
- The full-code reseller mode (same repo deployed with `WL_MASTER_URL` + `WL_SITE_KEY`, relaying step by step) still works and is unchanged.
- Not on a storefront yet: the customer portal (customer data has no per-reseller owner column).
- Known wart: on Grok, the engine's own share-card head tags are added to pages before the storefront adds its own.

**Usage per site.** `src/lib/usage-meter.server.ts` records, per site per month in `reseller_usage`: AI calls with the token counts each provider reports and an estimated cost from list prices (`AI_PRICES` overrides), AI images made, Firecrawl site reads, photo searches, and sites chosen. Requests that are not from a reseller are recorded under the id `house`. Control panel → White-label shows a line per site and one for the engine's own visitors. Estimates only; image prices are not included.

### Round 38: server steps move to /_engine/fn so storefronts can forward them

- First live run on reimago.ai (thin storefront, r37): the page loaded, then "Cannot read properties of undefined (reading 'ms')" when the form was submitted. Cause: the storefront is itself a TanStack Start app, and the framework answers `/_serverFn/*` on its own before the forward-everything route runs, so the engine's steps never arrived (500 from the storefront).
- Fix on the engine only: `tanstackStart({ serverFns: { base: "/_engine/fn" } })` in `vite.config.ts`. The storefront has no handler for that path, so it forwards it. Storefronts need no change. Please keep this option.
- The progress-time lookup no longer breaks the page if its answer is missing (`home-page.tsx`).

### Round 39: Claude's card no longer holds up the others; cheaper sub-pages

Bob's r36 measurements: almost 4 minutes to three cards, about $0.27 of Claude per run and $0.76 more when Claude's card is chosen.

- **Cards appear as they finish.** `makeLooks` (`home-page.tsx`) returns as soon as the three template builds are done. Claude's card shows its draft with a note ("Claude is designing this page from scratch…", `LookInfo.pending`) and cannot be chosen yet; `upgradeLook` swaps in the from-scratch page when `previewCustom` finishes.
- **No AI-written safety net for Claude's card.** `sectionsFor` composes that card's template pages from the section library when the look has a from-scratch plan (`design.custom`, `directedBy: "Claude"`). Before, Claude wrote a full template homepage and copy pass that was then replaced. If the from-scratch homepage fails, the browser asks for the AI-written template version (`previewRetryAi`; `design.custom.failed` switches the AI writer back on).
- **Sub-pages share one stored copy of the homepage.** `innerPagePrompt` now puts everything that is the same for every page (rules, concept, facts, the homepage) in the system text, marked reusable (`cacheSystem` → Anthropic prompt caching). One one-token request stores it; the pages then run in parallel and read it at a fraction of the price. Usage estimates price stored and reused text the way Anthropic bills it.
- **Shorter sub-pages:** html under 11,000 characters (was 16,000), css under 5,000, 2 to 4 sections after the hero, `maxTokens` 9,000.
- **Optional setting `CLAUDE_PAGES_MODEL`:** a different Claude model for sub-pages only (for example `claude-haiku-5-5`), to compare cost and quality. Unset = the main model.
- Checked with a stand-in for the Anthropic API in a browser: cards at 3 s with Claude's pending, swap when ready, label correct, choose disabled while pending; three sub-pages built reading the stored text. Not measured on the live API.

### Round 40: the smaller Claude model writes the sub-pages

- Bob: "Let's do the cheaper model on sub pages." `claudePagesModel()` now defaults to `claude-haiku-5-5`; the homepage design and Claude's art direction stay on the main model (`claude-sonnet-5-5`). No setting is needed. To go back, set `CLAUDE_PAGES_MODEL=claude-sonnet-5-5`.
- If the smaller model's page fails its checks, that page stays a template page, as before. Bob judges the quality by eye; cost and time not yet measured.

### Round 41: the customer portal on reseller storefronts

Bob (4 Dec): resellers' customers must be able to work on their sites. The portal existed but nothing recorded which reseller a customer belongs to, so it was blocked on storefronts.

- **Owner on every customer and login.** `portal_customers.owner` and `portal_accounts.owner` (`migrateOwners`, idempotent): a reseller's site id, or `house` for the engine's own storefront. Every existing row becomes `house` (rocketsalsa.com is the one real customer). An email is unique per owner (`(owner, email)` indexes replace the old unique-email constraints). Sites, versions, requests and audit rows hang off the customer, so they follow it.
- **Scoping.** `portalOwner()` (`src/lib/portal/owner.server.ts`) is the storefront's site id for a storefront request, else `house`. Lookups by email (`getCustomerByEmail`, `getAccountByEmail`), sign-up (`createAccount`) and customer creation use it. `resolveActor` treats a session whose customer or login belongs to a different owner as signed out, so a cookie from one site is worthless on another.
- **Open through storefronts.** `/portal` is no longer in `blockedForStorefront`. The portal page already takes its name and look from `siteBrand()`. The same-origin check accepts the reseller's own domain when the storefront vouches for it (`x-wl-public-base`, set only by the storefront).
- **Messages.** Sign-in emails go out under the reseller's name (`fromLine`), and sign-in links use the reseller's address.
- **Control panel → Customers.** A new customer gets a "Belongs to" choice (this site or a white-label site); rows and logins show who they belong to; a login can only be linked to a customer of the same owner; the one-time sign-in link for a reseller's customer points at the reseller's first domain.
- Not built yet: a reseller's own screen to add and manage their customers (today Bob does it in the control panel), and automatic creation of a portal customer when someone chooses a site.
- Tests: `src/lib/portal/owner.test.ts` (same email under three owners, a sign-in that works on one site only, the origin check, the sender name). The existing 75 portal tests still pass.

### Round 42: a registrar slot (Openprovider) and a plain-server build

Bob (4 Dec): the same code will run as two installs under two names, one on a new DigitalOcean server and one on WebHero, both using a wholesale registrar for now. He opened and funded an Openprovider account and bought the DigitalOcean server (`engine-1`).

- **Registrar slot.** `src/lib/registrar/index.server.ts` decides who answers "is this domain free?": `REGISTRAR=openprovider` or `REGISTRAR=webhero`. Unset, it is Openprovider when `OPENPROVIDER_USERNAME` and `OPENPROVIDER_PASSWORD` are set on the install, otherwise the WebHero LogicBoxes proxy. The Grok-hosted engine has no Openprovider login, so it behaves exactly as before.
- **Openprovider.** `src/lib/registrar/openprovider.server.ts`: signs in, keeps the token for a day, signs in again on a 401, checks names in groups of 15, and answers in the same four states as before (a premium name is never "available"). `OPENPROVIDER_API_URL` is optional. Read-only: nothing registers or buys a domain yet; that comes with paid checkout.
- **Callers.** The domain pop-up (`domain-pick.server.ts`) and the wizard's name check (`checkDomainAvailability`) go through the slot.
- **Plain-server build.** `DEPLOY_TARGET=node npm run build` makes `.output/server/index.mjs` (Nitro `node-server`) instead of the Vercel output. Started locally it served the home page, the portal and assets. Unset, the build is unchanged.
- Not done yet: the response shape of Openprovider's check was written from its documentation and a stand-in, not from a live call (no login on this machine). On our own server the app still calls itself a "workspace preview" because that test looks for Grok's project id; the Grok sign-in gate and that split need a pass during the server rehearsal.
- Tests: `src/lib/registrar/openprovider.test.ts` (6). Main group 608 pass; `tsc` still 21 old errors.

### Round 43: a tab you can tell apart, and a deploy script for our own servers

Bob (4 Dec) claimed the control panel on bob.me and asked for the brand from his "Bob.me branding and ads" chat, with the color showing in the browser tab so he can tell his sites apart.

- **Tab icon from the brand.** `brandTabIcon()` in `src/lib/site-brand.ts` draws a rounded square in the brand color with the first letter of the name, as a `data:` address (no file, no route). A plain-look site uses it; the Reimago design keeps `/favicon.svg` and the ONEsite look keeps `/onesite-icon.svg`. So every install and every storefront has its own tab from its name and color alone.
- **Tab color.** `theme-color` is the brand color on every look except the Reimago design (browsers that tint the tab strip or address bar use it).
- **bob.me settings** (on the server, not in code): `HOUSE_LOOK=plain`, `HOUSE_NAME=bob.me`, `HOUSE_COLOR=#ffc400`, `HOUSE_TAGLINE=Your web guy.` The home page wording is still the stock wording; bob.me's own copy is not written yet.
- **`deploy/engine-deploy.sh`**: fetches a branch or tag from GitHub, builds with `DEPLOY_TARGET=node`, runs the database step, restarts the service only if the build produced a server, and prints the release it deployed. Installed on the server as `/usr/local/bin/engine-deploy`.
- Tests: `src/lib/brand.test.ts` (2 new). Main group 610 pass; `tsc` still 21 old errors. Checked in a local browser with the bob.me settings: yellow mark and accents, title "bob.me".

### Round 44: the bold theme (bob.me: yellow page, black and white on top)

Bob (4 Dec): "on bob.me make the background yellow and contrast with black", then "black and white with yellow background".

- **`HOUSE_THEME=bold`.** The page itself becomes the brand color, with black type, white cards with a black edge, and a black main button with white words. `SiteBrand.theme`, read in `houseBrandFromEnv`; never applies to the Reimago design.
- **How.** `SiteShell` sets `data-theme="bold"`, moves the brand color to `--page` and sets `--brand` to near-black, so every accent that reads `--brand` turns black instead of disappearing into the background. The rules are one block at the end of `src/styles.css`, written like the ONEsite daylight block. Nothing changes for a site without the setting.
- **SiteSucker** (not code): created on the bob.me server as the first reseller of that install: teal `#00c2a8`, tagline "Your old site goes in. A better one comes out.", contact robert@crull.com, served at sitesucker.com by a Caddy block that adds the storefront headers. The first insert did not take (cause not found); the second did.
- Not themed yet: the customer portal has its own shell and is still light blue. The hidden share-card title still says reimago.ai (it comes from the Grok PWA middleware).
- Tests: 1 new in `src/lib/brand.test.ts`. Main group 611 pass; `tsc` still 21 old errors. Checked in a local browser: home, terms.

### Round 45: keys go onto our own server without passing through a chat

- **`deploy/engine-secrets.sh`** (installed as `engine-secrets`): asks for the xAI, Anthropic, Firecrawl, Serper and Resend keys and the Openprovider login in the server console. Input is hidden, Enter skips, a value is stored single-quoted in `/etc/engine/env`, and the only thing printed is how many characters were saved and a true or false per key. It then restarts the engine.
- **`engine-deploy` no longer runs the settings file as shell.** It reads only `DATABASE_URL` out of it, so a password with `$` or a quote in it cannot break a release. It also reinstalls both scripts from the code it just deployed.
- No change to the app itself.

### Round 46: the bold theme for reseller sites (SiteSucker in sherbet orange)

Bob (4 Dec): "change sitesucker.com to be a sherbert orange with black and white buttons and text."

- **A reseller site has a theme.** New column `reseller_sites.theme` (`''` or `bold`), in `SiteRecord`, `SiteInput`, `PublicBrand` and the brand a storefront request wears. `bold` is the r44 treatment: the page is the brand color, with black type, white cards and a black main button.
- **Control panel → White-label → a site:** a "Color use" choice (dark page with the color as an accent, or the color as the page).
- **SiteSucker** on the bob.me install is set to `#ff9e57` with `bold` (a database change on that server, not code).
- Tests: 1 new in `src/lib/reseller/reseller.test.ts`. Main group 612 pass; `tsc` still 21 old errors.

### Round 47: white boxes on the bold page

Bob (4 Dec), looking at bob.me after a real build: "On the boxes in bob.me maybe go white like the form box. It gets washed out."

- On the bold theme every box that was filled with the page color (`bg-bg`), a see-through tint (`bg-white/5`, `bg-surface/40`, `bg-accent/10` and the like) or a brand tint is now solid white with the black edge: the design cards, the "Choose your favorite look" banner, the "What would you change?" boxes, the preview frame. Their buttons are black. The footer stays the page color.
- CSS only, one block at the end of `src/styles.css`, all under `[data-theme="bold"]`. Checked in a local browser with stand-in looks (the page with the three cards).
- Also learned from the server log of Bob's first real build on bob.me (cafe501.com): three cards in about 95 s, Claude's card written in 79.5 s. His "Choose this look" failed because Claude restarted the engine for r46 at that moment. Rule from now on: no deploy while Bob is testing.

### Round 48: the install sends its own "you chose a look" email; a build screen with the site's photos; small fixes

Bob (4 Dec), after his first real builds on bob.me: the build screen "went white with the clock running"; "what would be really cool would be to have the food from their site sliding across the screen"; "the two boxes above seem redundant"; "the control panel should take on the selected colors"; and "Formcarry still sent an email to bob@reimago.ai and I didn't get one at bob@crull.com".

- **Own email (`src/lib/lead-mail.ts`, `lead-mail.server.ts`).** When Resend is set up, the visitor is not on the Reimago design and `FORMCARRY_ENDPOINT` is not set on purpose, "Choose this look" no longer posts to Reimago's Formcarry form or FormSubmit, and the Email Bot webhook is skipped. The engine emails the visitor itself: from `RESEND_FROM` with the brand's name, reply-to the same address. The small Claude model writes only the two-to-four sentence opening; the link to the preview, the picture, "just reply to this email" and the signature are fixed text, so the AI can never put a link, a price or a promise in. An opening that contains any of those, or that fails, is replaced by a plain one. The owner gets a short note only if an address is set (a reseller site's lead email, or `LEAD_NOTIFY_EMAIL` for the install). The lead row records "not used (own mail)" for Formcarry, the customer email result under reply email, and the owner note result. The control panel's "reply emails are OFF" banner no longer shows when own mail is on. The Reimago design keeps the old path unchanged.
- **Build show (`src/components/build-show.tsx`, `src/lib/build-show.ts`).** While the looks are made, the site's own photos drift along the top of the screen and its services and page titles along the bottom. They come from the facts the browser already holds after the site is read; photos load straight from the visitor's site and one that fails or is an icon is dropped. Uploaded photos for a new site count too. "Reduce motion" stops the movement.
- **White screen fixed.** r47 turned the build veil white on the bold theme. It is the page color again, with the ring in a white card.
- **One box, not two.** The "What would you change?" box above the preview stays folded away until "Change something" is pressed (it then reads "Never mind").
- **Control panel colors.** The panel's color tokens are worked out on its own wrapper, so its buttons use the install's color, not the stock orange. On the bold theme the side menu is black with the brand color marking the current section.
- Not done: replies arriving in the control panel (the inbound half). Not tested with a real send from this machine (no network): the first real "Choose this look" on bob.me is the test.
- Tests: `src/lib/lead-mail.test.ts` (5), `src/lib/build-show.test.ts` (2). Main group 619 pass; `tsc` still 21 old errors. Build screen, folded box and control panel checked in a local browser with stand-in data.

### Round 49: the change box lives only in each card

Bob (4 Dec), on r48: "The change something is supposed to be in each individual card."

- The bar above the big preview is for choosing only: its "Change something" link and the second "What would you change?" box are gone. Each card keeps its own box, which was always there. (r48 had folded the second box behind the link; that was the wrong fix.)
- `LivePreview` still accepts a change link and box for any other caller; the home page no longer passes them.

### Round 50: nightly backups for our own servers

Bob (4 Dec) asked whether bob.me's database is backed up to Neon like ONEsite's. It was not: the database lived only on the server. "Let's get both of these done" (DigitalOcean backups and a nightly copy to Neon).

- **`deploy/engine-backup.sh`** (installed as `engine-backup`, run by cron at 09:17 UTC every night): writes a compressed copy of the whole database to `/var/backups/engine` (7 nights kept), then, when `BACKUP_DATABASE_URL` is set, loads it into that off-site database in one transaction, replacing what was there. Its log (`/var/log/engine-backup.log`) has one line per step and never an address.
- **`engine-secrets`** asks an eighth question: the off-site backup database address. Setting it also switches on the control panel's existing "Mirror to backup database" button (BACKUP.md).
- **`engine-deploy`** installs the backup script and its cron entry.
- No change to the app.

### Round 51: what Bob's first full test on bob.me showed

Bob (4 Dec) ran cafe501.com on r50, asked for a change on Claude's card, chose it, and sent screenshots: no photos drifting in the first build; the change "didn't change anything"; the email "didn't show the site or an obvious link"; and the site behind the link was "much worse than the card". The server log explains all four.

- **Why the chosen site was worse.** He typed the change 62 seconds into the build, while Claude's card was still showing its stand-in draft (Claude's page took 84 s). The change was applied to the draft, the edited draft replaced the card, Claude's real page finished a few seconds later for a card that was no longer on screen, and "Choose this look" then built the draft (library layout, tinted photo, Grok copy that used the look's name: "Crispy coyote sandwiches"). Fixes: a card's "What would you change?" box is switched off until its design is finished, and the server refuses a change to a Claude look whose page is not written yet, with a plain message. Once the page exists, a change goes to Claude, which edits its own page in place (that path was already there).
- **Build show in the first build.** The browser kept the site's facts only after the looks were made, so the first build had nothing to show. They are kept the moment the site is read.
- **Email.** The address of the new site is now the first line, written out as a link, above the words and the button. The homepage picture travels inside the message (Resend inline attachment, `cid:homepage`), so Outlook shows it without "images are blocked"; if Resend refuses a message with a picture inside, the same email is sent once more with the picture as a link.
- Known and not fixed here: the stand-in draft's copy can use the look's name as if it were about the business. It is only reachable if Claude's page fails and the card falls back.
- Tests: lead-mail test extended. Main group 619 pass; `tsc` still 21 old errors. Not tested with a real send or a real build from this machine.

### Round 52: what Claude's own test on bob.me showed

Bob (4 Dec): "Why can't you test using my browser in chrome. I have bob.me up." Claude deployed r51 with his go and ran cafe501.com through bob.me in his Chrome (bob@crull.com).

- **Worked on r51:** the build screen stays yellow with the white progress card; the site's photos and words drift across in the first build; Claude's card says it is still being designed, its change box and Choose button wait, and both switch on when the page is ready.
- **Found: a change typed in Claude's finished card rebuilt all three cards.** "make the food picture better and larger" has none of the preset change words, so it was treated as a note for a whole new round (three new looks, Claude's page designed a second time: the cost of a second build). Now a request typed in the box of a from-scratch card always goes to that page's designer as written, and only that card changes. Cards 1 and 2 behave as before. The line under the card says "Changed: edited by Claude" (it used to say Grok even when Claude did the edit).
- **Build show tidy-up:** banners, maps and blank images are left out of the photo band; words lose a trailing price ("Coyote Chicken Sandwich 16") and page furniture ("reCAPTCHA", "Privacy Policy") is skipped. The site's logo can still slip in when its file name does not say so.
- **Correction to Round 51:** "Crispy coyote sandwiches" was not invented from the look's name. The Coyote Chicken Sandwich is on Cafe 501's real menu. The rest of that round stands (the draft was chosen, not Claude's page).
- **Choose and email checked on r51:** "Choose this look" on Claude's card worked; the server sent the email itself with the AI greeting and the picture inside the message, and nothing went to Formcarry. The lead's record no longer gets a misleading "formcarry: sent 200" written over "not used (own mail)" (it was only the browser's report, mislabelled).
- Seen, not fixed: of Claude's three inner pages, Contact and Our Team were built and Menus was thrown out by a check ("it wrote its own header, nav or footer"). The owner's copy of the lead is "not set" on bob.me (`LEAD_NOTIFY_EMAIL` is empty).
- Cost of the test: 2 builds (the second was the unwanted new round), Claude's page designed twice.
- Tests: build-show test extended. Main group 619 pass; `tsc` still 21 old errors. The card-box fix is not yet tested with a real build.

### Round 53: ideas on the build screen for a brand-new site

Bob (4 Dec), after his daughter built a new site ("Nursing Study Builder", pink, cute nursing stickers) on bob.me: "It didn't show any ideas flowing across the screen. The first two are terrible. The Claude one is really good."

- **Build show for new sites.** A new site has no pages or photos to read, so the bands had nothing. They now show what the visitor typed: the business name, the place, and the short phrases from "what the business does" and the style notes ("Study guides", "Nursing students", "Pink", "Stickers"). With no photos, the words drift along the top too, in the other direction.
- **Not changed: cards 1 and 2 on a new site.** They are fixed designs made for redoing an existing site (card 1 copies the current site's brand; card 2 is always "Dark Premium", black and gold, whatever the notes say). For "pink and girly" that is the wrong answer twice. Waiting on Bob's choice of how new sites should fill those two cards.
- Tests: build-show test extended. Main group 619 pass; `tsc` still 21 old errors. Not tested with a real build.

### Round 54: two cards, both designed by Claude

Bob (4 Dec): "Lets cut it down to two sites and make them better." "Have Claude design them both." "How do we make sure they are different but still cool."

- **Two cards, not three.** When Claude is set up, a build shows two homepages, both designed and written from scratch by Claude, for a new site and for a redo of an existing one. "Your Site, Improved" and "Dark Premium" are no longer shown. If one of Claude's two designs cannot be made, that card is "Your Site, Improved"; if neither can (or there is no Claude key), the three old looks show as before.
- **Different on purpose** (`src/lib/preview/two-cards.ts`): each designer gets a different assignment. New site: card 1 is the most expressive version of what was asked for, card 2 the polished version of the same request. Existing site: card 1 is their brand at its best, card 2 a new direction. Card 2's designer is shown what card 1 chose (name, colors, headline font, top section, idea, layout) and told to differ at a glance; a color the owner asked for is kept but used differently. A last check changes card 2's top-section style or name if they still match.
- **No stand-in drafts.** With both cards Claude's, the build screen stays up until both pages are written, then both cards appear finished. The progress ring's first guess is longer (about two and a half minutes) until real timings replace it.
- Wording: "3 new looks" follows the number of cards; ONEsite and reseller pages say two designs.
- Cost and time, not measured: two Claude designs per build where there was one, and the Grok planning call still runs as the fallback. The wait before cards appear is longer than before because nothing is shown early.
- Tests: `two-cards.test.ts` (4). Main group 623 pass; `tsc` still 21 old errors. **Not tested with a real build**: the first run on bob.me is the test.

### Round 55: why r54's two cards were worse than the one Bob liked

Bob (4 Dec), on r54's two cards for the nursing site: "these are terrible. The one I had before was 100 times better" (the earlier "Candy Stripe Stickers" card: Claude's page with an AI photo of a pink study desk). The server log shows two causes, neither of them the designs.

- **Photos.** For "cute nursing study desk" the looks took real photos from Google Images in order: card 1 the first, card 2 the second, and a third card got an AI photo only because Google ran out. The card Bob liked was that third card. With two cards, both got Google's photos: three strangers from a nursing news site, and a woman in a hallway. Now a card Claude designs, and any brand-new site, gets an AI photo of the scene first (the owner's own matching photo still wins); web photos are only used if the AI photo cannot be made.
- **Card 1 was not Claude's page.** "Candy Scrubs Sticker Book" ran out of time at 125 seconds, so the card fell back to a template named "Playful" ("Designed by Claude", not "designed and written"). On our own servers the step now has 260 seconds and Claude's page up to 210 (Vercel keeps 150 and 125).
- Not measured: the longer limit means a slow page can keep the build screen up for over three minutes.
- Tests: main group 623 pass; `tsc` still 21 old errors. Not tested with a real build.

### Round 56: a calmer card that shows more of the site; a build show while a chosen look is built

Bob (4 Dec), after r55 ("It was much better"): "During the build it would be cool to show some of the things being built, especially in the choose this one. The one on the right doesn't show the nurse below the fold. Maybe we should clean up the card and show more of the site… make it less busy."

- **Card.** With two cards the picture of the homepage is much taller (about a screen and a half of the page, where it showed the first screen only). Under it: the name, who designed it, the description, the change box, Choose and Preview. Everything else (colors, fonts, photo counts, "Based on your request", where the photos came from, the layout notes, "How your request was used") is under one "Details" fold at the bottom. A warning that a card fell back to a template stays in view.
- **Designer rule:** Claude's page may not size sections by screen height (no vh units), because a full-screen hero would fill the taller card picture.
- **Build show while choosing.** After "Choose this look" the build screen shows that look's own pictures along the top and the pages being built along the bottom ("Study Guides page", "Video Training page", …).
- Tests: main group 623 pass; `tsc` still 21 old errors. Card checked in a local browser with stand-in data; not yet with a real build.

### Round 57: no AI named on the card

Bob (4 Dec): "does it have to say designed and built by Claude". No. The line under the card's name is gone, and the note in Details says "Designed and built from scratch for this business". Which AI made a look is still stored with it. (A reseller's customers should not see a supplier's name.)

### Round 58: finished sites hosted on the install's own server

Bob (4 Dec): "My goal is to not only sell white label but to sell an entire web hosting business they can spin up… there are three levels." "For now, let's put their finished website on the same server as bob.me." He wants the whole process working before the merchant account arrives (only he and Claude testing): domains, cart, charge, then provisioning a site and pointing a domain at it. This round is the last step first, because it needs no money.

- **Put a site live** (control panel → Live sites, the old empty "Domains" tab): pick a chosen look, type a domain, press "Put it live". The look is written out as plain files (the same export the portal sends to outside hosting: no preview ribbon, no "noindex") into `/srv/sites/<domain>/`, swapped in with one move. Doing it again updates the site. "Take down" removes it. The two DNS records to set (A `@` and A `www` to the server) are shown.
- **Serving it.** The web server (Caddy) answers for any name that is live here and gets that name its own HTTPS certificate the first time it is visited. Before it does, it asks the engine "is this one of ours?" (`/hosting/ask`), so nobody can make the server fetch certificates for names that are not ours. `www.` goes to the bare name. The Caddy lines are in `deploy/Caddyfile.hosted`. A site keeps working if the engine is restarting, because it is plain files.
- Settings: `HOSTED_SITES_DIR` (default `/srv/sites`), `HOSTED_SERVER_IP` (shown with the DNS records). `engine-deploy` creates the folder.
- Decisions recorded for the next rounds: each install hosts its own customers' sites (three levels: a customer's site, a reseller's storefront, a whole hosting business); until a card processor is connected, checkout accepts one known test card number (Bob: "a bogus card the system knows like 1234 5678 4321 8765") in test mode only; bob.me will get its own merchant account (Bob may have a bob.me PayPal), ONEsite's comes first.
- Not done: the cart and order, registering the domain at Openprovider and setting its DNS there, doing all of it automatically after payment, and the customer editing a hosted site from the portal (the portal still publishes over SFTP).
- Tests: `hosted.test.ts` (3). Main group 626 pass; `tsc` still 21 old errors. Checked in a local browser with stand-in data: a chosen look was put live on a test name, its files were written, and `/hosting/ask` answered 200 for it (and for `www.`) and 404 for another name.

### Round 59: a simple mail screen in the control panel

Bob (4 Dec): "if someone sends something to bob@bob.me will we get it?" (no: it arrived at Resend and nobody saw it) and "At my admin I need a simple email client. Most will be automated but for those rare ones."

- **Control panel → Mail.** Inbox: everything sent to any address at the install's domain, newest first, unread in bold. Open one to read it; "Reply" starts an answer with the original quoted and the right address and subject filled in; "New message" writes a fresh one. "Sent" lists what went out (including the automatic "you chose a look" emails) with its delivery status.
- **How.** No mailbox and no webhook: Resend keeps received mail, and the screen reads it with the key the engine already has (`GET /emails/receiving`, `/emails/receiving/{id}`) and sends through the same service from `RESEND_FROM`. A reply carries the original's message id so it threads in the customer's mail program. Which messages have been opened is our own small table (`admin_mail_seen`).
- **Safety.** A message is shown as plain text only (HTML is turned into words, links written out), so nothing in an email can run in the control panel. Attachments are named, not opened.
- Not done: filing a customer's reply under that customer, a count of new mail in the menu, attachments, more than the latest 50 messages, mail per reseller domain.
- Also recorded: Bob decided domains are registered in the buyer's name.
- Tests: `admin-mail.test.ts` (3). Main group 629 pass; `tsc` still 21 old errors. **Not tested against Resend from this machine** (no key here): the first look on bob.me is the test. The shape of the "Sent" list comes from Resend's list-emails call and was not checked against its documentation.

### Round 60: every chosen site gets its own address straight away

Bob (4 Dec): "If they buy a domain it points to that domain correct? For now it just points to the subdomain." Yes; this round is the "for now" half. (Mail, r59: "Works perfect".)

- **When a look is chosen, it goes live at once** on a free address under the install's own domain: "Girly Girl Nurses Training" becomes `girly-girl-nurses-training.bob.me`, cafe501.com becomes `cafe501.bob.me`. A name already used by another site gets `-2`, `-3`. Names the install needs itself (www, mail, admin, portal, pay…) are never handed out. Choosing the same look again keeps its address and refreshes the files.
- **The email links the real site.** "See your new site at:" now shows that address (no preview ribbon), with the homepage picture as before. If the site cannot be put live, the email links the preview exactly as it did.
- Setting: `HOSTED_BASE_DOMAIN` (bob.me). Without it nothing changes. Needs the wildcard DNS record Bob added and the hosting block from r58. Reseller storefronts are left out for now (their customers would get a bob.me address).
- The site shows under control panel → Live sites like any other, and "Take down" works on it.
- Not done: moving the site to a bought domain after payment (cart and order, next), and forwarding the free address to it.
- Tests: hosted test extended (4). Main group 630 pass; `tsc` still 21 old errors. Not tested with a real "Choose this look".

### Round 61: cartoon Bob as bob.me's mark, and link previews that say bob.me

Bob (4 Dec): "go look at artifacts with the Cartoon Bob mark and pick the small one for the tab", plus the branding chat's directions for bob.me (logo direction A, nine site changes, a check that the page no longer says Reimago). This round is the mark and the check. **The logo is not final: Bob has to sign it off before this is deployed.**

- **The mark** comes from Bob's design canvas (the simple bust: swept grey hair, white goatee, black collar). Two files ship with the app: `/bob-tab.svg` (Bob on a yellow rounded square: the small one, for the browser tab) and `/bob-badge.svg` (direction A: Bob in a white rounded square with a black outline, for the header and footer next to the name).
- **Settings, so no other install is touched:** `HOUSE_LOGO_URL` now also takes a file of the site itself (`/bob-badge.svg`); new `HOUSE_ICON_URL` (the tab picture) and `HOUSE_SHARE_IMAGE_URL` (the picture shown when the address is shared; a full https address).
- **The "still says Reimago" check.** The page title was already bob.me and no Reimago email or copyright line is in the page any more. What still said "reimago.ai" were the link-preview title and the phone home-screen name, added to every page by Grok's hosting helper. On our own servers that helper no longer adds them; the page carries its own: the install's name and tagline, a plain description, and the share picture. A share picture for bob.me is included (`/bob-og.png`: the badge, "bob.me", "Your web guy.").
- **Not done, from the branding list:** the nine site changes (new headline, Bob beside the form with a speech bubble, before-and-afters, pricing and hosting sections, the shorter form, renamed steps, Bob's signed note, the black band). They need a bob.me page of its own, because the current home page is shared with every plain-look storefront (sitesucker.com). Two things in the list need Bob first: the headline says "three better ones" and the product now shows two; before-and-afters need owners who agreed; prices need his approval.
- Tests: main group 630 pass; `tsc` still 21 old errors. Header and tab icon checked in a local browser. Not deployed.

### Round 62: bob.me speaks as Bob (wording only, no redesign)

Bob (4 Dec), on the branding list: "say two. That was just done when we had 3. Just add the tab and the wording changes. Maybe we could have a small Bob before the first text, 'Bob says'. Just make it an icon then Bob says in the text, so not a redesign."

- Three new settings let an install put its own words on the shared home page; unset, nothing changes (sitesucker.com is untouched): `HOUSE_HEADLINE`, `HOUSE_SAYS` (one line under the headline, with the tab picture as a small icon in front), `HOUSE_STEPS` (the three step names, separated by `|`).
- For bob.me: headline "Type in your website. Bob shows you two better ones. Free."; under it small Bob and "Bob says: go on, type it in. It takes about three minutes."; steps "Tell Bob your site", "Bob builds two", "Pick one".
- The tab picture is r61's small Bob (`HOUSE_ICON_URL=/bob-tab.svg`). The header keeps its black "B" square: the badge logo waits for Bob's sign-off, so `HOUSE_LOGO_URL` and the share picture are not set.
- Tests: main group 630 pass; `tsc` still 21 old errors. Checked in a local browser.

### Round 63: Bob by the name, "Pick one", and tabs that turn black

Bob (4 Dec): "Let's put a Bob icon by the bob.me logo instead of the B. Make it a bit bigger. Change the text to say Type in your website or build a new one… Bob will build you two better ones for free. Then below that put a larger Bob that says Pick one pointing to the two choices. Make both choices the same color and turn black when picked."

- **Header and footer:** the Bob badge replaces the black "B" (Bob asked for it, which is the sign-off the branding notes were waiting for), and a logo picture is shown a little larger on every install.
- **Headline in two sizes:** a `|` in `HOUSE_HEADLINE` splits it: "Type in your website or build a new one." large, "Bob will build you two better ones for free." under it.
- **"Pick one":** `HOUSE_SAYS` is now a speech bubble beside a larger Bob, with an arrow down to the two tabs on the form ("Reimagine My Site", "Build a New Site").
- **The two tabs** (bold theme): both white with black type on a white pill with a black outline; the picked one is black with white type.
- Tests: main group 630 pass; `tsc` still 21 old errors. Checked in a local browser.

### Round 64: a cartoon speech bubble for "Pick one"

Bob (4 Dec): "I think the Pick one should look like a cartoon bubble. Also change We will build two better ones to Have some fun. Build one and we give you two."

- "Pick one" sits in an oval speech bubble with a thick black outline and a tail pointing at Bob, tilted a touch.
- bob.me's second line becomes "Have some fun. Build one and we give you two." (a setting, `HOUSE_HEADLINE`).
- Checked in a local browser. Main group 630 pass.

### Round 65: the headline wraps

Bob (4 Dec): "We for sure need to wrap the text. Change it to Redesign your site or build a new one for free."

- An install's own headline is kept to a narrower column and balanced, so it breaks into two even lines and never runs the width of the page.
- bob.me's headline becomes "Redesign your site or build a new one for free." (setting), with "Have some fun. Build one and we give you two." under it.

### Round 66: two choices that read as two choices

Bob (4 Dec): "We need a better cartoon bubble. We can work on that later. Let's just get it clear there are two choices."

- On the bold theme the two modes are two separate buttons with a gap between them (each white with a black outline and a hard shadow; the picked one black), not one pill with a sliding highlight.
- Where an install has a "says" line, two arrows run from it, one to each button.
- The speech bubble is unchanged; a better one is for later.

### Round 67: a bigger logo on the designed pages

Bob (4 Dec), on cafe501.com's two designs ("This is really good"): "The only thing I didn't like on the build was the logo was pretty small."

- On the from-scratch pages the business's logo was a fixed 46 pixels tall. It is now 54 to 78 pixels tall depending on screen width (a round or square mark like Cafe 501's gets the most out of that), and a wide logo may be up to 280 pixels across.
- Applies to new builds and to previews already made (they are drawn when opened). A site already put live keeps its files until it is chosen or put live again.
- Main group 630 pass. Not checked with a real build.

### Round 68: domain registration, first working piece

Bob (4 Dec): "Store that away [the logo fix, r67] and let's start on the domain registration."

- **What it does.** In control panel → Live sites there is a new form, "Register a domain for a buyer": check a name and what it costs us, fill in the buyer's name, address, phone and email, pick a chosen look, type the name again, register. The engine then does four things at Openprovider and here: files the buyer as the owner (domains are in the buyer's name, Bob's decision), registers the name for a year with privacy on, points the name and `www` at this server, and writes the look's files for that name. Each step reports in plain words; the first failure stops the rest.
- **Money safety.** Registration is off until the server says otherwise: `OPENPROVIDER_REGISTER=sandbox` uses Openprovider's practice system (a separate account, `OPENPROVIDER_SANDBOX_USERNAME` / `OPENPROVIDER_SANDBOX_PASSWORD`; nothing is registered or charged); `=live` uses the real account and every registration is paid from its balance. The form shows which mode is on, the name must be typed twice, and a specially priced (premium) name is refused.
- `engine-secrets` asks four more questions: the practice login, and the PayPal app's client ID and secret (for the checkout that comes next; nothing uses PayPal yet).
- This is the control panel doing by hand what the checkout will do after a payment. The public cart, the test card and PayPal are next.
- **Not tested against Openprovider at all.** The request shapes come from their written guide. Likely first surprises: how the bare name's record is written in the DNS zone (sent with an empty name), whether registering with their name servers already makes a zone, and US addresses (state, phone split). The practice system exists for exactly this.
- Tests: `register.test.ts` (4). Main group 634 pass; `tsc` still 21 old errors.

### Round 69: registration survives a privacy refusal, and shows the registrar's full reason

First practice registrations on bob.me (4 Dec, Openprovider sandbox). What came back:

- "Wpp contract is not signed" (code 19010): the account has to sign Openprovider's Whois Privacy Protection
  contract (Account → Contracts). Bob signed it in the sandbox; the real account needs the same.
- `.me` with privacy: code 399, "Could not get Openprovider customer or it is empty: WF903118-NL" (the
  sandbox has no privacy contact for .me). `.me` without privacy and `.com` with privacy both registered (ACT).

Changes:

- When the registrar refuses privacy alone (`privacyRefused`: code 19010, or the texts above), the same name
  is tried once without privacy. If that works the step says in capitals that it is registered WITHOUT privacy
  and why. Any other refusal still stops.
- The reason shown now includes the registry's own text (`data` when it is a string) and drops the help link
  that used to fill the line (`reasonText`).

Not changed yet: each attempt still creates a new customer record at the registrar.

### Round 70: the shop. Order a domain and hosting, pay (test card), and the engine does the rest

Bob (4 Dec, late): "Build the entire domain registration process… into the forms… mark up any domain 2X for now
with a control panel in the admin panel that lets me set pricing… hosting $99 a year and that will be a credit
against API calls on site maintenance. We will mark up all API calls 3X [on] estimated token cost."

- **Prices** (`src/lib/shop/pricing.ts`, stored in `shop_settings`): domain markup 2, hosting $99 a year, AI
  markup 3. Control panel → **Orders and prices** changes them. A name is never sold below cost. The AI credit is
  only a stored number so far: nothing draws it down yet.
- **Order page** `/order?look=<id>`: check a name (availability and price from the same registrar system that
  will register it), the owner's details, a control-panel password, pay. Reached from a new "Put it on your own
  domain" button after a look is chosen and from a line in the "you chose a look" email, both only where
  ordering is open. Endings sold: com, net, org, me, co, io, info, biz (`SHOP_ENDINGS` changes the list; Bob
  signed those contracts on the real account). Premium names are refused.
- **Payment** is a slot. `PAYMENT_MODE=test` takes exactly the test card 1234 5678 4321 8765: the browser sends
  only the card's SHA-256, so a real number typed by mistake never reaches the server. A test payment cannot buy
  a real name: with `OPENPROVIDER_REGISTER=live` the checkout stays closed until a real processor exists.
- **After payment** (`fulfilOrder` in `shop.server.ts`, table `shop_orders`): register in the buyer's name →
  point the name and www at this server → put the look's files on it → make the portal customer, site and login
  (the password chosen at checkout; its hash is cleared from the order afterwards) → email the confirmation.
  Each step is written on the order. Control panel → Orders and prices shows them, and **Try again** runs only
  what is left.
- Registrar fixes found in practice: registering with Openprovider's name servers already makes the zone, so
  creating one failed ("A zone already exists", code 805). `pointDomain` now reads the zone and adds or replaces
  the two A records, and only creates a zone when there is none. A retry reuses the buyer's handle instead of
  adding a second record. Availability is asked of the practice system in practice mode (`domainAvailable`).

Not built yet: PayPal or another real processor, renewals and reminders, drawing AI use against the credit,
customers changing a hosted site from the portal and seeing it go live, the same for a reseller's customers.

### Round 71: "Domain and Hosting / Build later", the middle choice

Bob (4 Dec, late): "adding a Domain and Hosting … with Build later under it in the middle of the other two."

- The home page's chooser gets a middle button, **Domain and Hosting** with **Build later** under it, between
  the two build modes. It is a link to `/order` (no site), shown only where ordering is open. Bob's "Pick one"
  gets a third arrow. On a phone the three buttons shrink and wrap inside themselves so the row still fits.
- An order with no site: the name is registered and pointed here the same way, and shows a plain holding page
  (`holdingPage`, `putHolding`: one file, no scripts) until a look is put live on it. The portal customer has a
  site record with no made site yet. The confirmation email and the finished screen say "build later" wording.
- The order page shows the real site name (it read a field that does not exist and said "your site").

### Round 72: the order form checks the passwords as you type, and spaces the card and date

Bob (5 Dec): "test whether the passwords match when they type them. Also add a space after each 4 numbers on a
card and / during date."

- Under the two password boxes: how many characters are still needed, then "The passwords match" or "do not
  match yet", updated on every key.
- The card number is shown in groups of four as it is typed, the date gets its slash after the month (a first
  digit above 1 becomes "0N"), and the code takes digits only. None of the three is sent to the server; only
  the card's SHA-256 is, as before.

### Round 73: one email, many sites. The login, "Your sites", and the header line

Bob (5 Dec, after the first full checkout passed in practice: rocketflier.com, five ticks): "one customer with
one email to register many sites and build many sites… login is under their email always as username… take
existing customers to their control panel and have the same three options and the option to work on their site
or sites." Then: "get rid of Start Free and put the login there", "in the cartoon bubble add Bob says, to Pick
one", and the header line "Be your own Bob. Get a business like this." with "You are in business in 5 minutes"
under it and "a simple page for now".

- **The email is the customer.** Checkout (`/portal/api/shop/*`, so it can see the sign-in cookie): signed in →
  "Signed in as…", no password; an email that already has a login → "Welcome back", its password, and they are
  signed in; a new email → choose a password (and they are signed in after the order). An order for a built
  site is only taken from the email that chose that look (`emailsForLook`); the page never shows that email.
- **Control panel lands on "Your sites"**, even with one site: View, Work on this site, Get its own domain (a
  site on a free address), and "Start something new" with the same three choices as the home page. Sites the
  email built (chosen looks on a free address) are added to the list when the customer signs in, buys, or
  chooses another look (`syncBuiltSites`). Building never makes a login: the first purchase does.
- **Changes go live on our own hosting.** A portal site on this server has host `this-server` (`OWN_HOST`):
  publish, rollback and import write straight into `/srv/sites/<domain>` through `diskFsFor` (every path checked
  to be inside that folder; the backup copy stays in the database, not in the public folder).
- **A site moves to its bought name as it is now** (`moveToDomain`): the free address's files, edits included,
  are copied to the new name and the free address becomes a pointer to the same folder. The portal site record
  moves with it (same site, new name) instead of becoming a second site.
- Order form: phone typed as `+1 405 555 0123` (US/CA), the headline no longer uses a web address as a site
  name or shows another bought name as "where it is now", and the top says "Thank you. Your order is in." when
  done.
- Header: **Sign in** replaces Start Free on plain-look installs. `HOUSE_PITCH` ("line|smaller line") puts a
  black pill with the install's line in the middle of the header, linking to the new **/business** page; the two
  header links move to the footer; on a phone the line is a strip under the header. /business: three plain
  points and a form whose answers arrive as an email at the install's own address (control panel → Mail). No
  prices, no promises about money.
- Tests: `own-hosting.test.ts` (move to a bought name, writing only inside the site's folder, holding page).

Known gaps: no "forgot my password" yet (the page says to reply to an email); a build-later customer's new site
does not yet land on the name they bought; "in business in 5 minutes" is Bob's line, and today the first
resellers are set up by hand.

### Round 74: the site builder in the control panel, and several sites side by side

Bob (5 Dec, before bed): "In the customer portal build a multi site navigation system if they buy more than one.
Build a register a domain and hosting. When they pick a site make the site builder much better. Use the Claude
API calls. Put in a box like this and get some feedback like you give me that you are working. Add drag files and
a + that lets them upload files."

- **The builder** (`portal/claude-edit.ts`, `claude-edit.server.ts`): the owner says what they want; Claude plans
  where it goes (one call), then answers per page with exact find-and-replace edits (at most three pages), or
  writes one whole new page modelled on an existing one and links it from every page's menu bar. Every answer is
  checked before a file changes: an edit must match the page exactly once; nothing may add a script, an inline
  handler, a frame, a redirect or a file loaded from another website; a new page must be a complete page. A page
  Claude did not copy exactly gets one more try. Without Claude the old rule-based change is still used.
- **The box** (`builder-box.tsx`): one message box. Type, press Enter or "Make this change". Drop files on it,
  paste them, or press +: pictures (JPG, PNG, WebP, GIF) and PDFs, 8 at a time, 10 MB each. Pictures are
  re-encoded and shrunk; files go to `media/uploads/` and are only kept when a page uses them.
- **It says what it is doing.** The request is answered at once and worked on in the background (on our own
  servers); each step is written to the request ("Reading your site", Claude's own one-line plan, "Changing the
  Home page", "Writing a new page: Menu", "Checking the result") and the page shows them as they arrive, then
  opens the result. Nothing is live until the owner presses Publish.
- **Several sites**: the side menu lists every site on the account, so any of them is one click away from
  anywhere, with "+ Register a domain and hosting" under the list. "Manage DNS" is off the menu (Bob got stuck in
  it; the page had no way out).
- A name bought with no site ("build later") can be worked on from its holding page: its files are read from
  the server as the starting point.
- **Safety fix (the r73 behaviour was live for about 25 minutes):** r73 listed every site built under an email in
  that email's control panel. A login can be made for any address without proving the inbox is theirs, so that
  would hand a person's sites to whoever registered their email first. It is switched off: a site reaches a
  control panel only through its own order. Needed before it comes back: confirming an email by a link sent to it.
- Older portal sites that are live on this server (made before r73) become sites the portal can publish to.

Tested here against a stand-in for Claude and the registrar: two sites bought, one opened from the side menu, a
change with a picture (steps shown, published, file on disk), then a new page (on disk, linked). Not yet run with
the real Claude on bob.me.

### Round 75: "Enter code". Six-digit email codes to confirm an email and to reset a password

Bob (5 Dec): "Leave them on the site and have them enter a code like most other sites. Have a popup that says
enter code. Make it 6 characters of numbers."

- **The popup** (`portal/code-popup.tsx`): "Enter code", one box for six numbers (paste works, phones offer the
  code from the message), Confirm, "Send a new code", and it can always be closed (×, Esc, "Not now").
- **Confirming an email.** A first-time buyer gets a code as the order finishes and the popup opens on the
  finished page. A login made in the control panel gets the same. Closed without confirming: a banner on "Your
  sites" offers "Email me a code" any time. Once confirmed, the sites built under that email are listed
  (`syncBuiltSites` now asks `emailVerified`): this is the safe version of what r74 switched off.
- **Forgot your password?** on the sign-in page: type the email, a code is sent if it has a login (the answer
  is the same either way), then the popup takes the code and a new password and signs them in. That also counts
  as confirming the email.
- Codes (`portal/email-code.server.ts`, table `portal_email_codes`, column `portal_accounts.email_verified_at`):
  stored only as a keyed hash, good for 15 minutes, used once, dead after 5 wrong tries, at most 4 sent per
  login in 15 minutes, a new one replaces the old. The email's subject starts with the code ("042 917 is your
  bob.me code").

Tested here with stand-ins for mail and the registrar: popup after a first purchase (wrong code refused, right
code confirmed), forgot password (old password stops working, new one signs in), a login made in the control
panel (popup closes, banner stays). Not yet tried on bob.me.

### Round 76: keep changing before you publish

Bob (5 Dec): "when you make a change… the publish button comes up and there isn't the chat displayed to make
more changes. Publish should be below the chat line so you don't have to publish until ready… the discard button
should say revert back."

- The review screen keeps the message box under the preview. A new change is made **on top of the changes still
  waiting** (`applyChange` starts from the newest unpublished preview), so several can be made one after another
  and then published together with one press. The earlier waiting requests are folded into the newest one and
  show as "Not published · Included with your next change".
- Under the box: **Publish to my site** and **Revert back** (throws away everything not yet published). Both
  wait while a change is being made.
- Tested here: a heading change, then "add a menu page" from the review screen; nothing was live until one
  Publish put both on the site.

### Round 77: history back, Undo last change, and quick starts that ask questions

Bob (5 Dec): "The history is now gone from the site builder. It should be back. We actually need Undo Last Change
instead of Revert back to just remove the last change. Also above the message bar we need the most common things
people do to their site like Add Page, then Claude asks where would you like to put it… small black boxes with
rounded ends… Change Style… do you want to change the logo yes or no… Basically prompt them for information."

- **History** is on the review screen as well as the site's page. A change not yet published reads "Waiting to
  be published".
- **Undo last change** replaces Revert back. Each waiting change keeps its own preview (r76 folded them into
  one), so Undo drops only the newest and the screen falls back to the one before. Publishing the newest
  publishes all the waiting ones together.
- **Quick starts** (`portal/guides.ts`): eight black pills above the message box: Add a page, Change wording,
  Hours and contact, Add a photo, Change style, Add a section, Post a notice, Remove something. Each asks a few
  short questions one at a time (pick one, yes or no, or type), skipping follow-ups that do not apply, then
  writes the request into the message box to read, change and send. Change style asks about the logo, the
  colors and the lettering in turn.
- The builder can now change **style sheets** (`styleIndex`, `stylePrompt`): colors and lettering are changed
  where they are defined. A sheet may not gain `@import`, a file from another website, or script-like CSS.
- **Sign out** is also directly under Account in the side menu (it could sit off the bottom of a short window).

### Round 78: a site hosted somewhere else, and "Edit FTP"

Bob (5 Dec): "Add FTP data… a button on the site bar when you pick a site, only for those [who] don't host with
us… I am going to sign up rocketsalsa from inside my panel and add the FTP there."

- **Your sites → "Add a site I host elsewhere"**: type the site's address and it joins the list. Only for a
  login whose email is confirmed.
- **Edit FTP** on that site's bar (never on a site we host): server, port, username, password and folder. The
  details are tried before they are saved (the folder is listed), the password is stored encrypted
  (`SITE_CRED_KEY`) and never shown again, and the site's files as they are become the starting point (the
  existing import: up to 80 files and 8 MB). Nothing on the site changes until Publish; publishing backs up what
  it replaces first, as the portal already did for SFTP sites.
- It is **SFTP**. Plain FTP is not supported.
- **The server a customer names is checked on every connection** (`own-sites.ts`, `own-sites.server.ts`): the
  name is looked up, every address must be on the public internet and not this server, and the connection goes
  to the address that passed. Without this the form could be used to reach machines only this server can.
- The portal's answer for one chosen site now includes the list of sites (the side menu and "← Your sites" need it).

Not built: copying a whole large site, putting a newly designed look onto a site hosted elsewhere from the
customer's side (Bob's next test: Reimagine My Site for rocketsalsa.com, then publish it there).

### Round 79 (5 Dec 2026): the builder remembers, does not give up, and asks its questions in the chat

Bob tried "Add a new page called Fresh" with a picture on rocketflier.com and it did not go through; he also said
the quick-start questions should "show up in the actual chat and not a new one".

What was wrong: the site had reached its limit of 10 changes a day (failed tries counted), and four follow-ups such
as "Remove the link you just made" had failed with "I could not find a safe way to make that change", because the
builder had no memory of earlier requests and stopped when a small edit did not fit the page.

- **Memory.** Each request now carries the last six requests on that site and what became of each (published,
  waiting, undone, failed), so "undo that" or "that didn't work" means something (`historyNote`, `edit.server.ts`).
- **No giving up.** When the exact find-and-replace edits do not fit, the builder rewrites that one page whole
  (pages up to 60,000 characters) and the result passes the same safety checks as a new page. A plan that names
  no page now means the home page.
- **Questions in the chat.** A quick start is a conversation inside the message box: the question is a grey
  bubble, the answer a black one. Choices are buttons under the question; typed answers go in the same message
  box (button reads "Answer", or "Skip"). At the end the written request is in the box to read and send. The
  separate question card is gone. "Never mind, start over" leaves it.
- **Limits.** A failed request no longer counts. New sites allow 40 changes a day and 300 a month (was 10 and
  100). When the limit is reached the box says so in plain words. rocketflier.com was raised to 100 and 500 by
  hand on the server.

Checked here with stand-ins (0 real builds): the Add a page conversation, a follow-up that needed the rewrite
(history was passed), undo and publish. Not yet seen with the real Claude on bob.me.

### Round 80 (5 Dec 2026): edit or delete any change, and the builder asks when changes depend on each other

Bob, testing r79: "I added catering and it showed up as services. Like you had already determined the menu
item." "On the history at the bottom there should be links to Delete this Change, Edit this Change." "Some build
on each other so Claude needs to come back with questions and suggestions if there are interdependencies."

- **Add a page asks for the name to be typed.** The server showed what happened: he pressed the "Services"
  shortcut, then typed "catering" as the page's words, so the page was named Services. The first question now
  says "Type the name, or press one of these"; the common names are shortcuts only (`suggest` in `guides.ts`).
- **Every history entry has "Edit this change" and "Delete this change".**
  - The newest waiting change: Delete undoes it; Edit puts its words back in the box and sending replaces it.
  - An older waiting change, or one already published: both go to the builder as a new change to review
    (`takeOutRequest`, `insteadRequest`), because later work may sit on top of it.
  - One that never reached the site (could not apply, undone, a question): Delete takes it off the list
    (status `removed`; it still counts as used); Edit tries it again.
  - Delete asks "Yes, delete it / Keep it" in the line itself.
- **The builder can ask instead of guessing.** The plan may answer with a question and two to four short answers
  (`planQuestion`) when taking out or changing an earlier change would affect later ones, or when a request could
  mean two clearly different things. The question appears in the message box with the answers as buttons; a
  typed answer works too. Status `question`, answers kept in a new `options` column. It is told never to ask
  twice about the same thing.
- **Limits said up front.** The builder is told not to load fonts or files from other websites (his colour change
  at 8:19 was refused after the work was done) and not to draw a form that sends nowhere (his review form):
  it says the feature is not available yet instead.

Checked here with stand-ins (0 real builds): typed page name, delete of an older change → question → answer →
change made, edit of the newest change replacing it, removal from the list. Not yet seen with the real Claude.
Known: after the builder takes an older change out, the old entry still reads "Waiting to be published".

### Round 81 (5 Dec 2026): Start chat over, Undo last change, Publish site

Bob: "I can't back up if I screw up. We need Start Chat Over, Undo Last Change and Publish Site in that order."

- The review screen has three buttons in that order. **Start chat over** drops every change that is not published
  yet (and any unanswered builder question), empties the message box and goes back to the site's page; it asks
  first in a line under the buttons and says the live site is not touched. **Undo last change** as before.
  **Publish site** (was "Publish to my site").
- In a quick start, **Go back one question** takes back the last answer.

Checked here with stand-ins (0 real builds).

### Round 82 (5 Dec 2026): changes that reach every page; "Connect this site"

Bob, on rocketflier.com: "Make the top menu the same across every page using the one on the home page" and "Use
the same top menu items on sub pages" both came back "could not find a safe way". "I don't know why these
changes aren't clear enough." They were clear; the builder could not do them:

- The plan was told to list only the home page for menu changes, and the home page already had the right menu, so
  there was nothing to change. And a menu edit made on the home page was only copied to pages in the same folder,
  never to the pages one folder down (`our-team/`, `menus/`), whose addresses are written differently. That is
  also how the menus drifted apart in the first place.
- **Fix 1:** a shared edit is rewritten for pages at another depth (`reDepth`: `menus/` ↔ `../menus/`).
- **Fix 2:** any page the shared edit still does not fit is brought in line by its own Claude call, shown the
  header, menu and footer of the page that has it right (`sharedParts`). Up to 12 pages, three at a time.
- **Fix 3:** the plan can say `every_page: true` when the owner wants pages to match; every other page then
  follows the page named first.
- "Go back one question" and "Never mind, start over" sit under the message box, not between the question and
  the answer (Bob).
- **Connect this site** (Bob: "have something like connect this site in the list of sites to manage for external
  sites"): the side menu has "+ Connect a site hosted elsewhere"; a site hosted elsewhere that has no server
  details yet shows "Not connected yet" with a **Connect this site** button that opens its SFTP form; once saved
  it reads "Connected" with "Work on this site".

Checked here with stand-ins (0 real builds). Cost note: a match-every-page request is one Claude call per page.

### Round 83 (5 Dec 2026): a new page can no longer come back as a dead link

Bob connected rocketsalsa.com over SFTP ("worked perfectly"), asked for a page called Fresh, and the preview
showed a Fresh link in the menu that led to "Not found". Server log: `new page failed: claude-sonnet-5-5 ran out
of tokens before finishing (max_tokens 12000)`. rocketsalsa's pages are large, and the builder was writing the
whole page out, head and styles included. It then carried on and added the menu link anyway.

- **A new page is the model page with only its main part swapped** (`pageFromModel`, `mainOf`, `newMainPrompt`).
  Claude writes just what goes inside `<main>`; the head, styles, menu bar and footer are the site's own, with
  addresses rewritten for the new folder (`reDepth`, now also `url(...)` in styles). Smaller, faster, cheaper,
  and the size of the site's styles no longer matters. A site whose pages have no `<main>` still gets a whole
  page written, with 32,000 tokens of room.
- **If the page cannot be written, nothing is changed**: no link is added, and the request says so.

Checked here with stand-ins (0 real builds).

### Round 84 (5 Dec 2026): a working copy of a site hosted elsewhere

Bob asked how a new design made on the front page and an existing site read in over SFTP come together, and
chose this: "bring that site into a temp directory that they can apply the new design to, and then modify from
there."

- **Make a working copy.** On a connected site hosted elsewhere, "Put a new design on this site" lists the
  designs on the account. The whole old site is copied over SFTP (up to 3,000 files / 500 MB; programs, dot
  files and backup folders are left alone), kept as a snapshot outside any web folder
  (`…/site-backups/<domain>/<date>/`), then put on a temporary address (`<name>-new.<our domain>`) with the new
  design's files on top. Old pages the new design does not cover are kept and listed.
- **Modify from there.** The working copy is a site in "Your sites" ("Working copy of …"). The builder is given
  its pages and style sheets, old and new (up to 400 files); pictures stay on disk and the preview reads them
  from there. Publishing in the builder updates the temporary address only.
- **Put it live.** One button, pressed by the owner. The first time, the old site is uploaded into a dated folder
  on their own server (`_backup-2026-12-05-1545/`); then every file that differs from what is on their server is
  uploaded. Pressing it again later uploads only what changed. **Nothing on their server is ever deleted**, and
  `.htaccess`, programs and `cgi-bin` are never touched.
- **Put my old site back** uploads the snapshot over the site again; the working copy stays.
- A site made by WordPress or PHP is turned away before anything is copied, with "needs to move to our hosting".
- Needs a confirmed email. Code: `working-copy.ts`, `working-copy.server.ts`, `copy-panel.tsx`, table
  `portal_copies`.

Checked here: the whole path against a stand-in server in tests (copy → design → go live with backup → second
go live sends one file → put back → live again). **The screens were not seen in a browser** (the local test site
cannot reach an outside server), and nothing has run against a real server. 0 real builds.

### Round 85 (5 Dec 2026): a login from a code, Bob Builder Tokens, and real registrations for named testers

Bob: "allow someone who builds or modifies a site to get a login to the portal instantly after they confirm
their email. We can sell from there. Basically give them a few tokens and have them deposit money like Claude
and all AI does it." "Let's give them $10. Don't call them Claude tokens." "Bob Builder Tokens are good for now."
"Our value add is 3X." "Something like a fuel gauge in a car with a pump with Bob standing by it that says fill
up. We can also set an autofill." "Make actual domain registrations free for now. It will only be me and the
people I choose to test. You can still use sandbox for payments."

- **A login from a code.** `POST /portal/api/start` emails a six-digit code to any address (making a login with
  no usable password if there was none); `start/verify` signs them in, confirms the email, lists the sites they
  built and gives the free tokens. The front page shows the "Enter code" popup as soon as a chosen look has been
  sent, then takes them to their control panel. The sign-in page has "Email me a code instead". A password can
  be chosen later with "Forgot your password?".
- **Builder tokens** (`tokens.ts`, `tokens.server.ts`, table `portal_ledger`, append-only). A balance in dollars
  per login. The name is the install's (`HOUSE_TOKEN_NAME`, bob.me: "Bob Builder Tokens") and may not name the
  AI. Free once when the email is confirmed (control panel → Orders and prices: $10). Every builder change is
  metered: the estimated cost of the AI calls made for it (`cost-meter.server.ts`, fed by the usage meter)
  times the AI markup (3) comes off the balance, shown on the change as "Used $0.06". A change that fails costs
  nothing. No balance, no change: "Fill up to keep building" (or "Confirm your email" for an unconfirmed login).
  Customers set up by hand with no login of their own are not metered.
- **The gauge.** A fuel gauge from E to F (full = what the tank held after the last fill-up), the house badge by
  a pump, and "Fill up": $20 / $50 / $100 with the practice card (only its SHA-256 leaves the browser).
  "Fill up automatically: add $20 when it drops below $5" (practice money now; a real processor charges the
  card on file later, and until then it does nothing outside practice mode). Activity list.
- **Real registrations for named testers.** `OPENPROVIDER_LIVE_EMAILS` lists emails. A signed-in login with a
  confirmed email on that list orders against the real registrar (`runAsLive`): the name is really registered
  and Bob's Openprovider balance pays; the payment is still the practice card. Everyone else stays in practice.
  The order page tells a tester plainly that the registration is real. The server's own switch stays `sandbox`:
  with payments in practice the test card is public knowledge, so real registration must never be open to all.

Checked here with stand-ins (0 real builds, no real registration): code sign-in for a new email, the balance
bar, a metered change ($0.06 with the stand-in), a refused real-looking card, a $20 practice deposit, the ledger
and auto fill-up in tests. Not yet seen: the front-page popup after a real build, a tester's real registration.
**Our cost numbers are list-price estimates** (`usage-meter.server.ts`); the provider's own console is the truth.

### Round 86 (5 Dec 2026): say when a publish has gone; explain the design list

Bob published a change on rocketsalsa.com (his real site, over SFTP) and reported it "didn't sftp it to the
hosted site". The server's record says it did (`publish v3 11 files`), and the live site confirms it: its menu
and footer now carry the "Fresh" link. He was most likely looking at a saved copy in his browser, and the portal
gave no clear word that the upload had happened.

- After Publish the site's page says: "Published to rocketsalsa.com: 11 files uploaded. If you still see the old
  page there, press Ctrl+F5…".
- "Put a new design on this site": the list reads "The design made for rocketflier.com", and when none of the
  account's designs was made from this site a line says so and links to Reimagine My Site.

**Found while checking: the "Fresh" link on live rocketsalsa.com leads to a page that does not exist.** The r82
change that added the link without the page was still waiting when he published a later change, and waiting
changes are published together. Bob to fix from the portal (Claude does not publish to rocketsalsa.com).

### Round 87 (5 Dec 2026): the new-design box no longer looks like a required step

Bob, on rocketsalsa.com: "The which design is what is confusing. How is rocketsalsa.com showing up in the
builder if we can't edit it." He can edit it: the builder under that box changes the real site and Publish sends
it over SFTP. The "Put a new design on this site" box sat on top and read like something to do first.

- On a connected outside site the box is now one quiet line: "You can change rocketsalsa.com right here with the
  builder below; Publish sends your changes to rocketsalsa.com. Want a whole new look instead?" Pressing that
  opens the box, now titled "A whole new look for … (optional)", with a Close.

### Round 88 (5 Dec 2026): "See other designs" offers only designs built from that same site

Bob: "so your intent is to let the site owner use the look of one of his other sites?" No. "It should only show
designs if they use the automatic design builder, not other sites they have. It should say see other designs."

- The line under a connected outside site ends with **See other designs**.
- The list holds only designs the design builder made from that same site (`designFits`: mode "reimagine" and
  the same address). The look of another site on the account is never offered, and the server refuses it too:
  a design carries the words and pictures of the business it was built for.
- With none yet: "Build designs for rocketsalsa.com", which opens the front page with the site already typed in
  (`/?mode=reimagine&site=…`). With some: the list, "Make a working copy", and "Build more designs".

### Round 89 (5 Dec 2026): Reimagine inside the portal, on gas; Edit FTP in the sites list

Bob: "Edit FTP should be on the bar when you click on sites. See other designs should work inside the portal and
use gas at this point." "It shouldn't be a sentence. It should be called Reimagine RocketSalsa in a button. It
should say this costs about … in gas. Show the estimated cost."

- **A button, not a sentence.** On a connected outside site: **Reimagine rocketsalsa.com**, "This costs about
  $4.00 in gas.", and, when designs made from that site exist, "See other designs (2)". (The button carries the
  address; we do not know how the owner capitalises the name.)
- **The design builder opens inside the portal** (a frame under the site's name, `?inportal=1`: no site header or
  footer, the address and the login's email filled in, the button no longer says "Free"). When a look is chosen
  the frame closes and the new design is listed, ready for "Make a working copy".
- **It runs on gas.** The portal gives the frame a gas pass (`tokens/pass`: login, expiry, nonce, HMAC signature;
  three hours). The frame sends it with every server call the builder makes; a new request middleware
  (`src/start.ts`) checks it, refuses when the tank is empty (402), measures the AI calls made for that request
  (`metered`) and charges the login at the markup. One run shows as one line of activity ("New designs for
  rocketsalsa.com"). No pass, no change: the front page stays free for visitors.
- **The estimate** is the average of real runs on this install, rounded up to 50 cents; until there has been one
  it is a guess of $4.00 (about $1.20 of AI at the r36 measurement × 3; the AI calls of other providers are in
  it only as far as their prices are known).
- **Edit FTP** is on each outside site's row in "Your sites".

Checked here with stand-ins (0 real builds): the frame opens with the address and email filled in and no header
or footer, its calls carry the pass, a forged pass is refused, calls without a pass are untouched; pass and
ledger in tests. **Not seen: a real build inside the frame, or what it really costs.** Work the builder finishes
after a call has answered is not charged.

### Round 90 (5 Dec 2026): Edit FTP shows what is saved

Bob opened Edit FTP on rocketsalsa.com: the server and folder were filled in but Username and Password were
empty. "Is the username and password supposed to be blank?" The username should not have been: the page was
never sent it.

- The owner's own site details now include the port, username and folder (`publicSite`), so the form opens with
  them filled in.
- The password is never sent back to the browser. When one is saved the box reads "Saved. Leave empty to keep
  it", and saving with it empty tries and keeps the stored one (`cleanFtp(body, keepSaved)`); typing a new one
  replaces it.

Later the same day (still r90): the password box reads "Saved. Only change it if your password changed" (Bob's wording).

### Round 91 (5 Dec 2026, not released yet: Bob is testing): the Edit FTP form closes when you leave it

Bob: "If I click work on rocketsalsa and I clicked on Edit FTP earlier, the FTP stays open when I go to work on
the site. If I refresh it goes away." The form's open state was kept for the whole visit. It now closes whenever
the list of sites is shown again or another site is picked from the side menu, so it only opens when Edit FTP is
pressed. Carries the r90 wording change ("Saved. Only change it if your password changed").

Also in r91 (not released yet): **one design in the control panel.** Bob: "If we only did 1 reimagine when in the
control panel it would fit in the window better and cost less." The portal's Reimagine asks the design builder
for one design (`cards: 1`): the second designer is not called and one card is built. The front page still makes
two. The first-guess estimate drops to $3.50 (about $1.05 of AI at the r36 measurement × 3); it becomes the real
average after the first run.

### Round 92 (5 Dec 2026, not released until Bob says go): Reimagine runs by itself in the window, and does every page

Bob: "When we hit the reimagine form we shouldn't have to go to the front page form. It should just do it in the
window. They have already agreed to the terms to be in the portal. Just need to make sure their existing site is
pretty obvious and isn't written over. Like some type of Go Back to my previous site. This reimagine should start
from what they have in the window and what they have done so far." "But this time it should do all the pages
they have, so much more thorough."

- **No form.** Inside the portal the design starts by itself as soon as the frame has its gas pass, the site's
  address and the login's email (`autoRan`): no address box, no email, no terms tick. The front page's form and
  sales sections are hidden there; only the progress and the one design show. If the run stops, the reason is
  passed to the portal and shown beside the site.
- **The existing site is safe and in sight.** The frame's bar reads "A new design for rocketsalsa.com · Your site
  is not changed by this" with **Go back to my site**. The design is edited as a separate copy ("Edit this
  design", was "Make a working copy"); the copy's panel has **Go back to my previous site**.
- **Starts from what they have.** The design builder reads the site as it is published. If changes made in the
  builder are still waiting, the portal says so: "Reimagine starts from your published site. You have 2 changes
  not published yet: publish them first to include them." (Reading unpublished changes directly is not built.)
- **Every page.** When a design is opened for editing, each of the old site's pages that the new design has no
  page for is moved into the new design (`restylePage`: Claude writes the main part from the old page's content,
  nothing invented or dropped; the head, menu and footer are the new design's; the page keeps its address). Up to
  40 pages, one at a time, with "Moving your other pages into the new design: 3 of 12". It runs on the login's
  gas and stops when the tank is empty; a page that cannot be moved stays as it was and is listed.
- From r91, now also noted here: one design per run in the portal.

Checked here with stand-ins (0 real builds): the frame starts by itself with the form hidden and its calls carry
the pass; moving pages in tests (two moved, one kept, their server untouched). **Not seen: a real design made
this way, or real pages moved.**

### Round 93: names when yours is taken, and names from an idea

Bob (5 Dec, going through Domain and Hosting): "If I enter a domain and it is taken there are no options. Use some
AI and come up with something good and return them." Then: "a box above like on the form that says tell me about
your business or what kind of domain you want… maybe change the word business to idea. Put a Bob and have him say
with a bubble 'We will find you a good one'."

- **Taken name:** the order page now looks for names that are free and lists up to six with the first-year price;
  picking one fills the box and shows the total. Ideas come from the AI (the smaller model, 12 seconds at most)
  and from plain rules (the same name on our other endings, small words in front or behind); every one is checked
  with the registrar and only free ones are shown.
- **From an idea:** above the name box, Bob with a bubble ("We will find you a good one") and a box: "Not sure
  what to call it? Tell us about your idea, or the kind of name you want." → "Suggest names". Same list.
  The text is cut to 300 characters and handed to the AI as a description only; whatever comes back is reduced to
  plain names on endings we sell before anything is checked.
- `src/lib/shop/suggest.ts` (+ test), `suggestDomains(taken, about)`, `GET /portal/api/shop/suggest?domain=|about=`
  (12 tries per 10 minutes per visitor). The AI call is not charged to anyone (a visitor has no gas yet).

Checked here with stand-ins (0 real builds): both ways list six free names and picking one works. **Not seen: the
names the real AI gives.** Released to bob.me together with r92.

### Round 94: Add a site, Desktop / Phone, remove a site, hosting with gas, domain only

Bob (5 Dec, evening): "Work on all 4 of those while I test", then: "On the domain registration form we need a
domain only box they can check and a $99 hosting box check. It should say includes $20 of Gas for website
development."

- **+ Add a site** (sites list and side menu; replaces the three start buttons and the "hosted somewhere else"
  box): New site / Existing site, new design / Download my site to work on (asks the address, then its SFTP login,
  then copies the site in) / Domain and hosting only. Claude's two calls, Bob may overrule: domain-only is a fourth
  choice; a downloaded site publishes straight to its live server, and the button then reads "Publish to <site>".
- **Desktop / Phone** switch above both previews in the builder (`DeviceSwitch`, `DeviceFrame`): Phone shows the
  page 390 wide in a phone outline.
- **Remove from my list** on every row, with a plain warning for each kind of site (`removeKind`, `removeText`):
  an outside site only leaves the list (nothing on its server is touched, the saved SFTP login is wiped); a site we
  host goes offline and its folder is MOVED to `site-backups/_removed/<name>-<stamp>` (`shelve`), never deleted; a
  bought name stays registered. The row is marked `removed_at`, so a site built with that email is not listed
  again. Refused while a change or copy is running, for a site that has a working copy, and for a working copy
  that is live on the owner's server (it is what "Put my old site back" works from).
- **Hosting includes the gas.** Hosting is Bob's hosting price ($99) and INCLUDES the deposit amount ($20) of gas;
  nothing is added on top (`orderMoney(…, hosting)`, `planOffer`). Bob first said "hosting charge and deposit of
  say $20"; his later wording for the order form is used everywhere.
  - Order page with no site: two boxes, "Hosting, $99.00 a year: includes $20.00 of gas for website development"
    (ticked) and "Domain only". The total, the button and the email follow. A site (a look) always has hosting.
    The total is worked out again on the server. With hosting, the gas goes into the buyer's tank when the order
    is carried out (`progress.gas`, once).
  - After the free design: a built site on a free address shows "Your first design was free. Keep it." with
    "Keep this site: $99" (list row and the site's page). A name bought alone shows "This name has no hosting yet"
    and "Add hosting: $99". Practice card only; needs a confirmed email. `POST sites/<id>/keep`, table
    `portal_hosting` (paid until; a second payment adds a year).
  - **Not enforced:** a free design that never starts hosting stays up, and a domain-only name still shows the
    holding page. Nothing is switched off for not paying. Renewals are not built.
- Code: `components/portal/site-extras.tsx`, `lib/portal/hosting-plan*.ts` (+ tests), `removeSite`, `removedLooks`,
  `shelve`, `dropCopy`, `domainOnlyOf`, routes `sites/<id>/keep` and `sites/<id>/remove`.

- **Gas meter in the menu** (Bob: "put the gas meter above Your sites. Then a button that says Fill Up. That will
  do a pop up form and all the other things like auto top off can be there"): a small gauge with the balance and
  **Fill Up** sits at the top of the side menu on every screen; the amount, card, automatic fill-up and activity
  are in a popup. The wide bar on the pages is gone. On a phone the meter is inside the Menu drawer.

Checked here with stand-ins (0 real builds): the menu meter and a $50 fill-up in the popup, Add a site and its four choices, a domain-only order ($23.96), Add
hosting on it ($20 of gas added), an order with hosting (gas added), removing a site. **Not seen in a browser:**
Desktop / Phone, "Keep this site" on a free design, removing an outside site or a working copy.
**Pushed, NOT on bob.me: Bob is testing; wait for his go.**
