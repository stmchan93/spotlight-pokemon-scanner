/**
 * Which search path a typed query takes. `plain` (card names, "charizard 199")
 * stays on the normal catalog search with no AI call; `natural` asks the smart
 * search endpoint; `question` shows the Ask Ekalight row above normal results.
 */
export type SearchQueryKind = 'plain' | 'natural' | 'question';

const QUESTION_STARTS = new Set([
  'should', 'is', 'are', 'what', "what's", 'whats', 'how', 'which', 'why', 'when', 'can', 'do', 'does', 'will',
  'worth',
]);

// A price or ordering word means a filter even in two words ("priciest charizard").
const STRONG_CUES = [
  /\$\s?\d/,
  /\b(?:under|over|below|above)\s+\$?\d/,
  // "pikachus more than 10000" (owner, 2026-12-07): matched "more" in Morelull instead.
  /\b(?:more|less|greater|cheaper|pricier)\s+than\s+\$?\d/,
  /\b(?:at\s+least|at\s+most|up\s+to)\s+\$?\d/,
  /\b(?:cheap|cheapest|cheaper|priciest|expensive)\b/,
];

// Rankings by % change ("top 50 charizard gainers 90d", "what's dropping in evolving skies").
const RANKING_CUES = [
  /\btop\s+\d+\b/,
  /\b(?:gainers?|losers?|movers?|risers?|fallers?|dropping|climbing|tanking|spiking)\b/,
];

const CUES = [
  ...STRONG_CUES,
  /\b(?:under|over|below|above)\b/,
  /\bmy\b/,
  /\bi\s+(?:don'?t\s+)?own\b/,
  /\bnot\s+own(?:ed)?\b/,
  /\bfrom\s+(?:19|20)\d\d\b/,
  /\b(?:japanese|english)\b/,
  /\balt(?:ernate)?[\s-]?arts?\b/,
  /\bfull[\s-]?arts?\b/,
  /\billustration\b/,
  /\bsealed\b/,
  /\bby\s+[a-z]/,
  /\bin\s+the\b/,
  /\bwith\b/,
  /\b(?:newest|latest)\b/,
];

const RANKING_WEAK_CUE = /\b(?:rising|falling)\b/;

/**
 * Words that describe a card's ART, from the server's art vocabulary (backend/art_search.py:
 * mood, activity, weather_time, scene, art_style, themes). One or two words with one of
 * these ("cute", "sleeping snorlax") go to the smart search's art filter instead of a name
 * match ("cute" alone matched only Exeggcute). Left out on purpose: words that are also
 * card names or rarities ("night" Night March, "rainbow" Rainbow Energy / rainbow rare,
 * "storm").
 */
const ART_WORDS = new Set([
  // mood
  'cute', 'cozy', 'funny', 'dramatic', 'fierce', 'peaceful', 'spooky', 'melancholy', 'festive', 'majestic',
  'cheerful', 'adventurous', 'sad', 'happy', 'scary', 'creepy',
  // activity
  'sleeping', 'asleep', 'sleepy', 'eating', 'cooking', 'playing', 'swimming', 'flying', 'running', 'battling',
  'reading', 'celebrating', 'resting', 'hugging', 'hiding',
  // weather / time
  'rain', 'rainy', 'snow', 'snowy', 'foggy', 'sunset', 'sunrise',
  // scene
  'beach', 'underwater', 'ocean', 'forest', 'jungle', 'meadow', 'garden', 'flowers', 'mountain', 'cave',
  'desert', 'volcano', 'clouds', 'space', 'city', 'village', 'bedroom', 'kitchen', 'cafe', 'library', 'festival',
  // style
  'watercolor', 'pixel', 'painterly', 'sketch', 'papercraft', 'clay',
  // themes
  'halloween', 'christmas',
]);

function hasArtWord(words: string[]): boolean {
  return words.some((word) => ART_WORDS.has(word.replace(/[^a-z]/g, '')));
}

/**
 * `rankings`: the Market tab also sends % change rankings to the smart search
 * (the Search tab does not show them).
 * `submitted`: the query was submitted, not typed, so every multi-word query goes
 * to the smart search and the server decides (its `plain` intent = name search).
 * The word lists below only guess for as-you-type surfaces.
 */
export function classifySearchQuery(
  text: string,
  options: { rankings?: boolean; submitted?: boolean } = {},
): SearchQueryKind {
  const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalized.length < 2) {
    return 'plain';
  }
  const words = normalized.split(' ');
  // A ranking beats a question opener ("what's dropping…") unless it ends in "?".
  if (options.rankings && !normalized.endsWith('?')) {
    if (words.length >= 2 && RANKING_CUES.some((cue) => cue.test(normalized))) {
      return 'natural';
    }
    if (words.length >= 3 && RANKING_WEAK_CUE.test(normalized)) {
      return 'natural';
    }
  }
  if (normalized.endsWith('?') || (words.length >= 2 && QUESTION_STARTS.has(words[0]))) {
    return 'question';
  }
  if (options.submitted && words.length >= 2) {
    return 'natural';
  }
  if (words.length >= 2 && STRONG_CUES.some((cue) => cue.test(normalized))) {
    return 'natural';
  }
  // "cute", "sleeping snorlax": an art description, not a card name.
  if (words.length <= 2 && hasArtWord(words)) {
    return 'natural';
  }
  if (words.length >= 3 && CUES.some((cue) => cue.test(normalized))) {
    return 'natural';
  }
  return 'plain';
}

/** Placeholder examples; each is one the smart search can answer. */
export const SMART_SEARCH_EXAMPLES = [
  'Eevee alt arts under $50',
  'Japanese Pikachu promos',
  'Pikachu in the rain',
  'priciest Charizard',
  "Umbreon cards I don't own",
] as const;

export function pickSmartSearchExample(random: () => number = Math.random): string {
  const index = Math.min(SMART_SEARCH_EXAMPLES.length - 1, Math.floor(random() * SMART_SEARCH_EXAMPLES.length));
  return SMART_SEARCH_EXAMPLES[index];
}

export function smartSearchPlaceholder(example: string): string {
  return `Search cards, or try "${example}"`;
}
