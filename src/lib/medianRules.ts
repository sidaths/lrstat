import type { DimensionKey, ExplorerChartConfig } from '../types/photo';
import { isActivityMetric, isPhotoFrequencyMetric, METRIC_DEFINITIONS } from './metrics';

type MedianConfig = Pick<ExplorerChartConfig, 'chartType' | 'metric'> &
  Partial<Pick<ExplorerChartConfig, 'xDim' | 'sortOrder' | 'median'>>;

export const ORDERED_AREA_MEDIAN_DIMS: ReadonlySet<DimensionKey> = new Set<DimensionKey>([
  'year',
  'year_month',
  'month',
  'day_of_week',
  'hour',
  'sensor_format',
  'crop_factor',
  'focal_length_35mm_bucket',
  'focal_length_bucket',
  'aperture_bucket',
  'aperture_35mm_bucket',
  'shutter_bucket',
  'iso_bucket',
  'rating',
  'process_version',
]);

// A horizontal measurement reference survives sorting and nominal X labels.
// A vertical median requires a distribution along an ordered axis.
export function medianOption(config: MedianConfig): 'x' | 'y' | undefined {
  const { chartType, xDim, metric, sortOrder } = config;
  if (metric === 'iso_percentile_range' || (chartType !== 'line' && chartType !== 'area')) return;
  if (!Object.hasOwn(METRIC_DEFINITIONS, metric)) return;
  if (METRIC_DEFINITIONS[metric].kind === 'measurement') return 'y';
  if (sortOrder && !sortOrder.startsWith('dim_')) return;
  if (isActivityMetric(metric)) {
    if (xDim === 'year' || xDim === 'year_month') return 'x';
    return;
  }
  if (!isPhotoFrequencyMetric(metric)) return;
  if (xDim === undefined || ORDERED_AREA_MEDIAN_DIMS.has(xDim)) return 'x';
}

// Validate explicit choices at the same boundary for edits, links and cards.
export function isMedianChoice(
  config: MedianConfig,
  value: unknown
): value is NonNullable<ExplorerChartConfig['median']> {
  const axis = medianOption(config);
  return axis !== undefined && (value === 'off' || value === axis);
}

// Ordered distributions include a median by default. Measurements are opt-in.
export function medianAxis(config: MedianConfig): 'x' | 'y' | undefined {
  const axis = medianOption(config);
  if (axis === 'x' && config.median === undefined) return 'x';
  return config.median === axis ? axis : undefined;
}
