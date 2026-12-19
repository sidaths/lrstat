import { describe, expect, it } from 'vitest';
import { extractLegendNames } from '../chartOptions';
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
});
