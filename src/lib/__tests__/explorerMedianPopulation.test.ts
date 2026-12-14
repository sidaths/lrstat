import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { bucketIso } from '../exifFormat';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const config: ExplorerChartConfig = {
  chartType: 'line', xDim: 'year_month', yDim: 'month', breakdownDim: 'camera',
  metric: 'count', topN: 3, topPercentile: 50, sortOrder: 'dim_asc', hideUnknown: false,
};
const filters = { ...createDefaultFilters(), excludeInvalidDates: false };

const january = (day: number) => `2024-01-${String(day).padStart(2, '0')}T12:00:00`;
const missing = [null, null] as const;
// Top 3 by volume are A, C and B. Dropping missing measurements first
// would instead pick B, A and D, changing the population behind Other.
const cameras = {
  'Camera A': [[january(1), 100], [january(3), 300], ['2023-02-29T12:00:00', 0], missing, missing, missing],
  'Camera B': [[january(2), 200], [january(4), 400], [january(6), 600], [january(8), 800]],
  'Camera C': [missing, missing, missing, missing, missing],
  'Camera D': [[january(10), 1000], [january(12), 1200]],
  Unknown: [[january(28), 3200], missing, missing],
} as const;

let engine: DuckDbEngine;
beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  let id = 1;
  for (const [camera_raw, captures] of Object.entries(cameras)) {
    for (const [capture_time, iso] of captures) {
      encoder.append({ ...photo, id: id++, camera_raw, capture_time, iso, iso_bucket: bucketIso(iso) });
    }
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

const epochDay = (januaryDay: number | null) =>
  januaryDay === null ? null : Date.UTC(2024, 0, 1) / 86_400_000 + januaryDay - 1;

describe.each(['iso_bucket', 'year_month'] as const)('Explorer %s median population', xDim => {
  // Each expected series lists its count, numeric median and January median day.
  it.each([
    {
      label: 'Top 3 with Unknown visible', topMode: 'count', hideUnknown: false,
      series: [['Camera A', 6, 200, 2], ['Camera B', 4, 500, 5], ['Camera C', 5, null, null], ['Other', 5, 1200, 12]],
    },
    {
      label: '50% with Unknown visible', topMode: 'percentile', hideUnknown: false,
      series: [['Camera A', 6, 200, 2], ['Camera C', 5, null, null], ['Other', 9, 800, 8]],
    },
    {
      label: 'Top 3 with Unknown hidden', topMode: 'count', hideUnknown: true,
      series: [['Camera A', 2, 200, 2], ['Camera B', 4, 500, 5], ['Camera D', 2, 1100, 11]],
    },
    {
      label: '50% with Unknown hidden', topMode: 'percentile', hideUnknown: true,
      series: [['Camera B', 4, 500, 5], ['Other', 4, 650, 6.5]],
    },
  ] as const)('uses the chart series for $label', async ({ topMode, hideUnknown, series }) => {
    const rows = await engine.queryExplorer({
      ...config, xDim, topMode, hideUnknown, chartType: xDim === 'year_month' ? 'line' : 'area',
    }, filters);
    expect(new Set(rows.map(row => row.series_val))).toEqual(new Set(series.map(([name]) => name)));

    for (const [name, count, isoMedian, dayMedian] of series) {
      const seriesRows = rows.filter(row => row.series_val === name);
      const median = xDim === 'iso_bucket' ? isoMedian : epochDay(dayMedian);
      expect(seriesRows.reduce((sum, row) => sum + row.row_count, 0), name).toBe(count);
      expect.soft(new Set(seriesRows.map(row => row.x_median)), name).toEqual(new Set([median]));
    }
  });
});
