'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT_DIR } = require('./env');

function loadSqliteModule() {
  try {
    return require('node:sqlite');
  } catch (err) {
    const v = process.versions.node;
    console.error(
      `\n[Game Atlas] Built-in "node:sqlite" is unavailable on Node.js v${v}.\n` +
      `Please upgrade to Node.js v22.13+ or Node.js v24 LTS from https://nodejs.org/\n` +
      `(Zero npm install is needed once Node v22.13+ is installed.)\n`
    );
    throw err;
  }
}

const DEFAULT_DB_PATH = path.join(ROOT_DIR, 'data', 'games.db');

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  igdb_id INTEGER NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  search_title TEXT NOT NULL,
  summary TEXT,
  storyline TEXT,
  release_date TEXT,
  release_year INTEGER,
  first_release_unix INTEGER,
  cover_url TEXT,
  backdrop_url TEXT,
  steam_app_id INTEGER,
  developer TEXT,
  publisher TEXT,
  game_type INTEGER,
  has_single_player INTEGER NOT NULL DEFAULT 1,
  has_multiplayer INTEGER NOT NULL DEFAULT 0,
  igdb_rating REAL,
  igdb_rating_count INTEGER NOT NULL DEFAULT 0,
  igdb_total_rating REAL,
  igdb_total_rating_count INTEGER NOT NULL DEFAULT 0,
  igdb_follows INTEGER NOT NULL DEFAULT 0,
  playtime_main_hrs REAL,
  playtime_normal_hrs REAL,
  playtime_100_hrs REAL,
  is_story_focused INTEGER NOT NULL DEFAULT 0,
  story_score INTEGER NOT NULL DEFAULT 0,
  is_galaxy_featured INTEGER NOT NULL DEFAULT 0,
  igdb_updated_at INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_games_release_year ON games(release_year);
CREATE INDEX IF NOT EXISTS idx_games_search_title ON games(search_title);
CREATE INDEX IF NOT EXISTS idx_games_total_rating_count ON games(igdb_total_rating_count DESC);
CREATE INDEX IF NOT EXISTS idx_games_story_popular ON games(is_story_focused, igdb_total_rating_count DESC);
CREATE INDEX IF NOT EXISTS idx_games_galaxy ON games(is_galaxy_featured);
CREATE INDEX IF NOT EXISTS idx_games_steam_app_id ON games(steam_app_id);

CREATE TABLE IF NOT EXISTS genres (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  igdb_id INTEGER UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_genres (
  game_id INTEGER NOT NULL,
  genre_id INTEGER NOT NULL,
  PRIMARY KEY (game_id, genre_id),
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  FOREIGN KEY (genre_id) REFERENCES genres(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_game_genres_genre ON game_genres(genre_id);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'theme'
);

CREATE TABLE IF NOT EXISTS game_tags (
  game_id INTEGER NOT NULL,
  tag_id INTEGER NOT NULL,
  PRIMARY KEY (game_id, tag_id),
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_game_tags_tag ON game_tags(tag_id);

CREATE TABLE IF NOT EXISTS franchises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  igdb_id INTEGER NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE(source, igdb_id)
);
CREATE INDEX IF NOT EXISTS idx_franchises_slug ON franchises(slug);

CREATE TABLE IF NOT EXISTS game_franchises (
  game_id INTEGER NOT NULL,
  franchise_id INTEGER NOT NULL,
  PRIMARY KEY (game_id, franchise_id),
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  FOREIGN KEY (franchise_id) REFERENCES franchises(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_game_franchises_franchise ON game_franchises(franchise_id);

CREATE TABLE IF NOT EXISTS screenshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  image_url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE(game_id, image_url),
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS store_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  platform_name TEXT NOT NULL,
  url TEXT NOT NULL,
  UNIQUE(game_id, platform_name, url),
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cached_scores (
  game_id INTEGER PRIMARY KEY,
  steam_percent INTEGER,
  steam_count INTEGER,
  steam_verdict TEXT,
  steam_short_desc TEXT,
  metacritic_score INTEGER,
  metacritic_url TEXT,
  opencritic_id INTEGER,
  opencritic_score INTEGER,
  opencritic_tier TEXT,
  review_summary TEXT,
  scores_updated_at TEXT,
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);
`;

function normalizeSearchTitle(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019'`":;!?.(),/\\\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function openDb(dbPath = DEFAULT_DB_PATH) {
  const { DatabaseSync } = loadSqliteModule();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }
  db.exec(SCHEMA_SQL);
  return db;
}

function getMeta(db, key) {
  const row = db.prepare('SELECT value FROM sync_meta WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setMeta(db, key, value) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO sync_meta (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, String(value), now);
}

function createUpserter(db) {
  const upsertGameStmt = db.prepare(`
    INSERT INTO games (
      igdb_id, slug, title, search_title, summary, storyline,
      release_date, release_year, first_release_unix,
      cover_url, backdrop_url, steam_app_id,
      developer, publisher, game_type,
      has_single_player, has_multiplayer,
      igdb_rating, igdb_rating_count, igdb_total_rating, igdb_total_rating_count, igdb_follows,
      playtime_main_hrs, playtime_normal_hrs, playtime_100_hrs,
      is_story_focused, story_score, igdb_updated_at,
      created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?
    )
    ON CONFLICT(igdb_id) DO UPDATE SET
      slug = excluded.slug,
      title = excluded.title,
      search_title = excluded.search_title,
      summary = COALESCE(excluded.summary, games.summary),
      storyline = COALESCE(excluded.storyline, games.storyline),
      release_date = excluded.release_date,
      release_year = excluded.release_year,
      first_release_unix = excluded.first_release_unix,
      cover_url = COALESCE(excluded.cover_url, games.cover_url),
      backdrop_url = COALESCE(excluded.backdrop_url, games.backdrop_url),
      steam_app_id = COALESCE(excluded.steam_app_id, games.steam_app_id),
      developer = COALESCE(excluded.developer, games.developer),
      publisher = COALESCE(excluded.publisher, games.publisher),
      game_type = excluded.game_type,
      has_single_player = excluded.has_single_player,
      has_multiplayer = excluded.has_multiplayer,
      igdb_rating = excluded.igdb_rating,
      igdb_rating_count = excluded.igdb_rating_count,
      igdb_total_rating = excluded.igdb_total_rating,
      igdb_total_rating_count = excluded.igdb_total_rating_count,
      igdb_follows = excluded.igdb_follows,
      playtime_main_hrs = COALESCE(excluded.playtime_main_hrs, games.playtime_main_hrs),
      playtime_normal_hrs = COALESCE(excluded.playtime_normal_hrs, games.playtime_normal_hrs),
      playtime_100_hrs = COALESCE(excluded.playtime_100_hrs, games.playtime_100_hrs),
      is_story_focused = excluded.is_story_focused,
      story_score = excluded.story_score,
      igdb_updated_at = excluded.igdb_updated_at,
      updated_at = excluded.updated_at
  `);

  const findByIgdbId = db.prepare('SELECT id FROM games WHERE igdb_id = ?');
  const findBySlug = db.prepare('SELECT id, igdb_id FROM games WHERE slug = ?');

  const upsertGenre = db.prepare(`
    INSERT INTO genres (igdb_id, slug, name) VALUES (?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET name = excluded.name, igdb_id = COALESCE(excluded.igdb_id, genres.igdb_id)
  `);
  const getGenreId = db.prepare('SELECT id FROM genres WHERE slug = ?');
  const clearGameGenres = db.prepare('DELETE FROM game_genres WHERE game_id = ?');
  const insertGameGenre = db.prepare('INSERT OR IGNORE INTO game_genres (game_id, genre_id) VALUES (?, ?)');

  const upsertTag = db.prepare(`
    INSERT INTO tags (slug, name, source) VALUES (?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET name = excluded.name
  `);
  const getTagId = db.prepare('SELECT id FROM tags WHERE slug = ?');
  const clearGameTags = db.prepare('DELETE FROM game_tags WHERE game_id = ?');
  const insertGameTag = db.prepare('INSERT OR IGNORE INTO game_tags (game_id, tag_id) VALUES (?, ?)');

  const upsertFranchise = db.prepare(`
    INSERT INTO franchises (source, igdb_id, slug, name) VALUES (?, ?, ?, ?)
    ON CONFLICT(source, igdb_id) DO UPDATE SET slug = excluded.slug, name = excluded.name
  `);
  const getFranchiseId = db.prepare('SELECT id FROM franchises WHERE source = ? AND igdb_id = ?');
  const clearGameFranchises = db.prepare('DELETE FROM game_franchises WHERE game_id = ?');
  const insertGameFranchise = db.prepare('INSERT OR IGNORE INTO game_franchises (game_id, franchise_id) VALUES (?, ?)');

  const clearScreenshots = db.prepare('DELETE FROM screenshots WHERE game_id = ?');
  const insertScreenshot = db.prepare('INSERT OR IGNORE INTO screenshots (game_id, image_url, sort_order) VALUES (?, ?, ?)');

  const clearLinks = db.prepare('DELETE FROM store_links WHERE game_id = ?');
  const insertLink = db.prepare('INSERT OR IGNORE INTO store_links (game_id, platform_name, url) VALUES (?, ?, ?)');

  function resolveUniqueSlug(rawSlug, igdbId) {
    const baseSlug = slugify(rawSlug) || `igdb-${igdbId}`;
    const existing = findBySlug.get(baseSlug);
    if (!existing || existing.igdb_id === igdbId) return baseSlug;
    return `${baseSlug}-${igdbId}`;
  }

  return function upsertGameRecord(rec) {
    const now = new Date().toISOString();
    const safeSlug = resolveUniqueSlug(rec.slug || rec.title, rec.igdb_id);

    upsertGameStmt.run(
      rec.igdb_id,
      safeSlug,
      rec.title,
      normalizeSearchTitle(rec.title),
      rec.summary ?? null,
      rec.storyline ?? null,
      rec.release_date ?? null,
      rec.release_year ?? null,
      rec.first_release_unix ?? null,
      rec.cover_url ?? null,
      rec.backdrop_url ?? null,
      rec.steam_app_id ?? null,
      rec.developer ?? null,
      rec.publisher ?? null,
      rec.game_type ?? null,
      rec.has_single_player ? 1 : 0,
      rec.has_multiplayer ? 1 : 0,
      rec.igdb_rating ?? null,
      rec.igdb_rating_count ?? 0,
      rec.igdb_total_rating ?? null,
      rec.igdb_total_rating_count ?? 0,
      rec.igdb_follows ?? 0,
      rec.playtime_main_hrs ?? null,
      rec.playtime_normal_hrs ?? null,
      rec.playtime_100_hrs ?? null,
      rec.is_story_focused ? 1 : 0,
      rec.story_score ?? 0,
      rec.igdb_updated_at ?? null,
      now,
      now
    );

    const gameId = findByIgdbId.get(rec.igdb_id).id;

    // Genres
    clearGameGenres.run(gameId);
    for (const g of rec.genres || []) {
      const slug = slugify(g.slug || g.name);
      if (!slug) continue;
      upsertGenre.run(g.igdb_id ?? null, slug, g.name);
      const row = getGenreId.get(slug);
      if (row) insertGameGenre.run(gameId, row.id);
    }

    // Tags (themes + curated narrative keywords)
    clearGameTags.run(gameId);
    const seenTags = new Set();
    for (const t of rec.tags || []) {
      const slug = slugify(t.slug || t.name);
      if (!slug || seenTags.has(slug)) continue;
      seenTags.add(slug);
      upsertTag.run(slug, t.name, t.source || 'theme');
      const row = getTagId.get(slug);
      if (row) insertGameTag.run(gameId, row.id);
    }

    // Franchises & Collections
    clearGameFranchises.run(gameId);
    for (const f of rec.franchises || []) {
      if (!f.igdb_id || !f.name) continue;
      const slug = slugify(f.slug || f.name) || `${f.source}-${f.igdb_id}`;
      upsertFranchise.run(f.source || 'franchise', f.igdb_id, slug, f.name);
      const row = getFranchiseId.get(f.source || 'franchise', f.igdb_id);
      if (row) insertGameFranchise.run(gameId, row.id);
    }

    // Screenshots
    if (Array.isArray(rec.screenshots)) {
      clearScreenshots.run(gameId);
      rec.screenshots.slice(0, 12).forEach((url, idx) => {
        if (url) insertScreenshot.run(gameId, url, idx);
      });
    }

    // Store / reference links
    if (Array.isArray(rec.store_links)) {
      clearLinks.run(gameId);
      for (const link of rec.store_links) {
        if (link && link.platform_name && link.url) {
          insertLink.run(gameId, link.platform_name, link.url);
        }
      }
    }

    return { gameId, slug: safeSlug };
  };
}

function refreshGalaxyFeatured(db, limit = 300, forcedSlugs = []) {
  db.exec('UPDATE games SET is_galaxy_featured = 0;');

  const topRows = db.prepare(`
    SELECT id FROM games
    WHERE is_story_focused = 1
      AND release_year >= 2000
      AND cover_url IS NOT NULL
    ORDER BY igdb_total_rating_count DESC, COALESCE(igdb_total_rating, igdb_rating, 0) DESC
    LIMIT ?
  `).all(limit);

  const markStmt = db.prepare('UPDATE games SET is_galaxy_featured = 1 WHERE id = ?');
  const markBySlug = db.prepare('UPDATE games SET is_galaxy_featured = 1 WHERE slug = ?');

  db.exec('BEGIN;');
  try {
    for (const r of topRows) markStmt.run(r.id);
    for (const s of forcedSlugs) {
      if (s) markBySlug.run(String(s).trim());
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return db.prepare('SELECT COUNT(*) AS c FROM games WHERE is_galaxy_featured = 1').get().c;
}

module.exports = {
  DEFAULT_DB_PATH,
  openDb,
  getMeta,
  setMeta,
  createUpserter,
  refreshGalaxyFeatured,
  normalizeSearchTitle,
  slugify,
};
