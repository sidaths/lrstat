import type { ExplorerChartConfig } from '../types/photo';
import { DEFAULT_EXPLORER_CONFIG } from './explorerOptions';

export interface ExplorerPreset {
  label: string;
  config: ExplorerChartConfig;
}

export const PRESETS_PER_PAGE = 11;

export const EXPLORER_PRESETS: readonly ExplorerPreset[] = [
  {
    label: 'Camera Models / Year (100%)',
    config: DEFAULT_EXPLORER_CONFIG,
  },
  {
    label: 'Lenses / Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Lens Brands / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens_brand',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Crop Factor / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'crop_factor',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Sensor Format / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'sensor_format',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Lens Mount / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'camera_mount',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Day × Hour Heatmap',
    config: {
      chartType: 'heatmap',
      xDim: 'hour',
      yDim: 'day_of_week',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Pick Rate by Lens',
    config: {
      chartType: 'hbar',
      xDim: 'lens',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      topN: 15,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Countries by Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'country',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'GPS Coverage / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'gps_status',
      metric: 'count',
      topN: 5,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Process Version / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'process_version',
      metric: 'count',
      topN: 8,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Retouch Tools',
    config: {
      chartType: 'hbar',
      xDim: 'retouch_type',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 10,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Camera Brands Share',
    config: {
      chartType: 'pie',
      xDim: 'camera_brand',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 10,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Focal Length (35mm)',
    config: {
      chartType: 'bar',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Aperture Distribution',
    config: {
      chartType: 'bar',
      xDim: 'aperture_bucket',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'ISO × Shutter Heatmap',
    config: {
      chartType: 'heatmap',
      xDim: 'iso_bucket',
      yDim: 'shutter_bucket',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Median ISO Trend',
    config: {
      chartType: 'line',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'median_iso',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Rated 3★+ by Month',
    config: {
      chartType: 'line',
      xDim: 'month',
      yDim: 'year',
      breakdownDim: 'none',
      metric: 'rated_3_plus_rate',
      topN: 12,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Cumulative Growth',
    config: {
      chartType: 'area',
      xDim: 'year_month',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'cumulative',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'World Photo Map',
    config: {
      chartType: 'world_map',
      xDim: 'country',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 50,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Top Cities Treemap',
    config: {
      chartType: 'treemap',
      xDim: 'city',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 25,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Rating × Pick Table',
    config: {
      chartType: 'table',
      xDim: 'rating',
      yDim: 'month',
      breakdownDim: 'pick_label',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Edit Status / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'edit_status',
      metric: 'count',
      topN: 5,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'AI Enhance / Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'enhance_type',
      metric: 'count',
      topN: 8,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Focal Length by Camera',
    config: {
      chartType: 'line',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'month',
      breakdownDim: 'camera',
      metric: 'pct',
      topN: 6,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'ISO by Hour × Year',
    config: {
      chartType: 'heatmap',
      xDim: 'hour',
      yDim: 'year',
      breakdownDim: 'none',
      metric: 'median_iso',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'AI Denoise by ISO',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'iso_bucket',
      yDim: 'month',
      breakdownDim: 'enhance_type',
      metric: 'count',
      topN: 6,
      sortOrder: 'dim_asc',
      hideUnknown: false,
    },
  },
  {
    label: 'Pick Rate by Focal Length',
    config: {
      chartType: 'bar',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Pick Rate by Hour',
    config: {
      chartType: 'line',
      xDim: 'hour',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      topN: 24,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Avg Aperture by Focal Length',
    config: {
      chartType: 'line',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'avg_aperture',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: '35mm DoF Eq. by Sensor',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'sensor_format',
      yDim: 'month',
      breakdownDim: 'aperture_35mm_bucket',
      metric: 'count',
      topN: 8,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Focal × Aperture Heatmap',
    config: {
      chartType: 'heatmap',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'aperture_bucket',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Shooting Days / Year',
    config: {
      chartType: 'bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'distinct_days',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Shooting Days / Month',
    config: {
      chartType: 'bar',
      xDim: 'month',
      yDim: 'year',
      breakdownDim: 'none',
      metric: 'distinct_days',
      topN: 12,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Pick Rate by Country',
    config: {
      chartType: 'world_map',
      xDim: 'country',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      topN: 50,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Top Trips by Pick Rate',
    config: {
      chartType: 'hbar',
      xDim: 'shoot_name',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      topN: 15,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Orientation by Lens',
    config: {
      chartType: 'stacked_hbar_100',
      xDim: 'lens',
      yDim: 'month',
      breakdownDim: 'orientation',
      metric: 'count',
      topN: 6,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Crop Share by Focal Length',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'month',
      breakdownDim: 'crop_status',
      metric: 'count',
      topN: 4,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Total Megapixels by Camera',
    config: {
      chartType: 'hbar',
      xDim: 'camera',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'total_megapixels',
      topN: 12,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Location Source Mix',
    config: {
      chartType: 'pie',
      xDim: 'location_source',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 6,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Prime vs. Zoom / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens_type',
      metric: 'count',
      topN: 6,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Pick Rate by Lens Speed',
    config: {
      chartType: 'bar',
      xDim: 'lens_speed_class',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Focal Coverage by Camera',
    config: {
      chartType: 'stacked_hbar_100',
      xDim: 'camera',
      yDim: 'month',
      breakdownDim: 'lens_focal_coverage',
      metric: 'pct',
      topN: 8,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Lens Traits / Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens_trait',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
];

let cachedSessionPresets: readonly ExplorerPreset[] | null = null;

/**
 * Returns a shuffled copy of `items` using Fisher-Yates without mutating input.
 */
export function shufflePresets<T>(
  items: readonly T[],
  rng: () => number = Math.random
): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.max(0, Math.floor(rng() * (i + 1))));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Returns the presets shuffled once per session so order stays stable across
 * re-renders and tab switches.
 */
export function getSessionExplorerPresets(): readonly ExplorerPreset[] {
  if (!cachedSessionPresets) {
    cachedSessionPresets = shufflePresets(EXPLORER_PRESETS);
  }
  return cachedSessionPresets;
}

/**
 * Slices `items` into a page and clamps `page` to `[0, totalPages - 1]`.
 */
export function paginatePresets<T>(
  items: readonly T[],
  page: number,
  pageSize = PRESETS_PER_PAGE
): { items: T[]; page: number; totalPages: number } {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const totalPages = Math.max(1, Math.ceil(items.length / safePageSize));
  const normalized = Number.isFinite(page) ? Math.floor(page) : 0;
  const clampedPage = Math.min(totalPages - 1, Math.max(0, normalized));
  const start = clampedPage * safePageSize;
  return {
    items: items.slice(start, start + safePageSize),
    page: clampedPage,
    totalPages,
  };
}

/**
 * Checks whether an explorer config matches a preset's defining fields.
 */
export function isPresetActive(
  config: ExplorerChartConfig,
  preset: ExplorerPreset
): boolean {
  return (
    config.chartType === preset.config.chartType &&
    config.xDim === preset.config.xDim &&
    (config.chartType !== 'heatmap' || config.yDim === preset.config.yDim) &&
    config.breakdownDim === preset.config.breakdownDim &&
    config.metric === preset.config.metric &&
    config.sortOrder === preset.config.sortOrder
  );
}

/**
 * Returns the index of the first matching preset, or `-1` if none match.
 */
export function findMatchingPresetIndex(
  config: ExplorerChartConfig,
  presets: readonly ExplorerPreset[]
): number {
  return presets.findIndex((preset) => isPresetActive(config, preset));
}
