import type { ExplorerChartConfig } from '../../types/photo';

export function formatGearMedianFocal(mm: number | null): string {
  if (mm === null || !Number.isFinite(mm) || mm <= 0) return '—';
  const rounded = Math.round(mm * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} mm`;
}

export function formatGearMedianAperture(f: number | null): string {
  if (f === null || !Number.isFinite(f) || f <= 0) return '—';
  const rounded = Math.round(f * 10) / 10;
  return `f/${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
}

export function formatSharePct(part: number, total: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0 || part <= 0) {
    return '0.0%';
  }
  return `${((part / total) * 100).toFixed(1)}%`;
}

export const TOP_CAMERAS_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_hbar',
  xDim: 'camera',
  yDim: 'lens',
  breakdownDim: 'lens',
  metric: 'count',
  xTopN: 15,
  topN: 50,
  sortOrder: 'metric_desc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};

export const TOP_LENSES_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_hbar',
  xDim: 'lens',
  yDim: 'camera',
  breakdownDim: 'camera',
  metric: 'count',
  xTopN: 15,
  topN: 50,
  sortOrder: 'metric_desc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};

export function topLensViews(chartType: 'stacked_hbar' | 'stacked_hbar_100') {
  const byCamera = { ...TOP_LENSES_CONFIG, chartType };
  return [
    { label: 'Camera', config: byCamera },
    { label: 'Focal range', config: { ...byCamera, breakdownDim: 'focal_length_bucket' } },
    { label: 'Year', config: { ...byCamera, breakdownDim: 'year' } },
  ] satisfies { label: string; config: ExplorerChartConfig }[];
}

const FOCAL_LENGTH_CONFIG: ExplorerChartConfig = {
  chartType: 'bar',
  xDim: 'focal_length_35mm_bucket',
  yDim: 'aperture_bucket',
  breakdownDim: 'none',
  metric: 'count',
  topN: 20,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

export const FOCAL_LENGTH_VIEWS = [
  { label: 'Total', config: FOCAL_LENGTH_CONFIG },
  {
    label: 'Lens type',
    config: {
      ...FOCAL_LENGTH_CONFIG, chartType: 'stacked_bar', breakdownDim: 'lens_type', showUnknownBreakdown: true,
    },
  },
  { label: 'Pick %', config: { ...FOCAL_LENGTH_CONFIG, chartType: 'line', metric: 'pick_rate' } },
] satisfies { label: string; config: ExplorerChartConfig }[];

export function compensationViews(count = false) {
  const byYear: ExplorerChartConfig = {
    chartType: count ? 'stacked_bar' : 'stacked_bar_100',
    xDim: 'year', yDim: 'month', breakdownDim: 'exposure_compensation',
    metric: 'count', topN: 5, sortOrder: 'dim_asc', hideUnknown: true,
  };
  const byMode: ExplorerChartConfig = {
    ...byYear, chartType: count ? 'stacked_hbar' : 'stacked_hbar_100', sortOrder: 'metric_desc',
  };
  return [
    { label: 'Year', config: byYear },
    { label: 'Program', config: { ...byMode, xDim: 'exposure_program' } },
    { label: 'Metering', config: { ...byMode, xDim: 'metering_mode' } },
  ] satisfies { label: string; config: ExplorerChartConfig }[];
}

export const TOP_CAMERA_BRANDS_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_hbar',
  xDim: 'camera_brand',
  yDim: 'sensor_format',
  breakdownDim: 'sensor_format',
  metric: 'count',
  topN: 12,
  sortOrder: 'metric_desc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};

export const TOP_LENS_BRANDS_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_hbar',
  xDim: 'lens_brand',
  yDim: 'camera_brand',
  breakdownDim: 'camera_brand',
  metric: 'count',
  topN: 12,
  sortOrder: 'metric_desc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};

export const SENSOR_FORMATS_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_hbar',
  xDim: 'sensor_format',
  yDim: 'camera_brand',
  breakdownDim: 'camera_brand',
  metric: 'count',
  topN: 12,
  sortOrder: 'dim_asc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};

export const CAMERA_MOUNTS_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_hbar',
  xDim: 'camera_mount',
  yDim: 'camera_brand',
  breakdownDim: 'camera_brand',
  metric: 'count',
  topN: 12,
  sortOrder: 'metric_desc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};

export const LENS_TYPES_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_hbar',
  xDim: 'lens_type',
  yDim: 'lens_speed_class',
  breakdownDim: 'lens_speed_class',
  metric: 'count',
  topN: 12,
  sortOrder: 'dim_asc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};

export const LENS_SPEED_CLASSES_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_hbar',
  xDim: 'lens_speed_class',
  yDim: 'lens_type',
  breakdownDim: 'lens_type',
  metric: 'count',
  topN: 12,
  sortOrder: 'dim_asc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};
