import { expect, it } from 'vitest';
import type { ExplorerChartConfig, ExplorerViewConfig } from '../../types/photo';
import { selectChartView } from '../chartViews';
import type { DevelopToolUse } from '../developActivity';
import { developToolUseMessage, formatToolUseShare, type DevelopToolColumns } from '../developToolTable';
import { developToolUseCsv } from '../explorerCsv';
import { DEFAULT_EXPLORER_CONFIG, DEVELOP_TOOL_TABLE_CONFIG, DEVELOP_TOOL_TABLE_TITLE } from '../explorerOptions';
import { filterExplorerPresets, EXPLORER_PRESETS } from '../explorerPresets';
import { chartIssue, editExplorer, explorerLimitTarget } from '../explorerRules';
import { editExplorerChartType, explorerChartTypeGroups, explorerSubject, selectExplorerSubject } from '../explorerSubjects';
import { createNavigation, formatViewLinkHash, parseUrlState } from '../urlState';
import { createDefaultWorkspace, parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

const cameras: ExplorerViewConfig = {
  ...DEVELOP_TOOL_TABLE_CONFIG, xDim: 'camera', includeLikelyBatches: true, hideUnknown: false,
};
const years = DEVELOP_TOOL_TABLE_CONFIG;
const shoot: ExplorerViewConfig = { ...years, xDim: 'shoot_name' };
const comparison: ExplorerChartConfig = {
  ...cameras,
  viewSwitch: { active: 1, labels: ['By year', 'By camera', 'By shoot'], alternates: [years, shoot] },
};

it('offers a buildable tool table in Develop and a capture-year preset', () => {
  const captures = DEFAULT_EXPLORER_CONFIG;
  const develop = selectExplorerSubject(captures, 'develop');
  const chartTypes = (config: ExplorerChartConfig) => explorerChartTypeGroups(config)
    .flatMap(group => group.options.map(option => option.value));
  expect(chartTypes(captures)).not.toContain('develop-tool-table');
  expect(chartTypes(develop)).toContain('develop-tool-table');
  expect(editExplorerChartType(develop, 'develop-tool-table')).toEqual(years);
  expect(explorerSubject(years)).toBe('develop');
  expect(explorerLimitTarget(years)).toBeNull();
  expect(filterExplorerPresets(EXPLORER_PRESETS, 'tool use capture year').map(preset => preset.label))
    .toContain(DEVELOP_TOOL_TABLE_TITLE);
});

it('retains only tool-table options when changing from a dated Develop chart', () => {
  const source: ExplorerChartConfig = {
    ...DEFAULT_EXPLORER_CONFIG, xDim: 'develop_tool', chartType: 'bar', metric: 'develop_actions',
    developTool: 'exposure', activityRange: { from: '2024-01-01', to: null }, topMode: 'count', topN: 5,
  };
  const toolTable = editExplorerChartType(source, 'develop-tool-table');
  expect(toolTable).toEqual(years);
  for (const xDim of ['year', 'camera', 'lens', 'shoot_name', 'iso_bucket', 'keyword'] as const) {
    const grouped = editExplorer(toolTable, { xDim, includeLikelyBatches: true });
    expect(grouped.xDim).toBe(xDim);
    expect(chartIssue(grouped)).toBeNull();
  }
  expect(editExplorer(cameras, { xDim: 'capture_date' }).hideUnknown).toBe(true);
  const ordinary = editExplorerChartType(cameras, 'table');
  expect(ordinary).toMatchObject({ chartType: 'table', xDim: 'camera', metric: 'develop_actions' });
  expect(ordinary).not.toHaveProperty('includeLikelyBatches');
  expect(explorerSubject(selectExplorerSubject(cameras, 'captures'))).toBe('captures');
  expect(explorerSubject(selectExplorerSubject(cameras, 'exports'))).toBe('exports');
  expect(explorerSubject(editExplorerChartType(cameras, 'calendar'))).toBe('develop');
});

it('preserves dimensions and likely batches independently in each linked view', () => {
  const navigation = { ...createNavigation(), tab: 'explorer' as const, explorer: comparison };
  const hash = formatViewLinkHash(navigation, true);
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(hash).toContain('e.batch=1');
  expect(hash).not.toMatch(/e\.by=|e\.m=|e\.cols=|e\.top=/);
  expect(state.explorer).toEqual(comparison);
  expect(selectChartView(state.explorer, 0)).toMatchObject(years);
  expect(selectChartView(state.explorer, 0).includeLikelyBatches).toBeUndefined();
  expect(selectChartView(state.explorer, 2)).toMatchObject(shoot);
  const shared = parseUrlState(formatViewLinkHash(navigation)).state.explorer;
  expect(shared.viewSwitch).toEqual({ ...comparison.viewSwitch, labels: ['View 1', 'View 2', 'View 3'] });
  expect(shared.includeLikelyBatches).toBe(true);
  expect(parseUrlState('#/explorer?e.type=develop-tool-table').state.explorer).toEqual(years);
  expect(parseUrlState('#/explorer?e.type=develop-tool-table&e.x=develop_tool&e.batch=no').warning).toBe(true);
});

it('round-trips active and alternate tool tables through workspace import and restore', () => {
  const workspace = workspaceWithLegacyDashboard();
  const [card] = workspace.dashboards[0].charts;
  expect(card).toBeDefined();
  card.config = comparison;
  const serialized = JSON.stringify(workspace);
  expect(parseWorkspaceImport(serialized, createDefaultWorkspace()).dashboards[0].charts[0].config).toEqual(comparison);
  expect(restoreWorkspace(JSON.parse(serialized)).dashboards[0].charts[0].config).toEqual(comparison);
  for (const invalid of [
    { ...years, metric: 'develop_actions' },
    { ...years, tableColumns: ['count'] },
    { ...years, breakdownDim: 'camera' },
    { ...years, xDim: 'develop_tool' },
    { ...years, includeLikelyBatches: 'yes' },
    { ...years, viewSwitch: null },
  ]) {
    const invalidWorkspace = { ...workspace, dashboards: [{ ...workspace.dashboards[0], charts: [{ ...card, config: invalid }] }] };
    expect(() => parseWorkspaceImport(JSON.stringify(invalidWorkspace), createDefaultWorkspace())).toThrow(/chart/i);
  }
  const ordinary = editExplorerChartType(cameras, 'table');
  card.config = { ...ordinary, includeLikelyBatches: true };
  expect(() => parseWorkspaceImport(JSON.stringify(workspace), createDefaultWorkspace())).toThrow(/chart/i);
  expect(restoreWorkspace(workspace).dashboards[0].charts[0].config).not.toHaveProperty('includeLikelyBatches');
});

it('exports per-group coverage and tool counts, preserving zero and missing values', () => {
  const data: DevelopToolUse = {
    matching: 40, covered: 20, undated: 0, tools: [], totals: [],
    groups: [
      { group: 'A "mount", 25', matching: 30, covered: 20 },
      { group: 'Unknown', matching: 10, covered: 0 },
    ],
  };
  const tools: DevelopToolColumns = [
    { key: 'exposure', name: 'Exposure', counts: [5, null] },
    { key: 'contrast', name: 'Contrast', counts: [0, null] },
  ];
  expect(developToolUseCsv('lens', data, tools)).toBe([
    'lens,photos_with_summaries,matching_photos,exposure_count,exposure_percent,contrast_count,contrast_percent',
    '"A ""mount"", 25",20,30,5,25,0,0',
    '"Unknown",0,10,,,,',
  ].join('\n'));
  expect(formatToolUseShare(0, 20)).toBe('0.0% (0 / 20)');
  expect(formatToolUseShare(null, 0)).toBe('—');
  expect(formatToolUseShare(1, 2400)).toMatch(/^<0\.1%/);
  expect(developToolUseMessage(null, [], 'year', true, 'all')).toMatch(/Reimport/);
  expect(developToolUseMessage(null, [], 'year', true, 'videos')).toMatch(/still photos/);
  expect(developToolUseMessage(data, [], 'lens', true, 'all')).toMatch(/No recognized tool use/);
});
