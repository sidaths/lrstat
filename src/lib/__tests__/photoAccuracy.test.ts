import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const defaults = createDefaultFilters();

const annual: ExplorerChartConfig = {
  chartType: 'bar', xDim: 'year', yDim: 'month', breakdownDim: 'none',
  metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
};

it('groups stored APEX durations at nominal boundaries without rounding the median', async () => {
  const encoder = createPhotoArrowAccumulator();
  const rows = createAnalyticsCatalog();
  const seconds = [
    0.0005000000986563715, // Tv 10.965784, nominally 1/2000
    0.002000000394625486, // Tv 8.965784, nominally 1/500
    0.008000001578501939, // Tv 6.965784, nominally 1/125
    (1 / 125) * 2 ** 0.51e-6, // Outside the APEX rounding tolerance
  ];
  seconds.forEach((shutter_seconds, i) => {
    encoder.append({ ...rows[i], shutter_seconds, shutter_bucket: 'Unknown' });
  });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const result = await engine.queryExplorer({
      ...annual, chartType: 'line', xDim: 'shutter_bucket',
    }, defaults);
    expect(result.map(row => [row.x_val, row.row_count])).toEqual([
      ['<=1/2000s', 1], ['>1/2000–1/500s', 1], ['>1/500–1/125s', 1], ['>1/125–1/30s', 1],
    ]);
    expect(await engine.queryFilterCount({ ...defaults, shutterBucket: '>1/500–1/125s' })).toBe(1);
    expect(result[0].x_median).toBe((seconds[1] + seconds[2]) / 2);
  } finally {
    close();
  }
});

const captures = [
  ['1948-02-29', 1 / 2000],
  ['2000-02-29 00:00:00.125+05:30', 1 / 1600],
  ['2024-05-01T10:30-07:00', 1 / 400],
  ['2024-05-01T10:59:59.5', 10],
  ['2024-05-01T00:00:00', 10.1],
  ['2023-02-29T12:00', 1 / 500],
  ['1904-01-01T00:00:00.000Z', 1 / 125],
] as const;

describe('photographic metadata in stored catalog rows', () => {
  let engine: DuckDbEngine;

  beforeAll(async () => {
    const fixtureRow = createAnalyticsCatalog()[0];
    const encoder = createPhotoArrowAccumulator();
    captures.forEach(([capture_time, shutter_seconds], index) => {
      // Supply stale derived columns as a snapshot would. Cleanup must use the
      // capture time and exposure duration to recover the correct dimensions.
      encoder.append({
        ...fixtureRow,
        id: index + 1,
        capture_time,
        date_valid: index !== 0 && index !== 6,
        shutter_seconds,
        shutter_bucket: '<=1/2000s',
      });
    });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it('includes historical scans and excludes impossible calendar days and clock sentinels', async () => {
    expect(await engine.querySummaryKpis(defaults)).toMatchObject({
      totalShots: 5, shootingDays: 3, minYear: 1948, maxYear: 2024,
    });
    const years = await engine.queryExplorer(annual, defaults);
    expect(years.map(row => [row.x_val, row.row_count])).toEqual([
      ['1948', 1], ['2000', 1], ['2024', 3],
    ]);
    const hours = await engine.queryExplorer({ ...annual, xDim: 'hour' }, defaults);
    expect(hours.map(row => [row.x_val, row.row_count])).toEqual([
      ['00:00', 2], ['10:00', 2], ['Unknown', 1],
    ]);
  });

  it('reclassifies shutter buckets from unrounded exposure durations for charts and filters', async () => {
    const rows = await engine.queryExplorer({ ...annual, xDim: 'shutter_bucket' }, defaults);
    expect(rows.map(row => [row.x_val, row.row_count])).toEqual([
      ['<=1/2000s', 1], ['>1/2000–1/500s', 1], ['>1/500–1/125s', 1], ['>1–10s', 1], ['>10s', 1],
    ]);
    expect(await engine.queryFilterCount({ ...defaults, shutterBucket: '>1/500–1/125s' })).toBe(1);
  });
});

it('takes the local second median per series and ignores date-only scans', async () => {
  const rows = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const timestamps = [
    '2022-01-05', '2022-01-20T00:00:00Z',
    '2022-03-02T14:01:00.5+05:30', '2022-03-08T14:01:01-05:00',
  ];
  timestamps.forEach((capture_time, index) => encoder.append({ ...rows[index], capture_time }));
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const config = { ...annual, chartType: 'area', xDim: 'hour' } as const;
    const hours = await engine.queryExplorer(config, defaults);
    expect(hours.map(r => r.x_median)).toEqual([50460.5, 50460.5, 50460.5]);
    const byCamera = await engine.queryExplorer({ ...config, breakdownDim: 'camera' }, defaults);
    expect(byCamera.find(r => r.series_val === 'Canon EOS R5')?.x_median).toBe(50460.5);
    expect(byCamera.find(r => r.series_val === 'Nikon Z 6')?.x_median).toBe(25230.5);
    const midnight = await engine.queryExplorer(config, { ...defaults, ratings: [3] });
    expect(midnight[0].x_median).toBe(0);
  } finally {
    close();
  }
});
