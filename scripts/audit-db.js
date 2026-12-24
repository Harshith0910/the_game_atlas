'use strict';

const { openDb, DEFAULT_DB_PATH } = require('../src/db');

const applyFix = process.argv.includes('--apply-steam-fix');
const db = openDb(DEFAULT_DB_PATH);

console.log('\n=== Game Atlas — Catalog Quality Audit ===\n');

// 1. Check requested franchises across full 9,141-game DB
console.log('1) Key Franchise Spot-Checks:');
for (const term of ['yakuza', 'like a dragon', 'life is strange', 'grand theft auto', 'call of duty', 'resident evil', 'mafia', 'batman arkham']) {
  const count = db.prepare('SELECT COUNT(*) AS c FROM games WHERE search_title LIKE ?').get(`%${term}%`).c;
  const sample = db.prepare(`
    SELECT title, release_year FROM games
    WHERE search_title LIKE ?
    ORDER BY release_year ASC LIMIT 4
  `).all(`%${term}%`);
  const list = sample.map((g) => `${g.title} (${g.release_year})`).join(', ');
  console.log(`   "${term}": ${count} games${list ? ' — e.g. ' + list : ''}`);
}

// 2. Inverted playtimes (main > 100%)
const inverted = db.prepare(`
  SELECT title, release_year, playtime_main_hrs, playtime_normal_hrs, playtime_100_hrs, igdb_total_rating_count
  FROM games
  WHERE playtime_main_hrs IS NOT NULL
    AND playtime_100_hrs IS NOT NULL
    AND playtime_main_hrs > playtime_100_hrs * 1.15
  ORDER BY igdb_total_rating_count DESC
  LIMIT 15
`).all();
console.log(`\n2) Inverted IGDB playtimes (Main > 100% by >15%): ${inverted.length} shown (auto-handled safely in Phase 2 API)`);
for (const g of inverted) {
  console.log(`   • ${g.title} (${g.release_year}): main=${g.playtime_main_hrs}h, normal=${g.playtime_normal_hrs ?? '–'}h, 100%=${g.playtime_100_hrs}h`);
}

// 3. Steam App ID mismatch vs websites.url Steam link
const links = db.prepare(`
  SELECT g.id, g.slug, g.title, g.steam_app_id, sl.url
  FROM games g
  JOIN store_links sl ON sl.game_id = g.id
  WHERE sl.platform_name = 'Steam' AND sl.url LIKE '%store.steampowered.com/app/%'
`).all();

const mismatches = [];
const seenIds = new Set();
for (const row of links) {
  const m = String(row.url).match(/store\.steampowered\.com\/app\/(\d+)/i);
  if (!m) continue;
  const urlId = Number(m[1]);
  if (row.steam_app_id && urlId && row.steam_app_id !== urlId && !seenIds.has(row.id)) {
    seenIds.add(row.id);
    mismatches.push({ id: row.id, slug: row.slug, title: row.title, current: row.steam_app_id, websiteId: urlId });
  }
}

console.log(`\n3) Steam App ID mismatches (external_games vs Steam store website URL): ${mismatches.length}`);
for (const m of mismatches.slice(0, 15)) {
  console.log(`   • ${m.title} (${m.slug}): steam_app_id=${m.current} vs website=${m.websiteId}`);
}

if (applyFix && mismatches.length) {
  const upd = db.prepare('UPDATE games SET steam_app_id = ? WHERE id = ?');
  db.exec('BEGIN;');
  try {
    for (const m of mismatches) upd.run(m.websiteId, m.id);
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    throw e;
  }
  console.log(`\n   [FIXED] Updated ${mismatches.length} Steam App IDs from verified IGDB store website URLs.`);
} else if (mismatches.length) {
  console.log('   Tip: run "npm run audit -- --apply-steam-fix" to reconcile these Steam IDs automatically.');
}

// 4. Top 12 Franchises by story-focused game count
const topFr = db.prepare(`
  SELECT f.name, f.source, COUNT(DISTINCT g.id) AS cnt, SUM(g.igdb_total_rating_count) AS ratings
  FROM franchises f
  JOIN game_franchises gf ON gf.franchise_id = f.id
  JOIN games g ON g.id = gf.game_id
  WHERE g.is_story_focused = 1
  GROUP BY f.id
  HAVING cnt >= 3
  ORDER BY ratings DESC
  LIMIT 12
`).all();
console.log('\n4) Top 12 Story Franchises / Collections:');
for (const f of topFr) {
  console.log(`   • ${f.name} [${f.source}]: ${f.cnt} games (${f.ratings} total ratings)`);
}

console.log('');
db.close();
