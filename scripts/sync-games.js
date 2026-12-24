'use strict';

const fs = require('fs');
const path = require('path');
const { loadEnv, requireEnv, ROOT_DIR } = require('../src/env');
const { openDb, getMeta, setMeta, createUpserter, refreshGalaxyFeatured, DEFAULT_DB_PATH } = require('../src/db');
const { IgdbClient, toIgdbImageUrl, secondsToHours, chunk } = require('../src/igdb');
const { evaluateStoryFocus, extractCleanTags } = require('../src/classifier');

loadEnv();

// CLI flags
function parseArgs(argv) {
  const args = {
    limit: Infinity,          // Max games to sync (Infinity = all matching)
    yearMin: 2000,            // Hard baseline: Jan 1, 2000
    minRatings: 5,            // Default cuts unrated asset flips; use --min-ratings 0 for everything
    sinceLast: false,         // Incremental update using last sync timestamp in sync_meta
    sinceUnix: null,          // Explicit unix timestamp override for updated_at
    skipTtb: false,           // Skip /game_time_to_beats batch enrichment
    skipSteam: false,         // Skip /external_games Steam App ID enrichment
    dryRun: false,            // Fetch & classify without writing to SQLite
    galaxyCap: 300,           // Featured story games plotted on Galaxy canvas
    dbPath: DEFAULT_DB_PATH,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--limit') args.limit = Math.max(1, Number(next()) || Infinity);
    else if (a === '--year-min') args.yearMin = Math.max(1970, Number(next()) || 2000);
    else if (a === '--min-ratings') args.minRatings = Math.max(0, Number(next()) || 0);
    else if (a === '--since-last') args.sinceLast = true;
    else if (a === '--since') args.sinceUnix = Number(next()) || null;
    else if (a === '--skip-ttb') args.skipTtb = true;
    else if (a === '--skip-steam') args.skipSteam = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--galaxy-cap') args.galaxyCap = Math.max(50, Number(next()) || 300);
    else if (a === '--db') args.dbPath = path.resolve(next());
    else if (a === '--help' || a === '-h') {
      console.log(`
Game Atlas — IGDB Sync Script

Usage:
  node scripts/sync-games.js [options]

Options:
  --limit <N>         Stop after syncing N games (e.g. 500 for fast popular test)
  --year-min <YYYY>   Minimum release year (default: 2000)
  --min-ratings <N>   Minimum IGDB total_rating_count (default: 5; use 0 for all)
  --since-last        Incremental mode: only games updated since last sync
  --since <unix>      Incremental mode from an explicit Unix timestamp
  --skip-ttb          Skip fetching game_time_to_beats (Main Story & 100% hours)
  --skip-steam        Skip fetching external_games Steam App IDs
  --galaxy-cap <N>    Number of top story games marked for Galaxy view (default: 300)
  --dry-run           Fetch and classify without saving to SQLite
`);
      process.exit(0);
    }
  }
  return args;
}

function loadOverrides() {
  const file = path.join(ROOT_DIR, 'data', 'overrides.json');
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      steamAppId: raw.steam_app_id || {},
      playtimeHours: raw.playtime_hours || {},
      forceInclude: new Set(raw.force_include || []),
      forceExclude: new Set(raw.force_exclude || []),
      forceGalaxy: Array.isArray(raw.force_galaxy_featured) ? raw.force_galaxy_featured : [],
    };
  } catch {
    return {
      steamAppId: {},
      playtimeHours: {},
      forceInclude: new Set(),
      forceExclude: new Set(),
      forceGalaxy: [],
    };
  }
}

function extractStoreLinks(game, steamAppId) {
  const links = [];
  const seen = new Set();

  const add = (platform_name, url) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    const key = `${platform_name}|${url}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ platform_name, url });
  };

  if (steamAppId) {
    add('Steam', `https://store.steampowered.com/app/${steamAppId}`);
  }

  for (const w of game.websites || []) {
    const u = w?.url;
    if (!u) continue;
    let host = '';
    try { host = new URL(u).hostname.toLowerCase(); } catch { continue; }
    if (host.includes('store.steampowered.com')) add('Steam', u);
    else if (host.includes('gog.com')) add('GOG', u);
    else if (host.includes('store.epicgames.com')) add('Epic Games', u);
    else if (host.includes('wikipedia.org')) add('Wikipedia', u);
  }

  const encoded = encodeURIComponent(game.name || '');
  if (encoded) {
    add('IGN', `https://www.ign.com/search?q=${encoded}`);
    add('OpenCritic', `https://opencritic.com/browse/all?q=${encoded}`);
    add('HowLongToBeat', `https://howlongtobeat.com/?q=${encoded}`);
  }

  return links;
}

function extractSteamIdFromWebsites(websites) {
  for (const w of websites || []) {
    const m = String(w?.url || '').match(/store\.steampowered\.com\/app\/(\d+)/i);
    if (m) return Number(m[1]);
  }
  return null;
}

function buildRecord(game, { ttbMap, steamMap, overrides }) {
  const slug = game.slug || String(game.id);
  const unix = typeof game.first_release_date === 'number' ? game.first_release_date : null;
  const iso = unix ? new Date(unix * 1000).toISOString().slice(0, 10) : null;
  const year = iso ? Number(iso.slice(0, 4)) : null;

  // Companies (developer & publisher)
  const devs = [];
  const pubs = [];
  for (const ic of game.involved_companies || []) {
    const name = ic?.company?.name;
    if (!name) continue;
    if (ic.developer && !devs.includes(name)) devs.push(name);
    if (ic.publisher && !pubs.includes(name)) pubs.push(name);
  }

  // Franchises + Collections combined cleanly
  const franchises = [];
  const seenFranchise = new Set();
  const pushFr = (source, obj) => {
    if (!obj?.id || !obj?.name) return;
    const key = `${source}:${obj.id}`;
    if (seenFranchise.has(key)) return;
    seenFranchise.add(key);
    franchises.push({ source, igdb_id: obj.id, slug: obj.slug, name: obj.name });
  };
  if (game.franchise) pushFr('franchise', game.franchise);
  for (const f of game.franchises || []) pushFr('franchise', f);
  for (const c of game.collections || []) pushFr('collection', c);

  // Steam App ID priority: overrides.json -> external_games -> websites.url
  const overrideSteam = Number(overrides.steamAppId[slug]);
  const steamAppId =
    overrideSteam > 0
      ? overrideSteam
      : steamMap.get(game.id) || extractSteamIdFromWebsites(game.websites) || null;

  // Time to beat (seconds -> hours, 1 decimal). Never invent missing values.
  const ttb = ttbMap.get(game.id);
  const ovTime = overrides.playtimeHours[slug] || {};
  const playtimeMain = typeof ovTime.main === 'number' ? ovTime.main : secondsToHours(ttb?.hastily);
  const playtimeNormal = secondsToHours(ttb?.normally);
  const playtime100 = typeof ovTime.completion === 'number' ? ovTime.completion : secondsToHours(ttb?.completely);

  // Cover & Backdrop
  const coverUrl = game.cover?.url ? toIgdbImageUrl(game.cover.url, 't_cover_big') : null;
  const screenshots = (game.screenshots || [])
    .map((s) => (s?.url ? toIgdbImageUrl(s.url, 't_screenshot_big') : null))
    .filter(Boolean);
  const backdropUrl = game.screenshots?.[0]?.url
    ? toIgdbImageUrl(game.screenshots[0].url, 't_1080p')
    : null;

  // Story-focused classifier
  const { isStoryFocused, storyScore } = evaluateStoryFocus(game, {
    forceInclude: overrides.forceInclude.has(slug),
    forceExclude: overrides.forceExclude.has(slug),
  });

  const hasSinglePlayer = Array.isArray(game.game_modes) ? game.game_modes.includes(1) : true;
  const hasMultiplayer = Array.isArray(game.game_modes)
    ? game.game_modes.some((m) => m === 2 || m === 3 || m === 5)
    : false;

  return {
    igdb_id: game.id,
    slug,
    title: game.name,
    summary: game.summary || null,
    storyline: game.storyline || null,
    release_date: iso,
    release_year: year,
    first_release_unix: unix,
    cover_url: coverUrl,
    backdrop_url: backdropUrl,
    steam_app_id: steamAppId,
    developer: devs.slice(0, 3).join(', ') || null,
    publisher: pubs.slice(0, 3).join(', ') || null,
    game_type: typeof game.game_type === 'number' ? game.game_type : null,
    has_single_player: hasSinglePlayer,
    has_multiplayer: hasMultiplayer,
    igdb_rating: typeof game.rating === 'number' ? Math.round(game.rating * 10) / 10 : null,
    igdb_rating_count: game.rating_count || 0,
    igdb_total_rating: typeof game.total_rating === 'number' ? Math.round(game.total_rating * 10) / 10 : null,
    igdb_total_rating_count: game.total_rating_count || 0,
    igdb_follows: game.follows || 0,
    playtime_main_hrs: playtimeMain,
    playtime_normal_hrs: playtimeNormal,
    playtime_100_hrs: playtime100,
    is_story_focused: isStoryFocused,
    story_score: storyScore,
    igdb_updated_at: game.updated_at || null,
    genres: (game.genres || []).map((g) => ({ igdb_id: g.id, slug: g.slug, name: g.name })),
    tags: extractCleanTags(game),
    franchises,
    screenshots,
    store_links: extractStoreLinks(game, steamAppId),
  };
}

const GAME_FIELDS = [
  'id',
  'name',
  'slug',
  'summary',
  'storyline',
  'first_release_date',
  'updated_at',
  'game_type',
  'game_modes',
  'rating',
  'rating_count',
  'total_rating',
  'total_rating_count',
  'follows',
  'cover.url',
  'screenshots.url',
  'genres.id',
  'genres.name',
  'genres.slug',
  'themes.id',
  'themes.name',
  'themes.slug',
  'keywords.name',
  'keywords.slug',
  'franchise.id',
  'franchise.name',
  'franchise.slug',
  'franchises.id',
  'franchises.name',
  'franchises.slug',
  'collections.id',
  'collections.name',
  'collections.slug',
  'involved_companies.developer',
  'involved_companies.publisher',
  'involved_companies.company.name',
  'websites.url',
].join(',');

(async () => {
  requireEnv(['TWITCH_CLIENT_ID', 'TWITCH_CLIENT_SECRET']);
  const args = parseArgs(process.argv.slice(2));
  const overrides = loadOverrides();
  const db = args.dryRun ? null : openDb(args.dbPath);
  const upsert = db ? createUpserter(db) : null;
  const igdb = new IgdbClient(process.env.TWITCH_CLIENT_ID, process.env.TWITCH_CLIENT_SECRET);

  const syncStartUnix = Math.floor(Date.now() / 1000);
  const minReleaseUnix = Math.floor(Date.UTC(args.yearMin, 0, 1) / 1000);

  let sinceUnix = args.sinceUnix;
  if (args.sinceLast && db) {
    const saved = Number(getMeta(db, 'last_sync_unix'));
    if (saved > 0) {
      sinceUnix = Math.max(0, saved - 86_400); // 24h overlap safety margin
      console.log(`[Sync] Incremental mode: games updated since ${new Date(sinceUnix * 1000).toISOString()}`);
    } else {
      console.log('[Sync] No previous sync timestamp found — running full sync from year-min.');
    }
  }

  // Build IGDB Apicalypse filter
  // platforms = (6) -> PC (Windows)
  // game_modes = (1) -> Single Player (keeps GTA V, RDR2, CoD, excludes MP-only)
  // game_type = (0, 4, 8, 9, 10) -> Main Game, Standalone Expansion, Remake, Remaster, Expanded Game
  // version_parent = null -> drops duplicate collector/GOTY edition clutter
  const filters = [
    'platforms = (6)',
    'game_modes = (1)',
    'game_type = (0, 4, 8, 9, 10)',
    'version_parent = null',
    `first_release_date >= ${minReleaseUnix}`,
  ];
  if (args.minRatings > 0) {
    filters.push(`total_rating_count >= ${args.minRatings}`);
  }
  if (sinceUnix) {
    filters.push(`updated_at >= ${sinceUnix}`);
  }

  const baseWhere = filters.join(' & ');
  const usePopularSort = Number.isFinite(args.limit);

  console.log('\n=== Game Atlas — IGDB Sync Pipeline ===');
  console.log(`Year range   : ${args.yearMin}–Present`);
  console.log(`Min ratings  : ${args.minRatings}`);
  console.log(`Limit        : ${Number.isFinite(args.limit) ? args.limit : 'ALL matching'}`);
  console.log(`Mode         : ${sinceUnix ? 'Incremental' : (usePopularSort ? 'Top-N Popular' : 'Full Keyset Sync')}${args.dryRun ? ' (DRY RUN)' : ''}`);
  console.log(`Filter       : ${baseWhere}\n`);

  let totalFetched = 0;
  let totalStory = 0;
  let lastId = 0;
  let offset = 0;
  let batchNum = 0;

  try {
    while (totalFetched < args.limit) {
      const remaining = Number.isFinite(args.limit) ? args.limit - totalFetched : 500;
      const pageSize = Math.min(500, remaining);

      const whereClause = usePopularSort
        ? baseWhere
        : `${baseWhere} & id > ${lastId}`;
      const pageClause = usePopularSort
        ? `sort total_rating_count desc; limit ${pageSize}; offset ${offset};`
        : `sort id asc; limit ${pageSize};`;

      const games = await igdb.query('games', `fields ${GAME_FIELDS}; where ${whereClause}; ${pageClause}`);
      if (!Array.isArray(games) || games.length === 0) break;

      batchNum++;
      const ids = games.map((g) => g.id);

      // Enrich batch with Time-to-Beat (Main Story = hastily, 100% = completely)
      const ttbMap = new Map();
      if (!args.skipTtb) {
        for (const group of chunk(ids, 200)) {
          const rows = await igdb.query(
            'game_time_to_beats',
            `fields game_id,hastily,normally,completely,count; where game_id = (${group.join(',')}); limit 500;`
          );
          for (const r of rows || []) {
            if (r?.game_id) ttbMap.set(r.game_id, r);
          }
        }
      }

      // Enrich batch with Steam App IDs from external_games (external_game_source = 1 is Steam)
      const steamMap = new Map();
      if (!args.skipSteam) {
        for (const group of chunk(ids, 100)) {
          const rows = await igdb.query(
            'external_games',
            `fields game,uid,external_game_source; where game = (${group.join(',')}) & external_game_source = 1; limit 500;`
          );
          for (const r of rows || []) {
            const numericUid = Number(r?.uid);
            if (r?.game && numericUid > 0 && !steamMap.has(r.game)) {
              steamMap.set(r.game, numericUid);
            }
          }
        }
      }

      const records = games.map((g) => buildRecord(g, { ttbMap, steamMap, overrides }));
      const batchStory = records.filter((r) => r.is_story_focused).length;

      if (!args.dryRun && db) {
        db.exec('BEGIN;');
        try {
          for (const rec of records) upsert(rec);
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
      } else if (batchNum === 1) {
        console.log('Sample classified titles (dry run):');
        for (const r of records.slice(0, 12)) {
          console.log(`  [${r.is_story_focused ? 'STORY' : 'OTHER'}] ${r.title} (${r.release_year}) | Steam:${r.steam_app_id || '–'} | Main:${r.playtime_main_hrs ?? '–'}h | 100%:${r.playtime_100_hrs ?? '–'}h`);
        }
      }

      totalFetched += games.length;
      totalStory += batchStory;
      lastId = games[games.length - 1].id;
      offset += games.length;

      console.log(
        `[Batch ${batchNum}] +${games.length} games (${batchStory} story-focused) | ` +
        `TTB hits: ${ttbMap.size} | Steam IDs: ${steamMap.size} | Total: ${totalFetched}`
      );

      if (games.length < pageSize) break;
    }

    if (!args.dryRun && db) {
      const galaxyCount = refreshGalaxyFeatured(db, args.galaxyCap, overrides.forceGalaxy);
      // Only advance last_sync_unix on full or incremental runs (not capped --limit test runs)
      if (!usePopularSort || args.sinceLast) {
        setMeta(db, 'last_sync_unix', syncStartUnix);
      }
      setMeta(db, 'last_run_at', new Date().toISOString());
      setMeta(db, 'last_run_fetched', totalFetched);

      console.log('\n=== Sync Complete ===');
      console.log(`Processed       : ${totalFetched.toLocaleString()} games (${totalStory.toLocaleString()} story-focused)`);
      console.log(`Galaxy featured : ${galaxyCount} top story games`);
      console.log(`Database        : ${args.dbPath}`);
      console.log('Next step       : run "npm run stats" to inspect your catalog.\n');
    } else {
      console.log(`\n[Dry Run] Would process ${totalFetched} games (${totalStory} story-focused). No DB changes written.\n`);
    }
  } finally {
    if (db) db.close();
  }
})().catch((err) => {
  console.error('\n[Sync FAILED]', err.message);
  process.exit(1);
});
