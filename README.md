# Where To

**Tell me what you feel like, and I'll show you the nearby places you're least likely to regret.**

A fast, calm, mostly black-and-white decision tool for choosing where to eat. You pick where you are and how far you'll go, say what you feel like in plain language, and get a ranked list of nearby food places — with the evidence behind every ranking shown in the open.

Live: https://where-to.pages.dev

## What makes it different

It doesn't hide behind a secret algorithm. Every place is scored out of 100 from named signals, and each signal's exact contribution is shown:

- **Quality** — the star rating, pulled toward a fair baseline when a place has few reviews (Bayesian shrinkage), so a 4.9 from six people can't outrank a proven 4.5 from two thousand.
- **Confidence** — how deep the review track record is.
- **Proximity** — how genuinely close it is within your chosen radius.
- **Fit** — how well it matches what you asked for (cuisine, occasion, budget).

The weighting shifts with your request: ask for something quick and proximity matters more; ask for date night and quality leads.

## How it works

- **Frontend** — React + Vite. Single page, no clutter, no endless scroll.
- **Backend** — Cloudflare Pages Functions. All API keys stay server-side.
- **Intent** — Google Gemini parses plain-language requests into structured intent, with a graceful fallback if it's unavailable.
- **Data** — Google Places API (New) for candidates, Google Geocoding for typed locations. Results are strictly filtered to real food places and hard-bounded to your radius.

## Develop

```bash
npm install
npm run build        # build the frontend into dist/
npm run pages:dev    # serve dist/ + Functions locally via wrangler (reads .dev.vars)
```

Create a `.dev.vars` (gitignored) with `GOOGLE_MAPS_API_KEY`, `GEMINI_API_KEY`, and `GEMINI_MODEL`.

## Deploy

```bash
npm run deploy       # vite build + wrangler pages deploy to Cloudflare Pages
```

Secrets are stored as encrypted Cloudflare Pages secrets, never committed.
