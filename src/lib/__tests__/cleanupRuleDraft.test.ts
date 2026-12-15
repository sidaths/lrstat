import { expect, it } from 'vitest';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { withRuleDraft } from '../cleanupRuleDraft';

it('edits a specific disabled alias without reactivating it or changing another exact match', () => {
  const rules = createDefaultCleanupRules();
  const old = { id: 'a', from: 'zoom', to: 'A', enabled: false };
  const active = { ...old, id: 'b', enabled: true };
  rules.lensBrand.aliases = [old, active];
  const edit = withRuleDraft(rules, 'lensBrand', 'aliases', { from: 'zoom', to: 'B' }, old);
  expect(edit.lensBrand.aliases).toEqual([{ ...old, to: 'B' }, active]);
  const add = withRuleDraft(rules, 'lensBrand', 'aliases', { from: 'zoom', to: 'C' });
  expect(add.lensBrand.aliases).toEqual([old, { ...active, to: 'C' }]);
  expect(rules.lensBrand.aliases.map(r => r.to)).toEqual(['A', 'A']);
});

it('refuses an edit that would silently shadow another alias', () => {
  const rules = createDefaultCleanupRules();
  const [usa, england] = rules.country.aliases;
  expect(() => withRuleDraft(rules, 'country', 'aliases', { from: usa.from, to: 'Anywhere' }, england))
    .toThrow(/already/);
});

it('applies the crop factor checks to edited mappings and fallback patterns', () => {
  const rules = createDefaultCleanupRules();
  const rule = { id: 'first', enabled: true, pattern: '^Canon', replacement: '1.0' };
  rules.cropFactor.regexes = [rule];
  const draft = withRuleDraft(rules, 'cropFactor', 'regexes', { from: '^Canon EOS', to: '1.50×' }, rule);
  expect(draft.cropFactor.regexes).toEqual([{ ...rule, pattern: '^Canon EOS', replacement: '1.5' }]);
  const alias = { id: 'alias', enabled: true, from: 'EOS', to: '1.6' };
  rules.cropFactor.aliases = [alias];
  expect(() => withRuleDraft(rules, 'cropFactor', 'aliases', { from: 'EOS', to: '0' }, alias))
    .toThrow(/crop factor/);
});

it('preserves a stored alias target verbatim when only its match changes', () => {
  const rules = createDefaultCleanupRules();
  const alias = { id: 'alias', from: 'Recorded camera', to: 'Studio ', enabled: true };
  rules.camera.aliases = [alias];
  const next = withRuleDraft(rules, 'camera', 'aliases', { from: 'New camera', to: alias.to }, alias);
  expect(next.camera.aliases).toEqual([{ ...alias, from: 'New camera' }]);
});

it('edits a disabled crop rule’s match while preserving an unfinished factor', () => {
  const rules = createDefaultCleanupRules();
  const alias = { id: 'alias', from: 'EOS', to: 'unfinished', enabled: false };
  const pattern = { id: 'pattern', pattern: '^EOS', replacement: 'unfinished', enabled: false };
  rules.cropFactor.aliases = [alias];
  rules.cropFactor.regexes = [pattern];
  const next = withRuleDraft(rules, 'cropFactor', 'aliases', { from: 'EOS R5', to: alias.to }, alias);
  expect(next.cropFactor.aliases).toEqual([{ ...alias, from: 'EOS R5' }]);
  const regexEdit = withRuleDraft(rules, 'cropFactor', 'regexes',
    { from: '^EOS R5', to: pattern.replacement }, pattern);
  expect(regexEdit.cropFactor.regexes).toEqual([{ ...pattern, pattern: '^EOS R5' }]);
});

it('returns the original rules when an edit normalizes to the existing values', () => {
  const rules = createDefaultCleanupRules();
  const camera = rules.camera.aliases[0];
  expect(withRuleDraft(rules, 'camera', 'aliases',
    { from: ` ${camera.from} `, to: `${camera.to} ` }, camera)).toBe(rules);
  const crop = { id: 'crop', pattern: '^EOS', replacement: '1.5', enabled: true };
  rules.cropFactor.regexes = [crop];
  expect(withRuleDraft(rules, 'cropFactor', 'regexes', { from: crop.pattern, to: '1.50×' }, crop)).toBe(rules);
});

it('keeps literal replacement whitespace, including an empty replacement', () => {
  const rules = createDefaultCleanupRules();
  const rule = { id: 'post', enabled: true, pattern: 'Corp$', replacement: 'Corporation' };
  rules.lensBrand.postRegexes = [rule];
  for (const to of [' ', ' Optics ', '']) {
    const next = withRuleDraft(rules, 'lensBrand', 'postRegexes', { from: ' Corp$', to }, rule);
    expect(next.lensBrand.postRegexes).toEqual([{ ...rule, pattern: ' Corp$', replacement: to }]);
  }
});
