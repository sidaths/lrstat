import { expect, it } from 'vitest';
import type { LensDecision, LensProfile } from '../../types/photo';
import { compactLensProfiles } from '../compactLensProfiles';
import { validateLensDecisions } from '../lensProfiles';

const catalogId = 'f'.repeat(64);
const first = '2026-01-02T03:04:05.678Z';
const later = '2026-01-03T03:04:05.678Z';
const prime: LensDecision = {
  id: 'prime', enabled: true, cameraRaw: 'Body X', lensRaw: '35mm', model: 'Studio prime',
};

function profile(id: string, decisions: LensDecision[], scanAt?: string): LensProfile {
  return { snapshotId: id.repeat(64), catalogId, name: 'Archive', decisions, scanAt };
}

it('leaves isolated and untagged profiles intact even with identical names and reports', () => {
  const inactive = { ...prime, id: 'disabled', enabled: false };
  const isolated = [
    profile('1', [prime, inactive]),
    { ...profile('2', [prime]), catalogId: 'e'.repeat(64) },
    { ...profile('3', [prime]), catalogId: undefined },
    { ...profile('4', [prime]), catalogId: undefined },
  ];
  expect(compactLensProfiles(isolated)).toBe(isolated);
  const merged = compactLensProfiles([...isolated, profile('5', [{ ...prime, id: 'copy' }])]);
  expect(merged).toHaveLength(isolated.length);
  expect(merged[0].decisions).toEqual([prime, inactive]);
  isolated.slice(1).forEach((p, i) => expect(merged[i + 1]).toBe(p));
});

it('uses the last scan for display and actual edit times to resolve identical scopes', () => {
  const edited = { ...prime, updatedAt: later };
  const old = profile('a', [edited], first);
  const copy = profile('b', [{ ...prime, id: 'copy', model: ' Studio prime ' }]);
  const recent = {
    ...profile('c', [{ ...prime, model: 'Previous name', updatedAt: first }], later),
    name: 'Renamed catalog', itemCount: 30,
  };
  for (const input of [[old, copy, recent], [recent, old, copy], [copy, recent, old]]) {
    const before = structuredClone(input);
    const result = compactLensProfiles(input);
    expect(result).toEqual([{ ...recent, decisions: [edited] }]);
    expect(compactLensProfiles(result)).toBe(result);
    expect(input).toEqual(before);
  }
});

it.each([[undefined, undefined], [first, undefined], [later, later]])(
  'discards competing assignments when their edit times are %s and %s', (one, two) => {
    const separate = { ...prime, id: 'other', cameraRaw: 'Body Y', model: undefined, unresolved: true };
    const [result] = compactLensProfiles([
      profile('a', [{ ...prime, updatedAt: one }, separate], first),
      profile('b', [{ ...prime, updatedAt: two, model: 'Other prime' }], later),
      profile('c', [{ ...prime, updatedAt: first, model: undefined, brand: 'Earlier brand' }]),
    ]);
    expect(result.decisions).toEqual([separate]);
  },
);

it('keeps a disable in ambiguous versions and accepts only a demonstrably later re-enable', () => {
  const disabled = { ...prime, enabled: false, updatedAt: first };
  for (const updatedAt of [undefined, first, later]) {
    const active = { ...prime, updatedAt };
    const [result] = compactLensProfiles([profile('a', [disabled], first), profile('b', [active], later)]);
    expect(result.decisions).toEqual([updatedAt === later ? active : disabled]);
  }
  const off = { ...disabled, updatedAt: later };
  const [result] = compactLensProfiles([profile('a', [off], first), profile('b', [{ ...prime, updatedAt: first }], later)]);
  expect(result.decisions).toEqual([off]);
});

it('rejects broad and narrow overlaps, including a shared endpoint, without losing disjoint scopes', () => {
  const earlier = { ...prime, body: 'A', to: '2025-01-01', updatedAt: first };
  const laterBody = { ...prime, from: '2025-01-01', updatedAt: later };
  const independent = { ...prime, id: 'independent', body: 'B', to: '2024-12-31' };
  const [result] = compactLensProfiles([profile('a', [earlier, independent]), profile('b', [laterBody])]);
  expect(result.decisions).toEqual([independent]);
});

it('keeps disjoint assignments when versions reused local IDs, reserving existing suffixes', () => {
  const firstBody = { ...prime, body: 'A' };
  const nextBody = { ...prime, body: 'B' };
  const otherLens = { ...prime, id: 'prime-2', lensRaw: '50mm' };
  const a = profile('a', [firstBody], later);
  const b = profile('b', [nextBody, otherLens], first);
  const [result] = compactLensProfiles([b, a]);
  expect(result.decisions).toEqual([firstBody, { ...nextBody, id: 'prime-3' }, otherLens]);
  expect(() => validateLensDecisions(result.decisions)).not.toThrow();
  expect(JSON.stringify(compactLensProfiles([a, b]))).toBe(JSON.stringify([result]));
});
