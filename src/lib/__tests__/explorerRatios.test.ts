import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, expect, it } from 'vitest';
import { ExplorerTable } from '../../components/ExplorerTable';
import { WorldPhotoCoverageCard } from '../../components/WorldPhotoCoverageCard';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { buildCountryMapData, buildCountryMapOption, buildSeriesOption } from '../chartOptions';
import type { DuckDbEngine } from '../duckdbEngine';
import { explorerCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { chartIssue } from '../explorerRules';
import { metricLabel } from '../metricPresentation';
import { scatterAxisCoverage, scatterSummary } from '../scatter';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { formatHash, parseUrlState } from '../urlState';
import { createDefaultWorkspace, parseWorkspaceImport } from '../workspaceStore';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

const picks = 'picks_per_shooting_day';
const photos = 'photos_per_shooting_day';
const flags = 'flag_coverage';
const flaggedPicks = 'pick_share_of_flags';
const config = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'camera', breakdownDim: 'none',
  sortOrder: 'dim_asc', topMode: 'all', minGroupSize: 1, hideUnknown: false,
} as const;
const filters = { ...createDefaultFilters(), excludeInvalidDates: false };
const canon = 'Canon EOS R5';
const nikon = 'Nikon Z 6';
const unrecorded = 'Camera C';

let engine: DuckDbEngine;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const rows = [
    [canon, '2024-01-02T00:01+07:00', 1],
    [canon, '2024-01-02T23:59-08:00', 1],
    [canon, '2024-01-03T20:00', 0],
    [canon, '2024-02-30', 1],
    [nikon, '2024-01-02', -1],
    [nikon, '2024-02-01', 0],
    [unrecorded, null, 1],
  ] as const;
  rows.forEach(([camera_raw, capture_time, pick], index) => encoder.append({
    ...photo, id: index + 1, camera_raw, capture_time, pick,
    country_raw: index === 5 ? 'Iceland' : index === 6 ? 'Italy' : 'Japan',
  }));
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('uses local active days including days without picks and keeps missing dates separate from zero', async () => {
  const expected = {
    x_val: canon, series_val: 'Total', row_count: 4, denominator_count: 2,
  };
  expect(await engine.queryExplorer({ ...config, metric: picks }, filters)).toEqual([
    { x_val: unrecorded, series_val: 'Total', row_count: 1, metric_val: null, eligible_count: 0, denominator_count: 0 },
    { ...expected, metric_val: 1, eligible_count: 2 },
    { x_val: nikon, series_val: 'Total', row_count: 2, metric_val: 0, eligible_count: 0, denominator_count: 2 },
  ]);
  const photoRows = await engine.queryExplorer({ ...config, metric: photos }, filters);
  expect(photoRows.find(row => row.x_val === canon)).toEqual({ ...expected, metric_val: 1.5, eligible_count: 3 });
  const january2 = { ...filters, dateFrom: '2024-01-02', dateTo: '2024-01-02', cameras: [canon] };
  expect(await engine.queryExplorer({ ...config, metric: picks }, january2)).toMatchObject([
    { x_val: canon, metric_val: 2, eligible_count: 2, denominator_count: 1 },
  ]);
});

it('counts both flags independently of dates and ranks by the requested ratio', async () => {
  const ranked = { ...config, metric: flags, sortOrder: 'metric_desc', topMode: 'count', topN: 2 } as const;
  expect(await engine.queryExplorer(ranked, filters)).toMatchObject([
    { x_val: unrecorded, metric_val: 100, eligible_count: 1, denominator_count: 1 },
    { x_val: canon, metric_val: 75, eligible_count: 3, denominator_count: 4 },
  ]);
  expect(await engine.queryExplorer(ranked, { ...filters, picks: ['rejected', 'unflagged'] })).toMatchObject([
    { x_val: nikon, metric_val: 50, eligible_count: 1, denominator_count: 2 },
    { x_val: canon, metric_val: 0, eligible_count: 0, denominator_count: 1 },
  ]);
  expect(await engine.queryExplorer({ ...ranked, minGroupSize: 2 }, filters)).toMatchObject([
    { x_val: canon }, { x_val: nikon },
  ]);
});

it('counts picks among flagged entries and distinguishes rejects from unflagged entries', async () => {
  const countries = { ...config, xDim: 'country', metric: flaggedPicks } as const;
  expect(await engine.queryExplorer(countries, filters)).toMatchObject([
    { x_val: 'Iceland', row_count: 1, eligible_count: 0, denominator_count: 0, metric_val: null },
    { x_val: 'Italy', row_count: 1, eligible_count: 1, denominator_count: 1, metric_val: 100 },
    { x_val: 'Japan', row_count: 5, eligible_count: 3, denominator_count: 4, metric_val: 75 },
  ]);
  expect(await engine.queryExplorer(countries, { ...filters, picks: ['rejected', 'unflagged'] })).toMatchObject([
    { x_val: 'Iceland', row_count: 1, eligible_count: 0, denominator_count: 0, metric_val: null },
    { x_val: 'Japan', row_count: 2, eligible_count: 0, denominator_count: 1, metric_val: 0 },
  ]);
  const allUnflagged = await engine.queryExplorer(countries, { ...filters, picks: ['unflagged'] });
  expect(allUnflagged).toHaveLength(2);
  expect(allUnflagged.every(row => row.metric_val === null && row.denominator_count === 0)).toBe(true);
});

it('uses the flagged population for thresholds including a scatter Y metric', async () => {
  const bar = { ...config, metric: flaggedPicks, minGroupSize: 2 } as const;
  const rows = await engine.queryExplorer(bar, filters);
  expect(rows).toMatchObject([{ x_val: canon, row_count: 4, denominator_count: 3 }]);
  const scatter = { ...bar, chartType: 'scatter', metric: 'count', yMetric: flaggedPicks } as const;
  const scatterRows = await engine.queryExplorer(scatter, filters);
  expect(scatterRows).toMatchObject([{ x_val: canon, row_count: 4, denominator_y_count: 3, metric_y_val: 100 }]);
  expect(scatterAxisCoverage(scatter, scatterRows[0], 'y', 'photos')).toBe('3 of 3 flagged photos picked');
  expect(scatterSummary(scatter, scatterRows, 'photos')).toContain('At least 2 flagged photos per group');
  const unrestricted = { ...scatter, xDim: 'country', minGroupSize: 1 } as const;
  expect((await engine.queryExplorer(unrestricted, filters)).find(row => row.x_val === 'Iceland'))
    .toMatchObject({ row_count: 1, denominator_y_count: 0, metric_y_val: null });
});

it('keeps the actual picked and flagged counts on charts, tables and CSV', async () => {
  const bar = { ...config, xDim: 'country', metric: flaggedPicks } as const;
  const split = await engine.queryExplorer({ ...bar, breakdownDim: 'camera' }, filters);
  expect(split).toContainEqual({
    x_val: 'Japan', series_val: nikon, row_count: 1, eligible_count: 0, denominator_count: 1, metric_val: 0,
  });
  const heatmap = { ...bar, chartType: 'heatmap', yDim: 'year', heatmapXOrder: 'metric_desc', heatmapXLimit: 2 } as const;
  const grid = await engine.queryExplorerHeatmap(heatmap, filters);
  expect(grid.xs).toEqual(['Italy', 'Japan']);
  const cells = await engine.queryHeatmap('country', 'year', flaggedPicks, filters);
  expect(cells).toContainEqual({
    x_val: 'Iceland', y_val: '2024', row_count: 1, eligible_count: 0, denominator_count: 0, metric_val: null,
  });

  const table = { ...bar, chartType: 'table' } as const;
  const { rows, totalRows } = await engine.queryExplorerPage(table, filters, 0, { filters: { metric: '>=75%' } });
  expect(totalRows).toBe(2);
  const html = renderToStaticMarkup(createElement(ExplorerTable, { config: table, rows, media: 'photos', label: 'Data' }));
  expect(html).toContain('aria-label="Picked of flagged"');
  expect(html).toContain('<td class="num">75</td><td class="num">3 of 4</td>');
  expect(explorerCsv(table, rows, 'photos')).toContain('"Japan","Total",75,5,photos,3,4,group');
  const chartRows = await engine.queryExplorer(bar, filters);
  expect(explorerCsv(bar, chartRows, 'photos')).toContain('"Iceland","Total",,1,photos,0,0,group');
  const option = buildSeriesOption(bar, chartRows, 'light');
  const { formatter } = option.tooltip as { formatter: (params: unknown) => string };
  expect(formatter([{ axisValue: 'Japan', seriesName: 'Total', value: 75 }]))
    .toContain('3 of 4 flagged photos picked');
});

it('retains the group denominator in a breakdown, both heatmap paths and scatter axes', async () => {
  const split = { ...config, metric: photos, breakdownDim: 'month' } as const;
  expect(await engine.queryExplorer(split, filters)).toContainEqual({
    x_val: canon, series_val: 'Jan', metric_val: 1.5, row_count: 3, eligible_count: 3, denominator_count: 2,
  });
  const heatmap = { ...config, chartType: 'heatmap', yDim: 'month', metric: photos } as const;
  for (const heatmapXOrder of ['dim_asc', 'metric_desc'] as const) {
    const grid = await engine.queryExplorerHeatmap({ ...heatmap, heatmapXOrder }, filters);
    expect(grid.cells).toContainEqual({
      x_val: canon, y_val: 'Jan', metric_val: 1.5, row_count: 3, eligible_count: 3, denominator_count: 2,
    });
  }
  const scatter = { ...config, chartType: 'scatter', metric: picks, yMetric: flags } as const;
  const row = (await engine.queryExplorer(scatter, filters)).find(row => row.x_val === canon)!;
  expect(row).toMatchObject({
    metric_val: 1, metric_y_val: 75, eligible_count: 2, denominator_count: 2,
    eligible_y_count: 3, denominator_y_count: 4,
  });
  expect(scatterAxisCoverage(scatter, row, 'x', 'photos')).toBe('2 picks across 2 shooting days');
  expect(scatterAxisCoverage(scatter, row, 'y', 'photos')).toBe('3 of 4 photos flagged');
});

it('uses shooting-day units in the paginated table and preserves operands in CSV', async () => {
  const table = { ...config, chartType: 'table', metric: picks } as const;
  const { rows, totalRows } = await engine.queryExplorerPage(table, filters, 0, { filters: { denominator: '>=2' } });
  expect(totalRows).toBe(2);
  const html = renderToStaticMarkup(createElement(ExplorerTable, { config: table, rows, media: 'photos', label: 'Data' }));
  expect(html).toContain('aria-label="Dated Picks"');
  expect(html).toContain('aria-label="Shooting Days"');
  expect(html).toContain('<td class="num">1</td><td class="num">2</td><td class="num">2</td>');
  const csv = explorerCsv(table, rows, 'photos');
  expect(csv).toContain('denominator_scope,denominator_unit');
  expect(csv).toContain('"Canon EOS R5","Total",1,4,photos,2,2,group,shooting_days');
  const flagTable = { ...table, metric: flags } as const;
  const flagged = await engine.queryExplorerPage(flagTable, filters, 0, { filters: { metric: '>=75%' } });
  expect(flagged.totalRows).toBe(2);
  expect(explorerCsv(flagTable, flagged.rows, 'photos')).toContain('"Canon EOS R5","Total",75,4,photos,3,4,group');
});

it('describes daily averages on the plot and uses the current media label', async () => {
  const chart = { ...config, metric: photos } as const;
  const rows = await engine.queryExplorer(chart, filters);
  const option = buildSeriesOption(chart, rows, 'light');
  const { formatter } = option.tooltip as { formatter: (params: unknown) => string };
  const content = formatter([{ axisValue: canon, seriesName: 'Total', value: 1.5 }]);
  expect(content).toContain('Daily average');
  expect(content).toContain('1.5 / day');
  expect(content).toContain('3 photos across 2 shooting days');
  expect(metricLabel(chart, 'videos')).toBe('Videos per Shooting Day');
  expect(metricLabel(chart, 'all')).toBe('Items per Shooting Day');
});

it('distinguishes a zero day ratio and an unavailable one on the map and in data', async () => {
  const map = { ...config, chartType: 'world_map', xDim: 'country', metric: picks } as const;
  const rows = await engine.queryExplorer(map, filters);
  const data = buildCountryMapData(map, rows, 'light');
  expect(data.entries.map(row => [row.name, row.rawValue])).toEqual([['Iceland', 0], ['Japan', 1]]);
  expect(data.detailByCountry.get('Japan')).toBe('2 picks across 2 shooting days');
  const option = buildCountryMapOption(data, 'light');
  const { formatter } = option.tooltip as { formatter: (params: unknown) => string };
  expect(formatter({ name: 'Iceland', data: { rawValue: 0 } })).toContain('<b>0 / day</b>');
  expect(formatter({ name: 'Italy' })).toContain('Italy: No data');
  expect(explorerCsv(map, rows, 'photos')).toContain('"Italy","Total",,1,photos,0,0,group,shooting_days');
  const html = renderToStaticMarkup(createElement(WorldPhotoCoverageCard, {
    mode: 'choropleth', filters, theme: 'light', countryConfig: map,
    countryRows: rows.filter(row => row.x_val === 'Italy'),
  }));
  expect(html).toContain('No matching entries have a valid capture date');
});

it.each([picks, photos, flags, flaggedPicks] as const)('preserves %s in links and saved cards and rejects additive views', metric => {
  const view = { ...config, metric };
  expect(chartIssue(view)).toBeNull();
  expect(chartIssue({ ...view, chartType: 'pie' })).toContain('additive');
  expect(chartIssue({ ...view, chartType: 'stacked_bar', breakdownDim: 'lens' })).toContain('additive');
  const link = parseUrlState(`#/explorer?e.type=bar&e.by=none&e.m=${metric}`);
  expect(link.warning).toBe(false);
  expect(parseUrlState(formatHash(link.state)).state.explorer.metric).toBe(metric);
  const stored = workspaceWithLegacyDashboard();
  stored.dashboards[0].charts[0].config = view;
  const restored = parseWorkspaceImport(JSON.stringify(stored), createDefaultWorkspace());
  expect(restored.dashboards[0].charts[0].config.metric).toBe(metric);
});
