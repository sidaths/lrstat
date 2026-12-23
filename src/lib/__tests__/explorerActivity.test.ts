import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { addChartView, selectChartView } from '../chartViews';
import { developToolLabel } from '../developToolLabels';
import { explorerCsv } from '../explorerCsv';
import { chartIssue, editExplorer } from '../explorerRules';
import { denominatorScope, metricLabel, stackShareRows } from '../metricPresentation';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, parseUrlState } from '../urlState';
import { createDefaultWorkspace, parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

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

it.each(['bar', 'line', 'area', 'table', 'pie', 'treemap'] as const)(
  'sums repeated exports by UTC event year for %s while selecting photos by capture year', async chartType => {
    const config = { ...annual, chartType };
    const rows = await engine.queryExplorer(config, selected);
    expect(rows).toEqual([
      { x_val: '2023', series_val: 'Total', metric_val: 8, row_count: 8 },
      { x_val: '2024', series_val: 'Total', metric_val: 3, row_count: 3 },
    ]);
    if (chartType === 'table') {
      expect(await engine.queryExplorerPage(config, selected, 0)).toEqual({ rows, totalRows: 2 });
    }
  },
);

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
  const workspace = createDefaultWorkspace();
  const saved = { ...workspace.savedCharts[0], config: views };
  const board = { ...workspace, savedCharts: [saved] };
  expect(restoreWorkspace(board).savedCharts).toEqual([saved]);
  expect(parseWorkspaceImport(JSON.stringify(board), workspace).savedCharts).toEqual([saved]);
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
