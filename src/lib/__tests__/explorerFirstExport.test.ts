import { tableFromIPC, tableToIPC, type Table } from 'apache-arrow';
import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { buildSeriesOption } from '../chartOptions';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { CHART_TYPES, DEFAULT_EXPLORER_CONFIG, METRIC_GROUPS } from '../explorerOptions';
import { chartIssue } from '../explorerRules';
import { editExplorerChartType } from '../explorerSubjects';
import { metricLabel } from '../metricPresentation';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { formatHash, parseUrlState } from '../urlState';
import { restoreSavedChart } from '../workspaceStore';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const config = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'camera', breakdownDim: 'none',
  metric: 'median_first_export_days', sortOrder: 'metric_desc',
} as const;
const filters = { ...createDefaultFilters(), excludeInvalidDates: false };
const event = (date: string, export_events = 1, develop_actions = 0) => ({
  epoch_hour: Date.parse(date) / 3_600_000, export_events, develop_actions,
});
let engine: DuckDbEngine;
let records: Table;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const seed = {
    ...photo, camera_raw: 'Camera A', capture_time: '2024-01-02T00:01+05:30',
    last_export_time: '2024-02-21T00:00Z', keywords: [],
  };
  encoder.append({
    ...seed, id: 1, keywords: ['Featured', 'Later label', 'Another label', 'Weekend'],
    activity_hours: [event('2024-01-12T00:00Z'), event('2024-01-01T00:00Z', 0, 5), event('2024-01-02T02:00Z', 3)],
  });
  encoder.append({
    ...seed, id: 2, keywords: ['Featured', 'Winter'], activity_hours: [event('2024-01-05T23:00Z')],
  });
  encoder.append({
    ...seed, id: 3, keywords: ['Featured', 'Portrait'],
    activity_hours: [event('2024-01-01T23:00Z'), event('2024-01-08T00:00Z')],
  });
  encoder.append({ ...seed, id: 4, capture_time: '2024-02-30', activity_hours: [event('2024-03-02T00:00Z')] });
  encoder.append({ ...seed, id: 5, activity_hours: [event('2024-01-12T00:00Z', 0, 4)] });
  encoder.append({ ...seed, id: 6, activity_hours: null });
  encoder.append({ ...seed, id: 7, camera_raw: 'Camera B', activity_hours: [] });
  encoder.append({ ...seed, id: 8, camera_raw: 'Camera C', activity_hours: [event('2024-01-02T01:00Z')] });
  encoder.append({ ...seed, id: 9, camera_raw: 'Camera D', capture_time: '1968-02-28T23:30',
    activity_hours: [event('1968-02-29T23:00Z')] });
  const buffer = encoder.finish();
  records = tableFromIPC(buffer);
  const catalog = await openAnalyticsCatalog(buffer);
  engine = catalog.engine;
  return catalog.close;
});

it('calculates per-photo calendar days from the earliest recognized export hour', async () => {
  const rows = await engine.queryExplorer(config, filters);
  expect(rows).toEqual([
    { x_val: 'Camera A', series_val: 'Total', metric_val: 1.5, eligible_count: 2, row_count: 6, negative_delay_count: 1 },
    { x_val: 'Camera D', series_val: 'Total', metric_val: 1, eligible_count: 1, row_count: 1, negative_delay_count: 0 },
    { x_val: 'Camera C', series_val: 'Total', metric_val: 0, eligible_count: 1, row_count: 1, negative_delay_count: 0 },
    { x_val: 'Camera B', series_val: 'Total', metric_val: null, eligible_count: 0, row_count: 1, negative_delay_count: 0 },
  ]);
  expect(explorerCsv(config, rows, 'photos').split('\n')).toEqual([
    'x_value,series,metric_value,row_count,count_unit,eligible_count,denominator_count,denominator_scope,negative_delay_count,metric',
    '"Camera A","Total",1.5,6,photos,2,,,1,median_first_export_days',
    '"Camera D","Total",1,1,photos,1,,,0,median_first_export_days',
    '"Camera C","Total",0,1,photos,1,,,0,median_first_export_days',
    '"Camera B","Total",,1,photos,0,,,0,median_first_export_days',
  ]);
  const january = await engine.queryExplorer(config, { ...filters, dateTo: '2024-01-02', cameras: ['Camera A'] });
  expect(january).toMatchObject([{ metric_val: 1.5, eligible_count: 2, row_count: 5, negative_delay_count: 1 }]);
});

it('applies table filtering and plots null as a gap while retaining a zero-day reading', async () => {
  const page = await engine.queryExplorerPage(config, filters, 0, { filters: { negative_delay: '> 0' } });
  expect(page.rows.map(row => row.x_val)).toEqual(['Camera A']);
  const sameDay = await engine.queryExplorerPage(config, filters, 0, { filters: { metric: '0' } });
  expect(sameDay.rows.map(row => row.x_val)).toEqual(['Camera C']);

  const plot = { ...config, chartType: 'bar', topMode: 'all' } as const;
  const rows = await engine.queryExplorer(plot, filters);
  const options = buildSeriesOption(plot, rows, 'light');
  expect(options.series).toMatchObject([{ data: [1.5, 1, 0, '-'] }]);
  const tooltip = options.tooltip as { formatter: (params: unknown) => string };
  const detail = tooltip.formatter([{ axisValue: 'Camera A', seriesName: 'Total', value: 1.5 }]);
  expect(detail).toContain('1.5 days');
  expect(detail).toContain('2 of 6 photos with a valid delay');
  expect(detail).toContain('1 excluded (export before capture)');
});

it('counts a photo once in Other and applies the same eligible readings to the median reference', async () => {
  const line = { ...config, chartType: 'line', breakdownDim: 'keyword', topN: 2, median: 'y' } as const;
  const rows = await engine.queryExplorer(line, { ...filters, cameras: ['Camera A'] });
  expect(rows).toMatchObject([
    { series_val: 'Featured', metric_val: 1.5, row_count: 3, eligible_count: 2, negative_delay_count: 1, y_median: 1.5 },
    { series_val: 'Other', metric_val: 1.5, row_count: 3, eligible_count: 2, negative_delay_count: 1, y_median: 1.5 },
    { series_val: 'Another label', metric_val: 0, row_count: 1, eligible_count: 1, negative_delay_count: 0, y_median: 0 },
  ]);
});

it('keeps groups measurable as unknown in snapshots that have last-export metadata alone', async () => {
  const names = records.schema.fields.map(field => field.name).filter(name => name !== 'activity_hours');
  const legacy = await openAnalyticsCatalog(tableToIPC(records.select(names), 'stream'));
  try {
    expect(legacy.engine.activityCapabilities().exports).toBe(false);
    const rows = await legacy.engine.queryExplorer(config, filters);
    expect(rows).toHaveLength(4);
    expect(rows.every(row => row.metric_val === null && row.eligible_count === 0 && row.negative_delay_count === 0)).toBe(true);
    expect((await legacy.engine.queryExplorerPage(config, filters, 0, { filters: { metric: '—' } })).rows).toEqual(rows);
  } finally {
    await legacy.close();
  }
});

it('preserves links and saved cards and rejects incompatible chart styles', () => {
  const hash = '#/explorer?e.type=table&e.x=camera&e.by=none&e.m=median_first_export_days&e.sort=metric_desc';
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(state.explorer).toMatchObject(config);
  expect(formatHash(state)).toBe(hash);
  expect(restoreSavedChart({
    id: 'delay', title: 'Export delays', config, width: 'full', createdAt: '2026-01-01',
  }).config).toMatchObject(config);
  for (const chartType of ['stacked_bar', 'pie', 'world_map', 'scatter', 'heatmap'] as const) {
    expect(chartIssue({ ...config, chartType })).toMatch(/export delays/);
  }
});

it('preserves the delay on supported charts and loads a count on incompatible charts', () => {
  const supported = ['bar', 'hbar', 'line', 'area', 'table'];
  for (const chartType of CHART_TYPES) {
    const next = editExplorerChartType(config, chartType);
    expect(next.metric, chartType).toBe(supported.includes(chartType) ? config.metric : 'count');
    expect(chartIssue(next), chartType).toBeNull();
  }
});

it('names the median in the metric choice, preview and saved-card label', () => {
  const metric = METRIC_GROUPS.flatMap(group => group.options).find(option => option.value === config.metric);
  expect(metric?.label).toMatch(/^Median Time to First Recorded Export/);
  expect(metric?.description).toMatch(/^Median calendar days/);
  expect(metricLabel(config, 'photos')).toBe('Median Time to First Recorded Export (days)');
  expect(metricLabel(config, 'photos', true)).toBe('Median Time to First Recorded Export');
});
