'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const q = require('../src/queries');

function summarizeShape(val, depth = 0) {
  if (val === null) return 'null';
  if (Array.isArray(val)) {
    if (!val.length) return 'Array(0)';
    return depth >= 2
      ? `Array(${val.length})`
      : `Array(${val.length})[${typeof val[0] === 'object' && val[0] !== null ? JSON.stringify(summarizeShape(val[0], depth + 1)) : typeof val[0]}]`;
  }
  if (typeof val === 'object') {
    if (depth >= 2) return `{${Object.keys(val).join(',')}}`;
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = summarizeShape(v, depth + 1);
    return out;
  }
  return typeof val;
}

(async () => {
  const root = path.resolve(__dirname, '..');
  console.log('=== Game Atlas — Phase 3 Diagnostic Probe ===');

  // 1. Inspect src/scores.js header lines + ellipsis line
  const scoresPath = path.join(root, 'src', 'scores.js');
  if (fs.existsSync(scoresPath)) {
    const lines = fs.readFileSync(scoresPath, 'utf8').split(/\r?\n/);
    console.log('\n--- src/scores.js (lines 1-28) ---');
    lines.slice(0, 28).forEach((l, i) => console.log(`${i + 1}: ${l}`));
    const ellIdx = lines.findIndex((l) => l.includes('slice(0, 517)'));
    if (ellIdx >= 0) console.log(`Line ${ellIdx + 1} raw:`, JSON.stringify(lines[ellIdx]));
  } else {
    console.log('\n[WARN] src/scores.js not found.');
  }

  // 2. Inspect raw Steam appreviews responses (default UA vs browser UA)
  console.log('\n--- Raw Steam appreviews probe ---');
  const browserHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': 'application/json,text/plain,*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  const tests = [
    ['Portal default UA', 'https://store.steampowered.com/appreviews/400?json=1&language=english&filter=all&num_per_page=2&purchase_type=all', {}],
    ['Portal browser UA', 'https://store.steampowered.com/appreviews/400?json=1&language=english&filter=all&num_per_page=2&purchase_type=all', browserHeaders],
    ['GTA V browser UA', 'https://store.steampowered.com/appreviews/271590?json=1&language=english&filter=all&num_per_page=2&purchase_type=all', browserHeaders],
    ['GTA V appdetails', 'https://store.steampowered.com/api/appdetails?appids=271590&cc=us&l=en', {}],
  ];
  for (const [label, url, headers] of tests) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
      const text = await res.text();
      console.log(`[${label}] HTTP ${res.status} | redirected=${res.redirected} | type=${res.headers.get('content-type')} | len=${text.length}`);
      console.log(`  preview=${JSON.stringify(text.slice(0, 320))}`);
    } catch (err) {
      console.log(`[${label}] ERROR: ${err.message}`);
    }
  }

  // 3. Check Phase 2 query return shapes safely with URLSearchParams
  console.log('\n--- Phase 2 JSON shapes ---');
  const dbPath = path.join(root, 'data', 'games.db');
  if (!fs.existsSync(dbPath)) {
    console.log('[WARN] data/games.db not found.');
    return;
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const checks = [
    ['health', () => q.getHealth(db)],
    ['galaxy', () => q.getGalaxyPayload(db)],
    ['filters', () => q.getFilterOptions(db)],
    ['games', () => q.listGames(db, new URLSearchParams({ limit: '2' }))],
    ['franchises', () => q.listFranchises(db, new URLSearchParams({ limit: '2' }))],
    ['detail', () => {
      const raw = q.getRawGameRowBySlug(db, 'grand-theft-auto-v');
      return raw ? q.formatGameDetail(db, raw) : null;
    }],
  ];
  for (const [label, fn] of checks) {
    try {
      console.log(`${label}:`, JSON.stringify(summarizeShape(fn()), null, 2));
    } catch (err) {
      console.log(`${label}: ERROR -> ${err.message}`);
    }
  }
  db.close();
})();
