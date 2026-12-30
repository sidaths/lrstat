import type { FilterOptionItem } from './filterDropdownState';

export type FilterOptionIndex = readonly {
  option: FilterOptionItem;
  terms: readonly string[];
}[];

function normalize(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[–—−]/g, '-');
}

function optionTerms(option: FilterOptionItem) {
  const terms = [normalize(option.label)];
  if (option.value !== option.label) terms.push(normalize(option.value));
  if (option.accessibleLabel) terms.push(normalize(option.accessibleLabel));
  for (const brand of option.brands ?? []) terms.push(normalize(brand));
  for (const keyword of option.keywords ?? []) terms.push(normalize(keyword));
  return terms;
}

export function indexFilterOptions(options: readonly FilterOptionItem[]): FilterOptionIndex {
  return options.map(option => ({ option, terms: optionTerms(option) }));
}

const UNMATCHED = Infinity;
const SEPARATE_WORDS = 3;
const CONTEXT_ONLY = 4;

// Split the query once. Keep punctuation inside model codes, apertures and
// ranges, and let each word start at a letter/number transition (e.g. F2.8).
function queryWords(text: string) {
  if (!text.includes(' ')) return [];
  return text.split(' ').map(word => ({
    word, continuation: /^\d/.test(word) ? /\d/ : /[\p{L}\p{M}]/u,
  }));
}

function matchesWords(terms: readonly string[], words: ReturnType<typeof queryWords>) {
  if (!words.length) return false;
  // Each word can come from a different spelling or the maker, but all must
  // describe this one option. Don't count the "gm" in "Sigma" as a lens line.
  for (const { word, continuation } of words) {
    let found = false;
    for (const term of terms) {
      for (let i = term.indexOf(word); i !== -1; i = term.indexOf(word, i + 1)) {
        if (i === 0 || !continuation.test(term[i - 1])) {
          found = true;
          break;
        }
      }
      if (found) break;
    }
    if (!found) return false;
  }
  return true;
}

function rankTermMatch(terms: readonly string[], query: string): number {
  let rank = UNMATCHED;
  for (const term of terms) {
    if (term === query) return 0;
    const position = term.indexOf(query);
    if (position >= 0) rank = Math.min(rank, position === 0 ? 1 : 2);
  }
  return rank;
}

export function createFilterMatcher(query: string) {
  const text = normalize(query);
  const words = queryWords(text);
  const matches = (terms: readonly string[]) =>
    !text || rankTermMatch(terms, text) !== UNMATCHED || matchesWords(terms, words);
  return {
    test: (option: FilterOptionItem) => matches(optionTerms(option)),
    // Individual pickers keep their own order, including numeric ranges.
    filter(index: FilterOptionIndex) {
      const result: FilterOptionItem[] = [];
      for (const row of index) {
        if (matches(row.terms)) result.push(row.option);
      }
      return result;
    },
  };
}

export function searchFilterOptions(
  index: FilterOptionIndex, query: string, limit: number, scope: string,
): { options: FilterOptionItem[]; total: number; rank: number } {
  const text = normalize(query);
  const pageSize = Math.max(0, Math.floor(limit) || 0);
  if (!text) {
    return { options: index.slice(0, pageSize).map(row => row.option), total: index.length, rank: index.length ? 0 : UNMATCHED };
  }

  // Allow a picker or section name next to a value while retaining ordinary
  // phrase matching for names and aliases that contain those same words.
  const scopeWords = normalize(scope).split(' ');
  const valueText = text.split(' ').filter(word => !scopeWords.some(scopeWord =>
    scopeWord === word || (word.length >= 2 && scopeWord.startsWith(word)),
  )).join(' ');
  const words = queryWords(valueText);

  let total = 0;
  let rank = UNMATCHED;
  const ranked: FilterOptionItem[][] = Array.from({ length: CONTEXT_ONLY + 1 }, () => []);
  for (const row of index) {
    let match = rankTermMatch(row.terms, text);
    if (!valueText) match = Math.min(match, CONTEXT_ONLY);
    else if (valueText !== text && match > 0) match = Math.min(match, rankTermMatch(row.terms, valueText));
    if (match === UNMATCHED && matchesWords(row.terms, words)) match = SEPARATE_WORDS;
    if (match === UNMATCHED) continue;
    total++;
    rank = Math.min(rank, match);
    if (ranked[match].length < pageSize) ranked[match].push(row.option);
  }

  const options: FilterOptionItem[] = [];
  for (const bucket of ranked) {
    for (const option of bucket) {
      if (options.length === pageSize) break;
      options.push(option);
    }
  }
  return { options, total, rank };
}
