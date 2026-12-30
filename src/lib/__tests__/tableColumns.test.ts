import { describe, expect, it } from 'vitest';
import type { ExplorerChartConfig, MetricKey } from '../../types/photo';
import { addChartView, selectChartView } from '../chartViews';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { chartIssue, configureExplorer, editExplorer, minimumRateGroupSize } from '../explorerRules';
import { editExplorerChartType, selectExplorerSubject } from '../explorerSubjects';
import { tableMetricCapacity, validTableColumns } from '../tableColumns';
import { createNavigation, explorerPanelKey, formatHash, parseUrlState } from '../urlState';
import { createDefaultWorkspace, parseWorkspaceImport, restoreSavedChart } from '../workspaceStore';

const base: ExplorerChartConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'lens', breakdownDim: 'none',
  metric: 'most_recent_use', sortOrder: 'metric_desc',
};
const gear: ExplorerChartConfig = { ...base, tableColumns: ['first_use', 'most_recent_use'] };
const parameters: ExplorerChartConfig = {
  ...base, xDim: 'year', metric: 'count', sortOrder: 'dim_asc',
  tableColumns: ['count', 'avg_aperture', 'avg_iso', 'avg_focal_length_35mm', 'focal_length_35mm_sources'],
};
const card = { id: 'gear-history', title: 'Gear history', width: 'half', createdAt: '2026-01-01' } as const;

describe('Explorer table columns', () => {
  it('validates the ranking metric, order, physical column cap and compatible groups', () => {
    expect(tableMetricCapacity(gear)).toBe(5);
    expect(tableMetricCapacity({ ...gear, breakdownDim: gear.xDim })).toBe(5);
    const split = { ...gear, breakdownDim: 'camera' } as const;
    expect(tableMetricCapacity(split)).toBe(4);
    expect(validTableColumns(split, gear.tableColumns)).toBe(true);
    expect(validTableColumns(parameters, parameters.tableColumns)).toBe(true);
    expect(validTableColumns({ ...parameters, breakdownDim: 'camera' }, parameters.tableColumns)).toBe(false);
    expect(validTableColumns({ ...parameters, breakdownDim: 'camera' }, parameters.tableColumns?.slice(0, 4))).toBe(true);
    for (const columns of [
      [], ['first_use'], ['most_recent_use', 'most_recent_use'],
      ['most_recent_use', 'missing'], ['most_recent_use', null], ['most_recent_use', ,],
      ['most_recent_use', 'count', 'first_use', 'pick_rate', 'distinct_days', 'photos_per_shooting_day'],
      ['most_recent_use', 'export_events'], ['most_recent_use', 'develop_actions'],
      ['most_recent_use', 'pct'], ['most_recent_use', 'cumulative'],
      ['most_recent_use', 'iso_percentile_range'], ['most_recent_use', 'cropped_count'],
    ]) expect(validTableColumns(gear, columns), JSON.stringify(columns)).toBe(false);
    expect(validTableColumns(gear, ['first_use', 'most_recent_use', 'median_first_export_days'])).toBe(true);
    expect(validTableColumns({ ...gear, chartType: 'bar' }, gear.tableColumns)).toBe(false);
  });

  it('keeps the metric used to rank independent of visual order and preserves columns in draft views', () => {
    const ordered = editExplorer(gear, { tableColumns: ['most_recent_use', 'first_use'] });
    expect(ordered.metric).toBe('most_recent_use');
    expect(ordered.tableColumns).toEqual(['most_recent_use', 'first_use']);
    expect(explorerPanelKey(ordered)).not.toBe(explorerPanelKey(gear));
    const ranked = editExplorer(gear, { metric: 'first_use' });
    expect(ranked.sortOrder).toBe('metric_asc');
    expect(ranked.tableColumns).toEqual(gear.tableColumns);
    expect(editExplorer(gear, { metric: 'distinct_days' }).tableColumns).toEqual(['first_use', 'distinct_days']);
    expect(editExplorer(gear, { tableColumns: undefined }).tableColumns).toBeUndefined();
    const copied = editExplorer(addChartView(gear), { tableColumns: ordered.tableColumns });
    expect(selectChartView(copied, 0).tableColumns).toEqual(gear.tableColumns);
    expect(selectChartView(copied, 1).tableColumns).toEqual(ordered.tableColumns);
  });

  it('drops columns on incompatible chart and subject changes and safely caps narrowing edits', () => {
    expect(editExplorerChartType(gear, 'bar')).toMatchObject({ chartType: 'bar', metric: 'count' });
    expect(editExplorerChartType(gear, 'bar').tableColumns).toBeUndefined();
    expect(selectExplorerSubject(gear, 'exports').tableColumns).toBeUndefined();
    expect(editExplorer(gear, { metric: 'pct' }).tableColumns).toBeUndefined();
    const wider: ExplorerChartConfig = {
      ...gear, tableColumns: ['first_use', 'count', 'distinct_days', 'avg_iso', 'most_recent_use'],
    };
    expect(editExplorer(wider, { breakdownDim: 'camera' }).tableColumns).toEqual([
      'first_use', 'count', 'distinct_days', 'most_recent_use',
    ]);
    expect(editExplorer(wider, { breakdownDim: 'lens' }).tableColumns).toEqual(wider.tableColumns);
    const redundant = { ...wider, breakdownDim: 'lens' } as const;
    expect(restoreSavedChart({ ...card, config: redundant }).config.breakdownDim).toBe('none');
    expect(editExplorer(redundant, { xDim: 'camera' })).toMatchObject({
      xDim: 'camera', breakdownDim: 'none', tableColumns: wider.tableColumns,
    });
  });

  it('applies no default group floor when sorting custom tables by a rate and preserves explicit floors', () => {
    const ranked = editExplorer(gear, { tableColumns: ['first_use', 'pick_rate'], metric: 'pick_rate' });
    expect(ranked.minGroupSize).toBe(1);
    expect(minimumRateGroupSize(ranked)).toBeUndefined();
    expect(parseUrlState(formatHash({ ...createNavigation(), tab: 'explorer', explorer: ranked })).state.explorer.minGroupSize)
      .toBe(1);
    const legacy = configureExplorer({ ...base, metric: 'pick_rate' });
    expect(legacy.minGroupSize).toBe(50);
    expect(editExplorer({ ...legacy, minGroupSize: 20 }, { tableColumns: ['pick_rate', 'count'] }).minGroupSize).toBe(20);
  });

  it('retains ordered list links on both active and alternate views and distinguishes an explicit single column', () => {
    const columns: MetricKey[] = ['distinct_days', 'photos_per_shooting_day'];
    const panel = editExplorer(addChartView(gear), { metric: 'distinct_days', tableColumns: columns });
    const hash = formatHash({ ...createNavigation(), tab: 'explorer', explorer: panel });
    const { state, warning } = parseUrlState(hash);
    expect(warning).toBe(false);
    expect(state.explorer.tableColumns).toEqual(columns);
    expect(state.explorer.viewSwitch?.alternates[0].tableColumns).toEqual(gear.tableColumns);
    expect(formatHash(state)).toBe(hash);
    expect(explorerPanelKey({ ...base, tableColumns: [base.metric] })).not.toBe(explorerPanelKey(base));
    expect(parseUrlState('#/explorer?e.type=table&e.by=none').state.explorer.tableColumns).toBeUndefined();
  });

  it('keeps the legacy table when restoring a malformed column list and rejects bad imports', () => {
    const view = restoreSavedChart({ ...card, config: gear }).config;
    expect(view.tableColumns).toEqual(gear.tableColumns);
    const invalid = { ...gear, tableColumns: ['first_use', 'pct'] } as ExplorerChartConfig;
    expect(chartIssue(invalid)).toMatch(/table columns/);
    expect(restoreSavedChart({ ...card, config: invalid }).config.tableColumns).toBeUndefined();
    expect(() => parseWorkspaceImport(JSON.stringify({ savedCharts: [{ ...card, config: invalid }] }), createDefaultWorkspace()))
      .toThrow(/chart/i);
    const malformed = parseUrlState('#/explorer?e.type=table&e.by=none&e.m=most_recent_use&e.cols=first_use,pct');
    expect(malformed.warning).toBe(true);
    expect(malformed.state.explorer).toMatchObject({ chartType: 'table', metric: 'most_recent_use' });
    expect(malformed.state.explorer.tableColumns).toBeUndefined();
  });

  it('retains rounded exposure averages and exact column order in links and saved views', () => {
    const rounded = editExplorer(parameters, { roundExposureAverages: true });
    const panel = editExplorer(addChartView(rounded), { roundExposureAverages: undefined });
    const hash = formatHash({ ...createNavigation(), tab: 'explorer', explorer: panel });
    const { state, warning } = parseUrlState(hash);
    expect(warning).toBe(false);
    expect(state.explorer.tableColumns).toEqual(parameters.tableColumns);
    expect(state.explorer.roundExposureAverages).toBeUndefined();
    expect(state.explorer.viewSwitch?.alternates[0].roundExposureAverages).toBe(true);
    expect(hash).toContain('e.alt.round=1');
    expect(formatHash(state)).toBe(hash);
    expect(explorerPanelKey(rounded)).not.toBe(explorerPanelKey(parameters));
    const json = JSON.stringify({ savedCharts: [{ ...card, config: panel }] });
    const [saved] = parseWorkspaceImport(json, createDefaultWorkspace()).dashboards[0].charts;
    const restored = selectChartView(restoreSavedChart(saved).config, 0);
    expect(restored.roundExposureAverages).toBe(true);
    expect(restored.tableColumns).toEqual(parameters.tableColumns);
    expect(editExplorer(rounded, { metric: 'focal_length_35mm_sources' }).roundExposureAverages).toBe(true);
    expect(editExplorer(rounded, { tableColumns: undefined }).roundExposureAverages).toBeUndefined();
    expect(editExplorer(rounded, { tableColumns: undefined, metric: 'avg_iso' }).roundExposureAverages).toBe(true);
    expect(editExplorerChartType(rounded, 'line').roundExposureAverages).toBeUndefined();
  });

  it('ignores malformed or inapplicable rounding on restore and limits source counts to Data Table', () => {
    const sources = { ...base, metric: 'focal_length_35mm_sources' } as const;
    expect(chartIssue(sources)).toBeNull();
    expect(chartIssue({ ...sources, chartType: 'line' })).toMatch(/Data Table/);
    expect(editExplorerChartType(sources, 'line')).toMatchObject({ chartType: 'line', metric: 'count' });
    for (const overrides of [{ metric: 'avg_iso', roundExposureAverages: false }, { roundExposureAverages: true }]) {
      const malformed = { ...sources, ...overrides } as ExplorerChartConfig;
      expect(chartIssue(malformed)).toMatch(/Exposure rounding/);
      expect(restoreSavedChart({ ...card, config: malformed }).config.roundExposureAverages).toBeUndefined();
      const json = JSON.stringify({ savedCharts: [{ ...card, config: malformed }] });
      expect(() => parseWorkspaceImport(json, createDefaultWorkspace())).toThrow(/chart/i);
    }
    for (const query of ['e.type=table&e.m=avg_iso&e.round=0', 'e.type=table&e.m=count&e.round=1', 'e.type=line&e.m=avg_iso&e.round=1']) {
      const { state, warning } = parseUrlState(`#/explorer?e.by=none&${query}`);
      expect(warning).toBe(true);
      expect(state.explorer.roundExposureAverages).toBeUndefined();
    }
  });

  it('keeps edit coverage available in table links and imports and out of charts', () => {
    const config: ExplorerChartConfig = { ...base, metric: 'edit_estimate_count',
      tableColumns: ['median_edit_seconds_120', 'edit_estimate_count'],
    };
    expect(chartIssue(config)).toBeNull();
    expect(chartIssue({ ...config, chartType: 'line' })).toMatch(/Data Table/);
    expect(editExplorerChartType(config, 'line')).toMatchObject({ chartType: 'line', metric: 'total_edit_seconds' });
    const { state, warning } = parseUrlState(formatHash({ ...createNavigation(), tab: 'explorer', explorer: config }));
    expect(warning).toBe(false);
    expect(state.explorer).toMatchObject({ metric: config.metric, tableColumns: config.tableColumns });
    const json = JSON.stringify({ savedCharts: [{ ...card, config }] });
    const [saved] = parseWorkspaceImport(json, createDefaultWorkspace()).dashboards[0].charts;
    expect(restoreSavedChart(saved).config).toMatchObject({ metric: config.metric, tableColumns: config.tableColumns });
  });
});
