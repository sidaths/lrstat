import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig, MetricKey } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { buildSeriesOption, hasSeriesMedians } from '../chartOptions';
import type { DuckDbEngine, ExplorerRow } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { METRICS } from '../explorerOptions';
import { isTableOnlyMetric } from '../metrics';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const monthly: ExplorerChartConfig = {
  chartType: 'bar', xDim: 'year_month', yDim: 'month', breakdownDim: 'camera',
  metric: 'count', topN: 2, sortOrder: 'dim_asc', hideUnknown: false,
};

const categories = (rows: ExplorerRow[]) => [...new Set(rows.map(row => row.x_val))];

describe('Explorer breakdown analytics', () => {
  let engine: DuckDbEngine;
  const filters = createDefaultFilters();

  beforeAll(async () => {
    const encoder = createPhotoArrowAccumulator();
    for (const row of createAnalyticsCatalog()) {
      encoder.append({
        ...row, source_file_id: BigInt(row.id), file_size_bytes: 12_000_000n,
        activity_hours: row.id === 1 ? [{
          epoch_hour: Date.parse('2022-03-05T10:00Z') / 3600000, develop_actions: 4, export_events: 2,
        }] : [],
      });
    }
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it('keeps all years in older single-axis bars and honors explicit category limits', async () => {
    const annual = {
      ...monthly, xDim: 'year', breakdownDim: 'none', topMode: 'percentile', topPercentile: 50,
    } as const;
    const all = await engine.queryExplorer(annual, filters);
    expect(categories(all)).toEqual(['2022', '2023', '2024']);

    const count = await engine.queryExplorer({ ...annual, metric: 'pct', xTopN: 1 }, filters);
    expect(count).toMatchObject([{ x_val: '2022', row_count: 5, denominator_count: 11 }]);

    const coverage = await engine.queryExplorer({
      ...annual, xTopMode: 'percentile', xTopPercentile: 50, sortOrder: 'dim_desc',
    }, filters);
    expect(categories(coverage)).toEqual(['2023', '2022']);
  });

  it('applies the Year category limit before ranking the camera breakdown', async () => {
    const annual = { ...monthly, chartType: 'stacked_bar_100', xDim: 'year', metric: 'pct' } as const;
    const all = await engine.queryExplorer(annual, filters);
    expect(categories(all)).toEqual(['2022', '2023', '2024']);
    const count = await engine.queryExplorer({ ...annual, xTopN: 1 }, filters);
    expect(count).toEqual(await engine.queryExplorer(annual, { ...filters, years: [2022] }));
    const coverage = await engine.queryExplorer({ ...annual, xTopMode: 'percentile', xTopPercentile: 50 }, filters);
    expect(coverage).toEqual(await engine.queryExplorer(annual, { ...filters, years: [2022, 2023] }));
  });

  it('keeps every Year for running counts and reference lines even with a category limit', async () => {
    const running = { ...monthly, xDim: 'year', metric: 'cumulative', breakdownDim: 'none' } as const;
    const counts = await engine.queryExplorer({ ...running, xTopN: 1 }, filters);
    expect(counts.map(row => [row.x_val, row.metric_val])).toEqual([
      ['2022', 5], ['2023', 9], ['2024', 11],
    ]);

    const trend = { ...monthly, xDim: 'year', chartType: 'line' } as const;
    const line = await engine.queryExplorer({ ...trend, xTopMode: 'percentile', xTopPercentile: 50 }, filters);
    expect(categories(line)).toEqual(['2022', '2023', '2024']);
    expect(line.some(row => row.x_median !== undefined)).toBe(true);
    expect(line).toEqual(await engine.queryExplorer(trend, filters));
  });

  it('offers each metric once and computes it for the same camera and year', async () => {
    // Three of five 2022 photos are Canon. IDs 1, 3 and 5 have ISO 100,
    // 400 and 200. Each is 24 MP at 50 mm and f/2 on a full-frame body.
    const expected: Partial<Record<MetricKey, number | null>> = {
      count: 3, pct: 60, cumulative: 3, distinct_days: 3, total_megapixels: 72, total_file_size_mb: 36,
      median_file_size_mb: 12, recorded_export_rate: 0,
      median_first_export_days: 59, // 5 January to 5 March, despite two exports in the same hour.
      total_video_minutes: 0.2,
      first_use: Date.UTC(2022, 0, 5) / 86_400_000,
      most_recent_use: Date.UTC(2022, 9, 10) / 86_400_000,
      photos_per_shooting_day: 1, picks_per_shooting_day: 0.67, flag_coverage: 66.67, pick_share_of_flags: 100,
      total_edit_seconds: null, avg_edit_seconds: null, edit_estimate_count: 0,
      median_edit_seconds_60: null, median_edit_seconds_120: null, median_edit_seconds_300: null,
      pick_count: 2, reject_count: 0, pick_rate: 66.67, rated_3_plus_rate: 66.67,
      edited_rate: 0, avg_iso: 233.3, median_iso: 200,
      iso_p10: 120, iso_p90: 360, iso_percentile_range: 200,
      avg_focal_length: 50, avg_focal_length_35mm: 50, focal_length_35mm_sources: 3, avg_crop_factor: 1,
      avg_aperture: 2, avg_aperture_35mm: 2,
      export_events: 2, develop_actions: 4,
    };
    expect([...METRICS].sort()).toEqual(Object.keys(expected).sort());
    for (const metric of METRICS) {
      const videos = metric === 'total_video_minutes';
      const sources = metric === 'focal_length_35mm_sources';
      const rows = await engine.queryExplorer({
        ...monthly, xDim: 'year', metric, sortOrder: 'metric_desc', chartType: isTableOnlyMetric(metric) ? 'table' : monthly.chartType,
      }, videos ? { ...filters, media: 'videos' } : filters);
      const group = rows.find(row => row.x_val === '2022' && row.series_val === 'Canon EOS R5');
      const rowCount = metric === 'export_events' || metric === 'develop_actions' ? expected[metric] : videos ? 1 : 3;
      expect(group, metric).toMatchObject({ row_count: rowCount, metric_val: expected[metric] });
      if (sources) expect(group).toMatchObject({ focal35Native: 0, focal35Database: 3, focal35Override: 0 });
      if (metric === 'edit_estimate_count') expect(group).toMatchObject({ edit_estimate_population: 3 });
    }
  });

  it.each(METRICS.filter(metric => !isTableOnlyMetric(metric)))('checks date median eligibility from query to camera chart for %s', async metric => {
    const area: ExplorerChartConfig = { ...monthly, chartType: 'area', metric };
    const rows = await engine.queryExplorer(area, filters);
    const expected = ['count', 'pct', 'cumulative', 'develop_actions', 'export_events'].includes(metric);
    expect(rows.some(row => row.x_median !== undefined)).toBe(expected);
    expect(hasSeriesMedians(buildSeriesOption(area, rows, 'light'))).toBe(expected);
  });

  it.each(['dim_asc', 'dim_desc'] as const)(
    'accumulates every displayed series and carries gaps forward with %s',
    async sortOrder => {
      const rows = await engine.queryExplorer({
        ...monthly, chartType: 'line', breakdownDim: 'pick_label', metric: 'cumulative', sortOrder,
      }, filters);
      const periods = [
        ['2022-01', [1, 1, 0], [1, 1, 0]],
        ['2022-03', [2, 1, 1], [1, 0, 1]],
        ['2022-10', [2, 2, 1], [0, 1, 0]],
        ['2023-01', [3, 2, 1], [1, 0, 0]],
        ['2023-02', [4, 3, 1], [1, 1, 0]],
        ['2023-11', [4, 4, 1], [0, 1, 0]],
        ['2024-01', [4, 5, 1], [0, 1, 0]],
        ['2024-06', [4, 5, 2], [0, 0, 1]],
      ] as const;
      const expectedOrder = periods.map(([period]) => period);
      if (sortOrder === 'dim_desc') expectedOrder.reverse();
      expect(categories(rows)).toEqual(expectedOrder);
      const byCell = new Map(rows.map(row => [`${row.x_val}:${row.series_val}`, row]));
      for (const [period, totals, counts] of periods) {
        ['Picked', 'Unflagged', 'Other'].forEach((series, index) => {
          expect(byCell.get(`${period}:${series}`)).toMatchObject({
            metric_val: totals[index], row_count: counts[index],
          });
        });
      }
      expect(rows).toHaveLength(24);
      expect(rows.reduce((sum, row) => sum + row.row_count, 0)).toBe(11);
    }
  );

  it('sorts by the average over contributing entries with unequal series sizes', async () => {
    const rows = await engine.queryExplorer({
      ...monthly, xDim: 'year', metric: 'avg_focal_length', sortOrder: 'metric_desc',
    }, filters);
    // The original-row averages for 2022, 2023, and 2024 are 44, 40, and 42.5.
    // Giving Canon and Nikon equal weight would give 42.5 for each year.
    expect(categories(rows)).toEqual(['2022', '2024', '2023']);
  });

  it('uses the exact cross-series median when sorting by median ISO', async () => {
    const rows = await engine.queryExplorer({
      ...monthly, xDim: 'year', metric: 'median_iso', sortOrder: 'metric_desc',
    }, filters);
    expect(categories(rows)).toEqual(['2024', '2022', '2023']);
  });

  it.each(['none', 'camera'] as const)('can select the busiest years independently of median ISO by %s', async breakdownDim => {
    const chart = { ...monthly, xDim: 'year', metric: 'median_iso', breakdownDim, xTopN: 2 } as const;
    const byVolume = await engine.queryExplorer({ ...chart, sortOrder: 'frequency_desc' }, filters);
    const byValue = await engine.queryExplorer({ ...chart, sortOrder: 'metric_desc' }, filters);
    const byFewest = await engine.queryExplorer({ ...chart, sortOrder: 'frequency_asc' }, filters);
    expect(categories(byVolume)).toEqual(['2022', '2023']);
    expect(categories(byValue)).toEqual(['2024', '2022']);
    expect(categories(byFewest)).toEqual(['2024', '2023']);
    expect(byVolume.filter(row => row.x_val === '2022')).toEqual(byValue.filter(row => row.x_val === '2022'));
  });

  it('places unavailable metric values last and resolves ties by X and series', async () => {
    const rows = await engine.queryExplorer({ ...monthly, metric: 'avg_iso', sortOrder: 'metric_asc' }, filters);
    expect(categories(rows)).toEqual([
      '2023-01', '2022-01', '2022-10', '2023-02', '2024-01', '2022-03', '2024-06', '2023-11',
    ]);
    expect(rows.filter(row => row.x_val === '2022-01').map(row => row.series_val)).toEqual([
      'Canon EOS R5', 'Nikon Z 6',
    ]);
  });

  it('counts a day shared by several series once when sorting by distinct days', async () => {
    const rows = await engine.queryExplorer({
      ...monthly, breakdownDim: 'color_label', metric: 'distinct_days', sortOrder: 'metric_asc',
    }, { ...filters, excludeVirtualCopies: false });
    expect(categories(rows)).toEqual([
      '2022-10', '2023-01', '2023-11', '2024-01', '2024-06', '2022-01', '2022-03', '2023-02',
    ]);
  });

  it('shows the series share of its period and sorts periods by their share of all rows', async () => {
    const rows = await engine.queryExplorer({ ...monthly, metric: 'pct', sortOrder: 'metric_desc' }, filters);
    expect(categories(rows)).toEqual([
      '2022-01', '2022-03', '2023-02', '2022-10', '2023-01', '2023-11', '2024-01', '2024-06',
    ]);
    expect(rows.filter(row => row.x_val === '2022-01').map(row => row.metric_val)).toEqual([50, 50]);
    expect(rows.find(row => row.x_val === '2022-10')?.metric_val).toBe(100);
  });
});

describe('Explorer percentile coverage', () => {
  let engine: DuckDbEngine;
  const filters = createDefaultFilters();
  const annual = { ...monthly, xDim: 'year', metric: 'pct' } as const;
  const through2023 = { ...filters, yearTo: 2023 };

  beforeAll(async () => {
    const [photo] = createAnalyticsCatalog();
    const encoder = createPhotoArrowAccumulator();
    const groups = [
      [2022, 'Camera A', 10], [2022, 'Camera B', 14], [2022, 'Camera C', 4],
      [2023, 'Camera A', 18], [2023, 'Camera B', 4],
      [2024, 'Unknown', 3],
    ] as const;
    let id = 1;
    for (const [year, camera_raw, count] of groups) {
      for (let i = 0; i < count; i++) {
        encoder.append({ ...photo, id: id++, camera_raw, capture_time: `${year}-01-01T12:00:00` });
      }
    }
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it('stops at the exact Year coverage threshold and preserves the selection denominator', async () => {
    const rows = await engine.queryExplorer({
      ...annual, breakdownDim: 'none', xTopMode: 'percentile', xTopPercentile: 56,
    }, through2023);
    expect(rows).toEqual([
      { x_val: '2022', series_val: 'Total', metric_val: 56, row_count: 28, denominator_count: 50 },
    ]);
  });

  it('applies exact category coverage before selecting series by count or coverage', async () => {
    const limited = { ...annual, xTopMode: 'percentile', xTopPercentile: 56 } as const;
    const coverage = await engine.queryExplorer({
      ...limited, topMode: 'percentile', topPercentile: 50,
    }, through2023);
    const count = await engine.queryExplorer(limited, through2023);
    expect(coverage.map(row => [row.x_val, row.series_val, row.row_count, row.denominator_count])).toEqual([
      ['2022', 'Camera B', 14, 28], ['2022', 'Other', 14, 28],
    ]);
    expect(count.map(row => [row.x_val, row.series_val, row.row_count, row.denominator_count])).toEqual([
      ['2022', 'Camera B', 14, 28], ['2022', 'Camera A', 10, 28], ['2022', 'Other', 4, 28],
    ]);
  });

  it('reserves Unknown outside the series coverage budget but includes it in shares', async () => {
    const rows = await engine.queryExplorer({
      ...annual, xDim: 'month', showUnknownBreakdown: true, hideUnknown: true,
      topMode: 'percentile', topPercentile: 56,
    }, filters);
    expect(rows.map(row => [row.series_val, row.row_count, row.denominator_count, row.metric_val])).toEqual([
      ['Camera A', 28, 53, 52.83], ['Other', 22, 53, 41.51], ['Unknown', 3, 53, 5.66],
    ]);
  });
});

describe('Explorer alphabetical category order', () => {
  let engine: DuckDbEngine;
  const filters = createDefaultFilters();

  beforeAll(async () => {
    const [photo] = createAnalyticsCatalog();
    const encoder = createPhotoArrowAccumulator();
    ['Zebra', 'apple', 'banana', 'Apple', 'apple'].forEach((city, index) => {
      encoder.append({ ...photo, id: index + 1, city });
    });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it.each(['none', 'camera'] as const)('ranks mixed-case categories and keeps their labels with %s breakdown', async breakdownDim => {
    const chart: ExplorerChartConfig = {
      ...monthly, xDim: 'city', breakdownDim,
      ...(breakdownDim === 'none' ? { topN: 3 } : { xTopN: 3 }),
    };
    const byCategory = async (sortOrder: ExplorerChartConfig['sortOrder']) =>
      (await engine.queryExplorer({ ...chart, sortOrder }, filters)).map(row => [row.x_val, row.row_count]);

    expect(await byCategory('dim_asc')).toEqual([['Apple', 1], ['apple', 2], ['banana', 1]]);
    expect(await byCategory('dim_desc')).toEqual([['Zebra', 1], ['banana', 1], ['Apple', 1]]);
    expect(await byCategory('metric_desc')).toEqual([['apple', 2], ['Apple', 1], ['Zebra', 1]]);
  });
});

describe('Explorer sorting with multi-valued breakdowns', () => {
  let engine: DuckDbEngine;
  const filters = { ...createDefaultFilters(), minRating: 3 };

  beforeAll(async () => {
    const fixture = createAnalyticsCatalog();
    const encoder = createPhotoArrowAccumulator();
    const photos = [
      { index: 0, iso: 100, tags: ['Featured', 'Sunrise', 'Forest', 'Walk', ''], rating: 4 },
      { index: 1, iso: 500, tags: ['Featured'], rating: 4 },
      { index: 2, iso: 10, tags: [''], rating: 4 }, // Hidden series
      { index: 3, iso: 10, tags: ['Featured'], rating: 1 }, // Filtered out
      { index: 5, iso: 250, tags: ['Featured'], rating: 4 },
      { index: 6, iso: 250, tags: ['Featured'], rating: 4 },
      { index: 7, iso: 250, tags: ['Featured'], rating: 4 },
    ];
    for (const { index, iso, tags, rating } of photos) {
      encoder.append({ ...fixture[index], iso, keywords: tags, collections: tags, rating });
    }
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it.each(['keyword', 'collection'] as const)(
    'sorts X by its per-photo average when a photo contributes to multiple %s series',
    async breakdownDim => {
      const rows = await engine.queryExplorer({
        ...monthly, xDim: 'year', breakdownDim, metric: 'avg_iso',
        sortOrder: 'metric_desc', hideUnknown: true,
      }, filters);
      // The per-photo means are 300 and 250. Memberships would lower 2022 to 180.
      expect(categories(rows)).toEqual(['2022', '2023']);
      expect(rows.filter(row => row.x_val === '2022').map(row => [row.metric_val, row.row_count])).toEqual([
        [300, 2], [100, 2], [100, 1],
      ]);
    }
  );

  it('pairs every keyword with every collection after filtering the original photos', async () => {
    // One eligible photo has four non-empty tags on each axis. The other
    // four contribute only to Featured × Featured. Side-by-side UNNEST
    // would zip the two lists and lose the off-diagonal pairs.
    const cells = await engine.queryHeatmap('keyword', 'collection', 'count', filters);
    expect(cells).toHaveLength(16);
    expect(cells.reduce((total, c) => total + c.row_count, 0)).toBe(20);
    expect(cells).toContainEqual({
      x_val: 'Featured', y_val: 'Featured', metric_val: 5, row_count: 5,
    });
    expect(cells).toContainEqual({
      x_val: 'Sunrise', y_val: 'Walk', metric_val: 1, row_count: 1,
    });

    // Reusing one dimension must expand it only once.
    const same = await engine.queryHeatmap('keyword', 'keyword', 'count', filters);
    expect(same).toHaveLength(4);
    expect(same.every(c => c.x_val === c.y_val)).toBe(true);
    expect(same.reduce((total, c) => total + c.row_count, 0)).toBe(8);
  });

  it('sorts count and share by photos while preserving within-X membership percentages', async () => {
    const config: ExplorerChartConfig = {
      ...monthly, xDim: 'year', breakdownDim: 'keyword',
      metric: 'count', sortOrder: 'metric_desc', hideUnknown: true,
    };
    const counts = await engine.queryExplorer(config, filters);
    const shares = await engine.queryExplorer({ ...config, metric: 'pct' }, filters);
    const ratesByVolume = await engine.queryExplorer({
      ...config, metric: 'pick_rate', sortOrder: 'frequency_desc',
    }, filters);
    expect(categories(counts)).toEqual(['2023', '2022']);
    expect(categories(shares)).toEqual(['2023', '2022']);
    expect(categories(ratesByVolume)).toEqual(['2023', '2022']);
    expect(shares.filter(row => row.x_val === '2022').map(row => [row.metric_val, row.row_count])).toEqual([
      [40, 2], [40, 2], [20, 1],
    ]);
  });
});
