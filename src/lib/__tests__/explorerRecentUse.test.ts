import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { chartIssue, editExplorer } from '../explorerRules';
import { editExplorerChartType } from '../explorerSubjects';
import { formatMetricCell } from '../metrics';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { formatHash, parseUrlState } from '../urlState';
import { restoreSavedChart } from '../workspaceStore';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const table = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'camera', breakdownDim: 'none',
  metric: 'most_recent_use', sortOrder: 'metric_desc',
} as const;
const firstUse = { ...table, metric: 'first_use', sortOrder: 'metric_asc' } as const;
const filters = { ...createDefaultFilters(), excludeInvalidDates: false };
let engine: DuckDbEngine;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const entries = [
    ['Canon EOS R5', '2024-01-01T23:59-08:00'],
    ['Canon EOS R5', '2024-01-02T00:01+05:30'],
    ['Canon EOS R5', '2024-02-30T09:00'],
    ['NIKON Z 6', '1968-02-29'],
    ['Undated Camera', null],
  ] as const;
  for (const [index, [camera_raw, capture_time]] of entries.entries()) {
    encoder.append({ ...photo, id: index + 1, camera_raw, capture_time });
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('uses the latest valid camera-local capture date and keeps undated groups', async () => {
  const rows = await engine.queryExplorer(table, filters);
  expect(rows.map(row => [row.x_val, formatMetricCell(row.metric_val, 'table', table.metric), row.eligible_count, row.row_count]))
    .toEqual([
      ['Canon EOS R5', '2024-01-02', 2, 3],
      ['Nikon Z 6', '1968-02-29', 1, 1],
      ['Undated Camera', '—', 0, 1],
    ]);
  expect(explorerCsv(table, rows, 'photos').split('\n').slice(1)).toEqual([
    '"Canon EOS R5","Total",2024-01-02,3,photos,2,,',
    '"Nikon Z 6","Total",1968-02-29,1,photos,1,,',
    '"Undated Camera","Total",,1,photos,0,,',
  ]);
  const earlier = await engine.queryExplorer(table, { ...filters, dateTo: '2024-01-01' });
  expect(formatMetricCell(earlier.find(row => row.x_val === 'Canon EOS R5')!.metric_val, 'table', table.metric))
    .toBe('2024-01-01');
});

it('sorts and filters the paged table by calendar date', async () => {
  const sorted = await engine.queryExplorerPage(table, filters, 0, {
    sort: { column: 'metric', direction: 'ascending' }, filters: {},
  });
  expect(sorted.rows.map(row => row.x_val)).toEqual(['Nikon Z 6', 'Canon EOS R5', 'Undated Camera']);
  const january = await engine.queryExplorerPage(table, filters, 0, { filters: { metric: '2024-01' } });
  expect(january.rows.map(row => row.x_val)).toEqual(['Canon EOS R5']);
  const undated = await engine.queryExplorerPage(table, filters, 0, { filters: { metric: '—' } });
  expect(undated.rows.map(row => row.x_val)).toEqual(['Undated Camera']);
});

it('keeps recent use in a table link and restores a count when changing to a plot', () => {
  const hash = '#/explorer?e.type=table&e.x=camera&e.by=none&e.m=most_recent_use&e.sort=metric_desc';
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(state.explorer).toMatchObject(table);
  expect(formatHash(state)).toBe(hash);
  expect(chartIssue({ ...table, chartType: 'bar' })).toMatch(/Data Table/);
  expect(editExplorerChartType(table, 'bar')).toMatchObject({ chartType: 'bar', metric: 'count' });
  expect(editExplorer({ ...table, metric: 'count', sortOrder: 'dim_asc' }, { metric: table.metric }).sortOrder)
    .toBe('metric_desc');
});

it.each([
  ['count', 'metric_desc'], ['count', 'metric_asc'], ['pct', 'metric_desc'], ['pct', 'metric_asc'],
] as const)('starts with newest dates when replacing %s sorted %s', (metric, sortOrder) => {
  const selected = editExplorer({ ...table, metric, sortOrder }, { metric: table.metric });
  expect(selected.sortOrder).toBe('metric_desc');
  const explicitlyOlder = editExplorer({ ...table, metric, sortOrder }, { metric: table.metric, sortOrder: 'metric_asc' });
  expect(explicitlyOlder.sortOrder).toBe('metric_asc');
});

it('shows the earliest valid capture within filters in the table and CSV', async () => {
  const rows = await engine.queryExplorer(firstUse, filters);
  expect(rows.map(row => [row.x_val, formatMetricCell(row.metric_val, 'table', firstUse.metric), row.eligible_count, row.row_count]))
    .toEqual([
      ['Nikon Z 6', '1968-02-29', 1, 1],
      ['Canon EOS R5', '2024-01-01', 2, 3],
      ['Undated Camera', '—', 0, 1],
    ]);
  expect(explorerCsv(firstUse, rows, 'photos').split('\n').slice(1)).toEqual([
    '"Nikon Z 6","Total",1968-02-29,1,photos,1,,',
    '"Canon EOS R5","Total",2024-01-01,3,photos,2,,',
    '"Undated Camera","Total",,1,photos,0,,',
  ]);
  const later = await engine.queryExplorer(firstUse, { ...filters, dateFrom: '2024-01-02' });
  expect(later.map(row => formatMetricCell(row.metric_val, 'table', firstUse.metric))).toEqual(['2024-01-02']);
  const january = await engine.queryExplorerPage(firstUse, filters, 0, { filters: { metric: '2024-01' } });
  expect(january.rows.map(row => row.x_val)).toEqual(['Canon EOS R5']);
});

it('defaults first use to oldest first and preserves explicit order and saved configuration', () => {
  for (const metric of ['count', 'pct', 'most_recent_use'] as const) {
    const selected = editExplorer({ ...table, metric }, { metric: firstUse.metric });
    expect(selected.sortOrder).toBe('metric_asc');
  }
  expect(editExplorer(table, { metric: firstUse.metric, sortOrder: 'metric_desc' }).sortOrder).toBe('metric_desc');
  expect(editExplorer(firstUse, { metric: table.metric }).sortOrder).toBe('metric_desc');
  expect(chartIssue({ ...firstUse, chartType: 'bar' })).toMatch(/Data Table/);
  expect(editExplorerChartType(firstUse, 'bar')).toMatchObject({ chartType: 'bar', metric: 'count' });

  const hash = '#/explorer?e.type=table&e.x=camera&e.by=none&e.m=first_use&e.sort=metric_asc';
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(state.explorer).toMatchObject(firstUse);
  expect(formatHash(state)).toBe(hash);
  expect(restoreSavedChart({
    id: 'first-use', title: 'First Use', config: firstUse, width: 'half', createdAt: '2026-01-01',
  }).config).toMatchObject(firstUse);
});
