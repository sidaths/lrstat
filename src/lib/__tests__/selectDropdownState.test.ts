import { describe, expect, it } from 'vitest';
import {
  filterSelectGroups,
  getPresetChartTone,
  matchesSelectOption,
  moveHighlightIndex,
  resolveSelectEnterValue,
  type SelectOptionGroup,
} from '../selectDropdownState';
import type { ChartKind } from '../../types/photo';

const SAMPLE_GROUPS: SelectOptionGroup<string>[] = [
  {
    id: 'time',
    label: 'Time & Cadence',
    options: [
      { value: 'year', label: 'Year', keywords: ['annual', 'calendar'] },
      { value: 'hour', label: 'Hour of Day', description: '24h cadence' },
    ],
  },
  {
    id: 'optics',
    label: 'Lens & Optics',
    options: [
      { value: 'lens', label: 'Lens' },
      { value: 'focal_length_35mm_bucket', label: 'Focal Length (35mm)', disabled: true },
      { value: 'aperture_bucket', label: 'Aperture Bucket', keywords: ['f-stop', 'f/'] },
    ],
  },
];

describe('selectDropdownState', () => {
  it('matches options by label, value, description, keywords, and group label', () => {
    const yearOpt = SAMPLE_GROUPS[0].options[0];
    const hourOpt = SAMPLE_GROUPS[0].options[1];
    const apertureOpt = SAMPLE_GROUPS[1].options[2];

    expect(matchesSelectOption(yearOpt, 'Time & Cadence', '')).toBe(true);
    expect(matchesSelectOption(yearOpt, 'Time & Cadence', 'ANNUAL')).toBe(true);
    expect(matchesSelectOption(hourOpt, 'Time & Cadence', 'cadence')).toBe(true);
    expect(matchesSelectOption(apertureOpt, 'Lens & Optics', 'f-stop')).toBe(true);
    expect(matchesSelectOption(apertureOpt, 'Lens & Optics', 'optics')).toBe(true);
    expect(matchesSelectOption(apertureOpt, 'Lens & Optics', 'country')).toBe(false);
  });

  it('prunes empty groups and skips disabled items in flatOptions', () => {
    const all = filterSelectGroups(SAMPLE_GROUPS, '');
    expect(all.groups).toHaveLength(2);
    expect(all.flatOptions.map((o) => o.value)).toEqual([
      'year',
      'hour',
      'lens',
      'aperture_bucket',
    ]);

    const opticsOnly = filterSelectGroups(SAMPLE_GROUPS, 'optics');
    expect(opticsOnly.groups.map((g) => g.id)).toEqual(['optics']);
    expect(opticsOnly.groups[0].options).toHaveLength(3);
    expect(opticsOnly.flatOptions.map((o) => o.value)).toEqual([
      'lens',
      'aperture_bucket',
    ]);

    const empty = filterSelectGroups(SAMPLE_GROUPS, 'nonexistent');
    expect(empty.groups).toEqual([]);
    expect(empty.flatOptions).toEqual([]);
  });

  it('moves highlight index with clean wrap-around', () => {
    expect(moveHighlightIndex(0, 1, 0)).toBe(-1);
    expect(moveHighlightIndex(-1, 1, 4)).toBe(0);
    expect(moveHighlightIndex(-1, -1, 4)).toBe(3);
    expect(moveHighlightIndex(3, 1, 4)).toBe(0);
    expect(moveHighlightIndex(0, -1, 4)).toBe(3);
    expect(moveHighlightIndex(1, 1, 4)).toBe(2);
  });

  it('resolves Enter selection to highlighted option or first visible match', () => {
    const { flatOptions } = filterSelectGroups(SAMPLE_GROUPS, '');
    expect(resolveSelectEnterValue(flatOptions, 2)).toBe('lens');
    expect(resolveSelectEnterValue(flatOptions, -1)).toBe('year');
    expect(resolveSelectEnterValue(flatOptions, 99)).toBe('year');
    expect(resolveSelectEnterValue([], 0)).toBeNull();
  });

  it('maps every chart kind to an expected preset chip color tone', () => {
    const expected: Record<ChartKind, string> = {
      stacked_bar_100: 'stacked100',
      stacked_hbar_100: 'stacked100',
      stacked_bar: 'stacked',
      stacked_hbar: 'stacked',
      bar: 'bar',
      hbar: 'bar',
      heatmap: 'heatmap',
      calendar: 'heatmap',
      line: 'trend',
      area: 'trend',
      pie: 'part',
      treemap: 'part',
      world_map: 'part',
      gps_clusters: 'part',
      scatter: 'trend',
      'develop-tool-table': 'part',
      table: 'part',
    };
    for (const [chartType, tone] of Object.entries(expected)) {
      expect(getPresetChartTone(chartType as ChartKind)).toBe(tone);
    }
  });
});
