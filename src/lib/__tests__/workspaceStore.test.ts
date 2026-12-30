import { afterEach, expect, it, vi } from 'vitest';
import type { Dashboard, ExplorerChartConfig, SavedChart, WorkspaceConfig } from '../../types/photo';
import { dashboardPages } from '../dashboardRoutes';
import { chartIssue, editExplorer } from '../explorerRules';
import { DIMENSIONS } from '../explorerOptions';
import { filterKey, formatHash, parseUrlState, readSelectionFilters } from '../urlState';
import { createDefaultWorkspace, loadWorkspace, parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

afterEach(() => vi.unstubAllGlobals());

it('starts with built-in dashboards only and restores an empty dashboard list', () => {
  const fresh = createDefaultWorkspace();
  const builtIns = ['overview', 'gear', 'travel', 'culling', 'develop'];
  expect(fresh.dashboards).toEqual([]);
  expect(fresh.dashboardNavigation).toEqual({ order: builtIns, hidden: [], home: 'overview' });
  expect(dashboardPages(fresh.dashboards, fresh.dashboardNavigation).map(page => page.id)).toEqual(builtIns);
  vi.stubGlobal('localStorage', { getItem: () => null });
  expect(loadWorkspace()).toEqual(fresh);
  expect(restoreWorkspace(fresh)).toEqual(fresh);
  expect(parseWorkspaceImport(JSON.stringify(fresh), workspaceWithLegacyDashboard())).toEqual(fresh);
});

it('preserves a saved v5 Custom Board, including an empty board', () => {
  const stored = workspaceWithLegacyDashboard();
  expect(restoreWorkspace(stored)).toEqual(stored);
  stored.dashboards[0].charts = [];
  expect(restoreWorkspace(stored)).toEqual(stored);
  expect(parseWorkspaceImport(JSON.stringify(stored), createDefaultWorkspace())).toEqual(stored);
});

it('restores and imports an edit-year chart while keeping incompatible axes repairable', () => {
  const stored = workspaceWithLegacyDashboard();
  const [year, heatmap] = stored.dashboards[0].charts;
  year.config = {
    ...year.config, chartType: 'bar', xDim: 'edit_year', metric: 'total_edit_seconds', breakdownDim: 'none',
  };
  heatmap.config = { ...year.config, chartType: 'heatmap', xDim: 'year', yDim: 'edit_year' };
  for (const workspace of [restoreWorkspace(stored), parseWorkspaceImport(JSON.stringify(stored), createDefaultWorkspace())]) {
    const [restoredYear, restoredHeatmap] = workspace.dashboards[0].charts;
    expect(restoredYear.config).toEqual(year.config);
    expect(chartIssue(restoredYear.config)).toBeNull();
    expect(chartIssue(restoredHeatmap.config)).toMatch('primary dimension');
  }
});

it('round-trips saved selections with private labels, date sets and an antimeridian area', () => {
  const query = 'y=2019,2022-2024&cam.exclude=Camera%2C+Inc.&shoot=Home%2Bpark&bbox=-5,12,178,-176&none=lens';
  const filters = readSelectionFilters(query)!;
  expect(filters).toMatchObject({
    years: [2019, 2022, 2023, 2024], excludedCameras: ['Camera, Inc.'], shootNames: ['Home+park'],
    locationBounds: { minLat: -5, maxLat: 12, minLon: 178, maxLon: -176 }, lensesMatchNone: true,
  });
  const selection = { id: 'one', name: 'Trip', filterKey: filterKey(filters) };
  const combined = { id: 'two', name: 'Combined', filterKey: 'kw=Missing&kw=Night%2C+Sky&shoot=Home%2Bpark&shoot=Park%7C3' };
  const current = { ...createDefaultWorkspace(), savedSelections: [selection, combined] };
  expect(parseWorkspaceImport(JSON.stringify(current), createDefaultWorkspace()).savedSelections).toEqual([selection, combined]);
  expect(parseWorkspaceImport('{"theme":"dark"}', current).savedSelections).toEqual([selection, combined]);
  const legacy = { ...selection, filterKey: 'kw=Single,Tag&shoot=Single,Folder' };
  const [restored] = parseWorkspaceImport(JSON.stringify({ savedSelections: [legacy] }), current).savedSelections!;
  expect(readSelectionFilters(restored.filterKey)).toMatchObject({
    keywords: ['Single,Tag'], shootNames: ['Single,Folder'],
  });
  expect(parseWorkspaceImport('{"savedSelections":[]}', current).savedSelections).toEqual([]);
  expect(restoreWorkspace({}).savedSelections).toEqual([]);
  expect(restoreWorkspace({ savedSelections: [selection, selection] }).savedSelections).toEqual([selection]);
  for (const malformed of [
    [{ ...selection, filterKey: 'd=2023-02-30' }],
    [{ ...selection, filterKey: 'unknown=1' }],
    [selection, selection],
    [null],
  ]) {
    expect(() => parseWorkspaceImport(JSON.stringify({ savedSelections: malformed }), current)).toThrow(/saved selection/);
  }
});

it('opens earlier percentage stacks on the 100% scale in every view and link', () => {
  const workspace = workspaceWithLegacyDashboard();
  const [saved] = workspace.dashboards[0].charts;
  const share = { ...saved.config, chartType: 'stacked_hbar', metric: 'pct', xTopN: 3 } as const;
  saved.config = {
    ...share, viewSwitch: {
      active: 0, labels: ['Across', 'Up', 'Line'],
      alternates: [{ ...share, chartType: 'stacked_bar_100' }, { ...share, chartType: 'line' }],
    },
  };
  const [restored] = parseWorkspaceImport(JSON.stringify(workspace), workspaceWithLegacyDashboard()).dashboards[0].charts;
  expect(restored.config).toMatchObject({ chartType: 'stacked_hbar_100', metric: 'count', xTopN: 3 });
  expect(restored.config.viewSwitch?.alternates).toMatchObject([
    { chartType: 'stacked_bar_100', metric: 'count' },
    { chartType: 'line', metric: 'pct' },
  ]);
  const { state, warning } = parseUrlState('#/explorer?e.type=stacked_hbar&e.m=pct&e.xtop=3');
  expect(warning).toBe(false);
  expect(formatHash(state)).toBe('#/explorer?e.type=stacked_hbar_100&e.xtop=3');
  const single = editExplorer(share, { breakdownDim: 'none' });
  expect(single).toMatchObject({ chartType: 'stacked_hbar', metric: 'pct', breakdownDim: 'none' });
});

it('rejects malformed chart imports before they can replace a working board', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart] = current.dashboards[0].charts;
  for (const savedCharts of [
    {}, [null], [chart, {}], [chart, chart],
    [{ ...chart, config: null }],
    [{ ...chart, config: { ...chart.config, sortOrder: null } }],
    [{ ...chart, config: { ...chart.config, chartType: 'line', median: 'bogus' } }],
    [{ ...chart, config: { ...chart.config, chartType: 'line', median: 'y' } }],
    [{ ...chart, config: { ...chart.config, topMode: 'bogus' } }],
    [{ ...chart, config: { ...chart.config, topPercentile: 'bad' } }],
    [{ ...chart, config: { ...chart.config, xTopN: 'bad' } }],
    [{ ...chart, config: { ...chart.config, xTopMode: 'bogus' } }],
    [{ ...chart, config: { ...chart.config, xTopPercentile: null } }],
    [{ ...chart, config: { ...chart.config, showUnknownBreakdown: 'bad' } }],
    [{ ...chart, config: { ...chart.config, colorScale: 'bad' } }],
  ]) {
    expect(() => parseWorkspaceImport(JSON.stringify({ savedCharts }), current)).toThrow(/chart/i);
  }
  expect(() => parseWorkspaceImport('[]', current)).toThrow(/workspace/i);
  expect(parseWorkspaceImport('{"theme":"dark"}', current).dashboards[0].charts).toEqual(current.dashboards[0].charts);
  expect(parseWorkspaceImport('{"savedCharts":[]}', current).dashboards[0].charts).toEqual([]);
});

it('restores and imports each saved chart with its own reference line setting', () => {
  const current = workspaceWithLegacyDashboard();
  const [frequency, measurement] = current.dashboards[0].charts;
  frequency.config.chartType = 'line';
  frequency.config.median = 'off';
  measurement.config.chartType = 'area';
  measurement.config.metric = 'avg_iso';
  measurement.config.median = 'y';
  const json = JSON.stringify(current);
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().dashboards[0].charts).toEqual(current.dashboards[0].charts);
  expect(parseWorkspaceImport(json, createDefaultWorkspace()).dashboards[0].charts).toEqual(current.dashboards[0].charts);
});

it('keeps invalid imported ISO range views available for chart validation', () => {
  const current = createDefaultWorkspace();
  const [card] = workspaceWithLegacyDashboard().dashboards[0].charts;
  const range = { ...card.config, chartType: 'line', metric: 'iso_percentile_range', breakdownDim: 'none' } as const;
  for (const config of [{ ...range, chartType: 'area' }, { ...range, breakdownDim: 'camera' }] as const) {
    const json = JSON.stringify({ savedCharts: [{ ...card, config }] });
    const [saved] = parseWorkspaceImport(json, current).dashboards[0].charts;
    expect(saved.config.metric).toBe(range.metric);
    expect(chartIssue(saved.config)).toMatch(/percentile range/);
  }
});

it('keeps explicit Year limits in saved charts as the breakdown changes', () => {
  const current = workspaceWithLegacyDashboard();
  const [saved] = current.dashboards[0].charts;
  const yearly = { ...saved.config, xTopN: 3 };
  const single = editExplorer(yearly, { chartType: 'bar', breakdownDim: 'none' });
  expect(single).toMatchObject({ xTopN: 3, topN: saved.config.topN });
  const json = JSON.stringify({ ...current, dashboards: [{ ...current.dashboards[0], charts: [{ ...saved, config: single }] }] });
  vi.stubGlobal('localStorage', { getItem: () => json });
  const [restored] = loadWorkspace().dashboards[0].charts;
  expect(restored.config).toEqual(single);
  expect(editExplorer(restored.config, { chartType: 'stacked_bar', breakdownDim: 'camera' })).toEqual(yearly);
});

it('starts Year and Camera Model independently when changing the primary dimension', () => {
  const [saved] = workspaceWithLegacyDashboard().dashboards[0].charts;
  const camera = {
    ...saved.config, xDim: 'camera', breakdownDim: 'lens', xTopMode: 'percentile', xTopPercentile: 65,
  } as const;
  const annual = editExplorer(camera, { xDim: 'year' });
  expect(annual.xTopMode).toBeUndefined();
  expect(annual.xTopN).toBeUndefined();
  expect(annual.topN).toBe(camera.topN);

  const limited = editExplorer(camera, { xDim: 'year', xTopN: 2 });
  expect(limited.xTopN).toBe(2);
  expect(editExplorer(limited, { xDim: 'camera' }).xTopN).toBeUndefined();
  const regrouped = editExplorer(limited, { xDim: 'lens' });
  expect(regrouped).toMatchObject({ breakdownDim: 'none', topMode: 'all' });
  expect(regrouped.xTopN).toBeUndefined();
});

it('restores and imports four saved views in order with their own limits and active selection', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart, legacy] = current.dashboards[0].charts;
  const viewSwitch: NonNullable<ExplorerChartConfig['viewSwitch']> = {
    active: 2,
    labels: ['By Lens', 'By Camera', 'Annual ISO', 'Focal Length'],
    alternates: [
      { ...legacy.config, chartType: 'stacked_hbar', xDim: 'camera', breakdownDim: 'lens',
        topMode: 'percentile', topPercentile: 22, xTopN: 80 },
      { ...legacy.config, xDim: 'camera', topN: 80 },
      legacy.config,
    ],
  };
  const switched: SavedChart = { ...chart, row: 2, config: {
    ...chart.config, chartType: 'area', metric: 'avg_iso', median: 'y', topN: 1, viewSwitch,
  } };
  const json = JSON.stringify({ ...current, dashboards: [{ ...current.dashboards[0], charts: [switched, legacy] }] });
  const expected = [{ ...switched, config: {
    ...switched.config,
    topN: 2,
    viewSwitch: { ...viewSwitch, alternates: [
      { ...viewSwitch.alternates[0], topPercentile: 50, xTopN: 50 },
      { ...viewSwitch.alternates[1], topN: 50 },
      viewSwitch.alternates[2],
    ] },
  } }, legacy];
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().dashboards[0].charts).toEqual(expected);
  expect(parseWorkspaceImport(json, current).dashboards[0].charts).toEqual(expected);
});

it('retains the name of a saved view with no alternatives', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart] = current.dashboards[0].charts;
  chart.config.viewSwitch = { active: 0, labels: ['Annual Mix'], alternates: [] };
  const json = JSON.stringify(current);
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().dashboards[0].charts).toEqual(current.dashboards[0].charts);
  expect(parseWorkspaceImport(json, current).dashboards[0].charts).toEqual(current.dashboards[0].charts);
});

it('migrates the earlier two-view format with the same labels and selection', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart, legacy] = current.dashboards[0].charts;
  const viewSwitch = { active: 1, labels: ['Focal Length', 'Shots by Year'] };
  const stored = { ...chart, config: { ...chart.config, viewSwitch: { ...viewSwitch, alternate: legacy.config } } };
  const json = JSON.stringify({ ...current, dashboards: [{ ...current.dashboards[0], charts: [stored] }] });
  const expected = [{ ...chart, config: { ...chart.config, viewSwitch: { ...viewSwitch, alternates: [legacy.config] } } }];
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().dashboards[0].charts).toEqual(expected);
  expect(parseWorkspaceImport(json, current).dashboards[0].charts).toEqual(expected);
});

it('rejects malformed view switches on import and recovers other cards on restore', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart, legacy] = current.dashboards[0].charts;
  const viewSwitch = { active: 0, labels: ['Shots', 'Focal Length'], alternates: [legacy.config] };
  for (const swap of [
    null,
    { ...viewSwitch, active: -1 },
    { ...viewSwitch, active: 0.5 },
    { ...viewSwitch, active: 2 },
    { active: 0, labels: [], alternates: [] },
    { active: 0, labels: ['A', 'B', 'C', 'D', 'E'], alternates: Array(4).fill(legacy.config) },
    { ...viewSwitch, labels: ['Shots'] },
    { ...viewSwitch, labels: ['Shots', ' shots'] },
    { ...viewSwitch, labels: ['Shots', 'shots'] },
    { ...viewSwitch, labels: ['Shots', 'x'.repeat(25)] },
    { ...viewSwitch, alternates: legacy.config },
    { ...viewSwitch, alternates: [null] },
    { ...viewSwitch, alternates: [{ ...legacy.config, median: 'y' }] },
    { ...viewSwitch, alternates: [{ ...legacy.config, viewSwitch }] },
    { ...viewSwitch, alternate: legacy.config },
  ]) {
    const invalid = { ...chart, config: { ...chart.config, viewSwitch: swap } };
    const json = JSON.stringify({ ...current, dashboards: [{ ...current.dashboards[0], charts: [invalid, legacy] }] });
    expect(() => parseWorkspaceImport(json, current)).toThrow(/invalid .*chart at position 1/i);
    vi.stubGlobal('localStorage', { getItem: () => json });
    expect(loadWorkspace()).toEqual({ ...current, dashboards: [{ ...current.dashboards[0], charts: [legacy] }] });
  }
});

it('restores the default color scale for a damaged view while rejecting new invalid imports', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart, other] = current.dashboards[0].charts;
  chart.config.viewSwitch = { active: 0, labels: ['Shots', 'Focal Length'], alternates: [{ ...other.config }] };
  for (const alternate of [false, true]) {
    const damaged = structuredClone(current);
    const { config } = damaged.dashboards[0].charts[0];
    Object.assign(alternate ? config.viewSwitch!.alternates[0] : config, { colorScale: false });
    const json = JSON.stringify(damaged);
    expect(() => parseWorkspaceImport(json, current)).toThrow(/invalid .*chart at position 1/i);
    vi.stubGlobal('localStorage', { getItem: () => json });
    expect(loadWorkspace()).toEqual(current);
  }
});

it('restores an imported dashboard country map with a log scale', () => {
  const current = workspaceWithLegacyDashboard();
  const [card] = current.dashboards[0].charts;
  card.config = { ...card.config, chartType: 'world_map', xDim: 'country', breakdownDim: 'none', colorScale: 'log' };
  const imported = parseWorkspaceImport(JSON.stringify(current), createDefaultWorkspace());
  expect(imported.dashboards[0].charts[0].config?.colorScale).toBe('log');
  expect(restoreWorkspace(imported).dashboards[0].charts[0].config?.colorScale).toBe('log');
});

it('isolates damaged stored cards without resetting other cards, rules or lens profiles', () => {
  const old = workspaceWithLegacyDashboard();
  old.theme = 'dark';
  old.cleanupRules.camera.aliases.push({ id: 'user', from: 'X', to: 'Mine', enabled: true });
  old.lensProfiles = [{ snapshotId: 'a'.repeat(64), name: 'Studio', decisions: [
    { id: 'one', cameraRaw: 'X', lensRaw: 'Y', model: 'Prime', enabled: true },
  ] }];
  const stored = JSON.stringify({ ...old, dashboards: [{ ...old.dashboards[0], charts: [null, ...old.dashboards[0].charts] }] });
  vi.stubGlobal('localStorage', { getItem: () => stored });
  expect(loadWorkspace()).toEqual(old);
});

it('keeps retired metric names available to the editor for an explicit replacement', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart] = current.dashboards[0].charts;
  const retired = { ...chart, config: { ...chart.config, metric: 'keeper_rate' } };
  const imported = parseWorkspaceImport(JSON.stringify({ savedCharts: [retired] }), current);
  expect(imported.dashboards[0].charts[0].config.metric).toBe('keeper_rate');
});

it.each([
  ['e.x=lens_projection', 'xDim'],
  ['e.by=lens_projection', 'breakdownDim'],
  ['e.type=heatmap&e.y=lens_projection', 'yDim'],
] as const)('keeps retired projection cards editable without plotting a replacement for %s', (query, field) => {
  const old = workspaceWithLegacyDashboard();
  const [chart] = old.dashboards[0].charts;
  chart.config = { ...chart.config, chartType: field === 'yDim' ? 'heatmap' : 'stacked_bar_100',
    [field]: 'lens_projection' };
  const json = JSON.stringify(old);
  vi.stubGlobal('localStorage', { getItem: () => json });
  for (const source of [loadWorkspace(), parseWorkspaceImport(json, createDefaultWorkspace())]) {
    expect(source.dashboards[0].charts).toHaveLength(2);
    expect(chartIssue(source.dashboards[0].charts[0].config)).toMatch(/Lens Projection/);
  }
  const url = '#/explorer?' + query;
  const { state } = parseUrlState(url);
  expect(formatHash(state)).toBe(url);
  expect(chartIssue(state.explorer)).toMatch(/Lens Projection/);
  expect(chartIssue(editExplorer(state.explorer, { [field]: 'lens' }))).toBeNull();
  expect(DIMENSIONS).not.toContain('lens_projection');
});

it('restores and imports saved charts with separate primary category limits', () => {
  const current = workspaceWithLegacyDashboard();
  const [first, second] = current.dashboards[0].charts;
  first.config = {
    ...first.config,
    chartType: 'stacked_hbar',
    xDim: 'camera',
    breakdownDim: 'lens',
    showUnknownBreakdown: true,
    xTopN: 15,
    topN: 50,
  };
  second.config = {
    ...second.config,
    chartType: 'stacked_hbar',
    xDim: 'camera',
    breakdownDim: 'lens',
    xTopMode: 'percentile',
    xTopPercentile: 80,
    topN: 25,
  };
  const json = JSON.stringify(current);
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().dashboards[0].charts).toEqual(current.dashboards[0].charts);
  expect(parseWorkspaceImport(json, createDefaultWorkspace()).dashboards[0].charts).toEqual(current.dashboards[0].charts);
});

it('keeps a saved capture date rank and limit when restoring or importing', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart] = current.dashboards[0].charts;
  chart.config = {
    ...chart.config, chartType: 'hbar', xDim: 'capture_date', breakdownDim: 'none', metric: 'count',
    sortOrder: 'metric_desc', topMode: 'count', topN: 7,
  };
  const json = JSON.stringify(current);
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().dashboards[0].charts[0].config).toEqual(chart.config);
  expect(parseWorkspaceImport(json, createDefaultWorkspace()).dashboards[0].charts[0].config).toEqual(chart.config);
});

it.each([
  [{ xTopN: 0, topN: 1 }, { xTopN: 1, topN: 2 }],
  [{ xTopN: -25, topN: 80 }, { xTopN: 1, topN: 50 }],
  [{ xTopN: 1.9, topN: 8.8 }, { xTopN: 1, topN: 8 }],
  [{ xTopN: 51 }, { xTopN: 50 }],
  [{ xTopMode: 'percentile', xTopPercentile: 110 }, { xTopPercentile: 99 }],
  [{ topMode: 'percentile', topPercentile: 22 }, { topPercentile: 50 }],
])('normalizes saved limits %j on import and restore', (overrides, expected) => {
  const current = workspaceWithLegacyDashboard();
  const [chart] = current.dashboards[0].charts;
  const saved = { ...chart, config: {
    ...chart.config, xDim: 'camera', breakdownDim: 'lens', ...overrides,
  } };
  const json = JSON.stringify({ ...current, dashboards: [{ ...current.dashboards[0], charts: [saved] }] });
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().dashboards[0].charts[0].config).toMatchObject(expected);
  expect(parseWorkspaceImport(json, current).dashboards[0].charts[0].config).toMatchObject(expected);
});

it('restores lens specifications independently and rejects malformed imports before applying them', () => {
  const lens = { maker: 'Optics', model: 'Glass Series', focal: [20, 35], maxAp: [3.2, 4] };
  const empty = createDefaultWorkspace();
  const current = parseWorkspaceImport(JSON.stringify({ lensSpecs: [lens] }), empty);
  expect(current.lensSpecs).toEqual([lens]);
  expect(parseWorkspaceImport('{"theme":"dark"}', current).lensSpecs).toEqual([lens]);
  expect(parseWorkspaceImport('{"lensSpecs":[]}', current).lensSpecs).toEqual([]);
  const damaged = JSON.stringify({ ...current, theme: 'dark', lensSpecs: [lens, { ...lens, focal: [80, 35] }] });
  expect(() => parseWorkspaceImport(damaged, current)).toThrow(/focal length/i);
  vi.stubGlobal('localStorage', { getItem: () => damaged });
  expect(loadWorkspace()).toEqual({ ...current, theme: 'dark' });
});

it.each([false, true])('migrates v4 settings and saved charts with empty charts = %s', empty => {
  const workspace = workspaceWithLegacyDashboard();
  const { dashboards: [custom], dashboardNavigation: _navigation, ...settings } = workspace;
  const [first, second] = custom.charts;
  first.row = 3;
  first.width = 'third';
  first.height = 'full';
  first.config.viewSwitch = { active: 1, labels: ['Annual', 'Optics'], alternates: [second.config] };
  delete (first as Partial<SavedChart>).createdAt;
  const legacy = {
    ...settings, version: 4, theme: 'dark',
    savedCharts: empty ? [] : [first, second],
    savedSelections: [{ id: 'year', name: 'Travel year', filterKey: 'y=2023' }],
    lensSpecs: [{ maker: 'Optics', model: 'Glass Series', focal: [20, 35], maxAp: [3.2, 4] }],
    lensProfiles: [{ snapshotId: 'a'.repeat(64), name: 'Studio', decisions: [
      { id: 'one', cameraRaw: 'X', lensRaw: 'Y', model: 'Prime', enabled: true },
    ] }],
  };
  legacy.cleanupRules.camera.aliases.push({ id: 'personal', from: 'Old', to: 'My camera', enabled: true });
  const json = JSON.stringify(legacy);
  vi.stubGlobal('localStorage', { getItem: () => json });
  const upgraded = loadWorkspace();
  const dashboards = empty ? [] : [{
    ...custom, charts: [{ ...first, createdAt: '1970-01-01T00:00:00.000Z' }, second],
  }];
  const order = ['overview', 'gear', 'travel', 'culling', 'develop', ...(empty ? [] : ['custom'])];
  expect(upgraded).toMatchObject({
    version: 5, theme: 'dark', cleanupRules: legacy.cleanupRules, lensProfiles: legacy.lensProfiles, lensSpecs: legacy.lensSpecs,
    savedSelections: legacy.savedSelections,
    dashboards,
    dashboardNavigation: { order, hidden: [], home: 'overview' },
  });
  expect(upgraded).not.toHaveProperty('savedCharts');
  expect(parseWorkspaceImport(json, createDefaultWorkspace())).toEqual(upgraded);
  expect(parseWorkspaceImport(JSON.stringify(upgraded), createDefaultWorkspace())).toEqual(upgraded);
});

it('keeps earlier lens bucket and card view migrations in the new workspace format', () => {
  const { dashboards: [custom] } = workspaceWithLegacyDashboard();
  const [first, second] = custom.charts;
  const legacy = { ...second, title: 'Focal Length Distribution', config: {
    ...second.config, xDim: 'focal_length_bucket',
    viewSwitch: { active: 0, labels: ['Length', 'Camera'], alternate: first.config },
  } };
  const stored = { version: 2, savedCharts: [legacy] };
  const upgraded = restoreWorkspace(stored);
  expect(upgraded.dashboards[0].charts[0]).toMatchObject({
    ...second, config: { ...second.config, viewSwitch: {
      active: 0, labels: ['Length', 'Camera'], alternates: [first.config],
    } },
  });
  expect(restoreWorkspace({ version: 4 })).toEqual(createDefaultWorkspace());
});

it('scopes legacy chart imports to the Custom Board and preserves other settings', () => {
  const current = workspaceWithLegacyDashboard();
  const [custom] = current.dashboards;
  const other: Dashboard = { ...custom, id: 'board-trip', name: 'Custom Board', charts: [] };
  custom.name = 'First board';
  current.dashboards.push(other);
  current.dashboardNavigation = { order: ['board-trip', ...current.dashboardNavigation.order], home: 'board-trip', hidden: ['gear'] };
  const partial = parseWorkspaceImport('{"version":4,"savedCharts":[]}', current);
  expect(partial.dashboards).toEqual([{ ...custom, charts: [] }, other]);
  expect(partial.dashboardNavigation).toEqual(current.dashboardNavigation);
  expect(parseWorkspaceImport('{"theme":"dark"}', current).dashboards).toBe(current.dashboards);
  const deleted = { ...current, dashboards: [other], dashboardNavigation: {
    ...current.dashboardNavigation, order: current.dashboardNavigation.order.filter(id => id !== custom.id),
  } };
  expect(parseWorkspaceImport('{"savedCharts":[]}', deleted).dashboards).toBe(deleted.dashboards);
  const legacy = JSON.stringify({ version: 4, savedCharts: custom.charts });
  expect(parseWorkspaceImport(legacy, deleted).dashboards)
    .toMatchObject([other, { id: 'custom', name: 'Custom Board (2)', charts: custom.charts }]);
  other.charts.push(custom.charts[0]);
  expect(() => parseWorkspaceImport(legacy, deleted)).toThrow(/already belongs/);
});

it('validates v5 dashboard objects and navigation before applying any part of an import', () => {
  const current = workspaceWithLegacyDashboard();
  const [custom] = current.dashboards;
  const card = custom.charts[0];
  const other = { ...custom, id: 'board-other', name: 'Other', icon: 'camera', charts: [] };
  const navigation = { ...current.dashboardNavigation, order: ['board-other', ...current.dashboardNavigation.order],
    hidden: ['gear', 'custom'], home: 'board-other' };
  const config: WorkspaceConfig = { ...current, dashboards: [custom, other], dashboardNavigation: navigation, theme: 'dark' };
  expect(parseWorkspaceImport(JSON.stringify(config), current)).toEqual(config);
  expect(parseWorkspaceImport('{"dashboards":[]}', config).dashboardNavigation)
    .toMatchObject({ order: ['overview', 'gear', 'travel', 'culling', 'develop'], home: 'overview', hidden: ['gear'] });
  for (const patch of [
    { dashboards: null },
    { dashboards: [custom, { ...other, id: 'gear' }] },
    { dashboards: [custom, { ...other, id: 'board-../../settings' }] },
    { dashboards: [custom, { ...other, name: custom.name.toLowerCase() }] },
    { dashboards: [other, other] },
    { dashboards: [custom, { ...other, charts: [card] }] },
    { dashboards: [custom, { ...other, charts: [null] }] },
    { dashboards: [custom, { ...other, charts: [{ ...card, width: 'wrong' }] }] },
    { dashboardNavigation: { ...navigation, order: [...navigation.order, 'gear'] } },
    { dashboardNavigation: { ...navigation, hidden: ['unknown'] } },
    { dashboardNavigation: { ...navigation, home: 'gear' } },
    { savedCharts: [] },
    { version: 4 },
    { version: 6 },
    { version: '5' },
    { version: null },
  ]) {
    expect(() => parseWorkspaceImport(JSON.stringify({ ...config, ...patch }), current)).toThrow();
  }
  expect(current.theme).toBe('system');
});
