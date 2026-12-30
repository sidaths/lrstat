import { beforeAll, expect, it } from 'vitest';
import { Field, List, tableFromIPC, tableToIPC, Utf8, vectorFromArray } from 'apache-arrow';
import type { ExplorerChartConfig } from '../../types/photo';
import { buildSeriesOption, formatChartDataSummary } from '../chartOptions';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const config: ExplorerChartConfig = {
  chartType: 'table', xDim: 'year', yDim: 'month', breakdownDim: 'keyword',
  metric: 'pct', topN: 2, sortOrder: 'dim_asc', hideUnknown: true,
};

let engine: DuckDbEngine;
beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  let id = 1;
  for (const tag of ['Other', 'Other', 'Other', 'A', 'A', 'B']) {
    encoder.append({
      ...photo, id: id++, keywords: [tag], megapixels: tag === 'Other' ? 2 : tag === 'A' ? 0.015 : 0.04,
      ...(tag === 'A' && { develop_history_steps: 2, develop_history_seconds_120: 10 }),
    });
  }
  const readings: [number, number, string[]][] = [
    [1, 100, ['Other', 'Dropped A', 'Dropped B']],
    [3, 200, ['Other']],
    [5, 300, ['Other', 'Remaining keywords']],
    [7, 500, ['Remaining keywords', 'Remaining keywords (2)']],
    [9, 900, ['Remaining keywords', 'Remaining keywords (2)']],
    [11, 1000, ['Dropped C']],
  ];
  for (const [day, iso, keywords] of readings) {
    const capture_time = `2023-01-${String(day).padStart(2, '0')}T12:00:00`;
    const camera_raw = day === 5 || day >= 9 ? 'Camera A' : 'Camera B';
    encoder.append({ ...photo, id: id++, capture_time, iso, keywords, camera_raw });
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it.each(['count', 'percentile'] as const)('groups omitted doughnut memberships with a %s limit', async topMode => {
  const pie = {
    ...config, chartType: 'pie', breakdownDim: 'none', xDim: 'keyword', metric: 'count',
    topMode, topN: 2, topPercentile: 50, pieRemainder: true, sortOrder: 'metric_desc',
  } as const;
  const rows = await engine.queryExplorer(pie, { ...createDefaultFilters(), yearFrom: 2023 });
  expect(rows).toEqual([
    { x_val: 'Other', series_val: 'Total', row_count: 3, metric_val: 3 },
    { x_val: 'Remaining keywords', series_val: 'Total', row_count: 3, metric_val: 3 },
    { x_val: 'Remaining keywords (3)', series_val: 'Total', row_count: 5, metric_val: 5, series_is_remainder: true },
  ]);
});

it('rounds the doughnut remainder after combining the original megapixels', async () => {
  const pie = {
    ...config, chartType: 'pie', breakdownDim: 'none', xDim: 'keyword', metric: 'total_megapixels',
    topN: 1, pieRemainder: true, sortOrder: 'metric_desc',
  } as const;
  const filters = { ...createDefaultFilters(), yearTo: 2022 };
  const rows = await engine.queryExplorer(pie, filters);
  expect(rows).toEqual([
    { x_val: 'Other', series_val: 'Total', metric_val: 6, row_count: 3, eligible_count: 3 },
    { x_val: 'Remaining keywords', series_val: 'Total', metric_val: 0.1, row_count: 3, eligible_count: 3,
      series_is_remainder: true },
  ]);
  const legacy = await engine.queryExplorer({ ...pie, pieRemainder: undefined }, filters);
  expect(legacy).toEqual([rows[0]]);
});

it('omits an entirely unmeasured doughnut remainder and summarizes plotted slices', async () => {
  const pie = {
    ...config, chartType: 'pie', breakdownDim: 'none', xDim: 'keyword', metric: 'total_edit_seconds',
    topN: 2, pieRemainder: true, sortOrder: 'metric_desc',
  } as const;
  const rows = await engine.queryExplorer(pie, { ...createDefaultFilters(), yearTo: 2022 });
  expect(rows).toEqual([
    { x_val: 'A', series_val: 'Total', row_count: 2, metric_val: 20, eligible_count: 2 },
    { x_val: 'B', series_val: 'Total', row_count: 1, metric_val: null, eligible_count: 0 },
  ]);
  expect(formatChartDataSummary(pie, rows, undefined, undefined, true)).toBe('Top 1 keyword');
  const option = buildSeriesOption(pie, rows, 'light') as { legend: { data: string[] } };
  expect(option.legend.data).toEqual(['A']);
});

it('keeps an older doughnut with a fixed dimension uncapped until it has an explicit X limit', async () => {
  const pie = {
    ...config, chartType: 'pie', breakdownDim: 'none', xDim: 'year_month', metric: 'count',
    topN: 1, sortOrder: 'metric_desc',
  } as const;
  const filters = createDefaultFilters();
  const legacy = await engine.queryExplorer(pie, filters);
  expect(legacy).toEqual([
    { x_val: '2022-01', series_val: 'Total', row_count: 6, metric_val: 6 },
    { x_val: '2023-01', series_val: 'Total', row_count: 6, metric_val: 6 },
  ]);
  const reduced = await engine.queryExplorer({ ...pie, xTopN: 1, pieRemainder: true }, filters);
  expect(reduced).toEqual([
    legacy[0],
    { x_val: 'Other', series_val: 'Total', row_count: 6, metric_val: 6, series_is_remainder: true },
  ]);
});

it('keeps literal Other at 3/6 when switching from Top 3 to Top 2', async () => {
  const filters = { ...createDefaultFilters(), yearTo: 2022 };
  const topThree = await engine.queryExplorer({ ...config, topN: 3 }, filters);
  expect(topThree.map(row => row.series_val)).toEqual(['Other', 'A', 'B']);
  expect(topThree.some(row => row.series_is_remainder)).toBe(false);

  const topTwo = await engine.queryExplorer(config, filters);
  expect(topTwo[0]).toEqual(topThree[0]);
  expect(topTwo).toMatchObject([
    { series_val: 'Other', row_count: 3, denominator_count: 6, metric_val: 50 },
    { series_val: 'A', row_count: 2, denominator_count: 6, metric_val: 33.33 },
    {
      series_val: 'Remaining keywords', series_is_remainder: true,
      row_count: 1, denominator_count: 6, metric_val: 16.67,
    },
  ]);
});

it.each(['count', 'percentile'] as const)(
  'keeps literal Other separate under a dual %s limit', async mode => {
    const rows = await engine.queryExplorer({
      ...config, chartType: 'bar', xDim: 'camera', xTopN: 1, xTopMode: mode,
      xTopPercentile: 50, topMode: mode, topPercentile: 80,
    }, { ...createDefaultFilters(), yearTo: 2022 });
    expect(rows).toMatchObject([
      { series_val: 'Other', row_count: 3, denominator_count: 6, metric_val: 50 },
      { series_val: 'A', row_count: 2, denominator_count: 6, metric_val: 33.33 },
      { series_val: 'Remaining keywords', series_is_remainder: true, row_count: 1 },
    ]);
    expect(rows[0].series_is_remainder).toBeUndefined();
  }
);

it.each(['count', 'percentile'] as const)(
  'breaks a primary %s ranking tie by label after counting each photo once', async mode => {
    const rows = await engine.queryExplorer({
      ...config, chartType: 'bar', xDim: 'camera', metric: 'count', sortOrder: 'metric_desc',
      xTopMode: mode, xTopN: 1, xTopPercentile: 50,
    }, { ...createDefaultFilters(), yearFrom: 2023 });
    // Both cameras have three photos. B has more keyword assignments.
    expect([...new Set(rows.map(row => row.x_val))]).toEqual(['Camera A']);
  }
);

it.each(['count', 'percentile'] as const)(
  'keeps exact X and Y medians separate with a %s series limit', async topMode => {
    const filters = { ...createDefaultFilters(), yearFrom: 2023 };
    const chart = { ...config, chartType: 'line', topMode, topPercentile: 50 } as const;
    const x = await engine.queryExplorer({ ...chart, median: 'x' }, filters);
    const y = await engine.queryExplorer({ ...chart, metric: 'avg_iso', median: 'y' }, filters);
    const epochDay = (day: string) => Date.parse(`2023-01-${day}`) / 86_400_000;
    // The remainder has five memberships from four photos. The photo with
    // two discarded tags counts once for each exact median, including when
    // it contributes a separate reading to the literal Other series.
    const expected = [
      ['Remaining keywords (3)', 5, epochDay('08'), 700],
      ['Other', 3, epochDay('03'), 200],
      ['Remaining keywords', 3, epochDay('07'), 500],
    ];
    expect(x.map(row => [row.series_val, row.row_count, row.x_median]))
      .toEqual(expected.map(([label, count, value]) => [label, count, value]));
    expect(y.map(row => [row.series_val, row.row_count, row.y_median]))
      .toEqual(expected.map(([label, count, , value]) => [label, count, value]));
    expect(x.filter(row => row.series_is_remainder).map(row => row.series_val))
      .toEqual(['Remaining keywords (3)']);
  },
);

it('keeps remainder and literal running totals separate in the paged table', async () => {
  const filters = createDefaultFilters();
  const table = { ...config, metric: 'cumulative', sortOrder: 'dim_desc' } as const;
  const all = await engine.queryExplorer(table, filters);
  const page = await engine.queryExplorerPage(table, filters, 0);
  expect(page).toEqual({ rows: all, totalRows: 6 });
  expect(all.map(row => [row.x_val, row.series_val, row.row_count, row.metric_val])).toEqual([
    ['2023', 'Remaining keywords (3)', 5, 8],
    ['2023', 'Other', 3, 6],
    ['2023', 'Remaining keywords', 3, 3],
    ['2022', 'Other', 3, 3],
    ['2022', 'Remaining keywords (3)', 3, 3],
    ['2022', 'Remaining keywords', 0, 0],
  ]);
});

it('keeps legacy missing assignments in the remainder when Hide Unknown is off', async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  // Older snapshots can contain null elements in the Arrow list.
  encoder.append(photo);
  const labels = new List(new Field('item', new Utf8(), true));
  const keywords = vectorFromArray([['Other', 'A', null]], labels);
  const snapshot = tableFromIPC(encoder.finish()).setChild('keywords', keywords);
  const catalog = await openAnalyticsCatalog(tableToIPC(snapshot, 'stream'));
  try {
    const withMissing = await catalog.engine.queryExplorer(
      { ...config, hideUnknown: false, topN: 3 }, createDefaultFilters()
    );
    const known = await catalog.engine.queryExplorer(config, createDefaultFilters());
    expect(withMissing.map(row => [row.series_val, row.denominator_count, row.series_is_remainder]))
      .toEqual([['A', 3, undefined], ['Other', 3, undefined], ['Remaining keywords', 3, true]]);
    expect(known.map(row => [row.series_val, row.denominator_count]))
      .toEqual([['A', 2], ['Other', 2]]);
  } finally {
    catalog.close();
  }
});

it('keeps an explicit Unknown breakdown for an empty list', async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  encoder.append({ ...photo, keywords: [] });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  try {
    const rows = await catalog.engine.queryExplorer(
      { ...config, showUnknownBreakdown: true }, createDefaultFilters()
    );
    expect(rows).toMatchObject([
      { series_val: 'Unknown', row_count: 1, denominator_count: 1, metric_val: 100 },
    ]);
    expect(rows[0].series_is_remainder).toBeUndefined();
  } finally {
    catalog.close();
  }
});

it('keeps chart cells separate when their labels contain the old separator', () => {
  const rows = [
    { x_val: 'X:::Y', series_val: 'Z', metric_val: 3, row_count: 3 },
    { x_val: 'X', series_val: 'Y:::Z', metric_val: 7, row_count: 7 },
  ];
  const chart = {
    ...config, chartType: 'stacked_bar', xDim: 'city', metric: 'count',
  } as const;
  const { series, tooltip } = buildSeriesOption(chart, rows, 'light') as {
    series: { name: string; data: number[] }[];
    tooltip: { formatter: (params: unknown) => string };
  };
  expect(series.map(({ name, data }) => [name, data]))
    .toEqual([['Y:::Z', [0, 7]], ['Z', [3, 0]]]);
  const hover = tooltip.formatter([{ axisValue: 'X:::Y', seriesName: 'Z', value: 3 }]);
  expect(hover).toContain('3 keyword assignments');
});
