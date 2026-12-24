'use strict';

// Genres that usually carry single-player campaigns / narratives
const STORY_GENRES = new Set([
  'role-playing-rpg',
  'rpg',
  'adventure',
  'shooter',
  'hack-and-slash-beat-em-up',
  'visual-novel',
  'point-and-click',
  'platform',
  'tactical',
]);

// Genres that are rarely story campaigns unless tagged with a storyline/narrative keyword
const NON_STORY_GENRES = new Set([
  'simulator',
  'sport',
  'racing',
  'card-and-board-game',
  'quiz-trivia',
  'pinball',
  'arcade',
  'music',
  'moba',
  'real-time-strategy-rts',
  'turn-based-strategy-tbs',
  'strategy',
]);

// IGDB themes strongly associated with story-driven single-player experiences
const STORY_THEMES = new Set([
  'drama',
  'horror',
  'mystery',
  'thriller',
  'science-fiction',
  'sci-fi',
  'fantasy',
  'historical',
  'stealth',
  'action',
  'survival',
  'warfare',
  'open-world',
  'romance',
  'comedy',
]);

// Curated keyword signals (matched case-insensitively on keyword name/slug)
const STORY_KEYWORD_RE = /\b(story|story-rich|storyline|narrative|single[\s-]?player|campaign|cinematic|choice|multiple endings|cyberpunk|noir|detective|visual novel|interactive fiction|mystery|rpg|action-adventure|post-apocalyptic)\b/i;

// Keywords that strongly indicate non-story shovelware / tools / sims / party games
const EXCLUDE_KEYWORD_RE = /\b(asset flip|hentai|nsfw|eroge|mahjong|solitaire|jigsaw|crossword|typing|software|benchmark|idle|clicker|hidden object|match[- ]?3|sports management|football manager|city builder|tycoon|sandbox only)\b/i;

// Known narrative/franchise titles often tagged oddly on IGDB (matches franchise or title)
const CURATED_TITLE_RE = /\b(yakuza|like a dragon|life is strange|grand theft auto|gta|red dead|call of duty|resident evil|mass effect|the witcher|cyberpunk|bioshock|half-life|max payne|mafia|batman:?\s*arkham|assassin'?s creed|metro|dishonored|tomb raider|dead space|alien:?\s*isolation|sekiro|elden ring|dark souls|god of war|ghost of tsushima|spider-man|last of us|alan wake|control|detroit:?\s*become human|heavy rain|beyond:?\s*two souls|baldur'?s gate|persona|metal gear|hitman|deus ex|fallout|elder scrolls|skyrim|oblivion|kingdom come|plague tale|silent hill|final fantasy|nier|dragon age|portal|borderlands|far cry|watch dogs|sleeping dogs|telltale|walking dead|wolf among us|firewatch|what remains of edith finch|hellblade)\b/i;

// Tag whitelist to keep themes_and_tags clean & useful for UI filters
const USEFUL_KEYWORD_RE = /\b(story[\s-]?rich|narrative|cyberpunk|noir|detective|post-apocalyptic|open world|linear|atmospheric|choices matter|multiple endings|cinematic|stealth|sci-fi|fantasy|horror|thriller|survival|war|western|samurai|superhero|space|zombies|mystery|time travel|crime|gangster|mecha|anime|souls-like|soulslike|metroidvania|tactical|psychological horror)\b/i;

function evaluateStoryFocus(game, opts = {}) {
  const { forceInclude = false, forceExclude = false } = opts;
  if (forceExclude) return { isStoryFocused: false, storyScore: -100 };
  if (forceInclude) return { isStoryFocused: true, storyScore: 100 };

  const title = String(game.name || '');
  const genres = (game.genres || []).map((g) => String(g.slug || '').toLowerCase());
  const themes = (game.themes || []).map((t) => String(t.slug || '').toLowerCase());
  const keywords = (game.keywords || []).map((k) => `${k.name || ''} ${k.slug || ''}`.toLowerCase());
  const franchiseNames = [
    game.franchise?.name,
    ...(game.franchises || []).map((f) => f.name),
    ...(game.collections || []).map((c) => c.name),
  ].filter(Boolean).join(' ');

  const hasSinglePlayer = Array.isArray(game.game_modes) ? game.game_modes.includes(1) : true;
  if (!hasSinglePlayer) return { isStoryFocused: false, storyScore: -50 };

  let score = 0;

  // Storyline text present in IGDB is the strongest single metadata signal
  if (game.storyline && game.storyline.trim().length >= 40) score += 4;
  else if (game.summary && game.summary.trim().length >= 60) score += 1;

  // Genre signals
  let hitStoryGenre = false;
  let allNonStory = genres.length > 0;
  for (const g of genres) {
    if (STORY_GENRES.has(g)) {
      hitStoryGenre = true;
      allNonStory = false;
      score += 2;
    } else if (!NON_STORY_GENRES.has(g)) {
      allNonStory = false;
    } else {
      score -= 1;
    }
  }
  if (allNonStory) score -= 3;

  // Theme signals
  let themeHits = 0;
  for (const t of themes) {
    if (STORY_THEMES.has(t)) themeHits++;
  }
  score += Math.min(themeHits, 3);

  // Keyword signals
  const kwBlob = keywords.join(' | ');
  if (STORY_KEYWORD_RE.test(kwBlob)) score += 3;
  if (EXCLUDE_KEYWORD_RE.test(kwBlob)) score -= 5;

  // Extra boost for indie-adjacent narrative tags / major franchises
  if (CURATED_TITLE_RE.test(`${title} ${franchiseNames}`)) score += 5;

  // Guardrail against pure multiplayer live-service games that happen to carry mode=1 for a tutorial
  const hasMultiplayer = Array.isArray(game.game_modes)
    ? game.game_modes.some((m) => m === 2 || m === 3 || m === 5)
    : false;
  if (hasMultiplayer && !game.storyline && !hitStoryGenre && !CURATED_TITLE_RE.test(title)) {
    score -= 2;
  }

  // Slight noise penalty for very low rating counts
  const totalCount = Number(game.total_rating_count || game.rating_count || 0);
  if (totalCount === 0) score -= 2;

  return {
    isStoryFocused: score >= 4,
    storyScore: score,
  };
}

function extractCleanTags(game) {
  const tags = [];
  for (const t of game.themes || []) {
    if (t.name) tags.push({ slug: t.slug, name: t.name, source: 'theme' });
  }
  for (const k of game.keywords || []) {
    if (k.name && USEFUL_KEYWORD_RE.test(k.name)) {
      tags.push({ slug: k.slug, name: k.name, source: 'keyword' });
    }
  }
  return tags;
}

module.exports = { evaluateStoryFocus, extractCleanTags };
