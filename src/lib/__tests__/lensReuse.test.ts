import { expect, it } from 'vitest';
import type { LensDecision, LensProfile } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { lensScopesOverlap, validateLensDecisions } from '../lensProfiles';
import { copyLensDecisions, previewLensReuse } from '../lensReuse';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const choice: LensDecision = {
  id: '1', cameraRaw: 'D800', lensRaw: '35mm', enabled: true, model: 'My prime',
};
const source: LensProfile = { name: 'Archive', snapshotId: 'a'.repeat(64), decisions: [choice] };
const target: LensProfile = { name: 'Archive', snapshotId: 'b'.repeat(64), decisions: [] };

it('compares enabled decisions against exact recorded keys, including wildcard bodies and inclusive dates', () => {
  const end = { ...choice, body: 'B1', to: '2022-05-01' };
  const start = { ...choice, id: '2', from: '2022-05-01', brand: 'New' };
  for (const other of [start, { ...start, body: 'B1' }]) {
    expect(lensScopesOverlap(end, other)).toBe(true);
    expect(lensScopesOverlap(other, end)).toBe(true);
    expect(() => validateLensDecisions([end, other])).toThrow(/overlap/);
  }
  for (const patch of [{ body: 'B2' }, { from: '2022-05-02' }, { cameraRaw: 'D700' }, { lensRaw: '35 mm' }]) {
    const other = { ...start, ...patch };
    expect(lensScopesOverlap(end, other)).toBe(false);
    expect(() => validateLensDecisions([end, other])).not.toThrow();
  }
});

it('copies only selected compatible decisions and preserves the source, disabled rows and existing IDs', async () => {
  const encoder = createPhotoArrowAccumulator();
  const photos = createAnalyticsCatalog();
  ['B1', 'B1', 'B2', 'B3', 'B4', 'B5'].forEach((camera_sn, i) => {
    encoder.append({ ...photos[i], camera_sn, camera_raw: choice.cameraRaw, lens_raw: choice.lensRaw });
  });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const earlier = { ...source, decisions: [
      { ...choice, body: 'B1', from: '2022-01-05', to: '2022-01-20' },
      { ...choice, id: '2', body: 'B2', model: undefined, unresolved: true },
      { ...choice, id: '3', body: 'B3' },
      { ...choice, id: '4', body: 'B4', model: undefined, brand: 'My brand' },
      { ...choice, id: '5', body: 'B5', to: '2022-12-31' },
      { ...choice, id: '6', body: 'B6', enabled: false },
    ] };
    const current = { ...target, decisions: [
      { ...choice, body: 'B1', enabled: false },
      { ...earlier.decisions[1], id: 'here' },
      { ...choice, id: 'before', body: 'B3', to: '2022-02-28', model: 'Older lens' },
      { ...choice, id: 'after', body: 'B3', from: '2022-03-01', model: 'Newer lens' },
    ] };
    await engine.applyCleanupRules(createDefaultCleanupRules(), current.decisions);
    const untouched = structuredClone([earlier, current]);
    const rows = await previewLensReuse(engine, earlier, current);
    expect(rows.map(r => [r.decision.id, r.status, r.count])).toEqual([
      ['1', 'Compatible', 2], ['2', 'Already present', 1], ['3', 'Conflict', 1],
      ['4', 'Compatible', 1], ['5', 'No match', 0],
    ]);
    expect(rows[2].overlaps).toEqual(current.decisions.slice(2));
    const next = copyLensDecisions(current.decisions, rows, new Set(['1', '2', '3', '4', '5', '6']));
    expect(next).toHaveLength(6);
    expect(next.slice(0, 4)).toEqual(current.decisions);
    expect(next[4]).toEqual({ ...earlier.decisions[0], id: expect.any(String) });
    expect(next[5]).toEqual({ ...earlier.decisions[3], id: expect.any(String) });
    expect(next[4].id).not.toBe(earlier.decisions[0].id);
    expect(next[5].id).not.toBe(earlier.decisions[3].id);
    expect(() => validateLensDecisions(next)).not.toThrow();
    expect([earlier, current]).toEqual(untouched);
    const copied = await previewLensReuse(engine, earlier, { ...current, decisions: next });
    expect(copied.filter(row => row.status === 'Already present')).toHaveLength(3);
    expect(copyLensDecisions(current.decisions, rows, new Set(['4']))).toHaveLength(5);
  } finally { close(); }
});

it('treats different scopes as conflicts even when the assigned names happen to match', async () => {
  const engine = { previewLensDecisions: async () => [2] };
  for (const patch of [{ body: 'B1' }, { from: '2019-01-01' }, { brand: 'New brand' }]) {
    const current = { ...target, decisions: [{ ...choice, ...patch }] };
    const [row] = await previewLensReuse(engine, source, current);
    expect(row.status).toBe('Conflict');
  }
});
