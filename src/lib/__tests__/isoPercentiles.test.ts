import { beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { buildSeriesOption } from '../chartOptions';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { chartIssue, editExplorer } from '../explorerRules';
import { editExplorerChartType } from '../explorerSubjects';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { formatHash, parseUrlState } from '../urlState';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const config: ExplorerChartConfig = {
  chartType: 'line', xDim: 'year', yDim: 'month', breakdownDim: 'none',
  metric: 'iso_p10', topN: 10, sortOrder: 'dim_asc', hideUnknown: true,
};
const filters = createDefaultFilters();
let engine: DuckDbEngine;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  let id = 1;
  for (const [year, readings] of [
    [2019, [100, 100, 200, 800, null, 0, -20]],
    [2020, [400]],
    [2021, [null, 0]],
    [2022, [200, 1000]],
    [2024, [320, 400]],
  ] as const) {
    for (const iso of readings) {
      encoder.append({
        ...photo, id: id++, iso, camera_raw: year === 2021 ? 'Camera without ISO' : 'Fixture camera',
        capture_time: `${year}-01-03T12:00:00`,
      });
    }
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it.each([['iso_p10', 100, 280], ['iso_p90', 620, 920]] as const)(
  '%s interpolates positive raw readings and counts only measured items', async (metric, first, later) => {
    const rows = await engine.queryExplorer({ ...config, metric }, filters);
    expect(rows).toMatchObject([
      { x_val: '2019', metric_val: first, eligible_count: 4, row_count: 7 },
      { x_val: '2020', metric_val: 400, eligible_count: 1, row_count: 1 },
      { x_val: '2021', metric_val: null, eligible_count: 0, row_count: 2 },
      { x_val: '2022', metric_val: later, eligible_count: 2, row_count: 2 },
      { x_val: '2024', eligible_count: 2, row_count: 2 },
    ]);
  },
);

it('keeps an unmeasured breakdown and uses positive readings for its optional reference', async () => {
  const rows = await engine.queryExplorer({ ...config, breakdownDim: 'camera', median: 'y' }, filters);
  expect(rows.find(row => row.x_val === '2021')).toMatchObject({ metric_val: null, y_median: null });
  expect(rows.find(row => row.x_val === '2019')).toMatchObject({ metric_val: 100, y_median: 320 });
});

const range = { ...config, metric: 'iso_percentile_range' } as const;

it('returns the three quantiles from one population and exports the missing cells', async () => {
  const rows = await engine.queryExplorer(range, filters);
  expect(rows).toMatchObject([
    { x_val: '2019', metric_val: 150, iso_p10: 100, iso_p90: 620, eligible_count: 4 },
    { x_val: '2020', metric_val: 400, iso_p10: 400, iso_p90: 400, eligible_count: 1 },
    { x_val: '2021', metric_val: null, iso_p10: null, iso_p90: null, eligible_count: 0 },
    { x_val: '2022', metric_val: 600, iso_p10: 280, iso_p90: 920, eligible_count: 2 },
    { x_val: '2024', metric_val: 360, iso_p10: 328, iso_p90: 392, eligible_count: 2 },
  ]);
  const [header, measured, , missing] = explorerCsv(range, rows, 'photos').split('\n');
  expect(header.split(',')).toEqual([
    'x_value', 'series', 'metric_value', 'row_count', 'count_unit', 'eligible_count',
    'denominator_count', 'denominator_scope', 'iso_p10', 'iso_p90', 'metric',
  ]);
  expect(measured.split(',')).toEqual(['"2019"', '"Total"', '150', '7', 'photos', '4', '', '', '100', '620', range.metric]);
  expect(missing.split(',')).toEqual(['"2021"', '"Total"', '', '2', 'photos', '0', '', '', '', '', range.metric]);
  const page = await engine.queryExplorerPage({ ...range, chartType: 'table' }, filters, 0, {
    filters: { iso_p90: '>= 500' }, sort: { column: 'iso_p10', direction: 'descending' },
  });
  expect(page.rows.map(row => row.x_val)).toEqual(['2022', '2019']);
});

it('breaks the median and both band boundaries at missing years or readings', async () => {
  const rows = await engine.queryExplorer(range, filters);
  const option = buildSeriesOption(range, rows, 'light') as {
    xAxis: { data: string[] };
    series: Array<{ data: unknown[]; markLine?: { data: unknown[] } }>;
    tooltip: { formatter: (params: unknown) => string };
  };
  expect(option.xAxis.data).toEqual(['2019', '2020', '2021', '2022', '2023', '2024']);
  expect(option.series.map(item => item.data)).toEqual([
    [150, 400, '-', 600, '-', 360],
    [100, 400, '-', 280, '-', 328],
    [520, 0, '-', 640, '-', 64],
  ]);
  expect(option.series[2].markLine?.data).toEqual([
    [{ coord: [3, 280] }, { coord: [3, 920] }], [{ coord: [5, 328] }, { coord: [5, 392] }],
  ]);
  const tooltip = option.tooltip.formatter([{ axisValue: '2019', seriesName: 'Total', value: 150 }]);
  expect(tooltip).toContain('Median ISO');
  expect(tooltip).toContain('P10–P90 100–620');
});

it('restores a two-view range link and validates incompatible views', () => {
  const hash = '#/explorer?e.type=line&e.by=none&e.m=iso_percentile_range&e.view=1' +
    '&e.label1=By+Year&e.label2=By+Camera&e.alt.type=line&e.alt.x=camera&e.alt.by=none&e.alt.m=iso_percentile_range';
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(state.explorer).toMatchObject({ metric: 'iso_percentile_range', xDim: 'year', viewSwitch: {
    labels: ['By Year', 'By Camera'], alternates: [{ metric: 'iso_percentile_range', xDim: 'camera' }],
  } });
  expect(parseUrlState(formatHash(state)).state).toEqual(state);
  expect(chartIssue({ ...range, chartType: 'area' })).toMatch(/Choose Line or Data Table/);
  expect(chartIssue({ ...range, breakdownDim: 'camera' })).toMatch(/Choose no breakdown/);
  const invalidLink = parseUrlState('#/explorer?e.type=area&e.by=none&e.m=iso_percentile_range');
  expect(invalidLink.state.explorer.metric).toBe(range.metric);
  expect(chartIssue(invalidLink.state.explorer)).toMatch(/Choose Line or Data Table/);
});

it.each([
  ['table', 'iso_percentile_range'], ['area', 'median_iso'], ['bar', 'median_iso'],
  ['heatmap', 'median_iso'], ['world_map', 'median_iso'], ['scatter', 'median_iso'],
  ['pie', 'count'], ['stacked_bar_100', 'count'], ['gps_clusters', 'count'], ['calendar', 'count'],
] as const)('switches a range to %s using the compatible %s metric', (type, metric) => {
  const updated = editExplorerChartType(range, type);
  expect(updated.metric).toBe(metric);
  expect(chartIssue(updated)).toBeNull();
});

it('keeps the median when a local edit splits a range into named series', () => {
  const split = editExplorer(range, { breakdownDim: 'camera' });
  expect(split).toMatchObject({ chartType: 'line', breakdownDim: 'camera', metric: 'median_iso' });
  expect(chartIssue(split)).toBeNull();
  expect(editExplorer(range, { breakdownDim: 'year' })).toMatchObject({
    metric: range.metric, breakdownDim: 'none',
  });
});
