'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadEnv, ROOT_DIR } = require('./src/env');
const { openDb, DEFAULT_DB_PATH } = require('./src/db');
const {
  ensurePhase2Tables,
  getHealth,
  getGalaxyPayload,
  getFilterOptions,
  listGames,
  listFranchises,
  getFranchiseDetail,
  getRawGameRowBySlug,
  formatGameDetail,
  saveLiveScores,
} = require('./src/queries');
const { fetchSteamData, fetchOpenCritic, summarizeReviews } = require('./src/scores');

loadEnv();

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.GAME_ATLAS_DB ? path.resolve(process.env.GAME_ATLAS_DB) : DEFAULT_DB_PATH;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const DAY_MS = 86_400_000;
const STEAM_TTL_MS = 14 * DAY_MS;
const STEAM_RETRY_MS = 1 * DAY_MS;
const OC_TTL_MS = 30 * DAY_MS;
const GEMINI_TTL_MS = 60 * DAY_MS;

const db = openDb(DB_PATH);
ensurePhase2Tables(db);

// Prevent duplicate external calls when a user clicks the same game rapidly
const inFlight = new Map();

function isFresh(isoStr, ttlMs) {
  if (!isoStr) return false;
  const t = Date.parse(isoStr);
  return Number.isFinite(t) && (Date.now() - t) < ttlMs;
}

async function enrichScoresIfNeeded(row, { forceRefresh = false } = {}) {
  // Keep 14-day TTL only once steam_percent is populated; if appreviews failed/blocked
  // while appdetails succeeded, retry after 24h instead of hammering Steam on every click.
  const needsSteam = Boolean(row.steam_app_id) && (
    forceRefresh ||
    !isFresh(row.steam_checked_at, row.steam_percent != null ? STEAM_TTL_MS : STEAM_RETRY_MS)
  );

  const hasOcKey = Boolean(process.env.OPENCRITIC_API_KEY);
  const needsOc = hasOcKey && (
    forceRefresh ||
    !isFresh(row.opencritic_checked_at, OC_TTL_MS)
  );

  // Written Steam reviews are intentionally skipped; Steam card shows ratings count + verdict.
  const needsGemini = false;

  if (!needsSteam && !needsOc && !needsGemini) return row;

  if (inFlight.has(row.id)) {
    await inFlight.get(row.id).catch(() => {});
    return getRawGameRowBySlug(db, row.slug);
  }

  const job = (async () => {
    const now = new Date().toISOString();
    const patch = {};
    let latestReviews = null;

    if (row.reviews_json) {
      try { latestReviews = JSON.parse(row.reviews_json); } catch { latestReviews = null; }
    }

    const [steamRes, ocRes] = await Promise.all([
      needsSteam
        ? fetchSteamData(row.steam_app_id, { includeReviews: false }).catch((e) => {
            console.warn(`[Steam] ${row.title} (${row.steam_app_id}): ${e.message}`);
            return null;
          })
        : Promise.resolve(null),
      needsOc
        ? fetchOpenCritic(row.title, { existingId: row.opencritic_id || null }).catch((e) => {
            console.warn(`[OpenCritic] ${row.title}: ${e.message}`);
            return null;
          })
        : Promise.resolve(null),
    ]);

    if (needsSteam && steamRes && (steamRes.steam_summary_ok || steamRes.steam_details_ok)) {
      patch.steam_checked_at = now;
      // Preserve previously cached values if a partial refresh misses one endpoint.
      patch.steam_percent = steamRes.steam_percent ?? row.steam_percent ?? null;
      patch.steam_count = steamRes.steam_count ?? row.steam_count ?? null;
      patch.steam_verdict = steamRes.steam_verdict ?? row.steam_verdict ?? null;
      patch.steam_short_desc = steamRes.steam_short_desc ?? row.steam_short_desc ?? null;
      patch.metacritic_score = steamRes.metacritic_score ?? row.metacritic_score ?? null;
      patch.metacritic_url = steamRes.metacritic_url ?? row.metacritic_url ?? null;
      patch.pc_requirements_min = steamRes.pc_requirements_min ?? row.pc_requirements_min ?? null;
    }

    if (needsOc) {
      // Only stamp checked_at when OpenCritic answered (so transient 500s can retry later,
      // while clean misses won't burn daily search quota on repeat clicks).
      if (ocRes) {
        patch.opencritic_checked_at = now;
        if (ocRes.matched) {
          patch.opencritic_id = ocRes.opencritic_id;
          patch.opencritic_score = ocRes.opencritic_score;
          patch.opencritic_tier = ocRes.opencritic_tier;
        }
      }
    }

    if (needsGemini && latestReviews && ((latestReviews.positive?.length || 0) + (latestReviews.negative?.length || 0) >= 2)) {
      try {
        const summary = await summarizeReviews(latestReviews);
        patch.gemini_checked_at = now;
        if (summary) patch.review_summary = summary;
      } catch (e) {
        console.warn(`[Gemini] ${row.title}: ${e.message}`);
      }
    }

    if (Object.keys(patch).length) {
      saveLiveScores(db, row.id, patch);
    }
  })();

  inFlight.set(row.id, job);
  try {
    await job;
  } finally {
    inFlight.delete(row.id);
  }
  return getRawGameRowBySlug(db, row.slug);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function serveStatic(res, reqPath) {
  let clean = reqPath === '/' ? '/index.html' : reqPath;
  try {
    clean = decodeURIComponent(clean);
  } catch {
    return false;
  }
  const full = path.resolve(PUBLIC_DIR, '.' + clean);
  if (!full.startsWith(PUBLIC_DIR + path.sep) && full !== path.join(PUBLIC_DIR, 'index.html')) {
    return false;
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
  return true;
}

function safeDecodeSegment(seg) {
  try {
    return decodeURIComponent(seg);
  } catch {
    return null;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const p = u.pathname;

    if (p === '/api/health') {
      return sendJson(res, 200, getHealth(db));
    }

    if (p === '/api/galaxy') {
      return sendJson(res, 200, getGalaxyPayload(db));
    }

    if (p === '/api/filters') {
      return sendJson(res, 200, getFilterOptions(db));
    }

    if (p === '/api/games') {
      return sendJson(res, 200, listGames(db, u.searchParams));
    }

    if (p === '/api/franchises') {
      return sendJson(res, 200, listFranchises(db, u.searchParams));
    }

    const frMatch = p.match(/^\/api\/franchises\/([^/]+)$/);
    if (frMatch) {
      const slug = safeDecodeSegment(frMatch[1]);
      if (!slug) return sendJson(res, 400, { error: 'Invalid franchise slug' });
      const data = getFranchiseDetail(db, slug);
      if (!data) return sendJson(res, 404, { error: 'Franchise not found' });
      return sendJson(res, 200, data);
    }

    const gameMatch = p.match(/^\/api\/games\/([^/]+)$/);
    if (gameMatch) {
      const slug = safeDecodeSegment(gameMatch[1]);
      if (!slug) return sendJson(res, 400, { error: 'Invalid game slug' });

      const row = getRawGameRowBySlug(db, slug);
      if (!row) return sendJson(res, 404, { error: 'Game not found' });

      const offline = u.searchParams.get('offline') === '1';
      const forceRefresh = u.searchParams.get('refresh') === '1';
      const finalRow = offline ? row : await enrichScoresIfNeeded(row, { forceRefresh });
      return sendJson(res, 200, formatGameDetail(db, finalRow));
    }

    if (p.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'API route not found' });
    }

    // Override any stale browser-cached /favicon.ico on localhost:3000 with the Game Atlas globe SVG
    if (p === '/favicon.ico') {
      const iconPath = path.join(PUBLIC_DIR, 'logos', 'atlas.svg');
      if (fs.existsSync(iconPath)) {
        res.writeHead(200, {
          'content-type': 'image/svg+xml; charset=utf-8',
          'cache-control': 'no-store',
        });
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(iconPath).pipe(res);
        return;
      }
    }

    if (serveStatic(res, p)) return;

    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    console.error('[Server Error]', err.message);
    sendJson(res, 500, { error: 'Internal server error. Check terminal output for details.' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const h = getHealth(db);
  console.log(`\n=== Game Atlas API Server (Phase 2) ===`);
  console.log(`URL        : http://localhost:${PORT}`);
  console.log(`Catalog    : ${h.database.total_games.toLocaleString()} games (${h.database.story_games.toLocaleString()} story-focused, ${h.database.galaxy_games} galaxy featured)`);
  console.log(`Steam/Meta : ready (no key required)`);
  console.log(`OpenCritic : ${h.integrations.opencritic_configured ? 'key loaded (lazy-cached)' : 'not configured (optional)'}`);
  console.log(`Gemini AI  : ${h.integrations.gemini_configured ? `key loaded (${h.integrations.gemini_model})` : 'not configured (optional)'}`);
  console.log(`Stop       : press Ctrl + C\n`);
});

function shutdown() {
  server.close(() => {
    try { db.close(); } catch {}
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
