import { afterAll, beforeAll, expect, it } from 'vitest';
import { Bool, tableFromIPC, tableToIPC, vectorFromArray } from 'apache-arrow';
import type { DimensionKey, ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { explorerCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

let catalog: Awaited<ReturnType<typeof openAnalyticsCatalog>>;
const filters = createDefaultFilters();
const table: ExplorerChartConfig = {
  ...DEFAULT_EXPLORER_CONFIG,
  chartType: 'table',
  breakdownDim: 'none',
};

beforeAll(async () => {
  const [canon, nikon, , otherNikon] = createAnalyticsCatalog();
  const lensCase = { ...canon, face_count: 0 };
  const photos = createPhotoArrowAccumulator();
  photos.append({ ...canon, is_edited: true, edit_state: 'Adjusted', has_profile_corrections: true });
  photos.append({ ...nikon, has_ca_removal: true });
  photos.append(otherNikon);
  photos.append({ ...lensCase, id: 20, lens_raw: '', focal_length: null, edit_state: 'Reset' });
  photos.append({ ...lensCase, id: 21, lens_raw: '20-40mm F4' });
  photos.append({
    ...lensCase, id: 22, lens_raw: 'Assigned 50mm', is_edited: true, edit_state: 'Adjusted', has_ca_removal: true,
  });
  photos.append({ ...lensCase, id: 23, camera_raw: 'DSC-RX100', lens_raw: '28-100mm F1.8-4.9' });
  photos.append({ ...lensCase, id: 24, lens_raw: 'Vintage 40mm' });
  photos.append({ ...canon, id: 25, is_virtual_copy: true, is_edited: true, edit_state: 'Adjusted' });
  // Imported snapshots can carry a null flag even though Lightroom ingest
  // currently writes explicit booleans.
  const records = tableFromIPC(photos.finish());
  const profileFlags = [...records.getChild('has_profile_corrections')!];
  const missingIndex = [...records.getChild('id')!].indexOf(24n);
  profileFlags[missingIndex] = null;
  const snapshot = records.setChild('has_profile_corrections', vectorFromArray(profileFlags, new Bool()));
  catalog = await openAnalyticsCatalog(tableToIPC(snapshot, 'stream'));
  const rules = createDefaultCleanupRules();
  rules.cropFactor.aliases.push({ id: 'crop', from: 'Nikon Z 6', to: '2', enabled: true });
  rules.lensBrand.aliases.push({ id: 'brand', from: 'Vintage 40mm', to: 'Saved Optics', enabled: true });
  await catalog.engine.applyCleanupRules(rules, [
    { id: 'lens', cameraRaw: canon.camera_raw, lensRaw: 'Assigned 50mm', brand: 'Fixture Optics', enabled: true },
  ]);
});

afterAll(() => catalog?.close());

it('shows all 35mm sources and hides missing readings on request', async () => {
  const config = { ...table, xDim: 'focal_length_35mm_source' } as const;
  const rows = await catalog.engine.queryExplorer(config, filters);
  expect(rows.map(row => [row.x_val, row.row_count])).toEqual([
    ['Camera Database', 5], ['Crop Factor Override', 1], ['Native EXIF', 1],
  ]);
  expect(await catalog.engine.queryExplorerPage(config, filters, 0)).toEqual({ rows, totalRows: 3 });

  const showAll = { ...config, hideUnknown: false };
  const all = await catalog.engine.queryExplorer(showAll, filters);
  expect(all.at(-1)).toMatchObject({ x_val: 'Unknown', row_count: 1 });
  expect(explorerCsv(showAll, all, 'photos').split('\n').slice(1)).toEqual([
    '"Camera Database","Total",5,5,photos,,,',
    '"Crop Factor Override","Total",1,1,photos,,,',
    '"Native EXIF","Total",1,1,photos,,,',
    '"Unknown","Total",1,1,photos,,,',
  ]);
});

it('keeps distinct lens resolution outcomes in a breakdown', async () => {
  const config: ExplorerChartConfig = {
    ...table, chartType: 'bar', breakdownDim: 'lens_brand_source',
  };
  const rows = await catalog.engine.queryExplorer(config, filters);
  expect(rows.map(row => [row.series_val, row.row_count])).toEqual([
    ['Confirmed', 3], ['Inferred', 1], ['Missing Lens Description', 1],
    ['Saved Rule', 1], ['Snapshot Decision', 1], ['Unresolved', 1],
  ]);
});

it('keeps missing focal length as its own breakdown when requested', async () => {
  const config = {
    ...table, chartType: 'bar', breakdownDim: 'focal_length_35mm_source',
    showUnknownBreakdown: true, topN: 2,
  } as const;
  const rows = await catalog.engine.queryExplorer(config, filters);
  expect(rows.map(row => [row.series_val, row.row_count])).toEqual([
    ['Camera Database', 5], ['Crop Factor Override', 1], ['Other', 1], ['Unknown', 1],
  ]);
});

it.each<[DimensionKey, [string, number][]]>([
  ['has_profile_corrections', [['Enabled', 1], ['Not Recorded', 6]]],
  ['has_ca_removal', [['Enabled', 2], ['Not Recorded', 6]]],
  ['has_faces', [['Faces Recorded', 1], ['No Faces Recorded', 7]]],
])('counts per-entry flags for %s even with Hide Unknown', async (xDim, expected) => {
  const rows = await catalog.engine.queryExplorer({ ...table, xDim }, filters);
  expect(rows.map(row => [row.x_val, row.row_count])).toEqual(expected);
});

it('keeps missing snapshot flags separate from recorded negatives', async () => {
  const rows = await catalog.engine.queryExplorer({
    ...table, xDim: 'has_profile_corrections', hideUnknown: false,
  }, filters);
  expect(rows.map(row => [row.x_val, row.row_count])).toEqual([
    ['Enabled', 1], ['Not Recorded', 6], ['Unknown', 1],
  ]);
});

it('uses the selected population for Copy Status and Edited Rate', async () => {
  const config = { ...table, xDim: 'is_virtual_copy', metric: 'edited_rate' } as const;
  const originals = await catalog.engine.queryExplorer(config, filters);
  expect(originals).toMatchObject([{ x_val: 'Original', metric_val: 25, row_count: 8 }]);
  const includeCopies = { ...filters, excludeVirtualCopies: false };
  const rows = await catalog.engine.queryExplorer(config, includeCopies);
  expect(rows).toMatchObject([
    { x_val: 'Original', metric_val: 25, row_count: 8 },
    { x_val: 'Virtual Copy', metric_val: 100, row_count: 1 },
  ]);
  expect(explorerCsv(config, rows, 'photos').split('\n').slice(1)).toEqual([
    '"Original","Total",25,8,photos,,8,group',
    '"Virtual Copy","Total",100,1,photos,,1,group',
  ]);

  const unedited = await catalog.engine.queryExplorer(config, { ...includeCopies, editStatus: 'unedited' });
  expect(unedited).toMatchObject([{ x_val: 'Original', metric_val: 0, row_count: 6 }]);
});

it('keeps the per-group Edited Rate in heatmap cells and scatter axes', async () => {
  const config = { ...table, xDim: 'has_ca_removal', metric: 'edited_rate' } as const;
  const cells = await catalog.engine.queryHeatmap(config.xDim, 'is_virtual_copy', config.metric, filters);
  expect(cells).toMatchObject([
    { x_val: 'Enabled', y_val: 'Original', metric_val: 50, row_count: 2 },
    { x_val: 'Not Recorded', y_val: 'Original', metric_val: 16.67, row_count: 6 },
  ]);
  const scatter = await catalog.engine.queryExplorer({
    ...config, chartType: 'scatter', yMetric: 'count', topMode: 'all',
  }, filters);
  expect(scatter).toMatchObject([
    { x_val: 'Enabled', metric_val: 50, metric_y_val: 2, denominator_count: 2 },
    { x_val: 'Not Recorded', metric_val: 16.67, metric_y_val: 6, denominator_count: 6 },
  ]);
});
