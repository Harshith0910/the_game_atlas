'use strict';

const { normalizeSearchTitle } = require('./db');

// 6 balanced dark red/blue nebula hubs for the Galaxy view
const GALAXY_HUBS = [
  { key: 'open-world', label: 'Open World & Crime', x: -620, y: -290, color: '#ff4d63' },
  { key: 'rpg', label: 'RPG & Fantasy', x: 0, y: -470, color: '#4f8ef7' },
  { key: 'shooter', label: 'Shooter & Sci-Fi', x: 620, y: -290, color: '#f43f5e' },
  { key: 'action-adventure', label: 'Action-Adventure', x: -540, y: 320, color: '#60a5fa' },
  { key: 'horror', label: 'Horror & Thriller', x: 540, y: 320, color: '#e11d48' },
  { key: 'narrative', label: 'Narrative & Mystery', x: 0, y: 440, color: '#6ea8ff' },
];

function ensurePhase2Tables(db) {
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS cached_score_meta (
      game_id INTEGER PRIMARY KEY,
      steam_checked_at TEXT,
      opencritic_checked_at TEXT,
      gemini_checked_at TEXT,
      reviews_json TEXT,
      pc_requirements_min TEXT,
      FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
    );
  `);
}

// Guard against noisy IGDB game_time_to_beats user submissions (e.g., Vice City 454.5h main vs 160.6h 100%).
function resolvePlaytime(row) {
  const main = typeof row.playtime_main_hrs === 'number' && row.playtime_main_hrs > 0 ? row.playtime_main_hrs : null;
  const normal = typeof row.playtime_normal_hrs === 'number' && row.playtime_normal_hrs > 0 ? row.playtime_normal_hrs : null;
  const comp = typeof row.playtime_100_hrs === 'number' && row.playtime_100_hrs > 0 ? row.playtime_100_hrs : null;

  let displayMain = main;
  let display100 = comp;
  let note = null;

  // Inverted submission (main > 100% by more than 15%)
// Inverted submission (main > 100% by more than 15%)
  if (main && comp && main > comp * 1.15) {
    if (normal && normal <= comp && normal <= 250) {
      displayMain = normal;
      note = 'IGDB rushed time appeared inverted; showing normal playthrough time.';
    } else {
      displayMain = null;
      note = 'IGDB rushed time appeared inverted and was hidden — check HowLongToBeat.';
    }
  } else if (main && main > 250) {
    displayMain = normal && normal < 200 ? normal : null;
    note = 'IGDB rushed time looked like an outlier — check HowLongToBeat.';
  } else if (row.has_multiplayer && main && main >= 80 && normal && main > normal * 1.3) {
    note = 'Playtime may include multiplayer hours.';
  }

  if (comp && comp > 900) {
    display100 = null;
    note = note || 'IGDB 100% completion time looked like an outlier — check HowLongToBeat.';
  }

  return {
    main_hrs: displayMain,
    completion_hrs: display100,
    raw_main_hrs: main,
    raw_normal_hrs: normal,
    raw_100_hrs: comp,
    playtime_note: note,
  };
}

function classifyHub(title, genreSlugs, tagSlugs) {
  const t = String(title || '').toLowerCase();
  const gs = new Set(genreSlugs || []);
  const ts = new Set(tagSlugs || []);

  if (ts.has('horror') || ts.has('survival') && t.match(/resident|dead|silent|alien|evil|outlast|amnesia|alan wake/)) {
    return 'horror';
  }
  if (ts.has('open-world') && t.match(/grand theft|gta|red dead|mafia|yakuza|like a dragon|watch dogs|sleeping dogs|saints row|just cause|assassin|far cry|cyberpunk|batman/)) {
    return 'open-world';
  }
  if (gs.has('visual-novel') || gs.has('point-and-click') || t.match(/life is strange|detroit|heavy rain|beyond|firewatch|walking dead|wolf among us|edith finch|disco elysium|ace attorney|portal/)) {
    return 'narrative';
  }
  if (gs.has('shooter')) return 'shooter';
  if (gs.has('role-playing-rpg') || gs.has('rpg')) return 'rpg';
  if (ts.has('open-world')) return 'open-world';
  if (ts.has('horror')) return 'horror';
  if (ts.has('mystery') || ts.has('drama')) return 'narrative';
  return 'action-adventure';
}

function formatRatingsObject(row) {
  return {
    steam: {
      percent: row.steam_percent ?? null,
      count: row.steam_count ?? null,
      verdict: row.steam_verdict ?? null,
      url: row.steam_app_id ? `https://store.steampowered.com/app/${row.steam_app_id}` : null,
    },
    opencritic: {
      score: row.opencritic_score ?? null,
      tier: row.opencritic_tier ?? null,
      id: row.opencritic_id ?? null,
      url: row.opencritic_id
        ? `https://opencritic.com/game/${row.opencritic_id}/-`
        : `https://opencritic.com/browse/all?q=${encodeURIComponent(row.title)}`,
    },
    metacritic: {
      score: row.metacritic_score ?? null,
      url: row.metacritic_url || `https://www.metacritic.com/search/${encodeURIComponent(row.title)}/`,
    },
    igdb: {
      rating: row.igdb_total_rating ?? row.igdb_rating ?? null,
      count: row.igdb_total_rating_count ?? row.igdb_rating_count ?? 0,
    },
    ign_search_url: `https://www.ign.com/search?q=${encodeURIComponent(row.title)}`,
    hltb_search_url: `https://howlongtobeat.com/?q=${encodeURIComponent(row.title)}`,
    scores_updated_at: row.scores_updated_at ?? null,
  };
}

function fetchGenresForGameIds(db, ids) {
  const map = new Map();
  if (!ids.length) return map;
  const ph = ids.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT gg.game_id, g.slug, g.name
    FROM game_genres gg
    JOIN genres g ON g.id = gg.genre_id
    WHERE gg.game_id IN (${ph})
    ORDER BY g.name ASC
  `).all(...ids);
  for (const r of rows) {
    if (!map.has(r.game_id)) map.set(r.game_id, []);
    map.get(r.game_id).push({ slug: r.slug, name: r.name });
  }
  return map;
}

function fetchTagsForGameIds(db, ids) {
  const map = new Map();
  if (!ids.length) return map;
  const ph = ids.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT gt.game_id, t.slug, t.name, t.source
    FROM game_tags gt
    JOIN tags t ON t.id = gt.tag_id
    WHERE gt.game_id IN (${ph})
    ORDER BY t.source DESC, t.name ASC
  `).all(...ids);
  for (const r of rows) {
    if (!map.has(r.game_id)) map.set(r.game_id, []);
    map.get(r.game_id).push({ slug: r.slug, name: r.name, source: r.source });
  }
  return map;
}

function getHealth(db) {
  const stats = db.prepare(`
    SELECT
      COUNT(*) AS total_games,
      SUM(CASE WHEN is_story_focused = 1 THEN 1 ELSE 0 END) AS story_games,
      SUM(CASE WHEN is_galaxy_featured = 1 THEN 1 ELSE 0 END) AS galaxy_games,
      SUM(CASE WHEN steam_app_id IS NOT NULL THEN 1 ELSE 0 END) AS with_steam_id,
      MIN(release_year) AS year_min,
      MAX(release_year) AS year_max
    FROM games
  `).get();
  const cachedCount = db.prepare('SELECT COUNT(*) AS c FROM cached_scores').get().c;
  const franchiseCount = db.prepare('SELECT COUNT(*) AS c FROM franchises').get().c;
  const lastRun = db.prepare("SELECT value FROM sync_meta WHERE key = 'last_run_at'").get()?.value || null;

  return {
    ok: true,
    node_version: process.versions.node,
    database: {
      total_games: stats.total_games || 0,
      story_games: stats.story_games || 0,
      galaxy_games: stats.galaxy_games || 0,
      with_steam_id: stats.with_steam_id || 0,
      franchises: franchiseCount,
      cached_scores: cachedCount,
      year_min: stats.year_min,
      year_max: stats.year_max,
      last_sync_at: lastRun,
    },
    integrations: {
      igdb_configured: Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET),
      steam_metacritic: true,
      opencritic_configured: Boolean(process.env.OPENCRITIC_API_KEY),
      gemini_configured: Boolean(process.env.GEMINI_KEY),
      gemini_model: process.env.GEMINI_KEY ? (process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite') : null,
    },
  };
}

function getGalaxyPayload(db) {
  const rows = db.prepare(`
    SELECT
      g.id, g.slug, g.title, g.release_year, g.first_release_unix,
      g.cover_url, g.steam_app_id, g.has_multiplayer,
      g.igdb_total_rating, g.igdb_rating, g.igdb_total_rating_count, g.igdb_rating_count,
      g.playtime_main_hrs, g.playtime_normal_hrs, g.playtime_100_hrs,
      cs.steam_percent, cs.opencritic_score, cs.metacritic_score
    FROM games g
    LEFT JOIN cached_scores cs ON cs.game_id = g.id
    WHERE g.is_galaxy_featured = 1
    ORDER BY g.igdb_total_rating_count DESC
  `).all();

  const ids = rows.map((r) => r.id);
  const genreMap = fetchGenresForGameIds(db, ids);
  const tagMap = fetchTagsForGameIds(db, ids);

  // Build franchise membership & chronological edges (prefer 'franchise' over 'collection' to prevent double lines)
  const frMap = new Map();
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const fRows = db.prepare(`
      SELECT gf.game_id, f.id AS franchise_id, f.source, f.slug, f.name
      FROM game_franchises gf
      JOIN franchises f ON f.id = gf.franchise_id
      WHERE gf.game_id IN (${ph})
      ORDER BY CASE WHEN f.source = 'franchise' THEN 0 ELSE 1 END, f.name ASC
    `).all(...ids);

    for (const r of fRows) {
      if (!frMap.has(r.game_id)) frMap.set(r.game_id, []);
      frMap.get(r.game_id).push({
        id: r.franchise_id,
        source: r.source,
        slug: r.slug,
        name: r.name,
      });
    }
  }

  const byId = new Map(rows.map((r) => [r.id, r]));
  const membersByFranchise = new Map();
  for (const [gameId, flist] of frMap.entries()) {
    for (const f of flist) {
      if (!membersByFranchise.has(f.id)) membersByFranchise.set(f.id, { meta: f, members: [] });
      membersByFranchise.get(f.id).members.push(gameId);
    }
  }

  const edgeSet = new Set();
  const edges = [];
  const sortedFranchises = [...membersByFranchise.values()].sort(
    (a, b) => (a.meta.source === 'franchise' ? 0 : 1) - (b.meta.source === 'franchise' ? 0 : 1)
  );

  for (const { meta, members } of sortedFranchises) {
    if (members.length < 2) continue;
    const ordered = [...new Set(members)].sort((a, b) => {
      const ga = byId.get(a);
      const gb = byId.get(b);
      return (ga.first_release_unix || 0) - (gb.first_release_unix || 0);
    });
    for (let i = 0; i < ordered.length - 1; i++) {
      const u = ordered[i];
      const v = ordered[i + 1];
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({
        from: byId.get(u).slug,
        to: byId.get(v).slug,
        franchise_slug: meta.slug,
        franchise_name: meta.name,
      });
    }
  }

  const nodes = rows.map((r) => {
    const genres = genreMap.get(r.id) || [];
    const tags = tagMap.get(r.id) || [];
    const hub = classifyHub(r.title, genres.map((g) => g.slug), tags.map((t) => t.slug));
    const pt = resolvePlaytime(r);
    const frs = frMap.get(r.id) || [];

    return {
      slug: r.slug,
      title: r.title,
      year: r.release_year,
      cover_url: r.cover_url,
      steam_app_id: r.steam_app_id,
      hub,
      genres: genres.map((g) => g.name).slice(0, 3),
      franchise: frs[0] ? { slug: frs[0].slug, name: frs[0].name } : null,
      rating: r.igdb_total_rating ?? r.igdb_rating ?? null,
      rating_count: r.igdb_total_rating_count ?? r.igdb_rating_count ?? 0,
      steam_percent: r.steam_percent ?? null,
      opencritic_score: r.opencritic_score ?? null,
      metacritic_score: r.metacritic_score ?? null,
      main_hrs: pt.main_hrs,
      completion_hrs: pt.completion_hrs,
    };
  });

  return { hubs: GALAXY_HUBS, count: nodes.length, nodes, edges };
}

function getFilterOptions(db) {
  const years = db.prepare(`
    SELECT MIN(release_year) AS min_year, MAX(release_year) AS max_year
    FROM games WHERE release_year IS NOT NULL
  `).get();

  const genres = db.prepare(`
    SELECT gr.slug, gr.name, COUNT(*) AS count
    FROM game_genres gg
    JOIN genres gr ON gr.id = gg.genre_id
    JOIN games g ON g.id = gg.game_id
    WHERE g.is_story_focused = 1
    GROUP BY gr.id
    ORDER BY count DESC, gr.name ASC
  `).all();

  const tags = db.prepare(`
    SELECT t.slug, t.name, t.source, COUNT(*) AS count
    FROM game_tags gt
    JOIN tags t ON t.id = gt.tag_id
    JOIN games g ON g.id = gt.game_id
    WHERE g.is_story_focused = 1
    GROUP BY t.id
    HAVING count >= 15
    ORDER BY count DESC, t.name ASC
    LIMIT 45
  `).all();

  return {
    year_min: years.min_year || 2000,
    year_max: years.max_year || new Date().getFullYear(),
    genres,
    tags,
  };
}

function listCsvParam(val) {
  if (!val) return [];
  return String(val)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 12);
}

function listGames(db, params) {
  const currentYear = new Date().getFullYear();
  const showAll = params.get('show_all') === '1' || params.get('show_all') === 'true';
  const storyOnly = !showAll && params.get('story_only') !== '0';
  const qRaw = String(params.get('q') || '').trim();
  const qNorm = normalizeSearchTitle(qRaw);

  const yearMin = Math.max(1970, Number(params.get('year_min')) || 2000);
  const yearMax = Math.min(currentYear + 2, Number(params.get('year_max')) || currentYear);

const minReviewsParam = params.get('min_reviews');
  const sortKey = String(params.get('sort') || 'popular').toLowerCase(); 
  const effectiveMinReviews = minReviewsParam !== null && minReviewsParam !== ''
    ? Math.max(0, Number(minReviewsParam) || 0)
    : (showAll ? 0 : (sortKey === 'rating' || sortKey === 'highest_rated' ? 50 : 10));

  const maxHours = params.get('max_hours') ? Number(params.get('max_hours')) : null;
  const hasSteam = params.get('has_steam') === '1';
  const genres = listCsvParam(params.get('genres'));
  const tags = listCsvParam(params.get('tags'));
  const franchiseSlug = String(params.get('franchise') || '').trim().toLowerCase();

  const limit = Math.min(100, Math.max(1, Number(params.get('limit')) || 24));
  const page = Math.max(1, Number(params.get('page')) || 1);
  const offset = (page - 1) * limit;

  const where = ['g.release_year BETWEEN ? AND ?'];
  const args = [yearMin, yearMax];

  if (storyOnly) {
    where.push('g.is_story_focused = 1');
  }
  if (effectiveMinReviews > 0) {
    where.push('COALESCE(g.igdb_total_rating_count, 0) >= ?');
    args.push(effectiveMinReviews);
  }
  if (!showAll && (sortKey === 'rating' || sortKey === 'highest_rated')) {
    where.push(`(
      g.igdb_total_rating IS NOT NULL
      OR g.igdb_rating IS NOT NULL
      OR cs.steam_percent IS NOT NULL
      OR cs.opencritic_score IS NOT NULL
      OR cs.metacritic_score IS NOT NULL
    )`);
  }
  if (minReviews > 0) {
    where.push('g.igdb_total_rating_count >= ?');
    args.push(minReviews);
  }
  if (hasSteam) {
    where.push('g.steam_app_id IS NOT NULL');
  }
  if (maxHours && Number.isFinite(maxHours) && maxHours > 0) {
    where.push('g.playtime_main_hrs IS NOT NULL AND g.playtime_main_hrs <= ?');
    args.push(maxHours);
  }
  if (qNorm) {
    where.push('(g.search_title LIKE ? OR LOWER(g.slug) LIKE ?)');
    args.push(`%${qNorm}%`, `%${qRaw.toLowerCase().replace(/\s+/g, '-')}%`);
  }
  if (genres.length) {
    const ph = genres.map(() => '?').join(',');
    where.push(`EXISTS (
      SELECT 1 FROM game_genres gg
      JOIN genres gr ON gr.id = gg.genre_id
      WHERE gg.game_id = g.id AND gr.slug IN (${ph})
    )`);
    args.push(...genres);
  }
  if (tags.length) {
    const ph = tags.map(() => '?').join(',');
    where.push(`EXISTS (
      SELECT 1 FROM game_tags gt
      JOIN tags t ON t.id = gt.tag_id
      WHERE gt.game_id = g.id AND t.slug IN (${ph})
    )`);
    args.push(...tags);
  }
  if (franchiseSlug) {
    where.push(`EXISTS (
      SELECT 1 FROM game_franchises gf
      JOIN franchises f ON f.id = gf.franchise_id
      WHERE gf.game_id = g.id AND f.slug = ?
    )`);
    args.push(franchiseSlug);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  let orderSql;
  const orderArgs = [];
  if (sortKey === 'rating' || sortKey === 'highest_rated') {
    // Require >= 25 ratings when sorting pure quality unless user explicitly dropped min_reviews
    orderSql = 'ORDER BY COALESCE(g.igdb_total_rating, g.igdb_rating, 0) DESC, g.igdb_total_rating_count DESC';
  } else if (sortKey === 'newest') {
    orderSql = 'ORDER BY COALESCE(g.first_release_unix, 0) DESC, g.igdb_total_rating_count DESC';
  } else if (sortKey === 'oldest') {
    orderSql = 'ORDER BY COALESCE(g.first_release_unix, 9999999999) ASC, g.igdb_total_rating_count DESC';
  } else if (sortKey === 'title' || sortKey === 'alphabetical') {
    orderSql = 'ORDER BY g.title COLLATE NOCASE ASC';
  } else if (sortKey === 'shortest') {
    orderSql = 'ORDER BY CASE WHEN g.playtime_main_hrs IS NULL THEN 1 ELSE 0 END, g.playtime_main_hrs ASC, g.igdb_total_rating_count DESC';
  } else if (sortKey === 'longest') {
    orderSql = 'ORDER BY CASE WHEN g.playtime_main_hrs IS NULL THEN 1 ELSE 0 END, g.playtime_main_hrs DESC, g.igdb_total_rating_count DESC';
  } else if (qNorm) {
    orderSql = 'ORDER BY CASE WHEN g.search_title = ? THEN 0 WHEN g.search_title LIKE ? THEN 1 ELSE 2 END, g.igdb_total_rating_count DESC';
    orderArgs.push(qNorm, `${qNorm}%`);
  } else if (sortKey === 'shortest') {
    orderSql = 'ORDER BY CASE WHEN g.playtime_main_hrs IS NULL OR g.playtime_main_hrs > 500 THEN 1 ELSE 0 END, g.playtime_main_hrs ASC, g.igdb_total_rating_count DESC';
  } else if (sortKey === 'longest') {
    orderSql = 'ORDER BY CASE WHEN g.playtime_main_hrs IS NULL OR g.playtime_main_hrs > 500 THEN 1 ELSE 0 END, g.playtime_main_hrs DESC, g.igdb_total_rating_count DESC';
  } else {
    orderSql = 'ORDER BY g.igdb_total_rating_count DESC, COALESCE(g.igdb_total_rating, g.igdb_rating, 0) DESC';
  }

  const total = db.prepare(`
    SELECT COUNT(*) AS c
    FROM games g
    LEFT JOIN cached_scores cs ON cs.game_id = g.id
    ${whereSql}
  `).get(...args).c;

  const rows = db.prepare(`
    SELECT
      g.id, g.slug, g.title, g.release_date, g.release_year,
      g.cover_url, g.steam_app_id, g.developer, g.has_multiplayer,
      g.igdb_rating, g.igdb_rating_count, g.igdb_total_rating, g.igdb_total_rating_count,
      g.playtime_main_hrs, g.playtime_normal_hrs, g.playtime_100_hrs,
      g.is_story_focused, g.is_galaxy_featured,
      cs.steam_percent, cs.steam_count, cs.steam_verdict,
      cs.opencritic_id, cs.opencritic_score, cs.opencritic_tier,
      cs.metacritic_score, cs.metacritic_url, cs.scores_updated_at
    FROM games g
    LEFT JOIN cached_scores cs ON cs.game_id = g.id
    ${whereSql}
    ${orderSql}
    LIMIT ? OFFSET ?
  `).all(...args, ...orderArgs, limit, offset);

  const genreMap = fetchGenresForGameIds(db, rows.map((r) => r.id));

  const items = rows.map((r) => {
    const pt = resolvePlaytime(r);
    return {
      slug: r.slug,
      title: r.title,
      release_date: r.release_date,
      release_year: r.release_year,
      cover_url: r.cover_url,
      steam_app_id: r.steam_app_id,
      developer: r.developer,
      has_multiplayer: Boolean(r.has_multiplayer),
      is_story_focused: Boolean(r.is_story_focused),
      is_galaxy_featured: Boolean(r.is_galaxy_featured),
      genres: genreMap.get(r.id) || [],
      main_hrs: pt.main_hrs,
      completion_hrs: pt.completion_hrs,
      playtime_note: pt.playtime_note,
      ratings: formatRatingsObject(r),
    };
  });

  return {
    total,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(total / limit)),
    filters_applied: {
      q: qRaw || null,
      year_min: yearMin,
      year_max: yearMax,
      min_reviews: effectiveMinReviews,
      story_only: storyOnly,
      show_all: showAll,
      genres,
      tags,
      franchise: franchiseSlug || null,
      max_hours: maxHours || null,
      has_steam: hasSteam,
      sort: sortKey,
    },
    items,
  };
}

function listFranchises(db, params) {
  const q = String(params.get('q') || '').trim().toLowerCase();
  const minGames = Math.max(1, Number(params.get('min_games')) || 2);
  const showAll = params.get('show_all') === '1';
  const sortKey = String(params.get('sort') || 'popular').toLowerCase();
  const limit = Math.min(60, Math.max(1, Number(params.get('limit')) || 24));
  const page = Math.max(1, Number(params.get('page')) || 1);
  const offset = (page - 1) * limit;

  const where = [];
  const args = [];
  if (!showAll) where.push('g.is_story_focused = 1');
  if (q) {
    where.push('(LOWER(f.name) LIKE ? OR LOWER(f.slug) LIKE ?)');
    args.push(`%${q}%`, `%${q.replace(/\s+/g, '-')}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const orderSql = sortKey === 'title'
    ? 'ORDER BY f.name COLLATE NOCASE ASC'
    : sortKey === 'count'
      ? 'ORDER BY game_count DESC, total_ratings DESC'
      : 'ORDER BY total_ratings DESC, game_count DESC';

  const countSql = `
    SELECT COUNT(*) AS c FROM (
      SELECT f.id
      FROM franchises f
      JOIN game_franchises gf ON gf.franchise_id = f.id
      JOIN games g ON g.id = gf.game_id
      ${whereSql}
      GROUP BY f.id
      HAVING COUNT(DISTINCT g.id) >= ?
    )
  `;
  const total = db.prepare(countSql).get(...args, minGames).c;

  const rows = db.prepare(`
    SELECT
      f.id, f.source, f.slug, f.name,
      COUNT(DISTINCT g.id) AS game_count,
      MIN(g.release_year) AS year_min,
      MAX(g.release_year) AS year_max,
      SUM(g.igdb_total_rating_count) AS total_ratings
    FROM franchises f
    JOIN game_franchises gf ON gf.franchise_id = f.id
    JOIN games g ON g.id = gf.game_id
    ${whereSql}
    GROUP BY f.id
    HAVING game_count >= ?
    ${orderSql}
    LIMIT ? OFFSET ?
  `).all(...args, minGames, limit, offset);

  const previewStmt = db.prepare(`
    SELECT g.slug, g.title, g.release_year, g.cover_url, g.igdb_total_rating_count
    FROM game_franchises gf
    JOIN games g ON g.id = gf.game_id
    WHERE gf.franchise_id = ?
      ${showAll ? '' : 'AND g.is_story_focused = 1'}
    ORDER BY COALESCE(g.first_release_unix, 0) ASC
    LIMIT 6
  `);

  const items = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    source: r.source,
    game_count: r.game_count,
    year_min: r.year_min,
    year_max: r.year_max,
    total_ratings: r.total_ratings || 0,
    games: previewStmt.all(r.id),
  }));

  return { total, page, limit, total_pages: Math.max(1, Math.ceil(total / limit)), items };
}

function getFranchiseDetail(db, slug) {
  const fr = db.prepare(`
    SELECT id, source, slug, name FROM franchises
    WHERE slug = ?
    ORDER BY CASE WHEN source = 'franchise' THEN 0 ELSE 1 END
    LIMIT 1
  `).get(slug);
  if (!fr) return null;

  const games = db.prepare(`
    SELECT
      g.id, g.slug, g.title, g.release_date, g.release_year, g.cover_url,
      g.steam_app_id, g.has_multiplayer, g.is_story_focused,
      g.igdb_total_rating, g.igdb_rating, g.igdb_total_rating_count, g.igdb_rating_count,
      g.playtime_main_hrs, g.playtime_normal_hrs, g.playtime_100_hrs,
      cs.steam_percent, cs.steam_count, cs.steam_verdict,
      cs.opencritic_id, cs.opencritic_score, cs.opencritic_tier,
      cs.metacritic_score, cs.metacritic_url, cs.scores_updated_at
    FROM game_franchises gf
    JOIN games g ON g.id = gf.game_id
    LEFT JOIN cached_scores cs ON cs.game_id = g.id
    WHERE gf.franchise_id = ?
    ORDER BY COALESCE(g.first_release_unix, 0) ASC, g.title ASC
  `).all(fr.id);

  return {
    slug: fr.slug,
    name: fr.name,
    source: fr.source,
    game_count: games.length,
    games: games.map((g) => {
      const pt = resolvePlaytime(g);
      return {
        slug: g.slug,
        title: g.title,
        release_date: g.release_date,
        release_year: g.release_year,
        cover_url: g.cover_url,
        steam_app_id: g.steam_app_id,
        is_story_focused: Boolean(g.is_story_focused),
        main_hrs: pt.main_hrs,
        completion_hrs: pt.completion_hrs,
        playtime_note: pt.playtime_note,
        ratings: formatRatingsObject(g),
      };
    }),
  };
}

function getRawGameRowBySlug(db, slug) {
  return db.prepare(`
    SELECT
      g.*,
      cs.steam_percent, cs.steam_count, cs.steam_verdict, cs.steam_short_desc,
      cs.metacritic_score, cs.metacritic_url,
      cs.opencritic_id, cs.opencritic_score, cs.opencritic_tier,
      cs.review_summary, cs.scores_updated_at,
      cm.steam_checked_at, cm.opencritic_checked_at, cm.gemini_checked_at,
      cm.reviews_json, cm.pc_requirements_min
    FROM games g
    LEFT JOIN cached_scores cs ON cs.game_id = g.id
    LEFT JOIN cached_score_meta cm ON cm.game_id = g.id
    WHERE g.slug = ?
  `).get(slug);
}

function formatGameDetail(db, row) {
  const genres = fetchGenresForGameIds(db, [row.id]).get(row.id) || [];
  const tags = fetchTagsForGameIds(db, [row.id]).get(row.id) || [];
  const screenshots = db.prepare(`
    SELECT image_url FROM screenshots WHERE game_id = ? ORDER BY sort_order ASC
  `).all(row.id).map((s) => s.image_url);
  const storeLinks = db.prepare(`
    SELECT platform_name, url FROM store_links WHERE game_id = ? ORDER BY id ASC
  `).all(row.id);

  // Franchise list + chronological sibling games
  const frs = db.prepare(`
    SELECT f.id, f.source, f.slug, f.name
    FROM game_franchises gf
    JOIN franchises f ON f.id = gf.franchise_id
    WHERE gf.game_id = ?
    ORDER BY CASE WHEN f.source = 'franchise' THEN 0 ELSE 1 END, f.name ASC
  `).all(row.id);

  let timeline = [];
  if (frs.length) {
    timeline = db.prepare(`
      SELECT DISTINCT g.slug, g.title, g.release_year, g.cover_url, g.game_type, g.first_release_unix
      FROM game_franchises gf
      JOIN games g ON g.id = gf.game_id
      WHERE gf.franchise_id = ?
      ORDER BY COALESCE(g.first_release_unix, 0) ASC, g.title ASC
      LIMIT 30
    `).all(frs[0].id).map((t) => ({
      slug: t.slug,
      title: t.title,
      release_year: t.release_year,
      cover_url: t.cover_url,
      is_current: t.slug === row.slug,
      game_type: t.game_type,
    }));
  }

  let reviews = null;
  if (row.reviews_json) {
    try { reviews = JSON.parse(row.reviews_json); } catch { reviews = null; }
  }

  const pt = resolvePlaytime(row);

  return {
    slug: row.slug,
    igdb_id: row.igdb_id,
    title: row.title,
    summary: row.summary || row.steam_short_desc || null,
    storyline: row.storyline || null,
    release_date: row.release_date,
    release_year: row.release_year,
    cover_url: row.cover_url,
    backdrop_url: row.backdrop_url,
    steam_app_id: row.steam_app_id,
    developer: row.developer,
    publisher: row.publisher,
    has_single_player: Boolean(row.has_single_player),
    has_multiplayer: Boolean(row.has_multiplayer),
    is_story_focused: Boolean(row.is_story_focused),
    is_galaxy_featured: Boolean(row.is_galaxy_featured),
    playtime: pt,
    ratings: formatRatingsObject(row),
    review_summary: row.review_summary || null,
    reviews: reviews || { positive: [], negative: [] },
    pc_requirements_min: row.pc_requirements_min || null,
    genres,
    tags,
    screenshots,
    store_links: storeLinks,
    franchises: frs.map((f) => ({ slug: f.slug, name: f.name, source: f.source })),
    franchise_timeline: timeline,
  };
}

function saveLiveScores(db, gameId, patch) {
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM cached_scores WHERE game_id = ?').get(gameId) || {};
  const metaExisting = db.prepare('SELECT * FROM cached_score_meta WHERE game_id = ?').get(gameId) || {};

  db.prepare(`
    INSERT INTO cached_scores (
      game_id, steam_percent, steam_count, steam_verdict, steam_short_desc,
      metacritic_score, metacritic_url,
      opencritic_id, opencritic_score, opencritic_tier,
      review_summary, scores_updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(game_id) DO UPDATE SET
      steam_percent = excluded.steam_percent,
      steam_count = excluded.steam_count,
      steam_verdict = excluded.steam_verdict,
      steam_short_desc = excluded.steam_short_desc,
      metacritic_score = excluded.metacritic_score,
      metacritic_url = excluded.metacritic_url,
      opencritic_id = excluded.opencritic_id,
      opencritic_score = excluded.opencritic_score,
      opencritic_tier = excluded.opencritic_tier,
      review_summary = excluded.review_summary,
      scores_updated_at = excluded.scores_updated_at
  `).run(
    gameId,
    patch.steam_percent !== undefined ? patch.steam_percent : (existing.steam_percent ?? null),
    patch.steam_count !== undefined ? patch.steam_count : (existing.steam_count ?? null),
    patch.steam_verdict !== undefined ? patch.steam_verdict : (existing.steam_verdict ?? null),
    patch.steam_short_desc !== undefined ? patch.steam_short_desc : (existing.steam_short_desc ?? null),
    patch.metacritic_score !== undefined ? patch.metacritic_score : (existing.metacritic_score ?? null),
    patch.metacritic_url !== undefined ? patch.metacritic_url : (existing.metacritic_url ?? null),
    patch.opencritic_id !== undefined ? patch.opencritic_id : (existing.opencritic_id ?? null),
    patch.opencritic_score !== undefined ? patch.opencritic_score : (existing.opencritic_score ?? null),
    patch.opencritic_tier !== undefined ? patch.opencritic_tier : (existing.opencritic_tier ?? null),
    patch.review_summary !== undefined ? patch.review_summary : (existing.review_summary ?? null),
    now
  );

  db.prepare(`
    INSERT INTO cached_score_meta (
      game_id, steam_checked_at, opencritic_checked_at, gemini_checked_at, reviews_json, pc_requirements_min
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(game_id) DO UPDATE SET
      steam_checked_at = excluded.steam_checked_at,
      opencritic_checked_at = excluded.opencritic_checked_at,
      gemini_checked_at = excluded.gemini_checked_at,
      reviews_json = excluded.reviews_json,
      pc_requirements_min = excluded.pc_requirements_min
  `).run(
    gameId,
    patch.steam_checked_at ?? metaExisting.steam_checked_at ?? null,
    patch.opencritic_checked_at ?? metaExisting.opencritic_checked_at ?? null,
    patch.gemini_checked_at ?? metaExisting.gemini_checked_at ?? null,
    patch.reviews_json !== undefined ? patch.reviews_json : (metaExisting.reviews_json ?? null),
    patch.pc_requirements_min !== undefined ? patch.pc_requirements_min : (metaExisting.pc_requirements_min ?? null)
  );
}

module.exports = {
  GALAXY_HUBS,
  ensurePhase2Tables,
  resolvePlaytime,
  getHealth,
  getGalaxyPayload,
  getFilterOptions,
  listGames,
  listFranchises,
  getFranchiseDetail,
  getRawGameRowBySlug,
  formatGameDetail,
  saveLiveScores,
};
