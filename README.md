# Game Atlas — Phase 1 (Backend & Sync Pipeline)

A lean, **zero-dependency** Node.js + SQLite catalog backend for PC single-player & story-driven games (**2000–present**). Built to mirror the clean local `.env` workflow of *After Credits* without heavy frameworks or broken Windows native builds.

> Uses Node's built-in `node:sqlite` module — **no `npm install` needed** on Node.js `v22.13+` / `v24 LTS`.

---

## 1. Where to Get Your API Keys

| Key | Needed For | Required? | Where to Get It |
| :--- | :--- | :--- | :--- |
| `TWITCH_CLIENT_ID` & `TWITCH_CLIENT_SECRET` | **IGDB API** (catalog, covers, franchises, storylines, playtimes, Steam IDs) | **YES (Phase 1)** | Enable 2FA on Twitch → <https://dev.twitch.tv/console> → **Applications** → **Register Your Application** (OAuth Redirect URL: `http://localhost`, Category: Website Integration, Client Type: **Confidential**) → click **Manage** → **New Secret**. |
| `OPENCRITIC_API_KEY` | **OpenCritic** critic average score (Big Three #2) | Optional (Phase 2) | <https://rapidapi.com/opencritic/api/opencritic-api> → sign up → subscribe to the free **Basic** plan (check current RapidAPI quota on the Pricing tab). |
| `GEMINI_KEY` | Optional AI summary of real Steam written reviews | Optional (Phase 2) | <https://aistudio.google.com/apikey> → **Create API key** → copy & save immediately. |
| **Steam & Metacritic** | Audience % positive, review count, written reviews + Metacritic score | **No key needed** | Built into `src/scores.js` (Phase 2 fetches them lazily per game). |

**Security rule:** Keep all keys strictly in `.env`. Never paste them into chat and never commit `.env` to GitHub (`.gitignore` already excludes it).

---

## 2. Quick Setup in VS Code

1. Extract this zip and open the **`game-atlas`** folder in VS Code (`File > Open Folder`).
2. Open the terminal (`` Ctrl + ` ``) and check your Node version:
   ```bash
   node -v
   ```
   *(Needs **v22.13+** or **v24 LTS**. If older, grab the latest LTS from https://nodejs.org/)*
3. Copy `.env.example` to `.env`:
   - **Windows PowerShell / CMD:** `copy .env.example .env`
   - **macOS / Linux:** `cp .env.example .env`
4. Open `.env` and paste your `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` after the `=` signs. Save.
5. Run the offline test (verifies SQLite + story classifier before touching any API):
   ```bash
   npm run verify
   ```
6. Verify your Twitch/IGDB credentials & Steam connectivity:
   ```bash
   npm run check-keys
   ```
7. Run your **first fast sync** (top 500 popular PC single-player games since 2000 — finishes in under a minute):
   ```bash
   npm run sync:test
   ```
8. Inspect what landed in `data/games.db`:
   ```bash
   npm run stats
   ```
9. Ready for the full catalog? Run:
   ```bash
   npm run sync:full
   ```
   *(Pulls every PC single-player main/remake/remaster/standalone game from 2000–present with `total_rating_count >= 5`. Keep `--min-ratings 0` via `npm run sync:all` only if you want even unrated obscure titles.)*
10. Keeping it fresh as new games release:
   ```bash
   npm run sync:update
   ```
   *(Incremental sync — only fetches titles updated since your last full sync!)*

---

## 3. Useful Extra Commands

- **Dry run (no DB writes):** `node --no-warnings=ExperimentalWarning scripts/sync-games.js --limit 100 --dry-run`
- **Custom threshold:** `node --no-warnings=ExperimentalWarning scripts/sync-games.js --min-ratings 20`
- **Include older 1998 classics (e.g., Half-Life):** `node --no-warnings=ExperimentalWarning scripts/sync-games.js --year-min 1998`
- **Manual fixes:** Edit `data/overrides.json` to fix any tricky Steam App ID, missing playtime, or force-include/exclude slugs, then re-run sync.

---

## 4. What's Inside

- `src/env.js` — Safe `.env` loader + key masking.
- `src/db.js` — SQLite schema (`games`, `genres`, `tags`, `franchises`, `screenshots`, `store_links`, `cached_scores`, `sync_meta`) + idempotent upserts + Galaxy cap helper.
- `src/igdb.js` — Twitch OAuth token cache + IGDB v4 rate-limited client (≤3.5 req/s with 429 exponential backoff).
- `src/classifier.js` — Smart 4-tier single-player story filter (cuts MP-only/sims/shovelware while keeping *GTA V*, *RDR2*, *Call of Duty*, *Yakuza / Like a Dragon*, *Life is Strange*).
- `src/scores.js` — Ready-to-wire Phase 2 module for lazy Steam, Metacritic (via Steam), OpenCritic, and optional Gemini review summaries.
- `scripts/verify-db.js`, `check-keys.js`, `init-db.js`, `sync-games.js`, `db-stats.js`.

---

## Next Step: Phase 2 & Phase 3

Once `npm run stats` shows your populated `data/games.db`, we plug in:
- **Phase 2:** `server.js` (`/api/galaxy`, `/api/games`, `/api/franchises`, `/api/games/:slug` + lazy Steam/Metacritic/OpenCritic caching).
- **Phase 3:** Upgraded dark red/blue **Game Atlas** UI (lazy-loading Galaxy canvas, Years 2000–present slider, Franchises shelves, expanding search pill, liquid-glass game page with `fly()` animation and crisp SVG logos).
