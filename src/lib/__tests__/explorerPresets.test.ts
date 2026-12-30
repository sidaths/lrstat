import { describe, expect, it } from 'vitest';
import {
  CHART_TYPES,
  CROP_METRICS,
  DEFAULT_EXPLORER_CONFIG,
  DEVELOP_METRIC_GROUPS,
  dimensionGroups,
  DIMENSION_GROUPS,
  DIMENSIONS,
  METRICS,
  SORT_ORDERS,
} from '../explorerOptions';
import {
  EXPLORER_PRESETS,
  explorerPresetConfig,
  filterExplorerPresets,
  findMatchingPresetIndex,
  getSessionExplorerPresets,
  paginatePresets,
  PRESETS_PER_PAGE,
  shufflePresets,
} from '../explorerPresets';
import { chartIssue, editExplorer, metricIssue, supportsEditYear, validCalendarBreakdown } from '../explorerRules';
import { editExplorerChartType, explorerChartTypeGroups, explorerSubject, selectExplorerSubject } from '../explorerSubjects';
import { isEditTimeMetric } from '../metrics';
import { selectChartView } from '../chartViews';
import { CROP_SCATTER_CONFIG } from '../scatterConfig';
import { createNavigation, explorerPanelKey, formatHash, parseUrlState } from '../urlState';
import { ACTIVITY_TYPES, type ChartKind, type ExplorerChartConfig } from '../../types/photo';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('explorerPresets', () => {
  it('defines unique, valid presets spanning all required chart families', () => {
    expect(EXPLORER_PRESETS.length).toBeGreaterThan(60);
    expect(PRESETS_PER_PAGE).toBe(10);

    const labels = new Set<string>();
    const keys = new Set<string>();
    const chartTypes = new Set<ChartKind>();

    for (const preset of EXPLORER_PRESETS) {
      const { config } = preset;
      expect(labels.has(preset.label)).toBe(false);
      labels.add(preset.label);

      const key = explorerPanelKey(config);
      expect(keys.has(key)).toBe(false);
      keys.add(key);

      expect(CHART_TYPES).toContain(config.chartType);
      expect(DIMENSIONS).toContain(config.xDim);
      expect(DIMENSIONS).toContain(config.yDim);
      if (config.breakdownDim !== 'none') {
        expect(DIMENSIONS).toContain(config.breakdownDim);
      }
      if (config.chartType === 'scatter') {
        const available = [...METRICS, ...CROP_METRICS.options.map(option => option.value)];
        expect(available).toContain(config.metric);
        expect(available).toContain(config.yMetric);
      } else expect(METRICS).toContain(config.metric);
      expect(SORT_ORDERS).toContain(config.sortOrder);

      expect(metricIssue(config, config.metric)).toBeNull();
      expect(chartIssue(config)).toBeNull();
      chartTypes.add(config.chartType);
      for (const view of config.viewSwitch?.alternates ?? []) chartTypes.add(view.chartType);
    }

    const requiredFamilies: ChartKind[] = [
      'stacked_bar_100',
      'stacked_bar',
      'stacked_hbar_100',
      'bar',
      'hbar',
      'line',
      'area',
      'heatmap',
      'calendar',
      'pie',
      'treemap',
      'world_map',
      'gps_clusters',
      'scatter',
      'table',
    ];
    for (const family of requiredFamilies) {
      expect(chartTypes.has(family)).toBe(true);
    }
  });

  it('shuffles without mutating input and is deterministic with a seeded RNG', () => {
    const input = ['a', 'b', 'c', 'd', 'e', 'f'];
    const snapshot = [...input];

    const first = shufflePresets(input, seededRng(42));
    const second = shufflePresets(input, seededRng(42));

    expect(input).toEqual(snapshot);
    expect(first).toEqual(second);
    expect(first).not.toEqual(input);
    expect([...first].sort()).toEqual([...input].sort());
  });

  it('offers one stable list with every preset and a mix of examples on the first page', () => {
    const presets = getSessionExplorerPresets();
    expect(presets).toBe(getSessionExplorerPresets());
    expect(presets).toHaveLength(EXPLORER_PRESETS.length);
    expect(new Set(presets)).toEqual(new Set(EXPLORER_PRESETS));
    const firstPage = presets.slice(0, PRESETS_PER_PAGE).map(preset => preset.config);
    expect(new Set(firstPage.map(explorerSubject))).toEqual(new Set(ACTIVITY_TYPES));
    const chartTypes = firstPage.flatMap(config =>
      [config, ...(config.viewSwitch?.alternates ?? [])].map(view => view.chartType));
    expect(chartTypes).toEqual(expect.arrayContaining(['calendar', 'world_map', 'scatter', 'table']));
    expect(firstPage.some(view => view.metric === 'picks_per_shooting_day')).toBe(true);
    for (let start = PRESETS_PER_PAGE; start + PRESETS_PER_PAGE <= presets.length; start += PRESETS_PER_PAGE) {
      const page = presets.slice(start, start + PRESETS_PER_PAGE);
      expect(page.some(preset => preset.config.viewSwitch)).toBe(true);
      expect(page.some(preset => !preset.config.viewSwitch)).toBe(true);
    }
  });

  it.each([
    ['per active day', 'Shooting Day Averages'],
    ['flag coverage', 'Flag Coverage'],
    ['most recent use lens', 'Lens History'],
    ['first use camera', 'Camera History'],
    ['photos per shooting day lens', 'Lens History'],
    ['picks among flags', 'Flag Coverage'],
    ['footage', 'Video Duration'],
    ['iso p90', 'ISO Percentiles'],
    ['turnaround', 'Time to First Recorded Export'],
  ])('finds %s across the full gallery', (query, name) => {
    expect(filterExplorerPresets(getSessionExplorerPresets(), query).map(p => p.label)).toContain(name);
  });

  it.each(['clarity', 'Texture', 'local dehaze'])('finds saved and dated presets for %s', query => {
    const matches = filterExplorerPresets(getSessionExplorerPresets(), query).map(p => p.label);
    expect(matches.sort()).toEqual(['Compare Develop Tools', 'Develop Tools by Edit Year', 'Saved Develop Tools']);
  });

  it('opens a chronological tool comparison without requiring specific tools in the catalog', () => {
    const [preset] = filterExplorerPresets(getSessionExplorerPresets(), 'compare texture clarity');
    expect(preset.config).toMatchObject({
      metric: 'develop_actions', chartType: 'line', xDim: 'year', sortOrder: 'dim_asc', breakdownDim: 'develop_tool',
    });
    expect(preset.config.developTool).toBeUndefined();
  });

  it('searches names from the current tool picker without carrying them across catalogs', () => {
    const presets = getSessionExplorerPresets();
    const query = 'compare sky mask';
    expect(filterExplorerPresets(presets, query, ['mask_sky']).map(p => p.label))
      .toEqual(['Compare Develop Tools']);
    expect(filterExplorerPresets(presets, query, ['crop'])).toEqual([]);
    expect(filterExplorerPresets(presets, 'local grain').map(p => p.label))
      .toEqual(['Saved Develop Tools']);
  });

  it('paginates cleanly and clamps negative and overflowing page indices', () => {
    const items = Array.from({ length: 14 }, (_, i) => i);

    expect(paginatePresets(items, -5, 6)).toEqual({
      items: [0, 1, 2, 3, 4, 5],
      page: 0,
      totalPages: 3,
    });
    expect(paginatePresets(items, 1, 6)).toEqual({
      items: [6, 7, 8, 9, 10, 11],
      page: 1,
      totalPages: 3,
    });
    expect(paginatePresets(items, 99, 6)).toEqual({
      items: [12, 13],
      page: 2,
      totalPages: 3,
    });
    expect(paginatePresets([], 2, 6)).toEqual({
      items: [],
      page: 0,
      totalPages: 1,
    });
  });

  it('finds terms in preset and view names without changing the shuffled order', () => {
    const locations = EXPLORER_PRESETS.find(preset => preset.label === 'Photo Locations')!;
    const countries = EXPLORER_PRESETS.find(preset => preset.label === 'Countries by Year')!;
    const camera = EXPLORER_PRESETS[0];
    const presets = Object.freeze([countries, camera, locations]);

    expect(filterExplorerPresets(presets, '   ')).toBe(presets);
    expect(filterExplorerPresets(presets, 'cOuNtR')).toEqual([countries, locations]);
    expect(filterExplorerPresets(presets, '  TABLE    locations ')).toEqual([locations]);
    expect(filterExplorerPresets(presets, 'camera locations')).toEqual([]);
  });

  it('searches subjects and chart styles, including in alternate views', () => {
    const presets = getSessionExplorerPresets();
    expect(filterExplorerPresets(presets, 'captures world map').map(p => p.label))
      .toEqual(expect.arrayContaining(['Photo Locations', 'World Photo Map']));
    expect(filterExplorerPresets(presets, 'exports heatmap').map(p => p.label))
      .toContain('Export Year × Capture Year');
    expect(filterExplorerPresets(presets, 'saved mask heatmap').map(p => p.label))
      .toEqual(['Saved Mask Types']);
    expect(filterExplorerPresets(presets, 'area').map(p => p.label)).toContain('Cumulative Growth');
    expect(filterExplorerPresets(presets, 'pie').map(p => p.label)).toContain('Camera Brands Share');
    expect(filterExplorerPresets(presets, 'line').map(p => p.label)).toContain('Median ISO Trend');
  });

  it('finds metrics and dimensions across views without matching inactive controls', () => {
    const find = (query: string) => filterExplorerPresets(EXPLORER_PRESETS, query).map(p => p.label);
    expect(find('distinct shooting days scatter')).toContain('Lens Use vs Pick Rate');
    expect(find('pick rate scatter')).toContain('Lens Use vs Pick Rate');
    expect(find('pick count treemap')).toContain('Top Keywords');
    expect(find('heatmap export day of week')).toContain('Shoot, Edit and Export');
    expect(find('recorded file size camera')).toContain('Recorded Storage');
    expect(find('metering camera')).toContain('Modes by Camera Type');
    expect(find('camera type focal length line')).toContain('Focal Length over Time');
    expect(find('calendar year')).not.toContain('Activity Calendar');
    expect(find('lens month')).not.toContain('Lens Use vs Pick Rate');
  });

  it('compares the settings used by each chart, including limits, axes and missing values', () => {
    const bar = EXPLORER_PRESETS[0];
    const heatmap = EXPLORER_PRESETS.find(p => p.config.chartType === 'heatmap')!;
    expect(findMatchingPresetIndex({ ...bar.config, yDim: 'root_folder' }, [bar])).toBe(0);
    expect(findMatchingPresetIndex({ ...bar.config, xTopN: 5 }, [bar])).toBe(-1);
    expect(findMatchingPresetIndex({ ...bar.config, topN: 42 }, [bar])).toBe(-1);
    expect(findMatchingPresetIndex({ ...bar.config, hideUnknown: false }, [bar])).toBe(-1);
    expect(findMatchingPresetIndex(heatmap.config, [heatmap])).toBe(0);
    expect(findMatchingPresetIndex({ ...heatmap.config, yDim: 'month' }, [heatmap])).toBe(-1);
  });

  it('matches the whole preset across tab switches, including names and inactive views', () => {
    const multi = EXPLORER_PRESETS.find(p => p.label === 'Photo Locations')!;
    const map = EXPLORER_PRESETS.find(p => p.label === 'World Photo Map')!;
    const presets = [map, multi];
    const config = selectChartView(multi.config, 1);
    const views = config.viewSwitch!;
    expect(findMatchingPresetIndex(map.config, presets)).toBe(0);
    expect(findMatchingPresetIndex(multi.config, presets)).toBe(1);
    expect(findMatchingPresetIndex(config, presets)).toBe(1);
    const labels = ['Edited', ...views.labels.slice(1)];
    const alternates = views.alternates.map(view => ({ ...view, hideUnknown: false }));
    expect(findMatchingPresetIndex({ ...config, viewSwitch: { ...views, labels } }, presets)).toBe(-1);
    expect(findMatchingPresetIndex({ ...config, viewSwitch: { ...views, alternates } }, presets)).toBe(-1);
  });

  it('retains preset titles across thresholds and placement without ignoring Unrated exclusion', () => {
    const crop = EXPLORER_PRESETS.find(preset => preset.label === 'Crop Aggressiveness by Lens')!;
    expect(findMatchingPresetIndex(CROP_SCATTER_CONFIG, [crop])).toBe(-1);
    expect(findMatchingPresetIndex(CROP_SCATTER_CONFIG, [crop], { forTitle: true })).toBe(0);

    const rating = { label: 'Ratings', config: { ...createNavigation().explorer,
      chartType: 'bar', xDim: 'rating', breakdownDim: 'none', metric: 'count',
    } } as const;
    const visible = { ...rating.config, showExcludeUnrated: true } as const;
    expect(findMatchingPresetIndex(visible, [rating], { forTitle: true })).toBe(0);
    expect(findMatchingPresetIndex({ ...visible, excludeUnrated: true }, [rating], { forTitle: true })).toBe(-1);
  });

  it('reopens every preset link with a valid panel and the same selected view', () => {
    for (const [index, preset] of EXPLORER_PRESETS.entries()) {
      const count = preset.config.viewSwitch?.labels.length ?? 1;
      for (let active = 0; active < count; active++) {
        const config = selectChartView(preset.config, active);
        const hash = formatHash({ ...createNavigation(), tab: 'explorer', explorer: config });
        const { state, warning } = parseUrlState(hash);
        expect(warning, preset.label).toBe(false);
        expect(chartIssue(state.explorer), preset.label).toBeNull();
        expect(state.explorer.viewSwitch?.active ?? 0, preset.label).toBe(active);
        expect(findMatchingPresetIndex(state.explorer, EXPLORER_PRESETS), preset.label).toBe(index);
      }
    }
  });

  it('switches all preset views between subjects without invalidating axes or view names', () => {
    for (const preset of EXPLORER_PRESETS) {
      const count = preset.config.viewSwitch?.labels.length ?? 1;
      for (let active = 0; active < count; active++) {
        const config = selectChartView(preset.config, active);
        for (const subject of ACTIVITY_TYPES) {
          const next = selectExplorerSubject(config, subject);
          expect(chartIssue(next), `${preset.label} ${active} → ${subject}`).toBeNull();
          expect(explorerSubject(next)).toBe(subject);
          expect(next.viewSwitch).toEqual(config.viewSwitch);
        }
      }
    }
  });

  it('keeps the active subject when changing between Calendar and a supported chart', () => {
    const config = EXPLORER_PRESETS.find(preset => preset.label === 'Export Calendar')!.config;
    const options = explorerChartTypeGroups(config).flatMap(group => group.options.map(option => option.value));
    expect(options).not.toContain('scatter');
    expect(options).not.toContain('world_map');
    expect(options).not.toContain('gps_clusters');
    for (const chartType of options) {
      const next = editExplorerChartType(config, chartType);
      expect(chartIssue(next), chartType).toBeNull();
      expect(explorerSubject(next)).toBe('exports');
      expect(explorerSubject(editExplorerChartType(next, 'calendar'))).toBe('exports');
    }
  });

  it('keeps duration metrics under Develop with capture dimensions and no dated tool filters', () => {
    const source: ExplorerChartConfig = {
      ...EXPLORER_PRESETS.find(preset => preset.label === 'Develop Tools by Edit Year')!.config,
      chartType: 'stacked_bar_100', xDim: 'capture_year', developTools: ['clarity', 'exposure'],
      activityRange: { from: '2026-03-01', to: '2026-04-01' },
    };
    const metrics = DEVELOP_METRIC_GROUPS.flatMap(group => group.options.map(option => option.value));
    expect(metrics).toEqual([
      'develop_actions', 'total_edit_seconds', 'avg_edit_seconds', 'median_edit_seconds_120',
      'edit_estimate_count', 'median_edit_seconds_60', 'median_edit_seconds_300',
    ]);
    for (const metric of metrics.filter(isEditTimeMetric)) {
      const chart = editExplorer(source, { metric });
      expect(explorerSubject(chart)).toBe('develop');
      expect(chartIssue(chart)).toBeNull();
      expect(chart).toMatchObject({ metric, chartType: 'bar', xDim: 'year', breakdownDim: 'none' });
      const hash = formatHash({ ...createNavigation(), tab: 'explorer', explorer: chart });
      expect(hash).not.toMatch(/e\.(from|to|tools?)=/);
      const { state, warning } = parseUrlState(hash);
      expect(warning).toBe(false);
      expect(explorerPanelKey(state.explorer)).toBe(explorerPanelKey(chart));
      const dimensions = dimensionGroups(DIMENSION_GROUPS, metric, true).flatMap(group => group.options);
      expect(dimensions.find(option => option.value === 'year')?.label).toBe('Capture Year');
      expect(dimensions.some(option => option.value === 'develop_tool')).toBe(false);
      const calendar = editExplorerChartType(chart, 'calendar');
      expect(calendar.calendarMetric).toBe('develop');
      expect(editExplorerChartType(calendar, 'bar').metric).toBe('develop_actions');
    }
    const toolAxis = editExplorer(source, { chartType: 'bar', xDim: 'develop_tool' });
    expect(editExplorer(toolAxis, { metric: 'total_edit_seconds' })).toMatchObject({ xDim: 'year', breakdownDim: 'none' });
  });

  it('builds and restores an edit-year chart with a compatible metric and primary axis', () => {
    const capture = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', metric: 'total_edit_seconds' } as const;
    const options = dimensionGroups(DIMENSION_GROUPS, capture.metric, true, supportsEditYear(capture))
      .flatMap(group => group.options);
    expect(options.find(option => option.value === 'edit_year')?.label).toBe('Edit Year (UTC)');
    const chart = editExplorer(capture, { xDim: 'edit_year' });
    expect(chart).toMatchObject({ xDim: 'edit_year', breakdownDim: 'none' });
    expect(chartIssue(chart)).toBeNull();
    expect(validCalendarBreakdown('develop', 'edit_year')).toBe(false);
    expect(chartIssue({ ...chart, metric: 'develop_actions' })).toMatch('Choose Total Edit Time');
    expect(chartIssue({ ...chart, breakdownDim: 'camera' })).toMatch('one total per year');
    expect(chartIssue({ ...capture, breakdownDim: 'edit_year' })).toMatch('primary dimension');
    expect(editExplorer(chart, { metric: 'avg_edit_seconds' })).toMatchObject({ xDim: 'year', metric: 'avg_edit_seconds' });
    expect(editExplorerChartType(chart, 'line')).toMatchObject({ xDim: 'edit_year', chartType: 'line' });
    expect(explorerChartTypeGroups(chart).flatMap(group => group.options).map(option => option.value))
      .toEqual(expect.arrayContaining(['bar', 'line', 'area', 'table']));
    expect(explorerChartTypeGroups(chart).flatMap(group => group.options).some(({ value }) => value === 'heatmap')).toBe(false);
    const hash = formatHash({ ...createNavigation(), tab: 'explorer', explorer: chart });
    const { state, warning } = parseUrlState(hash);
    expect(warning).toBe(false);
    expect(explorerPanelKey(state.explorer)).toBe(explorerPanelKey(chart));
    const heatmap = parseUrlState('#/explorer?e.type=heatmap&e.y=edit_year&e.m=total_edit_seconds');
    expect(chartIssue(heatmap.state.explorer)).toMatch('primary dimension');
    const calendar = parseUrlState('#/explorer?e.type=calendar&e.activity=develop&e.by.develop=edit_year');
    expect(calendar.warning).toBe(true);
    expect(calendar.state.explorer.calendarBreakdowns?.develop).toBeUndefined();
  });

  it('opens the same flag preset on a matching named view in Captures and Develop', () => {
    const label = 'Develop Intensity by Flag';
    const presets = getSessionExplorerPresets();
    const preset = presets.find(preset => preset.label === label)!;
    expect(preset.config.viewSwitch?.labels).toEqual([
      'Tool Actions', 'Median · 1 min gap', 'Median · 2 min gap', 'Median · 5 min gap',
    ]);
    expect(preset.config.viewSwitch?.active).toBe(0);
    expect(explorerPresetConfig(preset, 'captures')).toBe(preset.config);
    expect(explorerPresetConfig(preset, 'exports')).toBe(preset.config);
    expect(explorerPresetConfig(preset, 'develop')).toEqual(selectChartView(preset.config, 1));
    for (const index of [0, 1, 2, 3]) {
      const view = selectChartView(preset.config, index);
      expect(explorerSubject(view)).toBe(index === 0 ? 'captures' : 'develop');
      expect(presets[findMatchingPresetIndex(view, presets)]?.label).toBe(label);
    }
  });
});
