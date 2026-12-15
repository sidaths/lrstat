import { expect, it } from 'vitest';
import { InvalidCleanupRules, needsCleanupPreflight, validateCleanupRules } from '../cleanupValidation';
import { createDefaultCleanupRules } from '../defaultCleanupRules';

it('keeps first import lazy for defaults, simple aliases and disabled patterns', () => {
  const rules = createDefaultCleanupRules();
  expect(needsCleanupPreflight(rules)).toBe(false);
  rules.camera.aliases.push({ id: 'user', from: 'Old', to: 'New', enabled: true });
  rules.lens.postRegexes!.push({ id: 'draft', pattern: '[', replacement: '', enabled: false });
  expect(needsCleanupPreflight(rules)).toBe(false);
  rules.lens.postRegexes![0].enabled = true;
  expect(needsCleanupPreflight(rules)).toBe(true);
});

it('disables only the invalid positions, even if inherited IDs are repeated', async () => {
  const rules = createDefaultCleanupRules();
  rules.cropFactor.aliases.push(
    { id: 'same', from: 'A', to: '1.5', enabled: true },
    { id: 'same', from: 'B', to: 'invalid', enabled: true },
  );
  expect(needsCleanupPreflight(rules)).toBe(true);
  rules.lens.regexes.push({ id: 'invalid', pattern: '[', replacement: '', enabled: true });
  const original = structuredClone(rules);
  const failure: unknown = await validateCleanupRules(rules, async () => {}).catch(error => error);
  if (!(failure instanceof InvalidCleanupRules)) throw new Error('Expected a recoverable rule error');
  const recovered = failure.disableInvalid(rules);
  expect(rules).toEqual(original);
  original.cropFactor.aliases[1].enabled = false;
  original.lens.regexes.at(-1)!.enabled = false;
  expect(recovered).toEqual(original);
  await validateCleanupRules(recovered, async () => {});
});

it('does not blame a rule when the worker itself fails', async () => {
  const failure = new Error('Out of Memory Error');
  await expect(validateCleanupRules(createDefaultCleanupRules(), async () => {
    throw failure;
  })).rejects.toBe(failure);
});
