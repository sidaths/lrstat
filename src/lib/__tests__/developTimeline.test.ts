import { describe, expect, it } from 'vitest';
import {
  buildActiveTooltipPatch,
  extractLegendNames,
  getThemeColors,
} from '../chartOptions';
import { buildDevelopTimelineOption } from '../developTimeline';
import type { DevelopTimelineRow } from '../duckdbEngine';

const TIMELINE_ROWS: DevelopTimelineRow[] = [
  {
    year: 2023,
    aiMasks: 10,
    generativeRemove: 5,
    hdrEdit: 30,
    hdrMerge: 20,
    pano: 20,
    aiDenoise: 40,
    cropped: 100,
  },
  {
    year: 2024,
    aiMasks: 15,
    generativeRemove: 0,
    hdrEdit: 10,
    hdrMerge: 0,
    pano: 0,
    aiDenoise: 50,
    cropped: 50,
  },
];

describe('buildDevelopTimelineOption', () => {
  it('keeps the same feature colours as their ranking changes', () => {
    const colors = (rows: DevelopTimelineRow[]) => {
      const option = buildDevelopTimelineOption(rows, 'line', 'light');
      const palette = option.color as string[];
      return Object.fromEntries(extractLegendNames(option).map((name, i) => [name, palette[i]]));
    };
    expect(colors(TIMELINE_ROWS)).toEqual(colors([]));
  });

  it.each(['line', 'stacked_bar'] as const)(
    'sorts %s series and legends descending by total count with canonical tie-breaking',
    (mode) => {
      const expected = [
        'Cropped',
        'AI Denoise',
        'HDR Edit Mode',
        'AI Masks',
        'HDR Merge',
        'Panorama',
        'Generative Remove',
      ];
      const opt = buildDevelopTimelineOption(TIMELINE_ROWS, mode, 'dark');
      const series = opt.series as Array<{ name: string; data: number[] }>;
      expect(series.map((s) => s.name)).toEqual(expected);
      expect(extractLegendNames(opt)).toEqual(expected);
      expect(series[0].data).toEqual([100, 50]);
    }
  );

  it.each(['line', 'stacked_bar'] as const)(
    'preserves canonical order for %s when timeline is empty or tied',
    (mode) => {
      const canonical = [
        'AI Masks',
        'Generative Remove',
        'HDR Edit Mode',
        'HDR Merge',
        'Panorama',
        'AI Denoise',
        'Cropped',
      ];
      const emptyOpt = buildDevelopTimelineOption([], mode, 'light');
      expect(extractLegendNames(emptyOpt)).toEqual(canonical);

      const tiedRows: DevelopTimelineRow[] = [
        {
          year: 2024,
          aiMasks: 10,
          generativeRemove: 10,
          hdrEdit: 10,
          hdrMerge: 10,
          pano: 10,
          aiDenoise: 10,
          cropped: 10,
        },
      ];
      const tiedOpt = buildDevelopTimelineOption(tiedRows, mode, 'light');
      expect(extractLegendNames(tiedOpt)).toEqual(canonical);
    }
  );

  it.each([
    ['line', 'dark'],
    ['line', 'light'],
    ['stacked_bar', 'dark'],
    ['stacked_bar', 'light'],
  ] as const)(
    'supports active-series tooltip highlighting for %s in %s theme',
    (mode, theme) => {
      const tc = getThemeColors(theme);
      const opt = buildDevelopTimelineOption(TIMELINE_ROWS, mode, theme);
      const params = [
        { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Cropped', marker: '', value: 50 },
        { axisValueLabel: '2024', axisValue: '2024', seriesName: 'AI Denoise', marker: '', value: 50 },
        { axisValueLabel: '2024', axisValue: '2024', seriesName: 'HDR Merge', marker: '', value: 0 },
      ];

      const activePatch = buildActiveTooltipPatch(opt, 'AI Denoise') as {
        tooltip: { formatter: (p: unknown) => string };
      } | null;
      expect(activePatch).not.toBeNull();
      const activeHtml = activePatch!.tooltip.formatter(params);
      const baseRowStyle =
        'display:flex;align-items:center;justify-content:space-between;gap:16px;line-height:1.5;border-radius:4px;padding:1px 6px;margin:0 -6px';
      expect(activeHtml).toContain(
        `<div style="${baseRowStyle};color:${tc.tooltipActiveText};background:${tc.tooltipActiveBg};box-shadow:inset 0 0 0 1px ${tc.tooltipActiveBorder}">`
      );
      expect(activeHtml).toContain(`<div style="${baseRowStyle};opacity:0.7">`);
      expect(activeHtml).not.toContain('font-weight:700;color:');
      expect(activeHtml).not.toContain('font-weight:700">50<');
      expect(activeHtml).toContain('font-weight:500">50<');

      if (mode === 'stacked_bar') {
        expect(activeHtml).not.toContain('HDR Merge');
        expect(activeHtml).toContain('>Total<');
      } else {
        expect(activeHtml).toContain('HDR Merge');
        expect(activeHtml).not.toContain('>Total<');
      }

      const resetPatch = buildActiveTooltipPatch(opt, null) as {
        tooltip: { formatter: (p: unknown) => string };
      };
      const resetHtml = resetPatch.tooltip.formatter(params);
      expect(resetHtml).not.toContain(tc.tooltipActiveBg);
      expect(resetHtml).not.toContain('opacity:0.7');
    }
  );
});
