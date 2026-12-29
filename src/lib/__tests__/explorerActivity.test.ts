import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { addChartView, selectChartView } from '../chartViews';
import { developToolLabel } from '../developToolLabels';
import { explorerCsv } from '../explorerCsv';
import { chartIssue, editExplorer } from '../explorerRules';
import { editExplorerChartType } from '../explorerSubjects';
import { denominatorScope, metricLabel, stackShareRows } from '../metricPresentation';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, formatViewLinkHash, parseUrlState } from '../urlState';
import { parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

function hour(date: string) {
  return Date.parse(date) / 3600000;
}

const annual: ExplorerChartConfig = {
  chartType: 'bar', xDim: 'year', yDim: 'month', breakdownDim: 'none', metric: 'export_events',
  topN: 2, sortOrder: 'dim_asc', hideUnknown: true,
};
const selected = { ...createDefaultFilters(), years: [2020] };
const yearEnd = hour('2023-12-31T23:00Z');
const newYear = hour('2024-01-01T00:00Z');
const anotherDay = hour('2024-03-02T03:00Z');
const earlier = hour('2023-12-30T10:00Z');

function fixture() {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const seed = { ...photo, capture_time: '2020-03-02T12:00', last_export_time: '2024-01-01T01:00Z' };
  encoder.append({
    ...seed, id: 1, camera_raw: 'Camera A', keywords: ['Featured'],
    activity_hours: [
      { epoch_hour: yearEnd, export_events: 3, develop_actions: 1 },
      { epoch_hour: newYear, export_events: 1, develop_actions: 6 },
      { epoch_hour: newYear + 1, export_events: 2, develop_actions: 2 },
      { epoch_hour: anotherDay, export_events: 0, develop_actions: 1 },
    ],
    develop_tool_hours: [
      { epoch_hour: yearEnd, tool: 'crop', actions: 1 },
      { epoch_hour: newYear, tool: 'clarity', actions: 5 },
      { epoch_hour: newYear, tool: 'exposure', actions: 1 },
      { epoch_hour: newYear + 1, tool: 'clarity', actions: 2 },
      { epoch_hour: anotherDay, tool: 'tone_curve', actions: 1 },
    ],
  });
  encoder.append({
    ...seed, id: 2, camera_raw: 'Camera B', keywords: ['Featured', 'Landscapes', 'Winter'],
    activity_hours: [
      { epoch_hour: earlier, export_events: 5, develop_actions: 1 },
      { epoch_hour: earlier + 24, export_events: 0, develop_actions: 1 },
    ],
    develop_tool_hours: [
      { epoch_hour: earlier, tool: 'crop', actions: 1 },
      { epoch_hour: earlier + 24, tool: 'crop', actions: 1 },
    ],
  });
  encoder.append({
    ...seed, id: 3, capture_time: '2019-01-05',
    activity_hours: [{ epoch_hour: hour('2025-01-01T00:00Z'), export_events: 10, develop_actions: 10 }],
    develop_tool_hours: [{ epoch_hour: hour('2025-01-01T00:00Z'), tool: 'clarity', actions: 10 }],
  });
  encoder.append({ ...seed, id: 4 });
  encoder.append({ ...seed, id: 5, capture_time: '2022-01-01', activity_hours: [], develop_tool_hours: [] });
  return encoder.finish();
}

let engine: DuckDbEngine;
beforeAll(async () => {
  const catalog = await openAnalyticsCatalog(fixture());
  engine = catalog.engine;
  return catalog.close;
});

it('includes exports recorded on later dates under the source capture date', async () => {
  const rows = await engine.queryExplorer({
    ...annual, xDim: 'capture_date', sortOrder: 'metric_desc',
    activityRange: { from: '2024-01-01', to: null },
  }, selected);
  expect(rows).toEqual([{ x_val: '2020-03-02', series_val: 'Total', metric_val: 3, row_count: 3 }]);
});

it.each(['bar', 'line', 'area', 'table', 'pie', 'treemap'] as const)(
  'sums repeated exports by UTC event year for %s while selecting photos by capture year', async chartType => {
    const config = { ...annual, chartType };
    const rows = await engine.queryExplorer(config, selected);
    const reference = chartType === 'line' || chartType === 'area' ? { x_median: yearEnd / 24 } : {};
    expect(rows).toEqual([
      { x_val: '2023', series_val: 'Total', metric_val: 8, row_count: 8, ...reference },
      { x_val: '2024', series_val: 'Total', metric_val: 3, row_count: 3, ...reference },
    ]);
    if (chartType === 'table') {
      expect(await engine.queryExplorerPage(config, selected, 0)).toEqual({ rows, totalRows: 2 });
    }
  },
);

it('uses the midpoint of the two middle export hours under the active UTC and capture filters', async () => {
  const config = {
    ...annual, chartType: 'line', xDim: 'year_month', sortOrder: 'dim_desc',
    activityRange: { from: '2023-12-31', to: '2024-01-01' },
  } as const;
  const rows = await engine.queryExplorer(config, selected);
  expect(rows.map(row => [row.x_val, row.metric_val, row.x_median])).toEqual([
    ['2024-01', 3, (yearEnd + 0.5) / 24],
    ['2023-12', 3, (yearEnd + 0.5) / 24],
  ]);
  const [header, january, december] = explorerCsv(config, rows, 'photos').split('\n');
  expect(header).toMatch(/activity_from_utc,activity_to_utc,median_date_utc$/);
  expect(january).toMatch(/2023-12-31,2024-01-01,2023-12-31$/);
  expect(december).toMatch(/2023-12-31,2024-01-01,2023-12-31$/);
  const off = { ...config, median: 'off' } as const;
  expect(await engine.queryExplorer(off, selected)).toEqual(rows.map(({ x_median, ...row }) => row));
  expect(explorerCsv(off, rows, 'photos')).not.toContain('median_date_utc');
});

it('computes a Develop median for each ranked tool and recalculates the remainder with a new ranking', async () => {
  const config = {
    ...annual, chartType: 'area', metric: 'develop_actions', xDim: 'year_month',
    breakdownDim: 'develop_tool',
  } as const;
  const rows = await engine.queryExplorer(config, selected);
  expect(rows.map(row => [row.x_val, row.series_val, row.x_median])).toEqual([
    ['2023-12', 'Crop', (earlier + 24) / 24],
    ['2024-01', 'Clarity', newYear / 24],
    ['2024-01', 'Other', (newYear + anotherDay) / 48],
    ['2024-03', 'Other', (newYear + anotherDay) / 48],
  ]);
  const limited = await engine.queryExplorer({ ...config, topMode: 'percentile', topPercentile: 50 }, selected);
  expect(limited.map(row => [row.x_val, row.series_val, row.x_median])).toEqual([
    ['2023-12', 'Other', yearEnd / 24],
    ['2024-01', 'Clarity', newYear / 24],
    ['2024-01', 'Other', yearEnd / 24],
    ['2024-03', 'Other', yearEnd / 24],
  ]);
});

it('preserves zero-action periods without adding an observation for a chosen tool', async () => {
  const config = {
    ...annual, chartType: 'line', metric: 'develop_actions', developTool: 'tone_curve', xDim: 'year_month',
  } as const;
  expect((await engine.queryExplorer(config, selected)).map(row => [row.x_val, row.metric_val, row.x_median])).toEqual([
    ['2023-12', 0, anotherDay / 24],
    ['2024-01', 0, anotherDay / 24],
    ['2024-03', 1, anotherDay / 24],
  ]);
  const empty = { ...config, activityRange: { from: null, to: '2024-01-01' } };
  const rows = await engine.queryExplorer(empty, selected);
  expect(rows.map(row => [row.x_val, row.metric_val, row.x_median])).toEqual([
    ['2023-12', 0, null], ['2024-01', 0, null],
  ]);
  expect(explorerCsv(empty, rows, 'photos')).toMatch(/,2024-01-01,$/);
});

it('counts a recorded export once if its photo has several keywords grouped into Other', async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const add = (id: number, keywords: string[], epoch_hour: number, export_events: number) => {
    encoder.append({ ...photo, id, keywords, activity_hours: [{ epoch_hour, export_events, develop_actions: 0 }] });
  };
  add(1, ['Top A', 'Top B'], earlier, 6);
  add(2, ['C', 'D'], yearEnd, 2);
  add(3, ['E'], newYear, 3);
  const catalog = await openAnalyticsCatalog(encoder.finish());
  try {
    const rows = await catalog.engine.queryExplorer(
      { ...annual, chartType: 'line', breakdownDim: 'keyword' }, createDefaultFilters()
    );
    // The plot retains keyword memberships. The median sample contains
    // both actual early exports and each of the three later exports.
    expect(rows.filter(row => row.series_val === 'Other').map(row => [row.x_val, row.metric_val, row.x_median])).toEqual([
      ['2023', 4, newYear / 24], ['2024', 3, newYear / 24],
    ]);
  } finally {
    catalog.close();
  }
});

it('keeps equal counts from different tools in the same hour when deduplicating keyword memberships', async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  encoder.append({ ...photo, id: 1, keywords: ['A', 'B'], develop_tool_hours: [
    { epoch_hour: earlier, tool: 'clarity', actions: 1 },
    { epoch_hour: earlier, tool: 'texture', actions: 1 },
  ] });
  encoder.append({ ...photo, id: 2, keywords: ['A'], develop_tool_hours: [
    { epoch_hour: newYear, tool: 'clarity', actions: 1 },
  ] });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  try {
    const rows = await catalog.engine.queryExplorer({
      ...annual, chartType: 'line', breakdownDim: 'keyword', metric: 'develop_actions',
      developTools: ['clarity', 'texture'],
    }, createDefaultFilters());
    expect(rows.filter(row => row.series_val === 'A').map(row => [row.x_val, row.metric_val, row.x_median])).toEqual([
      ['2023', 2, earlier / 24], ['2024', 1, earlier / 24],
    ]);
  } finally {
    catalog.close();
  }
});

it.each(['develop_actions', 'export_events'] as const)('restores activity median choices in links and saved cards for %s', metric => {
  const config = { ...annual, chartType: 'area', metric, median: 'off' } as const;
  const comparison = editExplorer(addChartView(config), { xDim: 'year_month', median: 'x' });
  const state = { ...createNavigation(), tab: 'explorer' as const, explorer: comparison };
  const restored = parseUrlState(formatHash(state));
  expect(restored.warning).toBe(false);
  expect(restored.state.explorer.median).toBe('x');
  expect(selectChartView(restored.state.explorer, 0).median).toBe('off');
  const workspace = workspaceWithLegacyDashboard();
  const board = { ...workspace, dashboards: [{ ...workspace.dashboards[0], charts: [{ ...workspace.dashboards[0].charts[0], config: comparison }] }] };
  expect(restoreWorkspace(board).dashboards[0].charts[0].config).toEqual(comparison);
  expect(parseWorkspaceImport(JSON.stringify(board), workspace).dashboards[0].charts[0].config).toEqual(comparison);
  expect(editExplorer(comparison, { sortOrder: 'metric_desc' }).median).toBeUndefined();
});

it('uses the UTC event clock on both heatmap axes and leaves explicit last-export metadata intact', async () => {
  expect(await engine.queryHeatmap('day_of_week', 'hour', 'export_events', selected)).toEqual([
    { x_val: 'Mon', y_val: '00:00', metric_val: 1, row_count: 1 },
    { x_val: 'Mon', y_val: '01:00', metric_val: 2, row_count: 2 },
    { x_val: 'Sat', y_val: '10:00', metric_val: 5, row_count: 5 },
    { x_val: 'Sun', y_val: '23:00', metric_val: 3, row_count: 3 },
  ]);
  expect(await engine.queryHeatmap('last_export_date', 'month', 'export_events', selected)).toEqual([
    { x_val: '2024-01-01', y_val: 'Jan', metric_val: 3, row_count: 3 },
    { x_val: '2024-01-01', y_val: 'Dec', metric_val: 8, row_count: 8 },
  ]);
  const breakdown = await engine.queryExplorer({ ...annual, xDim: 'camera', breakdownDim: 'year_month' }, selected);
  expect(breakdown.map(row => [row.x_val, row.series_val, row.metric_val])).toEqual([
    ['Camera A', '2023-12', 3], ['Camera A', '2024-01', 3], ['Camera B', '2023-12', 5],
  ]);
});

it('ranks Develop tools by weighted action count and includes the remainder', async () => {
  const config: ExplorerChartConfig = { ...annual, metric: 'develop_actions', breakdownDim: 'develop_tool' };
  const rows = await engine.queryExplorer(config, selected);
  expect(await engine.queryDevelopTools()).toEqual(['clarity', 'crop', 'exposure', 'tone_curve']);
  expect(rows).toEqual([
    { x_val: '2023', series_val: 'Crop', metric_val: 3, row_count: 3 },
    { x_val: '2024', series_val: 'Clarity', metric_val: 7, row_count: 7 },
    { x_val: '2024', series_val: 'Other', metric_val: 2, row_count: 2, series_is_remainder: true },
  ]);
  const coverage = await engine.queryExplorer({ ...config, topMode: 'percentile', topPercentile: 50 }, selected);
  expect(coverage.map(row => [row.x_val, row.series_val, row.metric_val])).toEqual([
    ['2023', 'Other', 3], ['2024', 'Clarity', 7], ['2024', 'Other', 2],
  ]);
  const stack = { ...config, chartType: 'stacked_bar_100' } as const;
  expect(metricLabel(stack, 'photos')).toBe('Develop Actions (%)');
  expect(denominatorScope(stack)).toBe('within_year');
  expect(explorerCsv(stack, stackShareRows(rows), 'photos')).toContain(
    '"2024","Clarity",77.78,7,Develop actions,,9,within_year,"Edit Year (UTC)","Develop Tool",'
  );
});

it('compares edit and export years with the capture year on the same chart', async () => {
  const filters = createDefaultFilters();
  const cells = await engine.queryHeatmap('year', 'capture_year', 'develop_actions', filters, true, 'clarity');
  expect(cells.map(cell => [cell.x_val, cell.y_val, cell.metric_val])).toEqual([
    ['2024', '2020', 7], ['2025', '2019', 10],
  ]);
  const rows = await engine.queryExplorer({ ...annual, breakdownDim: 'capture_year' }, filters);
  expect(rows.map(row => [row.x_val, row.series_val, row.metric_val])).toEqual([
    ['2023', '2020', 8], ['2024', '2020', 3], ['2025', '2019', 10],
  ]);
});

it('keeps the event and tool in board views and links, and clears incompatible choices on a switch', () => {
  const tools = editExplorer(annual, { chartType: 'stacked_bar_100', metric: 'develop_actions', breakdownDim: 'develop_tool' });
  const focused = editExplorer(tools, { developTool: 'clarity' });
  expect(focused).toMatchObject({ chartType: 'bar', breakdownDim: 'none', developTool: 'clarity' });
  const plot = editExplorer(focused, { chartType: 'heatmap', yDim: 'capture_year' });
  const views = editExplorer(addChartView(plot), { metric: 'export_events' });
  expect(views.developTool).toBeUndefined();
  const hash = formatHash({ ...createNavigation(), tab: 'explorer', explorer: views });
  const restored = parseUrlState(hash);
  expect(restored.warning).toBe(false);
  expect(selectChartView(restored.state.explorer, 0)).toMatchObject({
    metric: 'develop_actions', developTool: 'clarity', xDim: 'year', yDim: 'capture_year',
  });
  const workspace = workspaceWithLegacyDashboard();
  const saved = { ...workspace.dashboards[0].charts[0], config: views };
  const board = { ...workspace, dashboards: [{ ...workspace.dashboards[0], charts: [saved] }] };
  expect(restoreWorkspace(board).dashboards[0].charts).toEqual([saved]);
  expect(parseWorkspaceImport(JSON.stringify(board), workspace).dashboards[0].charts).toEqual([saved]);
  expect(parseUrlState('#/explorer?e.m=develop_actions&e.tool=some%20label').warning).toBe(true);
  expect(() => parseWorkspaceImport(JSON.stringify(board).replace('"clarity"', '"invalid!"'), workspace))
    .toThrow('Invalid or duplicate saved chart');
  const captures = editExplorer(plot, { metric: 'count' });
  expect(captures).toMatchObject({ xDim: 'year', yDim: 'month' });
  expect(chartIssue(captures)).toBeNull();
  const calendar = editExplorer(annual, { chartType: 'calendar' });
  expect(calendar.calendarMetric).toBe('exports');
  expect(editExplorer(calendar, { chartType: 'bar' }).metric).toBe('export_events');
});

it('retains populated periods with zero selected actions and omits other tools from categorical charts', async () => {
  const config: ExplorerChartConfig = { ...annual, metric: 'develop_actions', developTool: 'clarity' };
  expect(await engine.queryExplorer(config, selected)).toEqual([
    { x_val: '2023', series_val: 'Total', metric_val: 0, row_count: 0 },
    { x_val: '2024', series_val: 'Total', metric_val: 7, row_count: 7 },
  ]);
  const monthly = await engine.queryExplorer({ ...config, xDim: 'year_month' }, selected);
  expect(monthly.map(row => [row.x_val, row.metric_val])).toEqual([
    ['2023-12', 0], ['2024-01', 7], ['2024-03', 0],
  ]);
  expect(await engine.queryExplorer({ ...config, breakdownDim: 'develop_tool' }, selected)).toEqual([
    { x_val: '2024', series_val: 'Clarity', metric_val: 7, row_count: 7 },
  ]);
  expect(await engine.queryHeatmap('year', 'develop_tool', 'develop_actions', selected, true, 'clarity')).toEqual([
    { x_val: '2024', y_val: 'Clarity', metric_val: 7, row_count: 7 },
  ]);
  expect(await engine.queryExplorer({ ...config, xDim: 'develop_tool', developTool: undefined, topMode: 'all' }, selected))
    .toContainEqual({ x_val: 'Tone Curve', series_val: 'Total', metric_val: 1, row_count: 1 });
});

it('keeps the explicit tool comparison complete through limits, dates, table paging and CSV', async () => {
  const config: ExplorerChartConfig = {
    ...annual, metric: 'develop_actions', breakdownDim: 'develop_tool', topMode: 'percentile',
    topPercentile: 50, developTools: ['exposure', 'clarity', 'texture'],
    activityRange: { from: '2023-12-31', to: '2024-01-01' },
  };
  const rows = await engine.queryExplorer(config, selected);
  expect(rows.map(({ x_val, series_val, metric_val }) => [x_val, series_val, metric_val])).toEqual([
    ['2023', 'Clarity', 0], ['2023', 'Exposure', 0], ['2023', 'Texture', 0],
    ['2024', 'Clarity', 7], ['2024', 'Exposure', 1], ['2024', 'Texture', 0],
  ]);
  expect(rows.every(row => row.row_count === row.metric_val && !row.series_is_remainder)).toBe(true);
  expect(await engine.queryExplorerPage({ ...config, chartType: 'table' }, selected, 0)).toEqual({ rows, totalRows: 6 });
  expect(explorerCsv(config, rows, 'photos')).toContain(
    '"2024","Clarity",7,7,Develop actions,,,,"Edit Year (UTC)","Develop Tool","clarity,exposure,texture",2023-12-31,2024-01-01',
  );
  const line = { ...config, chartType: 'line' } as const;
  const timeline = await engine.queryExplorer(line, selected);
  expect(timeline.map(row => row.x_median)).toEqual([
    newYear / 24, newYear / 24, null, newYear / 24, newYear / 24, null,
  ]);
  expect(explorerCsv(line, timeline, 'photos')).toContain(
    '"clarity,exposure,texture",2023-12-31,2024-01-01,2024-01-01',
  );
  const ranks = await engine.queryExplorer({ ...config, xDim: 'develop_tool', breakdownDim: 'none', topMode: 'count',
    topN: 1, developTools: ['crop', 'exposure', 'clarity'] }, selected);
  expect(ranks.map(row => row.x_val)).toEqual(['Clarity', 'Crop', 'Exposure']);
  const heatmap = editExplorerChartType(config, 'heatmap');
  expect(await engine.queryHeatmap(heatmap.xDim, heatmap.yDim, heatmap.metric, selected, true,
    heatmap.developTools, heatmap.activityRange)).toEqual([
    { x_val: '2024', y_val: 'Clarity', metric_val: 7, row_count: 7 },
    { x_val: '2024', y_val: 'Exposure', metric_val: 1, row_count: 1 },
  ]);
});

it('normalizes tool comparisons and persists them in independent views and links', () => {
  const baseline = { ...annual, metric: 'develop_actions' } as const;
  const tools = editExplorer(baseline, { developTools: ['texture', 'clarity', 'clarity'] });
  expect(tools).toMatchObject({ chartType: 'bar', breakdownDim: 'develop_tool', developTools: ['clarity', 'texture'] });
  const line = editExplorerChartType(tools, 'line');
  const heatmap = editExplorerChartType(line, 'heatmap');
  expect(heatmap).toMatchObject({ breakdownDim: 'none', yDim: 'develop_tool', developTools: ['clarity', 'texture'] });
  expect(editExplorerChartType(heatmap, 'line')).toMatchObject({ breakdownDim: 'develop_tool', developTools: ['clarity', 'texture'] });
  expect(editExplorerChartType(line, 'calendar').developTools).toBeUndefined();
  const alternate = editExplorer(addChartView(line), { developTool: 'dehaze' });
  const nav = { ...createNavigation(), tab: 'explorer' as const, explorer: alternate };
  const hash = formatHash(nav);
  expect(hash).toContain('e.tool=dehaze');
  expect(hash).toContain('clarity,texture');
  const restored = parseUrlState(hash);
  expect(restored.warning).toBe(false);
  expect(selectChartView(restored.state.explorer, 0)).toMatchObject({ developTools: ['clarity', 'texture'] });
  expect(restored.state.explorer).toMatchObject({ developTool: 'dehaze' });
  expect(parseUrlState('#/explorer?e.m=develop_actions&e.tools=masking,mask_sky').warning).toBe(true);
  expect(parseUrlState('#/explorer?e.m=develop_actions&e.tools=clarity,invalid!').warning).toBe(true);
  const workspace = workspaceWithLegacyDashboard();
  const board = { ...workspace, dashboards: [{ ...workspace.dashboards[0], charts: [{ ...workspace.dashboards[0].charts[0], config: alternate }] }] };
  expect(restoreWorkspace(board).dashboards[0].charts).toEqual(board.dashboards[0].charts);
  expect(parseWorkspaceImport(JSON.stringify(board), workspace).dashboards[0].charts).toEqual(board.dashboards[0].charts);
  expect(() => parseWorkspaceImport(JSON.stringify(board).replace('"clarity","texture"', '"masking","mask_sky"'), workspace))
    .toThrow('Invalid or duplicate saved chart');
  expect(editExplorer(line, { metric: 'export_events' }).developTools).toBeUndefined();
  expect(editExplorer(line, { developTools: undefined }).developTools).toBeUndefined();
});

it('offers all masking operations as one filter without counting them twice or including local sliders', async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const actions = [
    ['mask_sky', 2], ['mask_subject', 1], ['mask_unspecified', 3], ['local_texture', 1], ['hsl_hue', 2],
  ] as const;
  encoder.append({
    ...photo,
    activity_hours: [{ epoch_hour: newYear, develop_actions: 9, export_events: 0 }],
    develop_tool_hours: actions.map(([tool, count]) => ({ epoch_hour: newYear, tool, actions: count })),
  });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  try {
    const db = catalog.engine;
    const filters = createDefaultFilters();
    const config = { ...annual, metric: 'develop_actions' } as const;
    expect(await db.queryDevelopTools()).toEqual([
      'hsl_hue', 'local_texture', 'masking', 'mask_sky', 'mask_subject', 'mask_unspecified',
    ]);
    for (const [developTool, expected] of [[undefined, 9], ['masking', 6], ['mask_sky', 2]] as const) {
      expect(await db.queryExplorer({ ...config, developTool }, filters))
        .toEqual([{ x_val: '2024', series_val: 'Total', metric_val: expected, row_count: expected }]);
    }
    const rows = await db.queryHeatmap('year', 'develop_tool', 'develop_actions', filters);
    expect(rows.map(row => row.y_val)).toEqual(actions.map(([key]) => developToolLabel(key)).sort());
    const masks = await db.queryHeatmap('year', 'develop_tool', 'develop_actions', filters, true, 'masking');
    expect(masks.map(row => row.y_val)).toEqual(['Sky Mask', 'Subject Mask', 'Unspecified Mask']);
    const comparison = await db.queryExplorer({ ...config, breakdownDim: 'develop_tool',
      developTools: ['masking', 'local_texture'] }, filters);
    expect(comparison.map(row => [row.series_val, row.metric_val])).toEqual([
      ['Masking', 6], ['Local Texture', 1],
    ]);
  } finally {
    catalog.close();
  }
});

it('keeps multiple hours per photo when ranking X with a multi-valued breakdown', async () => {
  const rows = await engine.queryExplorer({
    ...annual, xDim: 'camera', breakdownDim: 'keyword', xTopN: 1, sortOrder: 'metric_desc',
  }, selected);
  expect(rows).toEqual([{ x_val: 'Camera A', series_val: 'Featured', metric_val: 6, row_count: 6 }]);
});

it('returns no activity groups for empty lists and reports when hourly history is unavailable', async () => {
  const empty = { ...selected, years: [2022] };
  expect(await engine.queryExplorer(annual, empty)).toEqual([]);
  expect(await engine.queryExplorer({ ...annual, metric: 'develop_actions', developTool: 'clarity' }, empty)).toEqual([]);

  const table = tableFromIPC(fixture());
  const omitted = ['develop_tool_hours', 'activity_hours'];
  const legacy = tableToIPC(table.select(table.schema.fields.map(field => field.name).filter(name => !omitted.includes(name))));
  const catalog = await openAnalyticsCatalog(legacy);
  try {
    await expect(catalog.engine.queryExplorer(annual, selected)).rejects.toThrow(/reimport.*recorded activity/i);
    await expect(catalog.engine.queryExplorerPage({ ...annual, chartType: 'table' }, selected, 0))
      .rejects.toThrow(/reimport.*recorded activity/i);
    await expect(catalog.engine.queryHeatmap('day_of_week', 'hour', 'export_events', selected))
      .rejects.toThrow(/reimport.*recorded activity/i);
  } finally {
    catalog.close();
  }
});

it('limits UTC activity independently of the selected capture dates, including both end days', async () => {
  const activityRange = { from: '2023-12-31', to: '2024-01-01' };
  const view = { ...annual, activityRange };
  const rows = [
    { x_val: '2023', series_val: 'Total', metric_val: 3, row_count: 3 },
    { x_val: '2024', series_val: 'Total', metric_val: 3, row_count: 3 },
  ];
  expect(await engine.queryExplorer(view, selected)).toEqual(rows);
  expect(await engine.queryExplorerPage({ ...view, chartType: 'table' }, selected, 0)).toEqual({ rows, totalRows: 2 });
  expect(await engine.queryHeatmap('year', 'capture_year', 'develop_actions', selected, true, 'clarity', activityRange))
    .toEqual([{ x_val: '2024', y_val: '2020', metric_val: 7, row_count: 7 }]);
  expect(await engine.queryExplorer({
    ...view, metric: 'develop_actions', developTool: 'clarity', activityRange: { from: null, to: '2023-12-31' },
  }, selected)).toEqual([{ x_val: '2023', series_val: 'Total', metric_val: 0, row_count: 0 }]);
  expect(await engine.queryExplorer({ ...view, activityRange: { from: '2024-01-01', to: null } }, selected))
    .toEqual(rows.slice(1));
  expect(explorerCsv(view, rows, 'photos')).toContain('2023-12-31,2024-01-01');
  expect((await engine.queryActivityCalendar('exports', selected, undefined, activityRange))
    .filter(row => row.date).map(row => [row.date, row.count])).toEqual([['2023-12-31', 3], ['2024-01-01', 3]]);
  expect(await engine.queryActivityCalendar('exports', selected, '2023-12-30', activityRange)).toEqual([]);
  expect(await engine.queryActivityCalendarBreakdown('develop', selected, '2023', 'develop_tool', activityRange))
    .toEqual([{ cell: '2023-12', label: 'crop', count: 2 }]);
});

it('stores each activity range on its own view and excludes private ranges from a public link', () => {
  const range = { from: '2024-01-01', to: null };
  const view = { ...annual, activityRange: range };
  const calendar = editExplorer(view, { chartType: 'calendar' });
  expect(calendar.activityRange).toEqual(range);
  expect(editExplorer(calendar, { chartType: 'line' }).activityRange).toEqual(range);
  expect(editExplorer(calendar, { calendarMetric: 'captures' }).activityRange).toBeUndefined();
  expect(editExplorer(view, { metric: 'count' }).activityRange).toBeUndefined();
  const config = editExplorer(addChartView(calendar), {
    chartType: 'heatmap', metric: 'develop_actions', activityRange: { from: null, to: '2022-01-02' },
  });
  const state = { ...createNavigation(), tab: 'explorer' as const, explorer: config };
  const hash = formatViewLinkHash(state, true);
  const parsed = parseUrlState(hash);
  expect(parsed.warning).toBe(false);
  expect(parsed.state.explorer.activityRange).toEqual(config.activityRange);
  expect(selectChartView(parsed.state.explorer, 0).activityRange).toEqual(range);
  expect(formatViewLinkHash(state)).not.toMatch(/2024-01-01|2022-01-02/);
  expect(formatViewLinkHash(state, true)).toBe(hash);
  const workspace = workspaceWithLegacyDashboard();
  const board = { ...workspace, dashboards: [{ ...workspace.dashboards[0], charts: [{ ...workspace.dashboards[0].charts[0], config }] }] };
  expect(parseWorkspaceImport(JSON.stringify(board), workspace).dashboards[0].charts[0].config).toEqual(config);
  expect(restoreWorkspace(board).dashboards[0].charts[0].config).toEqual(config);
  for (const invalid of ['2024-02-30', '2023-13-01', '2024-12-12junk']) {
    expect(parseUrlState(hash.replace('2024-01-01', invalid)).warning).toBe(true);
    expect(() => parseWorkspaceImport(JSON.stringify(board).replace('2024-01-01', invalid), workspace))
      .toThrow('Invalid or duplicate saved chart');
  }
  expect(parseUrlState('#/explorer?e.m=export_events&e.from=2025-01-01&e.to=2024-01-01').warning).toBe(true);
});
