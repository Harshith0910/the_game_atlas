# Game Atlas — Phase 3 UI Overlay

A dark crimson & cobalt PC single-player story-game directory (2000–present), built to drop safely on top of your existing Phase 1 + Phase 2 setup without touching `.env`, `data/games.db`, `server.js`, `src/`, or `package.json`.

## What's Inside
- `public/index.html` — Complete self-contained UI (CSS + JS inline for zero MIME-type issues):
  - **Galaxy View**: Smooth 60fps canvas plotting your 300 featured story games across 6 dark crimson/cobalt nebula hubs, glowing constellation edges, lazy cover-art loading on zoom/hover, drag/wheel/hub camera controls, and hover tooltip previews.
  - **Years View (2000–2026)**: Dual-thumb year slider + era chips, genre/tag/runtime/sort filters, `On Steam` & `Show All` toggles, 3D tilt hover cards, and pagination.
  - **Franchises View**: Automatically merges duplicate `[franchise]` / `[collection]` pairs (e.g., *Grand Theft Auto*, *Assassin's Creed*, *Call of Duty*, *The Witcher*) into single series cards with expandable chronological timeline shelves.
  - **Morphing Search Pill**: Live instant dropdown across the entire catalog (`/` or `Ctrl+K`), Enter jumps to full filtered results, `Esc` clears/collapses, plus dark-glass validation toasts (no browser alert popups).
  - **Liquid-Glass `fly()` Game Modal**: Stars and cards literally fly into the detail modal and back on close. Includes 2-bar playtime panel (Main Story & 100% only, with automatic inverted/outlier sanity guards), the Big Three cards (**Steam → OpenCritic → Metacritic**) + **IGN** review link & **HowLongToBeat** link, optional Gemini AI snapshot, spoiler-masked Steam reviews, screenshot lightbox, collapsible PC specs, and clickable franchise timeline.
- `public/logos/` — 7 crisp vector SVGs (`atlas.svg`, `search.svg`, `steam.svg`, `opencritic.svg`, `metacritic.svg`, `ign.svg`, `hltb.svg`).
- `scripts/probe-phase3.js` — Safe read-only diagnostic script to check why Steam `appreviews` returned empty JSON and print the exact Phase 2 query return shapes.

## Install (PowerShell)
From inside `C:\Users\sonuc\Downloads\game-atlas\game-atlas`:

```powershell
Expand-Archive -Path "$HOME\Downloads\game-atlas-phase3.zip" -DestinationPath "C:\Users\sonuc\Downloads\game-atlas\game-atlas" -Force
```

This only replaces `public/index.html` and adds `public/logos/`, `scripts/probe-phase3.js`, and `README-PHASE3.md`. Your `.env`, `data/`, `src/`, `server.js`, and `package.json` stay untouched.

## Run
```powershell
npm start
```
Open `http://localhost:3000` and press `Ctrl + Shift + R` (hard refresh).

## Optional: Diagnose Blank Steam Reviews
```powershell
node --no-warnings=ExperimentalWarning scripts/probe-phase3.js
```
