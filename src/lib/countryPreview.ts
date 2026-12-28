import type { CleanupRules } from '../types/photo';
import { atlasCountry, atlasNames } from './atlasCountry';
import atlasCountryNames from './atlasCountryNames.json';
import { applyExactAlias } from './defaultCleanupRules';

// Use the same compact index for the badge, the review row and its
// explanation. The map geometry stays out of Cleanup.
const regionNames = new Map(atlasCountryNames.map(region => [region, [] as string[]]));
for (const [name, region] of atlasNames) regionNames.get(region)?.push(name);

export function countryMapRegion(name: string) {
  const region = atlasCountry(name);
  return regionNames.has(region) ? region : undefined;
}

export function countryMapRows() {
  return Array.from(regionNames, ([region, names]) => ({ region, names: names.join(' · ') }));
}

/** The stored spelling may already include a country inferred from GPS. */
export interface CountryValue {
  raw: string;
  key: string;
  name: string;
  count: number;
}

const missing = /^\s*(unknown)?\s*$/i;

// Match the guard on the alias_country join. An explicit replacement may
// label missing values, but they are never evidence for an exact rename.
export function canRenameCountry({ raw, key }: Pick<CountryValue, 'raw' | 'key'>): boolean {
  return !missing.test(raw) && !missing.test(key);
}

/** Exact edits reuse DuckDB's keys and counts without rerunning patterns. */
export function projectCountryAliases(
  rules: CleanupRules, values: readonly Pick<CountryValue, 'raw' | 'key' | 'count'>[]
): CountryValue[] {
  return values.map(row => {
    const alias = canRenameCountry(row) ? applyExactAlias(row.key, rules.country.aliases) : null;
    const name = alias ?? row.key;
    return { ...row, name: missing.test(name) ? 'Unknown' : name };
  });
}
