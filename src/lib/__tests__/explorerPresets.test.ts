import { describe, expect, it } from 'vitest';
import {
  CHART_TYPES,
  CROP_METRICS,
  DIMENSIONS,
  METRICS,
  SORT_ORDERS,
} from '../explorerOptions';
import {
  EXPLORER_PRESETS,
  filterExplorerPresets,
  findMatchingPresetIndex,
  getSessionExplorerPresets,
  paginatePresets,
  PRESETS_PER_PAGE,
  shufflePresets,
} from '../explorerPresets';
import { chartIssue, metricIssue } from '../explorerRules';
import { selectChartView } from '../chartViews';
import { createNavigation, explorerPanelKey, formatHash, parseUrlState } from '../urlState';
import type { ChartKind } from '../../types/photo';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('explorerPresets', () => {
  it('defines five full pages of unique, valid presets spanning all required chart families', () => {
    expect(EXPLORER_PRESETS).toHaveLength(50);
    expect(PRESETS_PER_PAGE).toBe(10);
    expect(paginatePresets(EXPLORER_PRESETS, 0).totalPages).toBe(5);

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

  it('caches a stable session-shuffled list of all presets', () => {
    const first = getSessionExplorerPresets();
    const second = getSessionExplorerPresets();

    expect(first).toBe(second);
    expect(first).toHaveLength(EXPLORER_PRESETS.length);
    for (let i = 0; i < first.length; i += PRESETS_PER_PAGE) {
      expect(first.slice(i, i + PRESETS_PER_PAGE).some(p => p.config.viewSwitch)).toBe(true);
    }
    expect(new Set(first.map((p) => p.label))).toEqual(
      new Set(EXPLORER_PRESETS.map((p) => p.label))
    );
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
});
