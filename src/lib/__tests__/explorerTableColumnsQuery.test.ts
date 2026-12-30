import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { buildExplorerTablePageQuery, createDefaultFilters, EXPLORER_PAGE_SIZE } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const camera = 'Canon EOS R5';
const otherCamera = 'Nikon Z 6';
const undatedCamera = 'Camera without dates';
const day = (date: string) => Date.parse(date) / 86_400_000;
const hour = (date: string) => day(date) * 24;
const date = (d: string) => `2024-01-${d}`;
const table = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'camera', breakdownDim: 'none',
  metric: 'first_use', sortOrder: 'metric_asc', hideUnknown: false,
} as const;
const filters = { ...createDefaultFilters(), media: 'all', excludeInvalidDates: false } as const;

let engine: DuckDbEngine;
let fixture: Uint8Array;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const seed = { ...photo, file_size_bytes: 100_000_000n, source_file_id: 1n, camera_raw: camera };
  encoder.append({ ...seed, capture_time: date('01'), pick: 1, iso: 100, keywords: ['A', 'B'] });
  encoder.append({ ...seed, id: 2, capture_time: date('01'), pick: -1, iso: 200, keywords: ['A', 'B'], file_size_bytes: 120_000_000n });
  encoder.append({ ...seed, id: 3, capture_time: date('04'), pick: 0, iso: 300, keywords: ['A', 'B'], source_file_id: 3n });
  encoder.append({ ...seed, id: 4, capture_time: date('03'), pick: 0, iso: 400, keywords: ['C', 'D'], source_file_id: 4n,
    develop_history_steps: 2, develop_history_seconds_120: 10,
    activity_hours: [{ epoch_hour: hour(date('03')), export_events: 1, develop_actions: 0 }] });
  encoder.append({ ...seed, id: 5, capture_time: date('02'), pick: 0, iso: 500, keywords: ['E'], source_file_id: 5n,
    develop_history_steps: 2, develop_history_seconds_120: 20,
    activity_hours: [{ epoch_hour: hour(date('10')), export_events: 1, develop_actions: 0 }] });
  encoder.append({ ...seed, id: 6, camera_raw: otherCamera, capture_time: date('05'), pick: -1, iso: 600,
    is_video: true, file_format: 'VIDEO', video_duration: 45, source_file_id: 6n });
  encoder.append({ ...seed, id: 7, camera_raw: undatedCamera, capture_time: '2023-02-29', pick: 0, iso: null,
    source_file_id: 7n, file_size_bytes: null });
  fixture = encoder.finish();
  const catalog = await openAnalyticsCatalog(fixture);
  engine = catalog.engine;
  return catalog.close;
});

it('returns all selected date and numeric metrics without changing primary ordering', async () => {
  const config: ExplorerChartConfig = { ...table, tableColumns: ['most_recent_use', 'count', 'first_use'] };
  const rows = await engine.queryExplorer(config, filters);
  const values = rows.map(row => [row.x_val, row.metric_val, row.tableValues]);
  expect(values).toEqual([
    [camera, day(date('01')), { most_recent_use: day(date('04')), count: 5, first_use: day(date('01')) }],
    [otherCamera, day(date('05')), { most_recent_use: day(date('05')), count: 1, first_use: day(date('05')) }],
    [undatedCamera, null, { most_recent_use: null, count: 1, first_use: null }],
  ]);
  expect(await engine.queryExplorerPage(config, filters, 0)).toEqual({ rows, totalRows: 3 });
  expect(await engine.queryExplorer({ ...config, tableColumns: ['first_use', 'count', 'most_recent_use'] }, filters)).toEqual(rows);
  expect(await engine.queryExplorer(table, filters)).toEqual(rows.map(({ tableValues: _, ...row }) => row));
  const sorted = await engine.queryExplorerPage(config, filters, 0, { filters: {}, sort: { column: 'metric:count', direction: 'descending' } });
  expect(sorted.rows.map(row => row.x_val)).toEqual([camera, otherCamera, undatedCamera]);
});

it('counts matching stills independently of the table ranking population', async () => {
  const config: ExplorerChartConfig = { ...table, xDim: 'year', metric: 'median_file_size_mb',
    tableColumns: ['median_file_size_mb', 'edit_estimate_count'],
  };
  const rows = await engine.queryExplorer(config, filters);
  expect(rows.find(row => row.x_val === '2024')).toMatchObject({
    row_count: 5, edit_estimate_population: 5, tableValues: { edit_estimate_count: 2 },
  });
  const split = await engine.queryExplorer({ ...config, breakdownDim: 'camera' }, filters);
  expect(split.find(row => row.x_val === '2024' && row.series_val === camera)).toMatchObject({
    row_count: 4, edit_estimate_population: 5, tableValues: { edit_estimate_count: 2 },
  });
  expect(split.find(row => row.x_val === '2024' && row.series_val === otherCamera)).toMatchObject({
    row_count: 1, edit_estimate_population: 0, tableValues: { edit_estimate_count: 0 },
  });
});

it('filters and sorts by the chosen date column with missing values last', async () => {
  const config: ExplorerChartConfig = { ...table, tableColumns: ['first_use', 'most_recent_use'] };
  const isoSort = { column: 'metric:most_recent_use', direction: 'descending' } as const;
  const sorted = await engine.queryExplorerPage(config, filters, 0, { filters: {}, sort: isoSort });
  expect(sorted.rows.map(row => row.x_val)).toEqual([otherCamera, camera, undatedCamera]);
  const recent = await engine.queryExplorerPage(config, filters, 0, { filters: { 'metric:most_recent_use': `>=${date('05')}` } });
  expect(recent.rows.map(row => row.x_val)).toEqual([otherCamera]);
  const juneOrEarlier = await engine.queryExplorerPage(config, filters, 0, { filters: { 'metric:first_use': '<=2024-06-01' } });
  expect(juneOrEarlier.totalRows).toBe(2);
  const partial = await engine.queryExplorerPage(config, filters, 0, { filters: { 'metric:most_recent_use': '2024-01' } });
  expect(partial.totalRows).toBe(2);
  const missing = await engine.queryExplorerPage(config, filters, 0, { filters: { 'metric:most_recent_use': '—' } });
  expect(missing.rows.map(row => row.x_val)).toEqual([undatedCamera]);
  const invalid = await engine.queryExplorerPage(config, filters, 0, { filters: { 'metric:most_recent_use': '>=2024-02-31' } });
  expect(invalid).toEqual({ rows: [], totalRows: 0 });
});

it('aggregates volume and rates within the same filtered catalog selection', async () => {
  const config: ExplorerChartConfig = {
    ...table, metric: 'distinct_days', tableColumns: ['distinct_days', 'photos_per_shooting_day', 'pick_share_of_flags'],
  };
  const rows = await engine.queryExplorer(config, filters);
  expect(rows.map(row => [row.x_val, row.tableValues])).toEqual([
    [undatedCamera, { distinct_days: 0, photos_per_shooting_day: null, pick_share_of_flags: null }],
    [otherCamera, { distinct_days: 1, photos_per_shooting_day: 1, pick_share_of_flags: 0 }],
    [camera, { distinct_days: 4, photos_per_shooting_day: 1.25, pick_share_of_flags: 50 }],
  ]);
  const filtered = await engine.queryExplorerPage(config, filters, 0, { filters: { 'metric:pick_share_of_flags': '0%' } });
  expect(filtered.rows.map(row => row.x_val)).toEqual([otherCamera]);
  const dated = await engine.queryExplorer(config, { ...filters, dateFrom: date('02'), cameras: [camera] });
  expect(dated.map(row => row.tableValues)).toEqual([{ distinct_days: 3, photos_per_shooting_day: 1, pick_share_of_flags: null }]);
});

it('recalculates a supplemental export median in Other without changing primary membership counts', async () => {
  const config: ExplorerChartConfig = {
    ...table, xDim: 'camera', breakdownDim: 'keyword', topN: 2, metric: 'count',
    tableColumns: ['count', 'median_first_export_days'],
  };
  const { rows, totalRows } = await engine.queryExplorerPage(config, { ...filters, cameras: [camera] }, 0);
  expect(totalRows).toBe(3);
  expect(rows.find(row => row.series_is_remainder)).toMatchObject({
    series_val: 'Other', row_count: 3, metric_val: 3, tableValues: { count: 3, median_first_export_days: 4 },
  });
  const delayPrimary: ExplorerChartConfig = { ...config, metric: 'median_first_export_days' };
  expect((await engine.queryExplorer(delayPrimary, { ...filters, cameras: [camera] })).find(row => row.series_is_remainder))
    .toMatchObject({ metric_val: 4, row_count: 2, tableValues: { count: 3, median_first_export_days: 4 } });
  const timeColumn: ExplorerChartConfig = { ...delayPrimary, tableColumns: ['median_first_export_days', 'total_edit_seconds'] };
  expect((await engine.queryExplorer(timeColumn, { ...filters, cameras: [camera] })).find(row => row.series_is_remainder))
    .toMatchObject({ metric_val: 4, row_count: 2, tableValues: { median_first_export_days: 4, total_edit_seconds: 40 } });
  const dates: ExplorerChartConfig = { ...config, tableColumns: ['first_use', 'count'], metric: 'first_use' };
  const byDate = await engine.queryExplorerPage(dates, { ...filters, cameras: [camera] }, 0, {
    filters: { 'metric:first_use': '>2024-01-01' },
  });
  expect(byDate.rows).toMatchObject([{ series_val: 'Other', tableValues: { first_use: day(date('02')), count: 3 } }]);
});

it('keeps still-only groups beside video duration and computes file sizes across shared source items', async () => {
  const config: ExplorerChartConfig = {
    ...table, metric: 'total_video_minutes', tableColumns: ['count', 'total_video_minutes', 'total_file_size_mb'],
  };
  const rows = await engine.queryExplorer(config, filters);
  expect(rows.map(row => [row.x_val, row.tableValues])).toEqual([
    [otherCamera, { count: 1, total_video_minutes: 0.75, total_file_size_mb: 100 }],
    [undatedCamera, { count: 1, total_video_minutes: null, total_file_size_mb: null }],
    [camera, { count: 5, total_video_minutes: null, total_file_size_mb: 420 }],
  ]);
  const above = await engine.queryExplorerPage(config, filters, 0, { filters: { 'metric:total_file_size_mb': '>=400 MB' } });
  expect(above.rows.map(row => row.x_val)).toEqual([camera]);
  expect((await engine.queryExplorer({ ...config, tableColumns: undefined }, filters)).map(row => row.x_val)).toEqual([otherCamera]);
});

it('preserves the other columns when an older catalog has no export history', async () => {
  const snapshot = tableFromIPC(fixture);
  const names = snapshot.schema.fields.map(field => field.name).filter(name => name !== 'activity_hours');
  const catalog = await openAnalyticsCatalog(tableToIPC(snapshot.select(names), 'stream'));
  const view: ExplorerChartConfig = { ...table, tableColumns: ['first_use', 'median_first_export_days'] };
  try {
    const observed = await catalog.engine.queryExplorer(view, { ...filters, cameras: [camera] });
    expect(observed.map(row => row.tableValues)).toEqual([
      { first_use: day(date('01')), median_first_export_days: null },
    ]);
  } finally {
    catalog.close();
  }
});

it('pages the full result and validates metric column ids before building SQL', async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  for (let index = 0; index < EXPLORER_PAGE_SIZE + 2; index++) {
    encoder.append({ ...photo, id: index + 1, shoot_name: `Trip ${String(index).padStart(3, '0')}` });
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  const config: ExplorerChartConfig = { ...table, xDim: 'shoot_name', tableColumns: ['first_use', 'iso_p10', 'iso_p90'] };
  try {
    const query = { filters: { 'metric:iso_p10': '>=100', 'metric:count': '9999' },
      sort: { column: 'metric:iso_p90', direction: 'ascending' } } as const;
    const paged = await catalog.engine.queryExplorerPage(config, filters, 1, query);
    expect(paged.totalRows).toBe(EXPLORER_PAGE_SIZE + 2);
    expect(paged.rows.map(row => row.x_val)).toEqual(['Trip 200', 'Trip 201']);
    expect(paged.rows[0].tableValues).toMatchObject({ iso_p10: 100, iso_p90: 100 });
    expect(await catalog.engine.queryExplorer(config, filters)).toHaveLength(EXPLORER_PAGE_SIZE + 2);
    const invalid = { ...config, tableColumns: ['first_use', 'not_a_metric'] } as ExplorerChartConfig;
    expect(() => buildExplorerTablePageQuery(invalid, filters, 0)).toThrow('Invalid Explorer table columns.');
  } finally {
    catalog.close();
  }
});
