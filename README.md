# Juna

Private shared web app for couples: shopping lists, tasks, step-by-step
projects, calendar, trips, nursery, cravings and savings plans. Spanish UI,
mobile-first, installable on the home screen. Visual design inspired by
pastel couples apps.

One household, exactly two people: the first person creates the household
and shares an invite code; the second joins with that code. Row Level
Security ensures only the two members can read or write their data.

![Juna home screen on desktop and mobile, with demo data](docs/portfolio.png)

*Screenshot with invented demo data (Alex & Marta) — no real household
data is shown.*

## Stack

- **Frontend**: vanilla HTML/CSS/JS, no build step (`index.html`), plus
  supabase-js from CDN. Public client config is served by `api/config.js`
  from environment variables (the Supabase publishable key is safe in the
  browser thanks to RLS; never put the secret/service-role key there), so
  the repository itself contains no project URL or key.
- **Backend**: Supabase (Postgres + Auth + RLS). Schema and policies in
  `supabase/migrations/`.
- **Hosting**: Vercel, with serverless functions in `api/` for the optional
  integrations below. Every push to `main` deploys to production.
- **Sync**: the app soft-syncs once a minute and on returning to the app,
  without interrupting typing or open modals. Initial load is progressive:
  skeleton first, core data next, external modules in parallel with their
  own loaders.

## Optional integrations (single source of truth)

- **Google Calendar**: events can live in a shared Google calendar named
  "Juna" created by the app itself (OAuth scope
  `calendar.app.created`, so it only touches that calendar). Create, edit
  and delete in Juna write straight to Google; the partner gets the
  calendar shared with edit permission. Refresh token is stored
  AES-GCM-encrypted server-side and never reaches the browser.
- **Bring!**: the shopping list can be a Bring! list, shared with the
  partner in Bring! itself. Uses Bring!'s unofficial API (the same one
  Home Assistant uses), so it may break if Bring! changes it.

Without the integrations configured, events and lists simply live in
Supabase.

## Environment variables (Vercel, Production)

- `SUPABASE_URL` — your Supabase project URL.
- `SUPABASE_PUBLISHABLE_KEY` — Supabase publishable/anon key (public, RLS
  protects the data; served to the browser by `api/config.js`).
- `SUPABASE_SECRET_KEY` — Supabase secret/service-role key (server only).
- `APP_URL` — public base URL of the deployment, e.g.
  `https://your-app.vercel.app` (used for the Google OAuth redirect).
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — Google OAuth client with
  redirect URI `https://<your-domain>/api/google-callback`.
- `BRING_EMAIL`, `BRING_PASSWORD` — Bring! account credentials.

Secrets are only ever entered in the hosting panel, never in chat or code.

## Tests

```sh
node tests/google-calendar.test.mjs
node tests/bring.test.mjs
node tests/config.test.mjs
```

They cover event mapping (all-day, timed, multi-day, yearly), timezone
handling, token encryption, OAuth state signing and Bring! item mapping,
with no real credentials.

