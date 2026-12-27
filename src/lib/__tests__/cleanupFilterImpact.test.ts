import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules, withExactMapping } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { applySavedFilterRepairs, formatActiveFilterMergeWarning, planRenameFilterCheck } from '../cleanupFilterImpact';
import { trackFilterGains } from '../cleanupFilterQueries';
import { previewReview, queryReviewValues } from '../cleanupReview';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { filterKey } from '../urlState';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const rules = createDefaultCleanupRules();
const defaults = createDefaultFilters();
const model = 'Canon EF 50mm f/1.8 STM';
const decision = {
  id: 'one', enabled: true, cameraRaw: 'Body A', lensRaw: 'Manual lens', model, brand: 'Canon',
};
let engine: DuckDbEngine;
let destination: string;
let source: string;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  // Two manual entries on body 1 in different years. Another body shares
  // the raw name. A fourth manual entry is a copy excluded by default.
  [model, 'Manual lens', 'Manual lens', 'Manual lens', 'Manual lens'].forEach((raw, i) =>
    encoder.append({
      ...photo, id: i + 1, camera_raw: 'Body A', camera_sn: i === 3 ? '2' : '1',
      capture_time: i === 0 || i === 2 ? '2023-06-01T10:00:00' : '2022-06-01T10:00:00',
      is_virtual_copy: i === 4, lens_raw: raw, country_raw: i === 0 ? 'France' : 'UK',
    }));
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  const rows = await queryReviewValues(engine, 'lens', rules, []);
  destination = rows.find(row => row.raw === model)!.name;
  source = rows.find(row => row.raw === 'Manual lens')!.name;
  return catalog.close;
});

beforeEach(() => engine.applyCleanupRules(rules));

it('counts newly matching entries across a scoped split, undo and redo', async () => {
  const scoped = { ...decision, body: '1', to: '2022-12-31' };
  const filters = { ...defaults, lenses: [destination] };
  const apply = () => engine.applyCleanupRules(rules, [scoped]);
  const gain = [{ name: destination, label: 'lens', count: 1 }];
  expect(await engine.queryFilterCount(filters)).toBe(1);
  expect(await engine.trackCleanupEdit('lens', filters, apply)).toEqual(gain);
  expect(await engine.queryFilterCount(filters)).toBe(2);
  const undo = await engine.trackCleanupEdit('lens', { ...defaults, lenses: [source] },
    () => engine.applyCleanupRules(rules));
  expect(undo).toEqual([{ name: source, label: 'lens', count: 1 }]);
  expect(await engine.trackCleanupEdit('lens', filters, apply)).toEqual(gain);
  expect(formatActiveFilterMergeWarning(gain)).toBe(`Cleanup added 1 item to the lens filter — ${destination}.`);
});

it('respects dates and excludes copies when a filter gains items', async () => {
  const filters = { ...defaults, lenses: [destination], years: [2022] };
  expect(await engine.trackCleanupEdit('lens', filters, () => engine.applyCleanupRules(rules, [decision])))
    .toEqual([{ name: destination, label: 'lens', count: 2 }]);
});

it('detects entries leaving the selection through a new exclusion match', async () => {
  const filters = { ...defaults, excludedLenses: [destination] };
  expect(await engine.trackCleanupEdit('lens', filters, () => engine.applyCleanupRules(rules, [decision])))
    .toEqual([{ name: destination, label: 'excluded lens', count: 3 }]);
});

it('includes a brand gained through a model decision', async () => {
  const filters = { ...defaults, lensBrands: ['Canon'] };
  expect(await engine.trackCleanupEdit('lens', filters, () => engine.applyCleanupRules(rules, [decision])))
    .toEqual([{ name: 'Canon', label: 'lens brand', count: 3 }]);
});

it('keeps a destination silent if both labels were already included', async () => {
  const filters = { ...defaults, lenses: [source, destination] };
  expect(await engine.trackCleanupEdit('lens', filters, () => engine.applyCleanupRules(rules, [decision])))
    .toEqual([]);
});

it('uses the active country and camera predicates together', async () => {
  const rows = await queryReviewValues(engine, 'country', rules, []);
  const key = rows.find(row => row.raw === 'UK')!.key;
  const edit = withExactMapping(rules, 'country', key, 'France');
  const filters = { ...defaults, countries: ['France'], cameras: ['Body A'] };
  expect(await engine.trackCleanupEdit('country', filters, () => engine.applyCleanupRules(edit)))
    .toEqual([{ label: 'country', name: 'France', count: 3 }]);
});

it('checks an exact lens rename against inclusion and exclusion scopes without publishing it', async () => {
  const rows = await queryReviewValues(engine, 'lens', rules, []);
  const renamed = 'Proof lens';
  const target = rows.find(row => row.raw === 'Manual lens')!;
  const preview = await previewReview(engine, 'lens', rules, rows, [], target.key, renamed);
  const active = { ...defaults, lenses: [source], years: [2022] };
  const excluded = { ...defaults, excludedLenses: [source], years: [2022] };
  const plan = planRenameFilterCheck('lens', preview, { active, saved: [{ id: '1', name: 'Without manual', filterKey: filterKey(excluded) }] });
  expect(await engine.checkRenameFilterMatches(preview.rules, [], [], plan)).toEqual([
    { before: 2, after: 0, repaired: 2 }, { before: 0, after: 2, repaired: 0 },
  ]);
  expect(await engine.queryFilterCount(active)).toBe(2);
  expect(await engine.queryFilterCount(excluded)).toBe(0);
  expect((await queryReviewValues(engine, 'lens', rules, [])).find(row => row.raw === 'Manual lens')?.name).toBe(source);
});

it('rejects a same-count repair that changes matching items', async () => {
  const rows = await queryReviewValues(engine, 'country', rules, []);
  const country = rows.find(row => row.raw === 'UK')!;
  const preview = await previewReview(engine, 'country', rules, rows, [], country.key, 'Proof UK');
  const active = { ...defaults, countries: [country.name], years: [2023] };
  const plan = planRenameFilterCheck('country', preview, { active, saved: [] });
  const [scope] = plan.scopes;
  // Both filters count one photo, from distinct countries.
  scope.repair = { before: { countries: [country.name] }, after: { countries: ['France'] } };
  expect(await engine.queryFilterCount({ ...active, ...scope.repair.after })).toBe(1);
  expect(await engine.checkRenameFilterMatches(preview.rules, [], [], plan)).toEqual([
    { before: 1, after: 0, repaired: undefined },
  ]);
});

it('counts the effect of a country merge and withholds repair', async () => {
  const rows = await queryReviewValues(engine, 'country', rules, []);
  const country = rows.find(row => row.raw === 'UK')!;
  const preview = await previewReview(engine, 'country', rules, rows, [], country.key, 'France');
  const active = { ...defaults, countries: [country.name] };
  const plan = planRenameFilterCheck('country', preview, { active, saved: [] });
  expect(plan.mapping).toBeUndefined();
  expect(await engine.checkRenameFilterMatches(preview.rules, [], [], plan)).toEqual([
    { before: 3, after: 0, repaired: undefined },
  ]);
});

it('withholds duplicate saved filters and protects newer keys at publication', async () => {
  const rows = await queryReviewValues(engine, 'country', rules, []);
  const country = rows.find(row => row.raw === 'UK')!;
  const preview = await previewReview(engine, 'country', rules, rows, [], country.key, 'Proof UK');
  const active = { ...defaults, countries: [country.name] };
  const before = filterKey(active);
  const after = filterKey({ ...active, countries: ['Proof UK'] });
  const original = { id: '1', name: 'UK', filterKey: before };
  const destination = { id: '2', name: 'Proof UK', filterKey: after };
  const saved = [original, destination];
  const plan = planRenameFilterCheck('country', preview, { active, saved });
  expect(plan.scopes.map(scope => !!scope.repair)).toEqual([true, false, false]);
  const repair = { id: original.id, name: original.name, before, after };
  expect(() => applySavedFilterRepairs(saved, [repair])).toThrow(/matching saved filters/);
  expect(() => applySavedFilterRepairs([{ ...original, filterKey: '' }], [repair])).toThrow(/changed/);
  const other = { ...destination, filterKey: '' };
  const updated = applySavedFilterRepairs([original, other], [repair]);
  expect(updated[0]).toEqual({ ...original, filterKey: after });
  expect(updated[1]).toBe(other);
});

it('captures no receipt for a later selection and skips unnecessary reads', async () => {
  const query = vi.fn();
  const apply = vi.fn(async () => {});
  expect(await trackFilterGains('lens', defaults, query, apply)).toEqual([]);
  expect(await trackFilterGains('cropFactor', { ...defaults, cameras: ['A'] }, query, apply)).toEqual([]);
  expect(query).not.toHaveBeenCalled();
  expect(apply).toHaveBeenCalledTimes(2);
});

it.each(['before', 'after'] as const)('keeps the edit when the %s comparison fails', async phase => {
  const query = vi.fn(async () => []);
  if (phase === 'after') query.mockResolvedValueOnce([]);
  query.mockRejectedValueOnce(new Error('read failed'));
  const apply = vi.fn(async () => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    expect(await trackFilterGains('camera', { ...defaults, cameras: ['A'] }, query, apply)).toEqual([]);
    expect(apply).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
  } finally {
    warn.mockRestore();
  }
});

it('drops temporary data and preserves the real save error', async () => {
  const query = vi.fn(async () => []);
  const apply = async () => { throw new Error('save failed'); };
  await expect(trackFilterGains('camera', { ...defaults, excludedCameras: ['A'] }, query, apply))
    .rejects.toThrow('save failed');
  expect(query).toHaveBeenLastCalledWith('DROP TABLE IF EXISTS before_cleanup');
});
