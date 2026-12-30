import type { AliasRule, CleanupRules, FieldCleanupRules, RegexRule } from '../types/photo';

export function isCleanupTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24 || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

type Rule = AliasRule | RegexRule;

export function sameRuleValues(a: Rule, b: Rule): boolean {
  return a.enabled === b.enabled && ('from' in a
    ? 'from' in b && a.from === b.from && a.to === b.to
    : 'pattern' in b && a.pattern === b.pattern && a.replacement === b.replacement);
}

// Stamp a saved edit, never a preview. The editors preserve untouched objects
// when inserting or removing rows. Imported rules can share the same ID.
export function stampCleanupEdit(
  before: CleanupRules, next: CleanupRules, field: keyof CleanupRules,
  kind: keyof FieldCleanupRules | 'rename', updatedAt = new Date().toISOString(),
): CleanupRules {
  const group = kind === 'rename' ? 'aliases' : kind;
  const previous = before[field][group] ?? [];
  const entries = next[field][group];
  if (!entries || entries === previous) return next;
  const originals = new Set<Rule>(previous);
  const stamped = entries.map((rule, index) => {
    if (originals.has(rule)) return rule;
    const old = previous[index];
    if (old?.id === rule.id && sameRuleValues(old, rule)) return old;
    return { ...rule, updatedAt };
  });
  return { ...next, [field]: { ...next[field], [group]: stamped } };
}
