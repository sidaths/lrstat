import type { FilterOptionItem } from './filterDropdownState';

export type FilterOptionIndex = readonly {
  option: FilterOptionItem;
  terms: readonly string[];
}[];

function normalize(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[–—−]/g, '-');
}

export function indexFilterOptions(options: readonly FilterOptionItem[]): FilterOptionIndex {
  return options.map(option => {
    const terms = [normalize(option.label)];
    if (option.value !== option.label) terms.push(normalize(option.value));
    if (option.accessibleLabel) terms.push(normalize(option.accessibleLabel));
    for (const brand of option.brands ?? []) terms.push(normalize(brand));
    for (const keyword of option.keywords ?? []) terms.push(normalize(keyword));
    return { option, terms };
  });
}

const UNMATCHED = Infinity;
const CONTEXT_ONLY = 3;

function rankTermMatch(terms: readonly string[], query: string): number {
  let rank = UNMATCHED;
  for (const term of terms) {
    if (term === query) return 0;
    const position = term.indexOf(query);
    if (position >= 0) rank = Math.min(rank, position === 0 ? 1 : 2);
  }
  return rank;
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

  let total = 0;
  let rank = UNMATCHED;
  const ranked: FilterOptionItem[][] = [[], [], [], []];
  for (const row of index) {
    let match = rankTermMatch(row.terms, text);
    if (!valueText) match = Math.min(match, CONTEXT_ONLY);
    else if (valueText !== text && match > 0) match = Math.min(match, rankTermMatch(row.terms, valueText));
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
