import { expect, it, vi } from 'vitest';
import type { LensDecision, LensProfile } from '../../types/photo';
import { migrateCatalogCleanup } from '../catalogCleanup';
import { decisionsFor, type Catalog } from '../catalogSources';
import { createDefaultWorkspace } from '../workspaceStore';

const catalogId = 'f'.repeat(64);
const name = 'Archive.lrcat';
const catalog: Catalog = {
  id: 'a'.repeat(64), bytes: new Uint8Array(), sample: false, source: 'lightroom',
  metadata: {
    catalogId, sourceFileName: name, ingestedAt: '2026-12-20T01:02:03.000Z',
    totalRows: 12, photoCount: 12, videoCount: 0, withGpsCount: 0, withoutGpsCount: 12, parquetBytes: 1,
  },
};
const choice: LensDecision = {
  id: '1', enabled: true, cameraRaw: 'Test', lensRaw: '35mm', body: 'Body A', model: 'Prime',
};
const second = { ...choice, id: '2', body: 'Body B' };
const legacy: LensProfile = { name, snapshotId: 'b'.repeat(64), decisions: [choice, second] };
const previewLensDecisions = vi.fn(async (choices: readonly LensDecision[]) => choices.map(c => c.body === 'absent' ? 0 : 1));
const engine = { previewLensDecisions };

it('migrates matching scopes once, consolidates old scans and omits conflicts and unmatched rows', async () => {
  const incompatible = { ...choice, body: 'absent', id: '3' };
  const updated = { ...second, model: 'Different' };
  const additional = { ...choice, id: '4', body: undefined, lensRaw: '50mm', model: undefined, unresolved: true };
  const older = { ...legacy, snapshotId: 'c'.repeat(64), decisions: [choice, updated, additional, incompatible] };
  const unrelated = { ...legacy, name: 'Other.lrcat', snapshotId: 'e'.repeat(64) };
  const workspace = { ...createDefaultWorkspace(), lensProfiles: [legacy, older, unrelated] };
  const before = structuredClone(workspace);
  const next = await migrateCatalogCleanup(engine, catalog, workspace);
  expect(next.lensProfiles).toEqual([
    { ...legacy, snapshotId: catalog.id, catalogId, itemCount: 12, decisions: [choice, additional] }, unrelated,
  ]);
  expect(next.cleanupRules).toBe(workspace.cleanupRules);
  expect(workspace).toEqual(before);
  const rescan = { ...catalog, id: 'd'.repeat(64) };
  expect(decisionsFor(rescan, next.lensProfiles)).toEqual([choice, additional]);
  expect(await migrateCatalogCleanup(engine, rescan, next)).toBe(next);
  expect(previewLensDecisions).toHaveBeenCalledTimes(1);
});

it('does not infer a link from a name, one camera serial, placeholder values or a different known catalog', async () => {
  for (const body of [undefined, 'Body A', 'Unknown', '0000', 'absent']) {
    const other = { ...second, body, lensRaw: 'Different report' };
    const workspace = { ...createDefaultWorkspace(), lensProfiles: [{ ...legacy, decisions: [choice, other] }] };
    expect(await migrateCatalogCleanup(engine, catalog, workspace)).toBe(workspace);
  }
  const workspace = { ...createDefaultWorkspace(), lensProfiles: [legacy] };
  const duplicate = { ...legacy, snapshotId: 'd'.repeat(64), catalogId: 'e'.repeat(64) };
  const ambiguous = { ...workspace, lensProfiles: [duplicate, legacy] };
  expect(await migrateCatalogCleanup(engine, catalog, ambiguous)).toBe(ambiguous);
  for (const patch of [{ sample: true }, { id: '' }, { metadata: { ...catalog.metadata, catalogId: undefined } }]) {
    expect(await migrateCatalogCleanup(engine, { ...catalog, ...patch }, workspace)).toBe(workspace);
  }
});

it('accepts exact bytes even with a custom profile name, without losing a dormant scope', async () => {
  const decisions = [{ ...choice, body: 'absent', enabled: false }];
  const exact = { ...legacy, snapshotId: catalog.id, name: 'My lenses', decisions };
  const workspace = { ...createDefaultWorkspace(), lensProfiles: [exact] };
  const next = await migrateCatalogCleanup(engine, catalog, workspace);
  expect(next.lensProfiles).toEqual([{ ...exact, catalogId, itemCount: 12 }]);
});

it('never lets later serial matches displace a saved catalog choice', async () => {
  const linked = { ...legacy, catalogId, snapshotId: 'c'.repeat(64), decisions: [{ ...choice, model: 'Edited' }] };
  const workspace = { ...createDefaultWorkspace(), lensProfiles: [linked, legacy] };
  const preview = vi.fn();
  expect(await migrateCatalogCleanup({ previewLensDecisions: preview }, catalog, workspace)).toBe(workspace);
  expect(preview).not.toHaveBeenCalled();
  expect(decisionsFor(catalog, workspace.lensProfiles)).toEqual(linked.decisions);
});
