import { afterEach, expect, it, vi } from 'vitest';
import type { ExplorerChartConfig, SavedChart } from '../../types/photo';
import { chartIssue, editExplorer } from '../explorerRules';
import { DIMENSIONS } from '../explorerOptions';
import { filterKey, formatHash, parseUrlState, readSelectionFilters } from '../urlState';
import { createDefaultWorkspace, loadWorkspace, parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';

afterEach(() => vi.unstubAllGlobals());

it('round-trips saved selections with private labels, date sets and an antimeridian area', () => {
  const query = 'y=2019,2022-2024&cam.exclude=Camera%2C+Inc.&shoot=Home%2Bpark&bbox=-5,12,178,-176&none=lens';
  const filters = readSelectionFilters(query)!;
  expect(filters).toMatchObject({
    years: [2019, 2022, 2023, 2024], excludedCameras: ['Camera, Inc.'], shootName: 'Home+park',
    locationBounds: { minLat: -5, maxLat: 12, minLon: 178, maxLon: -176 }, lensesMatchNone: true,
  });
  const selection = { id: 'one', name: 'Trip', filterKey: filterKey(filters) };
  const current = { ...createDefaultWorkspace(), savedSelections: [selection] };
  expect(parseWorkspaceImport(JSON.stringify(current), createDefaultWorkspace()).savedSelections).toEqual([selection]);
  expect(parseWorkspaceImport('{"theme":"dark"}', current).savedSelections).toEqual([selection]);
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
  const workspace = createDefaultWorkspace();
  const [saved] = workspace.savedCharts;
  const share = { ...saved.config, chartType: 'stacked_hbar', metric: 'pct', xTopN: 3 } as const;
  saved.config = {
    ...share, viewSwitch: {
      active: 0, labels: ['Across', 'Up', 'Line'],
      alternates: [{ ...share, chartType: 'stacked_bar_100' }, { ...share, chartType: 'line' }],
    },
  };
  const [restored] = parseWorkspaceImport(JSON.stringify(workspace), createDefaultWorkspace()).savedCharts;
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
  const current = createDefaultWorkspace();
  const [chart] = current.savedCharts;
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
  expect(parseWorkspaceImport('{"theme":"dark"}', current).savedCharts).toEqual(current.savedCharts);
  expect(parseWorkspaceImport('{"savedCharts":[]}', current).savedCharts).toEqual([]);
});

it('restores and imports each saved chart with its own reference line setting', () => {
  const current = createDefaultWorkspace();
  const [frequency, measurement] = current.savedCharts;
  frequency.config.chartType = 'line';
  frequency.config.median = 'off';
  measurement.config.chartType = 'area';
  measurement.config.metric = 'avg_iso';
  measurement.config.median = 'y';
  const json = JSON.stringify(current);
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().savedCharts).toEqual(current.savedCharts);
  expect(parseWorkspaceImport(json, createDefaultWorkspace()).savedCharts).toEqual(current.savedCharts);
});

it('keeps explicit Year limits in saved charts as the breakdown changes', () => {
  const current = createDefaultWorkspace();
  const [saved] = current.savedCharts;
  const yearly = { ...saved.config, xTopN: 3 };
  const single = editExplorer(yearly, { chartType: 'bar', breakdownDim: 'none' });
  expect(single).toMatchObject({ xTopN: 3, topN: saved.config.topN });
  const json = JSON.stringify({ ...current, savedCharts: [{ ...saved, config: single }] });
  vi.stubGlobal('localStorage', { getItem: () => json });
  const [restored] = loadWorkspace().savedCharts;
  expect(restored.config).toEqual(single);
  expect(editExplorer(restored.config, { chartType: 'stacked_bar', breakdownDim: 'camera' })).toEqual(yearly);
});

it('starts Year and Camera Model independently when changing the primary dimension', () => {
  const [saved] = createDefaultWorkspace().savedCharts;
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
  const current = createDefaultWorkspace();
  const [chart, legacy] = current.savedCharts;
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
  const json = JSON.stringify({ ...current, savedCharts: [switched, legacy] });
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
  expect(loadWorkspace().savedCharts).toEqual(expected);
  expect(parseWorkspaceImport(json, current).savedCharts).toEqual(expected);
});

it('retains the name of a saved view with no alternatives', () => {
  const current = createDefaultWorkspace();
  const [chart] = current.savedCharts;
  chart.config.viewSwitch = { active: 0, labels: ['Annual Mix'], alternates: [] };
  const json = JSON.stringify(current);
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().savedCharts).toEqual(current.savedCharts);
  expect(parseWorkspaceImport(json, current).savedCharts).toEqual(current.savedCharts);
});

it('migrates the earlier two-view format with the same labels and selection', () => {
  const current = createDefaultWorkspace();
  const [chart, legacy] = current.savedCharts;
  const viewSwitch = { active: 1, labels: ['Focal Length', 'Shots by Year'] };
  const stored = { ...chart, config: { ...chart.config, viewSwitch: { ...viewSwitch, alternate: legacy.config } } };
  const json = JSON.stringify({ ...current, savedCharts: [stored] });
  const expected = [{ ...chart, config: { ...chart.config, viewSwitch: { ...viewSwitch, alternates: [legacy.config] } } }];
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().savedCharts).toEqual(expected);
  expect(parseWorkspaceImport(json, current).savedCharts).toEqual(expected);
});

it('rejects malformed view switches on import and recovers other cards on restore', () => {
  const current = createDefaultWorkspace();
  const [chart, legacy] = current.savedCharts;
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
    const json = JSON.stringify({ ...current, savedCharts: [invalid, legacy] });
    expect(() => parseWorkspaceImport(json, current)).toThrow(/invalid .*chart at position 1/i);
    vi.stubGlobal('localStorage', { getItem: () => json });
    expect(loadWorkspace()).toEqual({ ...current, savedCharts: [legacy] });
  }
});

it('restores the default color scale for a damaged view while rejecting new invalid imports', () => {
  const current = createDefaultWorkspace();
  const [chart, other] = current.savedCharts;
  chart.config.viewSwitch = { active: 0, labels: ['Shots', 'Focal Length'], alternates: [{ ...other.config }] };
  for (const alternate of [false, true]) {
    const damaged = structuredClone(current);
    const { config } = damaged.savedCharts[0];
    Object.assign(alternate ? config.viewSwitch!.alternates[0] : config, { colorScale: false });
    const json = JSON.stringify(damaged);
    expect(() => parseWorkspaceImport(json, current)).toThrow(/invalid .*chart at position 1/i);
    vi.stubGlobal('localStorage', { getItem: () => json });
    expect(loadWorkspace()).toEqual(current);
  }
});

it('isolates damaged stored cards without resetting other cards, rules or lens profiles', () => {
  const old = createDefaultWorkspace();
  old.theme = 'dark';
  old.cleanupRules.camera.aliases.push({ id: 'user', from: 'X', to: 'Mine', enabled: true });
  old.lensProfiles = [{ snapshotId: 'a'.repeat(64), name: 'Studio', decisions: [
    { id: 'one', cameraRaw: 'X', lensRaw: 'Y', model: 'Prime', enabled: true },
  ] }];
  const stored = JSON.stringify({ ...old, savedCharts: [null, ...old.savedCharts] });
  vi.stubGlobal('localStorage', { getItem: () => stored });
  expect(loadWorkspace()).toEqual(old);
});

it('keeps retired metric names available to the editor for an explicit replacement', () => {
  const current = createDefaultWorkspace();
  const [chart] = current.savedCharts;
  const retired = { ...chart, config: { ...chart.config, metric: 'keeper_rate' } };
  const imported = parseWorkspaceImport(JSON.stringify({ savedCharts: [retired] }), current);
  expect(imported.savedCharts[0].config.metric).toBe('keeper_rate');
});

it.each([
  ['e.x=lens_projection', 'xDim'],
  ['e.by=lens_projection', 'breakdownDim'],
  ['e.type=heatmap&e.y=lens_projection', 'yDim'],
] as const)('keeps retired projection cards editable without plotting a replacement for %s', (query, field) => {
  const old = createDefaultWorkspace();
  const [chart] = old.savedCharts;
  chart.config = { ...chart.config, chartType: field === 'yDim' ? 'heatmap' : 'stacked_bar_100',
    [field]: 'lens_projection' };
  const json = JSON.stringify(old);
  vi.stubGlobal('localStorage', { getItem: () => json });
  for (const source of [loadWorkspace(), parseWorkspaceImport(json, createDefaultWorkspace())]) {
    expect(source.savedCharts).toHaveLength(2);
    expect(chartIssue(source.savedCharts[0].config)).toMatch(/Lens Projection/);
  }
  const url = '#/explorer?' + query;
  const { state } = parseUrlState(url);
  expect(formatHash(state)).toBe(url);
  expect(chartIssue(state.explorer)).toMatch(/Lens Projection/);
  expect(chartIssue(editExplorer(state.explorer, { [field]: 'lens' }))).toBeNull();
  expect(DIMENSIONS).not.toContain('lens_projection');
});

it('restores and imports saved charts with separate primary category limits', () => {
  const current = createDefaultWorkspace();
  const [first, second] = current.savedCharts;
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
  expect(loadWorkspace().savedCharts).toEqual(current.savedCharts);
  expect(parseWorkspaceImport(json, createDefaultWorkspace()).savedCharts).toEqual(current.savedCharts);
});

it.each([
  [{ xTopN: 0, topN: 1 }, { xTopN: 1, topN: 2 }],
  [{ xTopN: -25, topN: 80 }, { xTopN: 1, topN: 50 }],
  [{ xTopN: 1.9, topN: 8.8 }, { xTopN: 1, topN: 8 }],
  [{ xTopN: 51 }, { xTopN: 50 }],
  [{ xTopMode: 'percentile', xTopPercentile: 110 }, { xTopPercentile: 99 }],
  [{ topMode: 'percentile', topPercentile: 22 }, { topPercentile: 50 }],
])('normalizes saved limits %j on import and restore', (overrides, expected) => {
  const current = createDefaultWorkspace();
  const [chart] = current.savedCharts;
  const saved = { ...chart, config: {
    ...chart.config, xDim: 'camera', breakdownDim: 'lens', ...overrides,
  } };
  const json = JSON.stringify({ ...current, savedCharts: [saved] });
  vi.stubGlobal('localStorage', { getItem: () => json });
  expect(loadWorkspace().savedCharts[0].config).toMatchObject(expected);
  expect(parseWorkspaceImport(json, current).savedCharts[0].config).toMatchObject(expected);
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
