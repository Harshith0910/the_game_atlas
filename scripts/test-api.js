'use strict';

const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT_DIR } = require('../src/env');

const testLive = process.argv.includes('--live');
const PORT = 3457;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitForServer(timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for server.js to start.');
}

(async () => {
  console.log('=== Game Atlas — Phase 2 API Verification ===\n');

  const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', path.join(ROOT_DIR, 'server.js')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  try {
    await waitForServer();

    const getJson = async (p) => {
      const r = await fetch(`${BASE}${p}`);
      assert.strictEqual(r.status, 200, `${p} returned HTTP ${r.status}`);
      return r.json();
    };

    const health = await getJson('/api/health');
    assert.strictEqual(health.ok, true);
    console.log(`  [PASS] /api/health -> ${health.database.total_games} games (${health.database.story_games} story-focused)`);

    const galaxy = await getJson('/api/galaxy');
    assert.ok(galaxy.nodes.length > 0 && galaxy.hubs.length === 6);
    console.log(`  [PASS] /api/galaxy -> ${galaxy.nodes.length} nodes, ${galaxy.edges.length} franchise edges, ${galaxy.hubs.length} hubs`);

    const filters = await getJson('/api/filters');
    assert.ok(filters.genres.length > 0);
    console.log(`  [PASS] /api/filters -> ${filters.genres.length} genres, ${filters.tags.length} tags (${filters.year_min}–${filters.year_max})`);

    const list = await getJson('/api/games?limit=12&sort=popular');
    assert.ok(list.items.length > 0 && list.total > 0);
    console.log(`  [PASS] /api/games?sort=popular -> ${list.total} matching (first: ${list.items[0].title})`);

    const yakuza = await getJson('/api/games?q=yakuza&show_all=1&limit=10');
    console.log(`  [PASS] /api/games?q=yakuza -> ${yakuza.total} hit(s)${yakuza.items[0] ? ' (' + yakuza.items[0].title + ')' : ''}`);

    const lis = await getJson('/api/games?q=life+is+strange&limit=10');
    console.log(`  [PASS] /api/games?q=life+is+strange -> ${lis.total} hit(s)${lis.items[0] ? ' (' + lis.items[0].title + ')' : ''}`);

    const frs = await getJson('/api/franchises?limit=5');
    assert.ok(frs.items.length > 0);
    console.log(`  [PASS] /api/franchises -> ${frs.total} franchises (top: ${frs.items[0].name}, ${frs.items[0].game_count} games)`);

    // Game detail offline check
    const slug = list.items[0].slug;
    const detail = await getJson(`/api/games/${encodeURIComponent(slug)}?offline=1`);
    assert.strictEqual(detail.slug, slug);
    console.log(`  [PASS] /api/games/${slug}?offline=1 -> loaded (${detail.screenshots.length} screenshots, ${detail.franchise_timeline.length} franchise entries)`);

    // Optional live Steam + Metacritic enrichment check
    if (testLive) {
      const liveTarget = list.items.find((g) => g.steam_app_id)?.slug || slug;
      const live = await getJson(`/api/games/${encodeURIComponent(liveTarget)}`);
      console.log(
        `  [PASS] LIVE /api/games/${liveTarget} -> Steam: ${live.ratings.steam.percent ?? '–'}% (${live.ratings.steam.verdict || 'n/a'}), ` +
        `Meta: ${live.ratings.metacritic.score ?? '–'}, OC: ${live.ratings.opencritic.score ?? '–'}, ` +
        `Reviews: +${live.reviews.positive.length}/-${live.reviews.negative.length}`
      );
    }

    // 404 handling check
    const r404 = await fetch(`${BASE}/api/games/this-slug-definitely-does-not-exist-999`);
    assert.strictEqual(r404.status, 404);
    console.log('  [PASS] 404 error handling verified');

    console.log('\nAll Phase 2 API tests passed!\n');
  } catch (err) {
    console.error('\n[FAIL]', err.message);
    if (stderr) console.error('Server stderr:', stderr);
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
  }
})();
