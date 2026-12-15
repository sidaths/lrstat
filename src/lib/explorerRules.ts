import type { ChartKind, DimensionKey, ExplorerChartConfig, MetricKey } from '../types/photo';
import { isMedianChoice } from './medianRules';
import { METRIC_DEFINITIONS, metricSortOrder } from './metrics';

export function supportsBreakdown(chart: ChartKind): boolean {
  return !['pie', 'treemap', 'world_map', 'heatmap'].includes(chart);
}

const cumulativeAxes = new Set<DimensionKey>([
  'year', 'year_month', 'month', 'day_of_week', 'hour', 'rating', 'crop_factor',
  'sensor_format', 'focal_length_bucket', 'focal_length_35mm_bucket', 'iso_bucket',
  'shutter_bucket', 'aperture_bucket', 'aperture_35mm_bucket',
]);

/** A stack or slice is meaningful only when its pieces can be added. */
export function metricIssue(
  { chartType, xDim }: Pick<ExplorerChartConfig, 'chartType'> & { xDim?: DimensionKey },
  metric: MetricKey | 'keeper_rate'
): string | null {
  // Local storage and imported workspace JSON can both contain this retired metric.
  if (metric === 'keeper_rate') {
    return 'Keeper Rate combined flags and stars. Choose Pick Rate or Rated 3★ or Higher in Explorer.';
  }
  if (!Object.hasOwn(METRIC_DEFINITIONS, metric)) return 'Choose a supported metric in Explorer.';
  const { kind } = METRIC_DEFINITIONS[metric];
  const additive = kind === 'count' || kind === 'sum';
  if (chartType === 'pie' || chartType === 'treemap') {
    return additive ? null : 'Slices require an additive metric. Choose Photo Count or Total Megapixels.';
  }
  if (chartType.startsWith('stacked_') && !additive && kind !== 'share') {
    return 'Stacks require additive values or shares. Use a grouped bar for rates and averages.';
  }
  if (kind === 'running') {
    if (chartType === 'heatmap' || chartType === 'world_map') {
      return 'A running count needs one ordered axis. Choose a line or bar chart.';
    }
    if (xDim && !cumulativeAxes.has(xDim)) {
      return 'Cumulative Count requires an ordered dimension such as Year or Year-Month.';
    }
  }
  return null;
}

/** Validate persisted configurations as well as choices in the editor. */
export function chartIssue(config: ExplorerChartConfig): string | null {
  const { chartType, breakdownDim, xDim } = config;
  const problem = metricIssue(config, config.metric);
  if (problem) return problem;
  if (chartType === 'world_map' && xDim !== 'country') return 'World maps require Country as the dimension.';
  if (chartType === 'heatmap' && xDim === config.yDim) return 'Choose different dimensions for the two heatmap axes.';
  if (chartType !== 'heatmap' && !supportsBreakdown(chartType) && breakdownDim !== 'none') {
    return 'This chart needs one value per category. Open in Explorer to remove the breakdown.';
  }
  if (chartType.endsWith('_100') && (breakdownDim === 'none' || breakdownDim === xDim)) {
    return 'Choose a breakdown to compare shares within each category.';
  }
  return null;
}

/** Resolve dependent controls when editing. Never silently change a metric. */
export function configureExplorer(config: ExplorerChartConfig): ExplorerChartConfig {
  const next = { ...config };
  if (next.chartType === 'world_map') next.xDim = 'country';
  if (!supportsBreakdown(next.chartType) || next.breakdownDim === next.xDim) next.breakdownDim = 'none';
  next.sortOrder = metricSortOrder(next.metric, next.sortOrder);
  if (next.median !== undefined && !isMedianChoice(next, next.median)) delete next.median;
  return next;
}
