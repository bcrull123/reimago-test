# Handoff: neutral master settings (branch `neutral-master-brand`)

Based on `live-preview` at `cd34880` (r25-stable). Written for whoever builds next (Bob, Grok).

## Why

Bob's plan: ONEsite becomes the master (engine, admin, wholesale program). Reimago is Bob's own
white-label storefront, the first tenant. WebHero stays the hosting supplier. A wholesaler must never
see the Reimago name in the settings it installs or in the calls its site makes.

## What changed in this branch

1. **Reseller settings have neutral names.**
   - `WL_MASTER_URL` (was `REIMAGO_MASTER_URL`)
   - `WL_SITE_KEY` (was `REIMAGO_SITE_KEY`)
   - The old names still work as a fallback. When both are set, the `WL_` name wins.
   - Code: `src/lib/reseller/config.server.ts`
2. **Relay headers have neutral names.** `x-wl-visitor-ip`, `x-wl-visitor-ua`, `x-wl-visitor-country`,
   `x-wl-public-base`, `x-wl-build`.
   - A reseller sends the new names. The master reads the new name first, then the old `x-reimago-*` name.
   - Code: `src/lib/reseller/relayed-names.ts` (`relayHeader`), `src/lib/reseller/master-api.server.ts`
3. **Admin → Sites shows the new setting names** when it displays a new site code.
4. **Tests** for the fallback, the precedence and the headers: `src/lib/reseller/reseller.test.ts`.
5. **Docs**: the settings table in `LIVE_PREVIEW.md`.

## Deploy notes

- Nothing needs to change on the current master: it sets neither setting.
- Deploy the master before any reseller that sends the new headers. There are no reseller sites yet,
  so today the order does not matter.
- A reseller deployment can keep its old setting names; switch to `WL_` names when convenient.

## Verified

- `src/lib/reseller/reseller.test.ts`: 16 of 16 pass.
- Test groups 2 to 4 of `npm test`: 569, 26 and 66 pass, 0 fail.
- Test group 1 (`scripts/**/*.test.mjs`): 8 failures in the Grok PWA plugin tests. The same 8 fail on
  untouched `live-preview` in this environment, so they are not from this branch.
- `tsc --noEmit`: 22 errors before and after, none in the files changed here.

## Round 2: branch `onesite-master-front` (based on `live-preview` r26, `7e6d1ab`)

### The decision this implements

Bob chose option A, then added the business model:

- **ONEsite is the master and sells the whole process itself.** engine.onesite.com is not a demo: a visitor
  runs a real site through the builder and can finish. "Become a reseller" will be an option at the last step.
- **Reimago is Bob's own storefront, a tenant.** It keeps the Reimago design.
- **Resellers are mostly people starting out** (Gen Z, first business), not agencies. They will not deploy
  code. They sign up, run a brand setup (name, color, logo), and get a storefront served for them.
- **Every site offers "become a reseller"**, so a reseller can bring in other resellers.
- **WebHero hosting can run Node, a database and virtual servers.** That is where the master moves later,
  and where storefronts can be served by domain.

### What changed

1. **"Is a tenant" and "looks like Reimago" are now two separate things.** `SiteBrand` has a `look`:
   - `reimago`: the Reimago design (R mark, blue night home, 20-year story, Reimago footer and legal pages)
   - `plain`: neutral storefront in the site's own name
   - `onesite`: plain chrome plus the reseller pitch around the working form
   `brand.reseller` now only means "this deployment relays to a master". Chrome decisions use
   `isReimagoLook(brand)` / `isPitchLook(brand)` from `src/lib/site-brand.ts`. **Do not branch on
   `brand.reseller` for anything a visitor sees.**
2. **The master's brand comes from settings** (`houseBrandFromEnv`). Unset, the master is Reimago exactly
   as before, so merging this changes nothing until a setting is added.
3. **A Sites record has a `look`** (`plain` or `reimago`), editable in admin → Sites. Column added with
   `alter table ... add column if not exists`; existing rows stay plain.
4. **The reseller pitch** is one new file, `src/components/reseller-pitch.tsx`, plus a different headline
   in the hero. Copy rules are at the top of that file: no income figures, no prices yet.

### To turn engine.onesite.com into ONEsite

Add these settings on the master and republish:

| Setting | Value |
|---|---|
| `HOUSE_LOOK` | `onesite` |
| `HOUSE_NAME` | `ONEsite` (the default) |
| `HOUSE_CONTACT_EMAIL` | the address reseller questions should go to |
| `HOUSE_LEGAL_NAME` | the legal company name for the © line |
| `HOUSE_COLOR`, `HOUSE_LOGO_URL`, `HOUSE_TAGLINE` | optional |

Remove `HOUSE_LOOK` to go back to Reimago.

Note: one deployment answers both engine.onesite.com and reimago-test.grok.me, so both show the same look.
Reimago needs its own tenant deployment (Sites record with look `reimago`) before the master switches, or
the Reimago home page has nowhere to live.

### Verified

- Ran the app locally in both modes and loaded it in Chrome on desktop and mobile.
  - `HOUSE_LOOK=onesite`: ONEsite name, pitch present, no Reimago text on home, `/terms` or `/portal`,
    no sideways scroll.
  - No settings: Reimago home, mark, legacy section and footer unchanged.
- Tests: groups 2 to 4 pass (574, 26, 66). Group 1 has the same 8 Grok PWA plugin failures as untouched
  `live-preview` in this environment.
- `tsc --noEmit`: 22 errors before and after, none in changed files. `vite build` completes.
- Not verified: a real tenant deployment wearing the `reimago` look end to end (needs two running
  deployments and a site key), and nothing was tested against the production database.

### Known gaps

- The admin header still reads its name from `src/lib/brand.ts` (`reimago.ai`). Only Bob sees it.
- On a tenant wearing the `reimago` look, the copy says leads go to `marketing@reimago.ai`. Set that
  tenant's lead destination to match.
- "Ask about reselling" is a mailto link for now. The real sign-up is the next step below.

### Next steps, in order

1. **"Become a reseller" at the last step of a build**, on every look. Save it on the lead with the site
   it came from, so admin shows who referred whom.
2. **Reseller sign-up and brand setup**: account, then name, color and logo (reuse the builder's logo
   generator), creating the Sites record.
3. **Serve storefronts by domain from one install** (the WordPress model): look up the Sites record by the
   request's host, using the `domains` field that already exists. A subdomain first, own domain as an upgrade.
4. **Owner column** on customers, portal sites, leads and the mailing list, and a reseller admin limited to
   their own rows. Nothing may ship to a real reseller before this.
5. **Move the master to WebHero hosting** (Node and Postgres are available there).
6. Referral share and billing, once Bob has set the terms and had them reviewed.

## Round 3 (r27): database mirror

Grok confirmed the platform injects production `DATABASE_URL`, does not show it, and cannot be relied on to
accept an override. So production cannot be dumped directly. r27 adds a server-to-server mirror into a database
Bob owns (`BACKUP_DATABASE_URL`); from there `pg_dump` works. Details and usage: `BACKUP.md`.

Still open in the JSON download: `admin-app.tsx` does `JSON.stringify(assembled.file)` into one string, which
fails with "Invalid string length" once the backup passes about 512 MB. The mirror does not have that limit.
Longer term, images should move out of Postgres into file storage; they are almost all of the database's size.

## Earlier note (round 1): why step 2 was not a rename


The plan was to move the house brand into settings and add a wholesale mode for the master's home page.
That is not a rename. The master's house presentation is a Reimago design, not a neutral shell:

- `src/components/site-shell.tsx`: the "R" mark, the fixed blue, the footer story, the 2006 copyright,
  "REIMAGO, Inc., a subsidiary of Catalog.com, Inc.", and the display name "Reimago" are hard-coded
  for every non-reseller deployment.
- `src/components/home-page.tsx`: the 20-year legacy section and `marketing@reimago.ai`.
- `src/lib/site-brand.ts`: `HOUSE_BRAND` (name, legal name, contact email).
- `src/components/portal/portal-app.tsx`: "Powered by Reimago".

So "house" currently means two things at once: "this deployment is the master" and "this deployment
looks like Reimago". They need to be separated. Two ways:

- **A. House theme as a storefront option.** Let a reseller deployment opt into the Reimago house
  design (for example a `theme` field on its Sites record). The master then gets a plain mode: no
  retail home page, a partner page or nothing at `/`. Reimago keeps its look when it moves to a tenant.
- **B. Keep Reimago on the master for now.** Only add a setting that turns the master's public home
  off later. Reimago moves to a tenant after the portal works on reseller deployments.

Either way, the blocking piece for moving Reimago off the master is unchanged: the portal and the
customer tables exist only on the master and have no wholesaler owner column yet.

## Suggested next steps

1. Bob picks A or B.
2. Point a ONEsite subdomain at the master and use it as `WL_MASTER_URL` from the start.
3. Add an owner column to customers, portal sites, leads and the mailing list; scope every query by it.
4. Make the portal work on a reseller deployment.
5. Deploy Reimago as tenant one.
