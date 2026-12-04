# Thin storefront

A white-label site in three small files. It holds no product code and no API keys except its own site key.
Every request is sent to the engine (`engine.onesite.com`), which renders the pages in this site's brand, does
all the work with its own keys, and records the usage against this site.

| File | What it does |
|---|---|
| `src/lib/forward.ts` | Sends a request to the engine with the site key and returns the answer. |
| `src/routes/index.tsx` | The home page: forwarded. |
| `src/routes/$.ts` | Every other address: forwarded. |

## Settings

| Name | Needed | Value |
|---|---|---|
| `WL_SITE_KEY` | yes, secret | From the engine's control panel: White-label, New site. Shown once. |
| `WL_MASTER_URL` | no | Only to point at a different engine. Default `https://engine.onesite.com`. |

No database, no AI keys, no photo-search key, no email keys, no admin settings.

## What the engine controls

Name, logo, color, look ("Reimago design" or plain), contact details, monthly caps, pause and revoke: all in the
engine's control panel, effective on the next page load. Engine releases reach every storefront at once.

## What is not on a storefront

The control panel, `/setup`, the customer portal and the engine's `/api` are refused for storefront requests.

## Putting it in a Grok Build project

Start from the standard TanStack Start scaffold the project already has. Copy `src/lib/forward.ts`, replace
`src/routes/index.tsx`, add `src/routes/$.ts`, and delete every other route file except `__root.tsx`. Keep the
platform files as they are. Set the server function time limit to 300 seconds (a design step can take minutes).
