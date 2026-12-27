import { expect, it } from 'vitest';
import { dashboardViews, selectChartView } from '../chartViews';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { chartIssue, editExplorer } from '../explorerRules';
import { WORLD_PHOTO_COVERAGE } from '../mapConfig';
import { CROP_SCATTER_VIEWS } from '../scatterConfig';
import { createNavigation, explorerPanelKey, formatHash, formatViewLinkHash, parseUrlState } from '../urlState';
import { parseWorkspaceImport } from '../workspaceStore';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

it.each([
  ['overview', 'v.years=sensor&v.activity=days'],
  ['gear', 'v.lenses=focal&v.focal=pick'],
  ['travel', 'v.countries=all&v.gps=source'],
  ['culling', 'v.tags=flag&v.collections=flag'],
  ['develop', 'v.crop=table'],
])('restores only the selected dashboard views on %s', (tab, query) => {
  const hash = `#/${tab}?${query}`;
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(formatHash(state)).toBe(hash);
  expect(formatHash({ ...state, tab: 'custom' })).toBe('#/custom');
  expect(parseUrlState(hash + '-bad').warning).toBe(true);
});

it('recognizes a previous crop plot link and omits it as the default', () => {
  const { state, warning } = parseUrlState('#/develop?v.crop=plot');
  expect(warning).toBe(false);
  expect(state.viewSelections.crop ?? 0).toBe(0);
  expect(formatHash(state)).toBe('#/develop');
});

it('rejects invalid panels and selects a safe default if a dashboard view disappears', () => {
  expect(() => dashboardViews([...CROP_SCATTER_VIEWS, CROP_SCATTER_VIEWS[0]])).toThrow(/labels/);
  expect(() => dashboardViews([{ label: 'Nested', config: WORLD_PHOTO_COVERAGE }])).toThrow(/nested/);
  expect(dashboardViews(CROP_SCATTER_VIEWS, 3).viewSwitch?.active).toBe(0);
});

it('keeps the map seed out of every link and drops private labels and filters in both modes', () => {
  const nav = createNavigation();
  nav.tab = 'explorer';
  nav.explorerCamera = { minLat: 12.3456, maxLat: 14, minLon: 71, maxLon: 72 };
  nav.filters.locationBounds = { minLat: -5, maxLat: 15, minLon: 170, maxLon: -170 };
  for (const index of [0, 1]) {
    const view = selectChartView(WORLD_PHOTO_COVERAGE, index);
    nav.explorer = { ...view, viewSwitch: { ...view.viewSwitch!, labels: ['Private 1', 'Private 2'] } };
    const link = formatViewLinkHash(nav);
    expect(link).not.toMatch(/bbox|12\.3456|Private/);
    const { state, warning } = parseUrlState(link);
    expect(warning).toBe(false);
    expect(state.explorer.viewSwitch?.active).toBe(index);
    expect(selectChartView(state.explorer, 1).chartType).toBe('gps_clusters');
    const detailed = formatViewLinkHash(nav, true);
    expect(detailed).toContain('bbox=-5,15,170,-170');
    expect(detailed).not.toContain('12.3456');
  }
});

it('round-trips scatter and map views in one workspace without retaining stale controls', () => {
  const mixed = dashboardViews([
    ...CROP_SCATTER_VIEWS, { label: 'Map', config: WORLD_PHOTO_COVERAGE.viewSwitch!.alternates[0] },
  ], 2);
  const current = workspaceWithLegacyDashboard();
  const load = (config: unknown) => parseWorkspaceImport(JSON.stringify({
    savedCharts: [{ ...current.dashboards[0].charts[0], config }],
  }), current).dashboards[0].charts[0].config;
  expect(load(mixed)).toEqual(mixed);
  const scatter = selectChartView(mixed, 1);
  expect(explorerPanelKey(load(scatter))).toBe(explorerPanelKey(mixed));
  for (const invalid of [
    { minGroupSize: 0 }, { minGroupSize: 1.2 }, { minGroupSize: 1_000_001 }, { yMetric: 5 },
    { scatterRank: 'invalid' }, { scatterView: 'invalid' }, { topMode: 'percentile' },
  ]) {
    expect(() => load({ ...scatter, ...invalid })).toThrow(/chart/i);
    expect(() => load(selectChartView({ ...scatter, ...invalid } as typeof scatter, 2))).toThrow(/chart/i);
  }
  const bar = editExplorer(scatter, { chartType: 'bar' });
  expect(bar.metric).toBe('count');
  expect(bar.yMetric).toBeUndefined();
  expect(bar.scatterRank).toBeUndefined();
  expect(bar.minGroupSize).toBeUndefined();
  expect(selectChartView(bar, 0).metric).toBe('crop_rate');
});

it('preserves unstated thresholds in legacy workspaces across views', () => {
  const current = workspaceWithLegacyDashboard();
  const rate = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', metric: 'pick_rate', breakdownDim: 'none' } as const;
  const scatter = { ...rate, chartType: 'scatter', yMetric: 'count' } as const;
  const config = parseWorkspaceImport(JSON.stringify({
    savedCharts: [{ ...current.dashboards[0].charts[0], config: {
      ...rate, viewSwitch: { active: 0, labels: ['Rate', 'Scatter'], alternates: [scatter] },
    } }],
  }), current).dashboards[0].charts[0].config;
  expect(config.minGroupSize).toBe(1);
  expect(selectChartView(config, 1).minGroupSize).toBe(1);
  expect(dashboardViews([{ label: 'Rate', config: rate }, { label: 'Scatter', config: scatter }]).minGroupSize).toBe(50);
});

it('restores chart controls only on their eligible workspace views', () => {
  const current = workspaceWithLegacyDashboard();
  const rating = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'rating', breakdownDim: 'none',
    excludeUnrated: true, showExcludeUnrated: true,
  } as const;
  const configs = dashboardViews([
    { label: 'Ratings', config: rating },
    { label: 'Rate', config: { ...rating, xDim: 'camera', metric: 'pick_rate', minGroupSize: 1, showThreshold: true } },
  ]);
  const load = (config: unknown) => parseWorkspaceImport(JSON.stringify({
    savedCharts: [{ ...current.dashboards[0].charts[0], config }],
  }), current).dashboards[0].charts[0].config;
  expect(load(configs)).toEqual(configs);
  expect(selectChartView(configs, 1).showExcludeUnrated).toBeUndefined();
  expect(() => load({ ...configs, showExcludeUnrated: 'true' })).toThrow(/chart/i);
});

it('starts a usable scatter and rejects invalid metrics, group sizes and percentiles', () => {
  const config = editExplorer({ ...DEFAULT_EXPLORER_CONFIG, metric: 'pct' }, { chartType: 'scatter' });
  expect(config).toMatchObject({ breakdownDim: 'none', metric: 'count', yMetric: 'pick_rate' });
  const limited = editExplorer(config, { topMode: 'count', topN: 5 });
  expect(editExplorer(limited, { xDim: 'camera' })).toMatchObject({ topMode: 'count', topN: 5 });
  expect(chartIssue(config)).toBeNull();
  for (const yMetric of ['count', 'pct', 'cumulative'] as const) expect(chartIssue({ ...config, yMetric })).toBeTruthy();
  for (const query of ['e.min=1.5', 'e.min=-1', 'e.min=1000001', 'e.top=99p', 'e.rank=typo', 'e.ym=typo']) {
    const result = parseUrlState('#/explorer?e.type=scatter&' + query);
    expect(result.warning).toBe(true);
    expect(chartIssue(result.state.explorer)).toBeNull();
  }
});
