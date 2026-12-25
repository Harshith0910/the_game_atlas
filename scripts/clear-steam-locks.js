'use strict';

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dbPath = process.env.GAME_ATLAS_DB
  ? path.resolve(process.env.GAME_ATLAS_DB)
  : path.join(__dirname, '..', 'data', 'games.db');

const db = new DatabaseSync(dbPath);
const result = db.prepare(`
  UPDATE cached_score_meta
  SET steam_checked_at = NULL
  WHERE game_id IN (SELECT id FROM games WHERE steam_app_id IS NOT NULL)
    AND game_id IN (SELECT game_id FROM cached_scores WHERE steam_percent IS NULL)
`).run();
db.close();

console.log(`Cleared ${result.changes} stale Steam retry lock(s) in ${dbPath}.`);
