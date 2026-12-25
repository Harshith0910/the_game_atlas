'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const minArg = args.find((a) => a.startsWith('--min-ratings='));
const minRatings = minArg ? Math.max(0, Number(minArg.split('=')[1]) || 25) : 25;

const dbPath = path.resolve(__dirname, '..', 'data', 'games.db');
const bakPath = dbPath + '.bak';

// Never delete on cached_scores IS NULL alone (scores load lazily on click).
const WHERE = `
  WHERE is_galaxy_featured = 0
    AND COALESCE(igdb_total_rating_count, 0) < ?
    AND id NOT IN (
      SELECT game_id FROM cached_scores
      WHERE steam_percent IS NOT NULL
         OR metacritic_score IS NOT NULL
         OR opencritic_score IS NOT NULL
    )
`;

const db = new DatabaseSync(dbPath);
const total = db.prepare(`SELECT COUNT(*) AS c FROM games ${WHERE}`).get(minRatings).c;
const sample = db.prepare(`
  SELECT title, release_year, igdb_total_rating_count AS ratings
  FROM games ${WHERE}
  ORDER BY igdb_total_rating_count ASC, title ASC
  LIMIT 15
`).all(minRatings);

console.log(`Threshold: < ${minRatings} IGDB ratings & no Steam/Metacritic/OpenCritic scores`);
console.log(`Matches  : ${total} game(s)`);
console.table(sample);

if (!apply) {
  console.log('\nDry run only. Re-run with --apply to back up games.db and delete these rows.');
  db.close();
  process.exit(0);
}

fs.copyFileSync(dbPath, bakPath);
console.log(`Backup saved to ${bakPath}`);

db.exec('PRAGMA foreign_keys = ON; BEGIN;');
const r = db.prepare(`DELETE FROM games ${WHERE}`).run(minRatings);
db.exec('COMMIT;');
db.exec('VACUUM;');
db.close();
console.log(`Deleted ${r.changes} unreviewed game(s) and compacted database.`);