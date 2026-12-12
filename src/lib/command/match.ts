/**
 * How ⌘K ranks what the user types against a command: case and accents
 * aside ("cafe" finds "Cafés"), every word of the query must be found, and
 * a match at the start of the text or of a word beats one in the middle.
 * Pure, so the palette and its tests agree.
 */

/** Case, accents and surrounding spaces aside. */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

const SCORE = { exact: 100, prefix: 80, word: 60, inside: 40 } as const;

function wordScore(word: string, text: string): number {
  if (text === word) return SCORE.exact;
  if (text.startsWith(word)) return SCORE.prefix;
  // Any occurrence at a word start counts ("market" in "Supermarket market").
  let found = false;
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    found = true;
    if (!/[\p{L}\p{N}]/u.test(text.charAt(at - 1))) return SCORE.word;
  }
  return found ? SCORE.inside : 0;
}

/**
 * How well `query` matches the best of `texts` (a label and its synonyms),
 * from 1 to 100, or null when some word of the query is in none of them.
 * An empty query matches nothing: the palette shows its defaults then.
 */
export function scoreMatch(query: string, texts: readonly string[]): number | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const folded = texts.map(fold).filter(Boolean);
  let total = 0;
  for (const word of words) {
    let best = 0;
    for (const text of folded) best = Math.max(best, wordScore(word, text));
    if (best === 0) return null;
    total += best;
  }
  return Math.round(total / words.length);
}

/** Items that match `query`, best first; ties keep their order. */
export function rankMatches<T>(
  query: string,
  items: readonly T[],
  textsOf: (item: T) => readonly string[],
): T[] {
  return items
    .map((item, i) => ({ item, i, score: scoreMatch(query, textsOf(item)) }))
    .filter((r): r is { item: T; i: number; score: number } => r.score !== null)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.item);
}
