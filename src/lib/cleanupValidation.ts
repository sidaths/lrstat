import type { AliasRule, CleanupRules, FieldCleanupRules, RegexRule } from '../types/photo';
import { isCleanupTimestamp } from './cleanupTimestamps';
import { createDefaultCleanupRules, parseCropFactorValue } from './defaultCleanupRules';
import { sqlQuote } from './sqlQuote';

const fields: Record<keyof CleanupRules, string> = {
  camera: 'Camera', cameraBrand: 'Camera brand', country: 'Country',
  lens: 'Lens', lensBrand: 'Lens brand', cropFactor: 'Crop factor',
};

function text(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('\0');
}

interface RuleProblem {
  key: keyof CleanupRules;
  group: keyof FieldCleanupRules;
  index: number;
  reason: string;
  diagnostic?: string;
}

// Only a catalog load can offer recovery. Edits and JSON imports must still
// reject this error. Use positions, since inherited rules can share IDs.
export class InvalidCleanupRules extends Error {
  constructor(readonly problems: RuleProblem[]) {
    super(problems.map(p => p.diagnostic ? `${p.reason} ${p.diagnostic}` : p.reason).join(' '));
  }

  disableInvalid(rules: CleanupRules): CleanupRules {
    const copy = structuredClone(rules);
    for (const { key, group, index } of this.problems) {
      copy[key][group]![index].enabled = false;
    }
    return copy;
  }
}

// An inherited pattern can invalidate the whole catalog after a long scan.
// Plain renames and disabled patterns don't justify starting DuckDB early.
export function needsCleanupPreflight(rules: CleanupRules): boolean {
  if (rules.cropFactor.aliases.some(rule => rule.enabled && parseCropFactorValue(rule.to) === null)) {
    return true;
  }
  const defaults = createDefaultCleanupRules();
  return (Object.keys(fields) as (keyof CleanupRules)[]).some(key =>
    (['regexes', 'postRegexes'] as const).some(group =>
      rules[key][group]?.some(rule => rule.enabled &&
        !defaults[key][group]?.some(base => base.pattern === rule.pattern))
    )
  );
}

// Check the imported shape before normalization can silently substitute defaults.
// Disabled patterns may have unfinished syntax, but must still be editable.
export function checkCleanupInput(rules: Partial<CleanupRules>, problems?: RuleProblem[]): void {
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
      for (const [index, rule] of (list as Partial<AliasRule & RegexRule>[]).entries()) {
        const alias = group === 'aliases';
        const from = alias ? rule?.from : rule?.pattern;
        const to = alias ? rule?.to : rule?.replacement;
        if (!text(rule?.id) || !rule.id || typeof rule.enabled !== 'boolean'
          || !text(from) || !from.trim() || !text(to) || (alias && !to.trim())) {
          throw new Error(`${fields[key]} has an invalid ${alias ? 'alias' : 'pattern'}.`);
        }
        if (rule.updatedAt !== undefined && !isCleanupTimestamp(rule.updatedAt)) {
          throw new Error(`${fields[key]} has an invalid rule timestamp.`);
        }
        if (key === 'cropFactor' && rule.enabled && parseCropFactorValue(to) === null) {
          const reason = `Invalid crop factor for "${from}".`;
          if (!problems) throw new Error(reason);
          problems.push({ key, group, index, reason });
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
  const problems: RuleProblem[] = [];
  checkCleanupInput(rules, problems);
  const checks: { problem: RuleProblem; expression: string }[] = [];
  for (const key of Object.keys(fields) as (keyof CleanupRules)[]) {
    const field = rules[key];
    for (const group of ['regexes', 'postRegexes'] as const) {
      const usesJS = key === 'cropFactor' || (group === 'regexes' && (key === 'lensBrand' || key === 'lens'));
      for (const [index, rule] of (field[group] ?? []).entries()) {
        if (!rule.enabled) continue;
        const label = `${fields[key]} pattern "${rule.pattern}"`;
        if (usesJS) {
          try {
            new RegExp(rule.pattern);
          } catch {
            problems.push({ key, group, index, reason: `${label} is invalid in JavaScript.` });
            continue;
          }
        }
        if (key !== 'cropFactor') {
          checks.push({
            problem: { key, group, index, reason: `${label} is unsupported by DuckDB.` },
            expression: `regexp_matches('', ${sqlQuote(rule.pattern)})`,
          });
        }
      }
    }
  }
  if (checks.length) {
    try {
      // One worker round trip on the normal path. Diagnose individually on error.
      await query('SELECT ' + checks.map(check => check.expression).join(', '));
    } catch (error) {
      const previous = problems.length;
      for (const { expression, problem } of checks) {
        try {
          await query('SELECT ' + expression);
        } catch (cause) {
          // Worker, memory and connection failures do not identify a bad
          // pattern. DuckDB reports RE2 syntax failures as invalid input.
          const message = cause instanceof Error ? cause.message : String(cause);
          const marker = 'Invalid Input Error:';
          const at = message.indexOf(marker);
          if (at === -1) throw cause;
          const [diagnostic] = message.slice(at + marker.length).trimStart().split(/\r?\n/);
          problems.push({ ...problem, diagnostic: diagnostic.startsWith('LINE ') ? undefined : diagnostic });
        }
      }
      if (problems.length === previous) throw error;
    }
  }
  if (problems.length) throw new InvalidCleanupRules(problems);
}
