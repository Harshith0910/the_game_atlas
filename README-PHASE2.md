# Game Atlas — Phase 2 (API Server + Live Score Caching)

This archive is a **safe drop-in overlay** for your existing `game-atlas` folder.
It intentionally **does NOT include `.env`, `data/games.db`, or `data/overrides.json`**, so your Twitch/IGDB keys and all 9,141 synced games stay untouched.

## What's Added / Updated
- `server.js` — Zero-dependency HTTP API server bound to `http://127.0.0.1:3000`
  - `GET /api/health` — DB totals + key readiness
  - `GET /api/galaxy` — 300 featured story nodes, 6 red/blue nebula hubs, chronological franchise edges
  - `GET /api/filters` — Genre & narrative tag lists + year bounds
  - `GET /api/games` — Paginated catalog (`q`, `year_min`, `year_max`, `genres`, `tags`, `franchise`, `min_reviews`, `max_hours`, `has_steam`, `story_only`, `show_all`, `sort`, `page`, `limit`)
  - `GET /api/franchises` & `GET /api/franchises/:slug` — Chronological series shelves
  - `GET /api/games/:slug` — Full detail + lazy-cached Steam verdict/reviews (with BBCode cleanup & spoiler redaction), Metacritic score (via Steam), OpenCritic score (if `OPENCRITIC_API_KEY` set), and optional Gemini summary (if `GEMINI_KEY` set). Supports `?offline=1` and `?refresh=1`.
- `src/queries.js` — Parameterized SQLite queries + **playtime sanity guard** (fixes noisy IGDB outliers like Vice City's inverted `Main 454.5h > 100% 160.6h`).
- `src/scores.js` — Upgraded lazy live fetcher (Steam summary, Metacritic, written positive/negative Steam reviews, OpenCritic with quota-saving cache, optional Gemini summary).
- `scripts/audit-db.js` — Audits your 9,141-game catalog for inverted playtimes, Steam ID mismatches vs `websites.url`, and checks key franchises (*Yakuza / Like a Dragon*, *Life is Strange*, *GTA*, *Call of Duty*).
- `scripts/test-api.js` — Automated endpoint smoke test (`npm run test:api` or `npm run test:api -- --live`).
- `public/index.html` — Minimal red/blue API Explorer console so you can verify everything live before Phase 3 drops the upgraded Galaxy, Years, Franchises, and liquid-glass pop-out UI.
- `package.json` — Adds `start`, `dev`, `audit`, and `test:api` scripts while keeping every Phase 1 script intact.

## Setup Steps (VS Code Terminal)
1. Extract this ZIP **directly into your existing `game-atlas` folder** (replace `package.json` and `src/scores.js` when prompted).
   Your `.env` and `data/games.db` will remain completely untouched.
2. Audit your 9,141-game catalog:
   ```bash
   npm run audit
   ```
   *(If it reports Steam App ID mismatches, run `npm run audit -- --apply-steam-fix` to reconcile them from IGDB's verified Steam store URLs.)*
3. Run the automated API test suite:
   ```bash
   npm run test:api
   ```
   *(Run `npm run test:api -- --live` to also test one live Steam + Metacritic fetch.)*
4. Start the server:
   ```bash
   npm start
   ```
5. Open <http://localhost:3000> and click any game card to watch Steam, Metacritic, written player reviews (and OpenCritic / Gemini if configured) load lazily and cache permanently in `data/games.db`.

## Optional Keys in `.env`
- `OPENCRITIC_API_KEY=...` — Adds OpenCritic `topCriticScore` (only called on game-page click and cached).
- `GEMINI_KEY=...` — Adds a spoiler-free AI summary of real Steam written reviews.
- `GEMINI_MODEL=...` — Override model name if you want (defaults to `gemini-2.5-flash-lite`; e.g., set to the model you use in *After Credits*).
