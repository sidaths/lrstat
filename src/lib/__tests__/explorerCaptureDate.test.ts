import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { buildSeriesOption } from '../chartOptions';
import type { DuckDbEngine, ExplorerRow } from '../duckdbEngine';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { chartIssue, editExplorer } from '../explorerRules';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { formatHash, parseUrlState } from '../urlState';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const annual = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', breakdownDim: 'none' } as const;
const ranked = {
  ...annual, xDim: 'capture_date', sortOrder: 'metric_desc', topMode: 'count', topN: 2, hideUnknown: false,
} as const;
const filters = { ...createDefaultFilters(), excludeInvalidDates: false };
const counts = (rows: ExplorerRow[]) => rows.map(row => [row.x_val, row.metric_val]);

let engine: DuckDbEngine;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const groups = [
    ['2024-01-08', 1, 400, 'NIKON Z 6'],
    ['2024-01-09T00:01+05:30', 1, 200, 'Canon EOS R5'],
    ['2024-01-09T23:59-08:00', 1, 200, 'Canon EOS R5'],
    ['2024-01-10T09:00', 2, 100, 'Canon EOS R5'],
    ['2024-01-10T10:00', 1, 100, 'NIKON Z 6'],
    ['2024-01-11', 2, 300, 'NIKON Z 6'],
    [null, 5, 900, 'Canon EOS R5'],
    ['2023-02-29', 5, 900, 'Canon EOS R5'],
    ['1904-01-01T00:00:00Z', 5, 900, 'Canon EOS R5'],
  ] as const;
  let id = 0;
  for (const [capture_time, count, iso, camera_raw] of groups) {
    for (let i = 0; i < count; i++) {
      encoder.append({ ...photo, id: ++id, capture_time, iso, camera_raw });
    }
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('takes the busiest local capture dates, resolving cutoff ties by the earlier day', async () => {
  expect(counts(await engine.queryExplorer(ranked, filters))).toEqual([
    ['2024-01-10', 3], ['2024-01-09', 2],
  ]);
  expect(counts(await engine.queryExplorer({ ...ranked, topMode: 'all', sortOrder: 'dim_desc' }, filters)))
    .toEqual([['2024-01-11', 2], ['2024-01-10', 3], ['2024-01-09', 2], ['2024-01-08', 1]]);
});

it('ranks after filtering and uses the selected metric to choose and display dates', async () => {
  const byIso = { ...ranked, metric: 'avg_iso' } as const;
  expect(counts(await engine.queryExplorer(byIso, filters)))
    .toEqual([['2024-01-08', 400], ['2024-01-11', 300]]);
  const filtered = { ...filters, dateFrom: '2024-01-09', dateTo: '2024-01-10', cameras: ['Canon EOS R5'] };
  expect(counts(await engine.queryExplorer(byIso, filtered)))
    .toEqual([['2024-01-09', 200], ['2024-01-10', 100]]);
});

it('applies the date budget before ranking a breakdown', async () => {
  const breakdown = { ...ranked, chartType: 'stacked_bar', breakdownDim: 'camera', xTopN: 2 } as const;
  const rows = await engine.queryExplorer(breakdown, filters);
  expect(rows.map(row => [row.x_val, row.series_val, row.metric_val])).toEqual([
    ['2024-01-10', 'Canon EOS R5', 2], ['2024-01-10', 'Nikon Z 6', 1], ['2024-01-09', 'Canon EOS R5', 2],
  ]);
  const byIso = await engine.queryExplorer({ ...breakdown, chartType: 'bar', metric: 'avg_iso' }, filters);
  expect(counts(byIso)).toEqual([['2024-01-08', 400], ['2024-01-11', 300]]);
});

it('ranks capture dates used as a breakdown and orders the retained series by date', async () => {
  const split = {
    ...ranked, xDim: 'camera', breakdownDim: 'capture_date', showUnknownBreakdown: true,
  } as const;
  const rows = await engine.queryExplorer(split, filters);
  expect(rows.map(row => [row.x_val, row.series_val, row.metric_val])).toEqual([
    ['Canon EOS R5', '2024-01-09', 2], ['Canon EOS R5', '2024-01-10', 2],
    ['Nikon Z 6', 'Other', 3], ['Nikon Z 6', '2024-01-10', 1],
  ]);
  expect(buildSeriesOption(split, rows, 'light').series).toMatchObject([
    { name: '2024-01-09' }, { name: '2024-01-10' }, { name: 'Other' },
  ]);
  expect(editExplorer(split, { xDim: 'capture_date' }).breakdownDim).toBe('none');
});

it('accumulates all valid dates in camera-clock order', async () => {
  const running = editExplorer(ranked, { metric: 'cumulative' });
  expect(chartIssue(running)).toBeNull();
  expect(running.sortOrder).toBe('dim_asc');
  expect(counts(await engine.queryExplorer(running, filters)))
    .toEqual([['2024-01-08', 1], ['2024-01-09', 3], ['2024-01-10', 6], ['2024-01-11', 8]]);
});

it('uses a bounded metric rank when moving from Year and keeps explicit choices editable', () => {
  const day = editExplorer(annual, { xDim: 'capture_date' });
  expect(day).toMatchObject({ topN: 10, topMode: 'count', sortOrder: 'metric_desc' });
  expect(editExplorer(annual, { xDim: 'capture_date', topMode: 'all', sortOrder: 'dim_asc' }))
    .toMatchObject({ topMode: 'all', sortOrder: 'dim_asc' });
  expect(editExplorer(day, { topMode: 'all', sortOrder: 'dim_desc' }))
    .toMatchObject({ topMode: 'all', sortOrder: 'dim_desc' });
  const split = editExplorer(DEFAULT_EXPLORER_CONFIG, { xDim: 'capture_date' });
  expect(split).toMatchObject({ xTopN: 10, topN: 10, sortOrder: 'metric_desc' });
  const limit = editExplorer({ ...annual, xTopN: 3 }, { xDim: 'capture_date' });
  expect(limit).toMatchObject({ topN: 3, topMode: 'count' });
});

it('defaults an uncapped split bar to ten dates and preserves existing category choices', () => {
  const split = { ...ranked, chartType: 'stacked_bar', xDim: 'camera', breakdownDim: 'lens', topN: 6 } as const;
  expect(editExplorer(split, { xDim: 'capture_date' })).toMatchObject({ xTopN: 10, topN: 6 });
  expect(editExplorer({ ...split, xTopN: 4 }, { xDim: 'capture_date' })).toMatchObject({ xTopN: 4, topN: 6 });
  expect(editExplorer(split, { xDim: 'capture_date', xTopN: undefined }).xTopN).toBeUndefined();
});

it('preserves an independent date limit and metric rank in a view link', () => {
  const hash = '#/explorer?e.x=capture_date&e.top=6&e.xtop=3&e.sort=metric_desc';
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(state.explorer).toMatchObject({ xDim: 'capture_date', xTopN: 3, topN: 6, sortOrder: 'metric_desc' });
  expect(formatHash(state)).toBe(hash);
});
