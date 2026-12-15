import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

describe('Explorer populations behind reported values', () => {
  let engine: DuckDbEngine;
  const filters = { ...createDefaultFilters(), yearTo: 2024 };
  const config: ExplorerChartConfig = {
    chartType: 'table', xDim: 'year', yDim: 'month', breakdownDim: 'none',
    metric: 'avg_iso', topN: 2, sortOrder: 'dim_asc', hideUnknown: true,
  };

  beforeAll(async () => {
    const [photo] = createAnalyticsCatalog();
    const encoder = createPhotoArrowAccumulator();
    // The two 2022 photos have three assignments but only one ISO and
    // one native equivalent. Neither camera has a known crop factor.
    // Shared and Main win Top 2. Two of the three remaining labels
    // belong to the same 2023 photo. The 2024 photo has no tags,
    // and filters exclude the 2025 photo before counting assignments.
    const rows: [number, number | null, string[]][] = [
      [2022, 100, ['Shared']],
      [2022, null, ['Shared', 'Main']],
      [2023, 300, ['Main', 'Blue', 'Red']],
      [2023, 900, ['Shared', 'Green']],
      [2024, null, []],
      [2025, 1600, ['Shared', 'Main']],
    ];
    rows.forEach(([year, iso, tags], i) => {
      encoder.append({
        ...photo, id: i + 1, capture_time: `${year}-01-01T12:00:00`, iso,
        camera_raw: 'Unidentified body', focal_length_35mm_raw: i === 1 ? 75 : null,
        megapixels: i === 0 ? 12 : null,
        pick: i === 0 ? 1 : 0, keywords: tags, collections: tags,
      });
    });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it.each(['avg_iso', 'median_iso'] as const)('keeps zero, partial and full %s coverage', async metric => {
    const rows = await engine.queryExplorer({ ...config, metric }, filters);
    expect(rows).toMatchObject([
      { x_val: '2022', row_count: 2, eligible_count: 1, metric_val: 100 },
      { x_val: '2023', row_count: 2, eligible_count: 2, metric_val: 600 },
      { x_val: '2024', row_count: 1, eligible_count: 0, metric_val: null },
    ]);
  });

  it('counts only known resolutions in a page of megapixel sums', async () => {
    const page = await engine.queryExplorerPage({ ...config, metric: 'total_megapixels' }, filters, 0);
    expect(page.rows).toMatchObject([
      { x_val: '2022', row_count: 2, eligible_count: 1, metric_val: 12 },
      { x_val: '2023', row_count: 2, eligible_count: 0, metric_val: null },
      { x_val: '2024', row_count: 1, eligible_count: 0, metric_val: null },
    ]);
  });

  it('counts equivalent focal lengths independently of optical readings', async () => {
    const year = { ...filters, yearTo: 2022 };
    const actual = await engine.queryExplorer({ ...config, metric: 'avg_focal_length' }, year);
    const equivalent = await engine.queryExplorer({ ...config, metric: 'avg_focal_length_35mm' }, year);
    expect.soft(actual).toMatchObject([{ row_count: 2, eligible_count: 2, metric_val: 50 }]);
    expect(equivalent).toMatchObject([{ row_count: 2, eligible_count: 1, metric_val: 75 }]);
  });

  it('uses every matching photo for the pick rate, including the one with missing ISO', async () => {
    const rows = await engine.queryExplorer({ ...config, metric: 'pick_rate' }, { ...filters, yearTo: 2022 });
    expect(rows).toMatchObject([{ row_count: 2, metric_val: 50 }]);
  });

  it.each(['count', 'percentile'] as const)('preserves the population before the %s limit', async topMode => {
    const ranked = {
      ...config, chartType: 'bar', xDim: 'keyword', sortOrder: 'metric_desc', topMode, topPercentile: 60,
    } as const;
    const rows = await engine.queryExplorer({ ...ranked, metric: 'pct' }, filters);
    expect(rows).toMatchObject([
      { x_val: 'Shared', row_count: 3, denominator_count: 8, metric_val: 37.5 },
      { x_val: 'Main', row_count: 2, denominator_count: 8, metric_val: 25 },
    ]);
  });

  it('carries measurement coverage through percentile selection and the median query', async () => {
    const rows = await engine.queryExplorer({
      ...config, chartType: 'line', xDim: 'keyword', topMode: 'percentile', topPercentile: 60, median: 'y',
    }, filters);
    expect(rows).toMatchObject([
      { x_val: 'Main', row_count: 2, eligible_count: 1, metric_val: 300, y_median: 300 },
      { x_val: 'Shared', row_count: 3, eligible_count: 2, metric_val: 500, y_median: 300 },
    ]);
  });

  it.each(['keyword', 'collection'] as const)('uses each year’s %s assignments, including Other', async breakdownDim => {
    const rows = await engine.queryExplorer({ ...config, breakdownDim, metric: 'pct' }, filters);
    expect(rows).toMatchObject([
      { x_val: '2022', series_val: 'Shared', row_count: 2, denominator_count: 3, metric_val: 66.67 },
      { x_val: '2022', series_val: 'Main', row_count: 1, denominator_count: 3, metric_val: 33.33 },
      { x_val: '2023', series_val: 'Other', row_count: 3, denominator_count: 5, metric_val: 60 },
      { x_val: '2023', series_val: 'Main', row_count: 1, denominator_count: 5, metric_val: 20 },
      { x_val: '2023', series_val: 'Shared', row_count: 1, denominator_count: 5, metric_val: 20 },
    ]);
  });

  it('counts measurements per assignment but each photo only once for the reference line', async () => {
    const rows = await engine.queryExplorer({
      ...config, chartType: 'line', breakdownDim: 'keyword', median: 'y',
    }, filters);
    expect.soft(rows.find(r => r.x_val === '2022' && r.series_val === 'Main')).toMatchObject({
      row_count: 1, eligible_count: 0, metric_val: null, y_median: 300,
    });
    // Mean of 300, 300, 900 vs the per-photo median of 300 and 900.
    expect(rows.find(r => r.series_val === 'Other')).toMatchObject({
      row_count: 3, eligible_count: 3, metric_val: 500, y_median: 600,
    });
  });

  it('gives each heatmap cell the full filtered grid denominator and its own measurement count', async () => {
    const years = { ...filters, yearTo: 2023 };
    const shares = await engine.queryHeatmap('year', 'keyword', 'pct', years);
    const readings = await engine.queryHeatmap('year', 'keyword', 'avg_iso', years);
    expect.soft(shares.find(c => c.x_val === '2022' && c.y_val === 'Shared')).toMatchObject({
      row_count: 2, denominator_count: 8, metric_val: 25,
    });
    expect.soft(readings.find(c => c.x_val === '2022' && c.y_val === 'Shared')).toMatchObject({
      row_count: 2, eligible_count: 1, metric_val: 100,
    });
    expect(readings.find(c => c.x_val === '2022' && c.y_val === 'Main')).toMatchObject({
      row_count: 1, eligible_count: 0, metric_val: null,
    });
  });
});
