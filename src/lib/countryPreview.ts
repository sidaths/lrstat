import type { CleanupRules } from '../types/photo';
import { applyExactAlias } from './defaultCleanupRules';

/** The stored spelling may already include a country inferred from GPS. */
export interface CountryValue {
  raw: string;
  key: string;
  name: string;
  count: number;
}

// Match the guard on the alias_country join. An explicit replacement may
// label missing values, but they are never evidence for an exact rename.
export function canRenameCountry({ raw, key }: Pick<CountryValue, 'raw' | 'key'>): boolean {
  const missing = /^\s*(unknown)?\s*$/i;
  return !missing.test(raw) && !missing.test(key);
}

/** Exact edits reuse DuckDB's keys and counts without rerunning patterns. */
export function projectCountryAliases(
  rules: CleanupRules, values: readonly Pick<CountryValue, 'raw' | 'key' | 'count'>[]
): CountryValue[] {
  return values.map(row => {
    const alias = canRenameCountry(row) ? applyExactAlias(row.key, rules.country.aliases) : null;
    return { ...row, name: alias ?? row.key };
  });
}
