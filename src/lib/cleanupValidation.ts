import type { AliasRule, CleanupRules, FieldCleanupRules, RegexRule } from '../types/photo';
import { parseCropFactorValue } from './defaultCleanupRules';
import { sqlQuote } from './sqlQueryBuilder';

const fields: Record<keyof CleanupRules, string> = {
  camera: 'Camera', cameraBrand: 'Camera brand', country: 'Country',
  lens: 'Lens', lensBrand: 'Lens brand', cropFactor: 'Crop factor',
};

function text(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('\0');
}

// Check the imported shape before normalization can silently substitute defaults.
// Disabled patterns may have unfinished syntax, but must still be editable.
export function checkCleanupInput(rules: Partial<CleanupRules>): void {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
    throw new Error('Expected an object containing cleanup rules.');
  }
  for (const key of Object.keys(fields) as (keyof CleanupRules)[]) {
    const field = rules[key];
    if (!Array.isArray(field?.aliases) || !Array.isArray(field.regexes)) {
      throw new Error(`Incomplete ${fields[key]} rules. Expected lists of aliases and regexes.`);
    }
  }
  for (const key of Object.keys(rules) as (keyof CleanupRules)[]) {
    const field = rules[key];
    if (!Object.hasOwn(fields, key) || !field || typeof field !== 'object' || Array.isArray(field)) {
      throw new Error(`Invalid cleanup field "${key}".`);
    }
    for (const group of Object.keys(field) as (keyof FieldCleanupRules)[]) {
      const list = field[group];
      if (!['regexes', 'postRegexes', 'aliases'].includes(group) || !Array.isArray(list)) {
        throw new Error(`${fields[key]} requires a list of rules for "${group}".`);
      }
      if (group === 'postRegexes' && list.length && key !== 'camera' && key !== 'lens' && key !== 'lensBrand') {
        throw new Error(`${fields[key]} does not support post-cleanup patterns.`);
      }
      for (const rule of list as Partial<AliasRule & RegexRule>[]) {
        const alias = group === 'aliases';
        const from = alias ? rule?.from : rule?.pattern;
        const to = alias ? rule?.to : rule?.replacement;
        if (!text(rule?.id) || !rule.id || typeof rule.enabled !== 'boolean'
          || !text(from) || !from.trim() || !text(to) || (alias && !to.trim())) {
          throw new Error(`${fields[key]} has an invalid ${alias ? 'alias' : 'pattern'}.`);
        }
        if (key === 'cropFactor' && rule.enabled && parseCropFactorValue(to) === null) {
          throw new Error(`Invalid crop factor for "${from}".`);
        }
      }
    }
  }
}

// Test each pattern where it is actually used. DuckDB's inline flags and
// JavaScript's lookaheads are both useful in the fields that support them.
export async function validateCleanupRules(
  rules: CleanupRules, query: (sql: string) => Promise<unknown>
): Promise<void> {
  checkCleanupInput(rules);
  const checks: { label: string; expression: string }[] = [];
  for (const key of Object.keys(fields) as (keyof CleanupRules)[]) {
    const field = rules[key];
    for (const group of ['regexes', 'postRegexes'] as const) {
      const usesJS = key === 'cropFactor' || (group === 'regexes' && (key === 'lensBrand' || key === 'lens'));
      for (const rule of field[group] ?? []) {
        if (!rule.enabled) continue;
        const label = `${fields[key]} pattern "${rule.pattern}"`;
        if (usesJS) {
          try {
            new RegExp(rule.pattern);
          } catch (cause) {
            throw new Error(`${label} is invalid in JavaScript.`, { cause });
          }
        }
        if (key !== 'cropFactor') {
          checks.push({ label, expression: `regexp_matches('', ${sqlQuote(rule.pattern)})` });
        }
      }
    }
  }
  if (!checks.length) return;
  try {
    // One worker round trip on the normal path. Diagnose individually on error.
    await query('SELECT ' + checks.map(check => check.expression).join(', '));
  } catch (error) {
    for (const { expression, label } of checks) {
      try {
        await query('SELECT ' + expression);
      } catch (cause) {
        throw new Error(`${label} is unsupported by DuckDB. ${String(cause)}`, { cause });
      }
    }
    throw error;
  }
}
