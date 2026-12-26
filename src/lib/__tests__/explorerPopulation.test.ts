import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const config = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'hbar', xDim: 'camera', breakdownDim: 'none',
  topN: 1, metric: 'pick_rate', sortOrder: 'metric_desc', hideUnknown: true,
} as const;
const filters = createDefaultFilters();
let engine: DuckDbEngine;

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  const photo = createAnalyticsCatalog()[0];
  let id = 0;
  for (const [camera_raw, count, picked, rated] of [
    ['A', 49, 49, 45], ['B', 50, 40, 18], ['C', 100, 60, 50], ['D', 100, 0, 0], ['Unknown', 120, 120, 120],
  ] as const) {
    for (let i = 0; i < count; i++) {
      encoder.append({ ...photo, id: ++id, camera_raw, pick: i < picked ? 1 : 0, rating: i < rated ? 3 : 0 });
    }
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('applies an inclusive sample floor before ranking without changing the rate base', async () => {
  const rank = (minGroupSize?: number) => engine.queryExplorer({ ...config, minGroupSize }, filters);
  const read = (x_val: string, row_count: number, metric_val: number) => [{ x_val, series_val: 'Total', row_count, metric_val }];
  expect(await rank()).toEqual(read('A', 49, 100));
  expect(await rank(50)).toEqual(read('B', 50, 80));
  expect(await rank(100)).toEqual(read('C', 100, 60));
  expect(await rank(101)).toEqual([]);
  expect(await engine.queryExplorer({ ...config, minGroupSize: 50, metric: 'rated_3_plus_rate' }, filters))
    .toEqual(read('C', 100, 50));
  expect(await engine.queryExplorer({ ...config, minGroupSize: 50 }, { ...filters, picks: ['picked'] }))
    .toEqual(read('C', 60, 100));
});

it('ranks eligible rows for percentiles and returns the same groups to paged tables and CSV', async () => {
  const selection = { ...filters, excludedCameras: ['D'] };
  const chart = { ...config, minGroupSize: 50, topMode: 'percentile', topPercentile: 60 } as const;
  expect((await engine.queryExplorer({ ...chart, minGroupSize: undefined }, selection)).map(row => row.x_val))
    .toEqual(['B', 'C']);
  expect((await engine.queryExplorer(chart, selection)).map(row => row.x_val)).toEqual(['C']);

  const table = { ...config, minGroupSize: 50, chartType: 'table', sortOrder: 'frequency_asc' } as const;
  const rows = await engine.queryExplorer(table, filters);
  expect(rows.map(row => row.x_val)).toEqual(['B', 'C', 'D']);
  expect(await engine.queryExplorerPage(table, filters, 0)).toEqual({ rows, totalRows: 3 });
  expect(explorerCsv(table, rows, 'photos').split('\n').slice(1)).toEqual([
    '"B","Total",80,50,photos,,50,group',
    '"C","Total",60,100,photos,,100,group',
    '"D","Total",0,100,photos,,100,group',
  ]);
});

it('removes the zero-star group while keeping the literal counts of other ratings', async () => {
  const ratingView = { ...config, chartType: 'bar', xDim: 'rating', metric: 'count',
    sortOrder: 'dim_asc', topMode: 'all', hideUnknown: false } as const;
  const baseline = await engine.queryExplorer(ratingView, filters);
  expect(baseline.map(row => [row.x_val, row.metric_val])).toEqual([['Unrated', 186], ['3 ★', 233]]);
  const ratedOnly = { ...ratingView, excludeUnrated: true } as const;
  expect(await engine.queryExplorer(ratedOnly, filters)).toEqual(baseline.slice(1));
  expect(await engine.queryExplorer(ratedOnly, { ...filters, ratings: [0] })).toEqual([]);
  expect(await engine.queryExplorer(ratedOnly, { ...filters, ratings: [3] })).toEqual(baseline.slice(1));
  expect(await engine.queryExplorer(ratingView, filters)).toEqual(baseline);
});
