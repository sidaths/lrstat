import { describe, expect, it } from 'vitest';
import {
  CHART_TYPES,
  DIMENSIONS,
  METRICS,
  SORT_ORDERS,
} from '../explorerOptions';
import {
  EXPLORER_PRESETS,
  findMatchingPresetIndex,
  getSessionExplorerPresets,
  isPresetActive,
  paginatePresets,
  PRESETS_PER_PAGE,
  shufflePresets,
} from '../explorerPresets';
import { chartIssue, metricIssue } from '../explorerRules';
import type { ChartKind, ExplorerChartConfig } from '../../types/photo';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function semanticKey(config: ExplorerChartConfig): string {
  return [
    config.chartType,
    config.xDim,
    config.chartType === 'heatmap' ? config.yDim : '',
    config.breakdownDim,
    config.metric,
    config.sortOrder,
  ].join('|');
}

describe('explorerPresets', () => {
  it('defines 44 unique, valid presets spanning all required chart families', () => {
    expect(EXPLORER_PRESETS).toHaveLength(44);
    expect(PRESETS_PER_PAGE).toBe(11);
    expect(paginatePresets(EXPLORER_PRESETS, 0).totalPages).toBe(4);

    const labels = new Set<string>();
    const keys = new Set<string>();
    const chartTypes = new Set<ChartKind>();

    for (const preset of EXPLORER_PRESETS) {
      const { config } = preset;
      expect(labels.has(preset.label)).toBe(false);
      labels.add(preset.label);

      const key = semanticKey(config);
      expect(keys.has(key)).toBe(false);
      keys.add(key);

      expect(CHART_TYPES).toContain(config.chartType);
      expect(DIMENSIONS).toContain(config.xDim);
      expect(DIMENSIONS).toContain(config.yDim);
      if (config.breakdownDim !== 'none') {
        expect(DIMENSIONS).toContain(config.breakdownDim);
      }
      expect(METRICS).toContain(config.metric);
      expect(SORT_ORDERS).toContain(config.sortOrder);

      expect(metricIssue(config, config.metric)).toBeNull();
      expect(chartIssue(config)).toBeNull();
      chartTypes.add(config.chartType);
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

  it('matches active presets and distinguishes heatmaps by yDim', () => {
    const barPreset = EXPLORER_PRESETS.find((p) => p.config.chartType === 'bar')!;
    const heatmapPreset = EXPLORER_PRESETS.find((p) => p.config.chartType === 'heatmap')!;

    expect(
      isPresetActive(
        {
          ...barPreset.config,
          yDim: 'root_folder',
          topN: 42,
          hideUnknown: false,
        },
        barPreset
      )
    ).toBe(true);

    expect(isPresetActive(heatmapPreset.config, heatmapPreset)).toBe(true);
    expect(
      isPresetActive(
        { ...heatmapPreset.config, yDim: 'month' },
        heatmapPreset
      )
    ).toBe(false);

    expect(findMatchingPresetIndex(barPreset.config, EXPLORER_PRESETS)).toBe(
      EXPLORER_PRESETS.indexOf(barPreset)
    );
    expect(
      findMatchingPresetIndex(
        { ...heatmapPreset.config, yDim: 'camera' },
        EXPLORER_PRESETS
      )
    ).toBe(-1);
  });
});
