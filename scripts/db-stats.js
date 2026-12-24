'use strict';

const { openDb, getMeta, DEFAULT_DB_PATH } = require('../src/db');

const db = openDb(DEFAULT_DB_PATH);

const total = db.prepare('SELECT COUNT(*) AS c FROM games').get().c;
const story = db.prepare('SELECT COUNT(*) AS c FROM games WHERE is_story_focused = 1').get().c;
const galaxy = db.prepare('SELECT COUNT(*) AS c FROM games WHERE is_galaxy_featured = 1').get().c;
const withSteam = db.prepare('SELECT COUNT(*) AS c FROM games WHERE steam_app_id IS NOT NULL').get().c;
const withMain = db.prepare('SELECT COUNT(*) AS c FROM games WHERE playtime_main_hrs IS NOT NULL').get().c;
const with100 = db.prepare('SELECT COUNT(*) AS c FROM games WHERE playtime_100_hrs IS NOT NULL').get().c;
const franchises = db.prepare('SELECT COUNT(*) AS c FROM franchises').get().c;
const years = db.prepare('SELECT MIN(release_year) AS minY, MAX(release_year) AS maxY FROM games').get();

console.log('\n=== Game Atlas — Database Report ===');
console.log(`Last sync run    : ${getMeta(db, 'last_run_at') || 'never'}`);
console.log(`Total games      : ${total.toLocaleString()}`);
console.log(`Story-focused    : ${story.toLocaleString()}`);
console.log(`Galaxy featured  : ${galaxy.toLocaleString()}`);
console.log(`Year span        : ${years.minY || '–'} to ${years.maxY || '–'}`);
console.log(`With Steam ID    : ${withSteam.toLocaleString()}`);
console.log(`With Main hours  : ${withMain.toLocaleString()}`);
console.log(`With 100% hours  : ${with100.toLocaleString()}`);
console.log(`Franchises/Colls : ${franchises.toLocaleString()}\n`);

if (total > 0) {
  console.log('Top 12 Story-Focused Games by IGDB Popularity:');
  const top = db.prepare(`
    SELECT title, release_year, steam_app_id, playtime_main_hrs, playtime_100_hrs, igdb_total_rating_count
    FROM games WHERE is_story_focused = 1
    ORDER BY igdb_total_rating_count DESC LIMIT 12
  `).all();
  for (const g of top) {
    console.log(
      `  • ${g.title} (${g.release_year}) | ratings:${g.igdb_total_rating_count} | ` +
      `Steam:${g.steam_app_id || '–'} | Main:${g.playtime_main_hrs ?? '–'}h | 100%:${g.playtime_100_hrs ?? '–'}h`
    );
  }

  console.log('\nSpot-check Franchises (Yakuza / Like a Dragon, Life is Strange, GTA):');
  for (const term of ['yakuza', 'like a dragon', 'life is strange', 'grand theft auto']) {
    const hits = db.prepare(`
      SELECT title, release_year FROM games
      WHERE search_title LIKE ?
      ORDER BY release_year ASC LIMIT 6
    `).all(`%${term}%`);
    console.log(`  "${term}": ${hits.length ? hits.map((h) => `${h.title} (${h.release_year})`).join(', ') : '(not synced yet)'}`);
  }
}

console.log('');
db.close();
