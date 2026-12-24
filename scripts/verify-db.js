'use strict';

const assert = require('assert');
const { openDb, createUpserter, refreshGalaxyFeatured, setMeta, getMeta } = require('../src/db');
const { evaluateStoryFocus } = require('../src/classifier');

console.log('=== Game Atlas — Phase 1 Offline Verification ===\n');

// 1. Test classifier on real edge cases
const cases = [
  {
    label: 'GTA V (SP + MP campaign)',
    expected: true,
    game: { name: 'Grand Theft Auto V', game_modes: [1, 2], genres: [{ slug: 'shooter' }, { slug: 'adventure' }], themes: [{ slug: 'open-world' }, { slug: 'action' }], storyline: 'Three criminals pull off heists across Los Santos.' },
  },
  {
    label: 'Yakuza: Like a Dragon',
    expected: true,
    game: { name: 'Yakuza: Like a Dragon', game_modes: [1], genres: [{ slug: 'role-playing-rpg' }], themes: [{ slug: 'drama' }], storyline: 'Ichiban Kasuga rises from the bottom in Yokohama.' },
  },
  {
    label: 'Life is Strange',
    expected: true,
    game: { name: 'Life is Strange', game_modes: [1], genres: [{ slug: 'adventure' }], themes: [{ slug: 'drama' }, { slug: 'mystery' }], storyline: 'Max Caulfield discovers she can rewind time.' },
  },
  {
    label: 'Valorant (multiplayer-only)',
    expected: false,
    game: { name: 'Valorant', game_modes: [2], genres: [{ slug: 'shooter' }], themes: [{ slug: 'action' }] },
  },
  {
    label: 'Generic Truck Simulator',
    expected: false,
    game: { name: 'Generic Cargo Truck Simulator', game_modes: [1], genres: [{ slug: 'simulator' }], themes: [], total_rating_count: 15 },
  },
  {
    label: 'Hentai Match-3 Asset Flip',
    expected: false,
    game: { name: 'Puzzle Girl Match 3', game_modes: [1], genres: [{ slug: 'puzzle' }], keywords: [{ name: 'match-3' }, { name: 'hentai' }], total_rating_count: 2 },
  },
];

for (const c of cases) {
  const res = evaluateStoryFocus(c.game);
  assert.strictEqual(res.isStoryFocused, c.expected, `Classifier failed for ${c.label}: got ${res.isStoryFocused} (score ${res.storyScore})`);
  console.log(`  [PASS] Classifier: ${c.label} -> ${res.isStoryFocused ? 'STORY' : 'EXCLUDED'} (score ${res.storyScore})`);
}

// 2. Test in-memory SQLite schema, idempotent upserts, relations, and Galaxy selection
const db = openDb(':memory:');
const upsert = createUpserter(db);

const sample = {
  igdb_id: 999001,
  slug: 'test-chronicles',
  title: 'Test Chronicles',
  summary: 'A smoke-test narrative RPG.',
  storyline: 'Testing database upsert idempotency.',
  release_date: '2024-05-10',
  release_year: 2024,
  first_release_unix: 1715299200,
  cover_url: 'https://images.igdb.com/igdb/image/upload/t_cover_big/test.jpg',
  backdrop_url: 'https://images.igdb.com/igdb/image/upload/t_1080p/test.jpg',
  steam_app_id: 123456,
  developer: 'Test Studio',
  publisher: 'Test Pub',
  game_type: 0,
  has_single_player: true,
  has_multiplayer: false,
  igdb_rating: 88.5,
  igdb_rating_count: 120,
  igdb_total_rating: 89.0,
  igdb_total_rating_count: 145,
  igdb_follows: 500,
  playtime_main_hrs: 24.5,
  playtime_normal_hrs: 40.0,
  playtime_100_hrs: 78.2,
  is_story_focused: true,
  story_score: 9,
  igdb_updated_at: 1715299200,
  genres: [{ igdb_id: 12, slug: 'role-playing-rpg', name: 'Role-playing (RPG)' }],
  tags: [{ slug: 'sci-fi', name: 'Science fiction', source: 'theme' }],
  franchises: [{ source: 'franchise', igdb_id: 42, slug: 'test-saga', name: 'Test Saga' }],
  screenshots: ['https://images.igdb.com/igdb/image/upload/t_screenshot_big/s1.jpg'],
  store_links: [{ platform_name: 'Steam', url: 'https://store.steampowered.com/app/123456' }],
};

// Upsert twice to confirm zero duplicates
upsert(sample);
upsert({ ...sample, igdb_total_rating_count: 160 });

assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM games').get().c, 1);
assert.strictEqual(db.prepare('SELECT igdb_total_rating_count AS n FROM games WHERE igdb_id = 999001').get().n, 160);
assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM game_franchises').get().c, 1);
assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM game_genres').get().c, 1);
assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM game_tags').get().c, 1);
assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM store_links').get().c, 1);

const galaxyCount = refreshGalaxyFeatured(db, 10);
assert.strictEqual(galaxyCount, 1);

setMeta(db, 'last_sync_unix', 1735000000);
assert.strictEqual(getMeta(db, 'last_sync_unix'), '1735000000');

db.close();
console.log('  [PASS] SQLite schema + idempotent upsert + relations + Galaxy cap + sync_meta\n');
console.log('All Phase 1 offline checks passed! You are ready to add keys and run sync.\n');
