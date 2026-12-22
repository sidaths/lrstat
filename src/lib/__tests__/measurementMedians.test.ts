import { beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { bucketIso } from '../exifFormat';
import { buildAreaExactMedianQuery, buildExplorerQuery, createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const config: ExplorerChartConfig = {
  chartType: 'line', xDim: 'year_month', yDim: 'month', breakdownDim: 'none',
  metric: 'avg_iso', median: 'y', topN: 2, sortOrder: 'dim_asc', hideUnknown: false,
};
const filters = { ...createDefaultFilters(), yearTo: 2024, minRating: 3 };

let engine: DuckDbEngine;
beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  let id = 1;
  const months = [
    ['Camera A', [100, 100, 200, 400]],
    ['Camera B', [800, 1600, 3200]],
    ['Camera C', [null, null]],
    ['Camera D', [6400]],
    ['Unknown', [12800]],
  ] as const;
  months.forEach(([camera_raw, readings], index) => {
    for (const iso of readings) {
      const tags = id <= 7 ? ['Featured'] : [];
      if (id <= 3) tags.push('Shared');
      if (id === 1) tags.push('Extra', 'Bonus');
      if (id === 7) tags.push('Spare');
      encoder.append({
        ...photo, id: id++, camera_raw, iso, iso_bucket: bucketIso(iso), keywords: tags, collections: tags,
        capture_time: `2024-0${index + 1}-01T12:00:00`,
      });
    }
  });
  encoder.append({ ...photo, id: id++, rating: 1, iso: 50 }); // Filtered out.
  for (let iso = 1; iso <= 51; iso++) {
    encoder.append({ ...photo, id: id++, iso, city: `City ${iso}`, capture_time: '2025-01-01T12:00:00' });
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it.each(['avg_iso', 'median_iso'] as const)('takes the median of readings behind monthly %s', async metric => {
  // The middle of nine readings is 800. Taking the median of the four
  // monthly averages or monthly medians would give 4,133.35 or 4,000.
  const rows = await engine.queryExplorer({ ...config, metric }, filters);
  expect(new Set(rows.map(row => row.y_median))).toEqual(new Set([800]));
  expect(rows.map(({ y_median, ...cell }) => cell)).toEqual(
    await engine.queryExplorer({ ...config, metric, median: 'off' }, filters)
  );
});

it('restricts a single line to the categories selected by metric rank or coverage', async () => {
  const cameras = { ...config, xDim: 'camera', sortOrder: 'metric_desc' } as const;
  const top = await engine.queryExplorer(cameras, filters);
  expect(top.map(row => [row.x_val, row.y_median])).toEqual([['Unknown', 9600], ['Camera D', 9600]]);
  const half = await engine.queryExplorer({ ...cameras, topMode: 'percentile', topPercentile: 50 }, filters);
  expect(half.map(row => [row.x_val, row.y_median])).toEqual([['Camera B', 400], ['Camera A', 400]]);
});

it('ranks cameras before dropping missing readings and recomputes Other after Hide Unknown', async () => {
  const byCamera = { ...config, chartType: 'area', breakdownDim: 'camera' } as const;
  const medians = async (patch: Partial<ExplorerChartConfig>) => {
    const rows = await engine.queryExplorer({ ...byCamera, ...patch }, filters);
    return Object.fromEntries(rows.map(row => [row.series_val, row.y_median]));
  };
  const named = { 'Camera A': 150, 'Camera B': 1600 };
  expect(await medians({})).toEqual({ ...named, Other: 9600 });
  expect(await medians({ hideUnknown: true })).toEqual({ ...named, Other: 6400 });
  expect(await medians({ topMode: 'percentile', topPercentile: 80 })).toEqual({
    ...named, 'Camera C': null, Other: 9600,
  });
});

it('ranks the breakdown series without dropping cities from the median', async () => {
  const rows = await engine.queryExplorer({
    ...config, xDim: 'city', breakdownDim: 'camera', sortOrder: 'metric_desc',
  }, { ...filters, yearFrom: 2025, yearTo: 2025 });
  expect(rows).toHaveLength(51);
  expect(new Set(rows.map(row => row.y_median))).toEqual(new Set([26])); // ISO 1 through 51
});

it('computes breakdown y_median over only the displayed xTopN categories', async () => {
  const rows = await engine.queryExplorer({
    ...config, xDim: 'city', breakdownDim: 'camera', xTopN: 5, sortOrder: 'metric_desc',
  }, { ...filters, yearFrom: 2025, yearTo: 2025 });
  expect(rows).toHaveLength(5);
  expect(new Set(rows.map(row => row.y_median))).toEqual(new Set([49])); // ISO 47 through 51
});

it.each(['keyword', 'collection'] as const)('counts a photo once per displayed series across %s labels', async dim => {
  const rows = await engine.queryExplorer({ ...config, xDim: dim, topN: 10 }, filters);
  expect(new Set(rows.map(row => row.y_median))).toEqual(new Set([400]));
  const breakdown = await engine.queryExplorer({ ...config, breakdownDim: dim }, filters);
  // Other contains Extra and Bonus on the same ISO 100 photo and Spare on
  // an ISO 3200 photo. The ISO 100 photo also belongs to both named series.
  expect(Object.fromEntries(breakdown.map(row => [row.series_val, row.y_median]))).toEqual({
    Featured: 400, Shared: 100, Other: 1650,
  });
});

it.each(['keyword', 'collection'] as const)('keeps X and Y photo medians aligned after grouping %s labels', async breakdownDim => {
  const chart = { ...config, xDim: 'iso_bucket', breakdownDim } as const;
  const x = await engine.queryExplorer({ ...chart, metric: 'count', median: 'x' }, filters);
  const y = await engine.queryExplorer(chart, filters);
  const expected = { Featured: 400, Shared: 100, Other: 1650 };
  // Keep both ISO 100 memberships in the plotted count. Only the reference
  // reduces the three memberships in Other to the two contributing photos.
  expect(x.filter(row => row.series_val === 'Other').map(row => row.metric_val)).toEqual([2, 1]);
  expect(Object.fromEntries(y.map(row => [row.series_val, row.y_median]))).toEqual(expected);
  expect(Object.fromEntries(x.map(row => [row.series_val, row.x_median]))).toEqual(expected);
});

it('avoids reference queries for disabled, unsupported or incompatible lines', () => {
  for (const patch of [
    { median: undefined }, { median: 'off' }, { median: 'x' }, { chartType: 'bar' },
    { metric: 'count', median: 'off' }, { metric: 'pick_rate' }, { metric: 'total_megapixels' },
  ] as const) {
    expect(buildAreaExactMedianQuery({ ...config, ...patch }, filters)).toBeNull();
    expect(buildExplorerQuery({ ...config, ...patch }, filters)).not.toContain('y_median');
  }
});
