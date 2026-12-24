'use strict';

const { loadEnv, maskKey } = require('../src/env');
const { IgdbClient } = require('../src/igdb');

loadEnv();

(async () => {
  console.log('=== Game Atlas — API Key Diagnostics ===\n');

  const cid = process.env.TWITCH_CLIENT_ID;
  const csec = process.env.TWITCH_CLIENT_SECRET;
  const oc = process.env.OPENCRITIC_API_KEY;
  const gem = process.env.GEMINI_KEY;

  console.log(`TWITCH_CLIENT_ID     : ${maskKey(cid)}`);
  console.log(`TWITCH_CLIENT_SECRET : ${maskKey(csec)}`);
  console.log(`OPENCRITIC_API_KEY   : ${maskKey(oc)} (optional)`);
  console.log(`GEMINI_KEY           : ${maskKey(gem)} (optional)\n`);

  if (!cid || !csec) {
    console.log('[!] TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET missing.');
    console.log('    1. Copy .env.example to .env');
    console.log('    2. Fill in your Twitch Developer Console credentials');
    console.log('    3. Re-run: npm run check-keys\n');
    process.exit(1);
  }

  // Test Twitch OAuth + 1 tiny IGDB query
  try {
    const client = new IgdbClient(cid, csec);
    const sample = await client.query('games', 'fields id,name,first_release_date; where id = 119171; limit 1;');
    console.log(`[OK] Twitch OAuth + IGDB v4 verified! Sample record: ${sample?.[0]?.name || 'connected'}`);
  } catch (err) {
    console.log(`[FAIL] IGDB check failed: ${err.message}`);
    process.exitCode = 1;
  }

  // Test Steam public endpoint (no key required)
  try {
    const r = await fetch('https://store.steampowered.com/appreviews/1174180?json=1&language=all&purchase_type=all&num_per_page=0', {
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) {
      const j = await r.json();
      console.log(`[OK] Steam public endpoint reachable (RDR2 total reviews: ${j?.query_summary?.total_reviews?.toLocaleString?.() || 'ok'})`);
    } else {
      console.log(`[WARN] Steam endpoint returned HTTP ${r.status}`);
    }
  } catch (err) {
    console.log(`[WARN] Steam check skipped/failed: ${err.message}`);
  }

  // Note OpenCritic (do NOT waste daily search quota here!)
  if (oc) {
    console.log('[INFO] OpenCritic key is present. Skipped live search call to save your daily RapidAPI quota.');
  } else {
    console.log('[INFO] OpenCritic key not set yet (optional — can add later for Phase 2).');
  }

  if (gem) {
    console.log('[INFO] Gemini key is present (optional — used in Phase 2 to summarise Steam reviews).');
  } else {
    console.log('[INFO] Gemini key not set (optional).');
  }

  console.log('');
})();
