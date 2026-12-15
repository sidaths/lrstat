import type { AliasRule, CleanupRules, FieldCleanupRules, RegexRule } from '../types/photo';
import { parseCropFactorValue, withExactMapping } from './defaultCleanupRules';

export type RuleDraft = { from: string; to: string };

export function ruleFields(rule: AliasRule | RegexRule): RuleDraft {
  return 'from' in rule ? { from: rule.from, to: rule.to } : { from: rule.pattern, to: rule.replacement };
}

// "Add" updates the first active mapping for a key. "Edit" targets just
// the row the user chose, including a disabled duplicate in an import.
export function withRuleDraft(
  rules: CleanupRules, field: keyof CleanupRules, section: keyof FieldCleanupRules,
  draft: RuleDraft, original?: AliasRule | RegexRule,
): CleanupRules {
  const current = rules[field];
  if (original && !current[section]?.some(rule => rule === original)) {
    throw new Error('This rule has changed. Reopen it to edit the current version.');
  }
  const aliases = section === 'aliases';
  // Imported aliases can contain literal whitespace. Normalize only the
  // edited fields, and leave an untouched disabled crop target unfinished.
  const before = original && ruleFields(original);
  const from = aliases && draft.from !== before?.from ? draft.from.trim() : draft.from;
  let to = aliases && draft.to !== before?.to ? draft.to.trim() : draft.to;
  if (!from.trim() || (aliases && !to.trim())) throw new Error('Enter both an exact match and a value.');
  if (field === 'cropFactor' && to !== before?.to) {
    const factor = parseCropFactorValue(to);
    if (factor === null) throw new Error('Enter a valid crop factor greater than 0.1 and at most 30, such as 1.5×.');
    to = String(factor);
  }
  if (before && from === before.from && to === before.to) return rules;
  if (aliases) {
    if (!original) return withExactMapping(rules, field, from, to);
    if (from !== before?.from && current.aliases.some(rule => rule.from === from)) {
      throw new Error('An exact rule already exists for this value. Edit that rule or choose a different match.');
    }
    const next = current.aliases.map(rule => rule === original ? { ...rule, from, to } : rule);
    return { ...rules, [field]: { ...current, aliases: next } };
  }

  // Whitespace and empty replacements are significant in both regex stages.
  const patterns = current[section] ?? [];
  const kind = section === 'postRegexes' ? 'post-rx' : 'rx';
  const next = original
    ? patterns.map(rule => rule === original ? { ...rule, pattern: from, replacement: to } : rule)
    : [...patterns, { id: `${field}-${kind}-${Date.now()}`, pattern: from, replacement: to, enabled: true }];
  return { ...rules, [field]: { ...current, [section]: next } };
}
