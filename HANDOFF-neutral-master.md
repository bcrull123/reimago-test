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

## Not done here, and why (the original "step 2")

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
