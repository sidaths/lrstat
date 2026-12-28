import { afterEach, expect, it, vi } from 'vitest';
import type { LensDecision, LensProfile } from '../../types/photo';
import { lensProfileFor, normalizeLensProfiles, snapshotFingerprint, validateLensDecisions } from '../lensProfiles';
import { stampLensDecisions } from '../lensReuse';
import { loadWorkspace, saveWorkspace } from '../workspaceStore';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

const decision: LensDecision = {
  id: 'lens1', enabled: true, cameraRaw: 'Body X', lensRaw: '35mm', model: 'My prime',
};
const profile: LensProfile = {
  snapshotId: 'a'.repeat(64), name: 'Studio', decisions: [decision],
};

afterEach(() => vi.unstubAllGlobals());

it('fingerprints the exact snapshot byte range, including offsets', async () => {
  const bytes = new TextEncoder().encode('xabcx');
  const id = await snapshotFingerprint(bytes.subarray(1, 4));
  expect(id).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  expect(await snapshotFingerprint(bytes.slice(1, 4))).toBe(id);
  expect(await snapshotFingerprint(bytes.subarray(0, 3))).not.toBe(id);
});

it('leaves profiles disconnected if the browser cannot identify the snapshot', async () => {
  vi.stubGlobal('crypto', undefined);
  expect(await snapshotFingerprint(new Uint8Array([1]))).toBe('');
  expect(() => normalizeLensProfiles([{ ...profile, snapshotId: '' }])).toThrow();
});

it('treats both endpoints as inclusive and rejects an overlapping wildcard in either order', () => {
  const first = { ...decision, body: 'A', to: '2024-02-29' };
  const next = { ...decision, id: 'lens2', from: '2024-02-29', model: undefined, brand: 'Acme' };
  expect(() => validateLensDecisions([first, next])).toThrow(/overlap/i);
  expect(() => validateLensDecisions([next, first])).toThrow(/overlap/i);
  expect(() => validateLensDecisions([first, { ...next, from: '2024-03-01' }])).not.toThrow();
  expect(() => validateLensDecisions([first, { ...next, body: 'B' }])).not.toThrow();
  expect(() => validateLensDecisions([first, { ...next, enabled: false }])).not.toThrow();
});

it('keeps raw camera and lens scopes separate, including intentional unknowns', () => {
  const unresolved = { ...decision, id: 'lens2', model: undefined, unresolved: true };
  expect(() => validateLensDecisions([decision, unresolved])).toThrow(/overlap/i);
  expect(() => validateLensDecisions([
    decision, { ...unresolved, cameraRaw: 'Body Y' }, { ...decision, id: 'lens3', lensRaw: '50mm' },
  ])).not.toThrow();
});

it.each([
  { cameraRaw: '' }, { lensRaw: '----' }, { lensRaw: '0.0 mm f/0.0', body: 'A' },
  { body: ' ' }, { from: '2024-1-1' }, { to: '2023-02-29' },
  { from: '2010-01-02', to: '2010-01-01' },
  { model: undefined }, { unresolved: true }, { brand: 42 }, { enabled: 'false' },
])('rejects invalid imported decisions %o', overrides => {
  const decisions = [{ ...decision, ...overrides }];
  expect(() => normalizeLensProfiles([{ ...profile, decisions }])).toThrow();
});

it('rejects malformed profiles, duplicate snapshots and reused decision IDs within a profile', () => {
  expect(normalizeLensProfiles(undefined)).toEqual([]);
  for (const raw of [
    null, {}, [null], [{ ...profile, name: ' ' }], [{ ...profile, decisions: {} }],
    [profile, profile], [{ ...profile, decisions: [decision, { ...decision, enabled: false }] }],
  ]) {
    expect(() => normalizeLensProfiles(raw)).toThrow();
  }
  const copied = { ...profile, snapshotId: 'b'.repeat(64) };
  expect(normalizeLensProfiles([profile, copied])).toEqual([profile, copied]);
});

it('round-trips profiles alongside existing aliases, including disabled assignments', () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key),
  });
  const workspace = workspaceWithLegacyDashboard();
  workspace.cleanupRules.lens.aliases.push({ id: 'mine', from: '35mm', to: 'Prime', enabled: true });
  const disabled = { ...decision, id: 'off', enabled: false, from: '2020-01-01', body: 'A' };
  const lensProfiles = [{
    ...profile, scanAt: '2026-01-03T14:18:09.000Z', itemCount: 300,
    decisions: [decision, disabled],
  }];
  saveWorkspace({ ...workspace, lensProfiles });
  expect(loadWorkspace()).toEqual({ ...workspace, lensProfiles });

  // A damaged profile must not trigger a factory reset of unrelated edits.
  saveWorkspace({ ...workspace, lensProfiles: [{ ...profile, name: '' }] });
  const restored = loadWorkspace();
  expect(restored.lensProfiles).toEqual([]);
  expect(restored.cleanupRules).toEqual(workspace.cleanupRules);
  expect(restored.dashboards[0].charts).toEqual(workspace.dashboards[0].charts);
});

it('ignores invalid scan details while keeping valid legacy decisions', () => {
  const damaged = { ...profile, scanAt: 'invalid timestamp', itemCount: -1 };
  expect(normalizeLensProfiles([damaged])).toEqual([profile]);
  expect(normalizeLensProfiles([damaged], 'restore')).toEqual([profile]);
  expect(normalizeLensProfiles([{ ...profile, itemCount: 0 }])).toEqual([{ ...profile, itemCount: 0 }]);
});

it('dates new, changed and disabled decisions without refreshing old choices on a save', () => {
  const time = '2026-12-22T12:10:03.000Z';
  const later = '2026-12-22T12:10:04.000Z';
  const [saved] = stampLensDecisions([], [decision], time);
  expect(saved.updatedAt).toBe(time);
  const copy = { ...saved, id: 'new', cameraRaw: 'Second' };
  const legacy = { ...decision, id: 'undated', cameraRaw: 'Third' };
  const batch = stampLensDecisions([saved, legacy], [{ ...decision }, copy, legacy], later);
  expect(batch).toEqual([saved, copy, legacy]);
  expect(batch[0]).toBe(saved);
  for (const change of [{ model: 'Revised' }, { body: 'A' }, { enabled: false }]) {
    expect(stampLensDecisions(batch, [{ ...saved, ...change }], later)[0].updatedAt).toBe(later);
  }
  const damaged = [{ ...profile, decisions: [{ ...saved, updatedAt: '2025-02-30T12:10:04.000Z' }] }];
  expect(() => normalizeLensProfiles(damaged)).toThrow();
  expect(normalizeLensProfiles(damaged, 'restore')).toEqual([profile]);
});

it('shares a profile across recognized scans and isolates unidentifiable or unrelated catalogs', () => {
  const catalogId = 'd'.repeat(64);
  const other = 'e'.repeat(64);
  const scan = 'b'.repeat(64);
  const linked = { ...profile, catalogId };
  expect(lensProfileFor([linked], scan, catalogId)).toBe(linked);
  expect(lensProfileFor([linked], scan, other)).toBeUndefined();
  expect(lensProfileFor([linked], '', catalogId)).toBeUndefined();
  expect(lensProfileFor([linked], scan)).toBeUndefined();
  expect(lensProfileFor([profile], scan, catalogId)).toBeUndefined();
  expect(lensProfileFor([profile], profile.snapshotId)).toBe(profile);
  expect(normalizeLensProfiles([linked])).toEqual([linked]);
  const invalid = [{ ...profile, catalogId: 'bad' }];
  expect(() => normalizeLensProfiles(invalid)).toThrow(/identity/);
  expect(normalizeLensProfiles(invalid, 'restore')).toEqual([profile]);
});
