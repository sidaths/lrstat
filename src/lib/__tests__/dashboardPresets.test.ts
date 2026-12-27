import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { selectChartView } from '../chartViews';
import { explorerCsv } from '../explorerCsv';
import { EXPLORER_PRESETS, filterExplorerPresets } from '../explorerPresets';
import { populationDetail, stackShareRows } from '../metricPresentation';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const filters = createDefaultFilters();
let ipc: Uint8Array;
let catalog: Awaited<ReturnType<typeof openAnalyticsCatalog>>;

function preset(query: string, active = 0) {
  const matches = filterExplorerPresets(EXPLORER_PRESETS, query);
  expect(matches).toHaveLength(1);
  return selectChartView(matches[0].config, active);
}

beforeAll(async () => {
  const [one, two, three, four, five] = createAnalyticsCatalog();
  const photos = createPhotoArrowAccumulator();
  const date = '2024-01-28T18:02:00';
  photos.append({
    ...one, file_extension: 'DNG', source_file_id: 1n, file_size_bytes: 10_000_000n,
    last_export_time: date, orientation: 'Portrait', xmp_exposure_bias_ev: -2 / 3,
    develop_history_steps: 8, develop_history_tool_steps: 5, develop_history_seconds_60: 10,
    develop_history_seconds_120: 30, develop_history_seconds_300: 400,
  });
  photos.append({
    ...two, file_extension: 'DNG', source_file_id: 2n, file_size_bytes: 20_000_000n,
    orientation: 'Unknown', xmp_exposure_bias_ev: 0, keywords: ['Travel', 'Wildlife'],
    develop_history_steps: 0, develop_history_tool_steps: 0,
  });
  photos.append({
    ...three, file_extension: 'DNG', source_file_id: 3n, file_size_bytes: 20_000_000n,
    orientation: 'Square', xmp_exposure_bias_ev: -0.67, keywords: ['Travel', 'Wildlife', 'Detail', 'Texture'],
    develop_history_steps: 24, develop_history_tool_steps: 20, develop_history_seconds_120: 50,
    develop_history_seconds_300: 610,
  });
  photos.append({
    ...four, file_extension: 'DNG', source_file_id: 4n, file_size_bytes: 90_000_000n,
    orientation: 'Landscape', xmp_exposure_bias_ev: 0.5, keywords: ['Wildlife'],
    // An invalid export date and missing history are ineligible.
    last_export_time: 'invalid',
  });
  photos.append({
    ...five, pick: 1, file_extension: 'DNG', source_file_id: 5n, file_size_bytes: null,
    orientation: 'Landscape', capture_time: '2023-01-05T10:00:00',
    develop_history_steps: 4, develop_history_tool_steps: 4,
  });
  photos.append({
    ...one, id: 101, is_virtual_copy: true, file_extension: 'DNG',
    source_file_id: 1n, file_size_bytes: 40_000_000n, keywords: ['Travel', 'Street'],
  });
  ipc = photos.finish();
  catalog = await openAnalyticsCatalog(ipc);
});

afterAll(() => catalog?.close());

it('groups recorded export rates by current flag and capture year with exact coverage', async () => {
  const config = preset('recorded export flag');
  expect(config.minGroupSize).toBe(50);
  expect(await catalog.engine.queryExplorer(config, filters)).toEqual([]);
  const rows = await catalog.engine.queryExplorer({ ...config, minGroupSize: 1 }, filters);
  expect(rows.map(row => [row.x_val, row.metric_val, row.eligible_count, row.row_count])).toEqual([
    ['Picked', 33.33, 1, 3], ['Unflagged', 0, 0, 1], ['Rejected', 0, 0, 1],
  ]);
  expect(populationDetail(config, rows[0])).toBe('1 of 3 photos with a recorded export');
  const years = await catalog.engine.queryExplorer(preset('recorded export flag', 1), filters);
  expect(years).toContainEqual(expect.objectContaining({
    x_val: '2022', series_val: 'Picked', metric_val: 50, eligible_count: 1, row_count: 2,
  }));
  expect(years).toContainEqual(expect.objectContaining({
    x_val: '2023', series_val: 'Picked', metric_val: 0, eligible_count: 0, row_count: 1,
  }));
});

it('keeps unknown history out of the action stack and reports eligible medians at each cutoff', async () => {
  const rows = stackShareRows(await catalog.engine.queryExplorer(preset('develop intensity'), filters));
  expect(rows.map(row => [row.x_val, row.series_val, row.metric_val, row.denominator_count])).toEqual([
    ['Picked', '1–4 actions', 33.33, 3], ['Picked', '20+ actions', 33.33, 3],
    ['Picked', '5–19 actions', 33.33, 3], ['Unflagged', '0 actions', 100, 1],
  ]);
  for (const [index, median, measured] of [[1, 10, 1], [2, 40, 2], [3, 505, 2]]) {
    const timed = await catalog.engine.queryExplorer(preset('develop intensity', index), filters);
    expect(timed[0]).toMatchObject({ x_val: 'Picked', metric_val: median, eligible_count: measured, row_count: 3 });
    expect(timed[1]).toMatchObject({ x_val: 'Unflagged', metric_val: null, eligible_count: 0 });
  }
});

it('sorts signed third-stop bins and can omit zero independently of global filters', async () => {
  const query = 'exposure compensation third stops';
  const all = await catalog.engine.queryExplorer(preset(query), filters);
  expect(all.map(row => [row.x_val, row.row_count])).toEqual([['-0.67', 2], ['0', 1], ['+0.67', 1]]);
  const nonzero = await catalog.engine.queryExplorer(preset(query, 1), { ...filters, ratings: [0, 3] });
  expect(nonzero.map(row => row.x_val)).toEqual(['+0.67']);
});

it('includes unknown orientation in the percentage denominator for each capture year', async () => {
  const config = preset('orientation mix');
  const rows = stackShareRows(await catalog.engine.queryExplorer(config, filters));
  const year = rows.filter(row => row.x_val === '2022');
  expect(year.map(row => row.series_val).sort()).toEqual(['Landscape', 'Portrait', 'Square', 'Unknown']);
  expect(year.every(row => row.metric_val === 25 && row.denominator_count === 4)).toBe(true);
});

it('counts one measured size per source, including equal readings on different sources', async () => {
  const config = preset('median file size');
  const scoped = { ...filters, excludeVirtualCopies: false };
  const rows = await catalog.engine.queryExplorer(config, scoped);
  expect(rows).toEqual([{ x_val: 'DNG', series_val: 'Total', metric_val: 30, eligible_count: 4, row_count: 5 }]);
  expect(explorerCsv(config, rows, 'photos')).toMatch(/"DNG","Total",30,5,source files,4,,/);
  const originals = await catalog.engine.queryExplorer(config, filters);
  expect(originals[0]).toMatchObject({ metric_val: 20, eligible_count: 4, row_count: 5 });
});

it('deduplicates conflicting copy sizes and repeated memberships within a remainder series', async () => {
  const config = { ...preset('median file size'), breakdownDim: 'keyword', topN: 2 } as const;
  const rows = await catalog.engine.queryExplorer(config, { ...filters, excludeVirtualCopies: false });
  expect(rows.find(row => row.series_is_remainder)).toMatchObject({
    series_val: 'Other', metric_val: 30, eligible_count: 2, row_count: 2,
  });
  expect(rows.find(row => row.series_val === 'Travel')).toMatchObject({
    metric_val: 20, eligible_count: 3, row_count: 3,
  });
});

it('keeps metadata absent from old snapshots distinct from zero counts and measurements', async () => {
  const table = tableFromIPC(ipc);
  const retained = table.schema.fields.map(field => field.name).filter(name =>
    !name.startsWith('develop_history_') && name !== 'last_export_time' &&
    name !== 'xmp_exposure_bias_ev' && name !== 'file_size_bytes');
  const legacy = await openAnalyticsCatalog(tableToIPC(table.select(retained), 'stream'));
  try {
    const rates = await legacy.engine.queryExplorer(preset('recorded export flag'), filters);
    expect(rates.every(row => row.metric_val === null && row.eligible_count === undefined)).toBe(true);
    for (const name of ['develop intensity', 'exposure compensation third stops']) {
      expect(await legacy.engine.queryExplorer(preset(name), filters)).toEqual([]);
    }
    const sizes = await legacy.engine.queryExplorer(preset('median file size'), filters);
    expect(sizes[0]).toMatchObject({ metric_val: null, eligible_count: 0, row_count: 5 });
  } finally {
    legacy.close();
  }
});
