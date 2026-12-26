import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { buildSeriesOption } from '../chartOptions';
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
    expect(await engine.queryFilterCount({ ...defaults, shutterBuckets: ['>1/500–1/125s'] })).toBe(1);
    expect(result[0].x_median).toBe((seconds[1] + seconds[2]) / 2);
  } finally {
    close();
  }
});

it('combines exposure ranges within fields and intersects fields with focal length', async () => {
  const encoder = createPhotoArrowAccumulator();
  for (const row of createAnalyticsCatalog()) encoder.append(row);
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const selected = {
      ...defaults,
      apertureBuckets: ['f/1.8–2.0', 'f/3.2–4.0'],
      isoBuckets: ['<=100', '250–400'],
      shutterBuckets: ['>1/2000–1/500s', '>1/500–1/125s'],
    };
    expect(await engine.queryFilterCount(selected)).toBe(5);
    expect(await engine.queryFilterCount({
      ...selected, apertureBuckets: ['f/1.8–2.0', 'Unknown'],
    })).toBe(3);
    expect(await engine.queryFilterCount({
      ...selected, shutterBuckets: ['>1/500–1/125s', 'Unknown'],
    })).toBe(3);
    expect(await engine.queryFilterCount({
      ...selected, focalLength35mmBuckets: ['50–69 mm'],
    })).toBe(4);

    for (const key of ['apertureBucketsMatchNone', 'isoBucketsMatchNone', 'shutterBucketsMatchNone'] as const) {
      expect(await engine.queryFilterCount({ ...selected, [key]: true })).toBe(0);
    }
    expect(await engine.queryFilterCount({ ...defaults, isoBuckets: ['Unknown'] })).toBe(1);
  } finally {
    close();
  }
});

it('uses the local calendar day for monthly labels, distinct days and exact medians', async () => {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  // Leave the stored calendar fields stale. Only the capture text is authoritative.
  const timestamps = [
    '0001-07-01', '1969-12-31T23:00-07:00', '1970-01-01T01:00+05:30',
    '1970-01-01', '2023-02-29', '1904-01-01T00:00:00Z', null,
  ];
  timestamps.forEach((capture_time, i) => encoder.append({ ...photo, id: i + 1, capture_time }));
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const filters = { ...defaults, excludeInvalidDates: false };
    const monthly = { ...annual, xDim: 'year_month', chartType: 'line' } as const;
    expect(await engine.querySummaryKpis(filters)).toMatchObject({
      totalShots: 7, shootingDays: 3, datedCount: 4,
    });
    const days = await engine.queryExplorer({ ...monthly, metric: 'distinct_days' }, filters);
    expect(days.map(r => [r.x_val, r.row_count, r.metric_val])).toEqual([
      ['0001-07', 1, 1], ['1969-12', 1, 1], ['1970-01', 2, 1], ['Unknown', 3, 0],
    ]);
    // The middle observations straddle midnight at the Unix epoch.
    for (const xDim of ['year', 'year_month'] as const) {
      const rows = await engine.queryExplorer({ ...monthly, xDim }, filters);
      expect(rows.map(r => r.x_median)).toEqual([-0.5, -0.5, -0.5, -0.5]);
    }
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
      totalShots: 5, shootingDays: 3, firstCaptureDate: '1948-02-29', lastCaptureDate: '2024-05-01',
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
    expect(await engine.queryFilterCount({ ...defaults, shutterBuckets: ['>1/500–1/125s'] })).toBe(1);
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
    // The shorter interval goes from 14:01 to midnight, in that order.
    expect(hours.map(r => r.x_median)).toEqual([50461, 50461, 50461]);
    const byCamera = await engine.queryExplorer({ ...config, breakdownDim: 'camera' }, defaults);
    expect(byCamera.find(r => r.series_val === 'Canon EOS R5')?.x_median).toBe(50460.5);
    expect(byCamera.find(r => r.series_val === 'Nikon Z 6')?.x_median).toBe(68430.5);
    const midnight = await engine.queryExplorer(config, { ...defaults, ratings: [3] });
    expect(midnight[0].x_median).toBe(0);
  } finally {
    close();
  }
});

describe('local hour medians around midnight', () => {
  const hour = { ...annual, chartType: 'line', xDim: 'hour' } as const;
  let engine: DuckDbEngine;

  beforeAll(async () => {
    const encoder = createPhotoArrowAccumulator();
    const [photo] = createAnalyticsCatalog();
    let id = 0;
    // Three daytime rows make 2022 the top series. 2023 and 2024
    // contribute one observation each to the overnight Other series.
    for (const [year, clocks] of [
      [2022, ['08:00', '12:00', '16:00']],
      [2023, ['23:50']],
      [2024, ['00:10']],
      [2025, ['06:00', '18:00']],
      [2026, ['23:59:59.25', '00:00:00.25']],
    ] as const) {
      for (const clock of clocks) {
        encoder.append({ ...photo, id: ++id, capture_time: `${year}-01-01T${clock}` });
      }
    }
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it('places the median of 23:50 and 00:10 at midnight on either axis direction', async () => {
    for (const sortOrder of ['dim_asc', 'dim_desc'] as const) {
      const config = { ...hour, sortOrder };
      const rows = await engine.queryExplorer(config, { ...defaults, yearFrom: 2023, yearTo: 2024 });
      expect(rows.map(row => row.x_median)).toEqual([0, 0]);
      const option = buildSeriesOption(config, rows, 'light') as {
        series: { markLine: { data: { xAxis: number; label: { formatter: string } }[] } }[];
      };
      expect(option.series[1].markLine.data[0]).toMatchObject({
        xAxis: sortOrder === 'dim_asc' ? 0 : 1, label: { formatter: 'Median: 00:00' },
      });
    }
  });

  it('decides the interval after grouping the displayed series, including Other', async () => {
    const rows = await engine.queryExplorer({
      ...hour, chartType: 'area', breakdownDim: 'year', topMode: 'percentile',
      topPercentile: 50, metric: 'pct',
    }, { ...defaults, yearTo: 2024 });
    expect(new Map(rows.map(r => [r.series_val, r.x_median]))).toEqual(
      new Map([['2022', 43200], ['Other', 0]])
    );
  });

  it('keeps daytime ordering for broad distributions and exactly twelve hours', async () => {
    const broad = await engine.queryExplorer(hour, { ...defaults, yearTo: 2024 });
    const tie = await engine.queryExplorer(hour, { ...defaults, yearFrom: 2025, yearTo: 2025 });
    expect(broad[0].x_median).toBe(43200);
    expect(tie[0].x_median).toBe(43200);
  });

  it('preserves fractions when the midpoint lands just before midnight', async () => {
    const rows = await engine.queryExplorer({ ...hour, metric: 'cumulative' },
      { ...defaults, yearFrom: 2026 });
    expect(rows[0].x_median).toBe(86399.75);
  });
});
