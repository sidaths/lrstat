import type { ExplorerViewConfig, MetricKey } from '../types/photo';
import { CROP_METRICS } from './explorerOptions';
import { isActivityMetric, METRIC_DEFINITIONS } from './metrics';

export const TABLE_COLUMN_LIMIT = 5;
type Grouping = Pick<ExplorerViewConfig, 'chartType' | 'xDim' | 'breakdownDim'>;

export function hasTableBreakdown({ xDim, breakdownDim }: Pick<Grouping, 'xDim' | 'breakdownDim'>) {
  return breakdownDim !== 'none' && breakdownDim !== xDim;
}

export function tableMetricCapacity(config: Pick<Grouping, 'xDim' | 'breakdownDim'>) {
  return TABLE_COLUMN_LIMIT - Number(hasTableBreakdown(config));
}

export function supportsExposureAverageRounding(
  config: Pick<ExplorerViewConfig, 'chartType' | 'metric' | 'tableColumns'>,
): boolean {
  if (config.chartType !== 'table') return false;
  const metrics = Array.isArray(config.tableColumns) ? config.tableColumns : [config.metric];
  return metrics.includes('avg_iso') || metrics.includes('avg_aperture');
}

export function tableColumnMetricIssue(config: Grouping, metric: MetricKey): string | null {
  if (config.chartType !== 'table') return 'Choose Data Table to customize columns.';
  if (config.xDim === 'edit_year') return 'Edit Year uses one total per year.';
  if (!Object.hasOwn(METRIC_DEFINITIONS, metric)) return 'Choose a supported metric.';
  if (isActivityMetric(metric) || config.xDim === 'develop_tool' || config.breakdownDim === 'develop_tool') {
    return 'Recorded events use a separate single-metric table.';
  }
  if (metric === 'pct' || metric === 'cumulative') {
    return 'This metric uses the default single-metric table.';
  }
  if (metric === 'iso_percentile_range') return 'Add Median ISO, ISO P10 and ISO P90 as separate columns.';
  if (CROP_METRICS.options.some(option => option.value === metric)) return 'Choose Scatter Plot to use crop metrics.';
  return null;
}

export function validTableColumns(
  config: Grouping & Pick<ExplorerViewConfig, 'metric'>, columns: unknown,
): columns is MetricKey[] {
  return Array.isArray(columns) && columns.length > 0 && columns.length <= tableMetricCapacity(config)
    && new Set(columns).size === columns.length && columns.includes(config.metric)
    && [...columns].every(key => typeof key === 'string' && !tableColumnMetricIssue(config, key as MetricKey));
}
