import type { ActivityType, ExplorerChartConfig, MediaFilter, MetricKey } from '../types/photo';
import type { ExplorerRow, PopulationCounts } from './duckdbEngine';
import { DIMENSION_LABELS } from './explorerOptions';
import { developToolLabel } from './developToolLabels';
import { selectedDevelopTools } from './developToolSelection';
import { isCullingRateStack, stackScales } from './explorerRules';
import { formatStorageMb } from './fileSize';
import {
  COUNT_LABELS, countPercentage, eventType, formatMetricCell, isActivityMetric, isCountMetric, isEditTimeMetric,
  METRIC_DEFINITIONS, STANDARD_EDIT_GAP_SECONDS,
} from './metrics';
import { formatEditDuration } from './snapshotMeta';

type Context = Pick<ExplorerChartConfig, 'chartType' | 'metric'> &
  Partial<Pick<ExplorerChartConfig, 'xDim' | 'breakdownDim' | 'yDim'>>;
type Counts = Partial<PopulationCounts> & Pick<ExplorerRow, 'negative_delay_count'>;

// These dimensions expand a list per photo. Two list dimensions form
// every pair within that photo, independently of axis order.
const maskAssignments = 'mask type assignments';
const savedToolAssignments = 'saved tool assignments';
const memberships = [
  ['keyword', 'keyword', 'keyword assignments'],
  ['collection', 'collection', 'collection memberships'],
  ['lens_focal_coverage', 'focal band', 'focal band memberships'],
  ['lens_trait', 'lens trait', 'lens trait assignments'],
  ['saved_mask_type', 'mask type', maskAssignments],
  ['saved_develop_tool', 'saved tool', savedToolAssignments],
] as const;

export function membershipUnit(config: Omit<Context, 'metric'>) {
  const second = config.chartType === 'heatmap' ? config.yDim : config.breakdownDim;
  const [one, two] = memberships.filter(([dim]) => dim === config.xDim || dim === second);
  return two ? `${one[1]}–${two[1]} pairs` : one?.[2];
}

export const MEDIA_NOUNS: Record<MediaFilter, string> = {
  photos: 'Photos',
  videos: 'Videos',
  all: 'Items',
};

export function activityUnit(type: ActivityType, media: MediaFilter, count?: number) {
  const plural = type === 'develop' ? 'Develop actions' : type === 'exports' ? 'exports' : MEDIA_NOUNS[media].toLowerCase();
  return count === 1 ? plural.slice(0, -1) : plural;
}

export function countUnit(config: Context, media: MediaFilter) {
  if (config.xDim === 'edit_year') return 'photos';
  if (isActivityMetric(config.metric)) return activityUnit(eventType(config.metric), media);
  if (config.metric === 'median_file_size_mb') return 'source files';
  if (config.metric === 'total_video_minutes') return membershipUnit(config) ?? 'videos';
  if (config.metric === 'median_first_export_days') return activityUnit('captures', media);
  return membershipUnit(config) ?? activityUnit('captures', media);
}

// The selector names the underlying measure. Chart titles, tables and
// exports describe the values on the selected scale.
export function displayMetricConfig(config: ExplorerChartConfig): ExplorerChartConfig {
  return config.metric === 'count' && config.chartType === stackScales(config)?.share
    ? { ...config, metric: 'pct' } : config;
}

// Match the two-decimal SQL share. Sum the whole stack, including the
// remainder and hidden series, before slicing the underlying table into pages.
export function stackShareRows(counts: readonly ExplorerRow[], metric: MetricKey = 'count'): ExplorerRow[] {
  // For flags the group size can exceed the number of picks or rejects.
  // Keep both numbers for the table and CSV when converting to shares.
  const filtered = METRIC_DEFINITIONS[metric].kind === 'filtered_count';
  const amount = (row: ExplorerRow) => filtered ? row.metric_val ?? 0 : row.row_count;
  const totals = new Map<string, number>();
  for (const row of counts) {
    totals.set(row.x_val, (totals.get(row.x_val) ?? 0) + amount(row));
  }
  return counts.map(row => {
    const total = totals.get(row.x_val)!;
    const count = amount(row);
    return {
      ...row,
      metric_val: countPercentage(count, total),
      ...(filtered && { eligible_count: count }),
      denominator_count: total,
    };
  });
}

function withinX(config: Context) {
  return config.chartType !== 'heatmap' && config.breakdownDim &&
    config.breakdownDim !== 'none' && config.breakdownDim !== config.xDim;
}

export function denominatorScope(config: ExplorerChartConfig) {
  const kind = METRIC_DEFINITIONS[config.metric].kind;
  if (isCullingRateStack(config)) return `within_${config.xDim}`;
  if (kind === 'rate' || kind === 'per_day') return 'group';
  if (isCountMetric(config.metric) && config.chartType === stackScales(config)?.share) return `within_${config.xDim}`;
  if (kind !== 'share') return '';
  if (withinX(config)) return `within_${config.xDim}`;
  return config.chartType === 'heatmap' ? 'all_cells' : 'selection';
}

function capitalize(value: string) {
  return value[0].toUpperCase() + value.slice(1);
}

export function countLabel(config: Context, media: MediaFilter) {
  const kind = METRIC_DEFINITIONS[config.metric]?.kind;
  if (kind === 'filtered_count' && config.chartType.endsWith('_100')) return METRIC_DEFINITIONS[config.metric].label;
  if (isActivityMetric(config.metric)) return METRIC_DEFINITIONS[config.metric].label;
  if (config.metric === 'flag_coverage') return 'Flagged';
  if (config.metric === 'pick_share_of_flags') return 'Picked of flagged';
  if (config.metric === 'picks_per_shooting_day') return 'Dated Picks';
  if (config.metric === 'photos_per_shooting_day') return `Dated ${capitalize(countUnit(config, media))}`;
  if (config.metric === 'recorded_export_rate') return 'With recorded export';
  if (config.metric === 'median_file_size_mb') return 'Source files measured';
  if (kind === 'date') return `Dated ${countUnit(config, media)}`;
  if (config.metric === 'total_video_minutes') return 'With recorded duration';
  if (config.metric === 'median_first_export_days') return 'With valid delay';
  if (isEditTimeMetric(config.metric)) return `${capitalize(countUnit(config, media))} with an estimate`;
  if (kind === 'measurement' || kind === 'sum' || config.metric === 'total_file_size_mb') {
    return `${capitalize(countUnit(config, media))} measured`;
  }
  const unit = membershipUnit(config);
  // Each named type counts an item once. Retain membership units for
  // shares, stacked breakdowns, tooltips and CSV where totals can overlap.
  if (unit === maskAssignments && (config.chartType === 'heatmap' ||
      !config.breakdownDim || config.breakdownDim === 'none')) return COUNT_LABELS[media];
  if (unit === savedToolAssignments && (config.chartType === 'heatmap' ||
      !config.breakdownDim || config.breakdownDim === 'none')) return COUNT_LABELS.photos;
  return unit ? capitalize(unit) : COUNT_LABELS[media];
}

export function metricLabel(config: ExplorerChartConfig, media: MediaFilter, compact = false) {
  const metric = METRIC_DEFINITIONS[config.metric];
  if (!metric) return 'Choose a metric';
  if (config.metric === 'iso_percentile_range' && config.chartType === 'table') return 'Median ISO (P10–P90)';
  if (isActivityMetric(config.metric)) {
    const tools = config.metric === 'develop_actions' ? selectedDevelopTools(config) : [];
    const toolAxis = [config.xDim, config.chartType === 'heatmap' ? config.yDim : config.breakdownDim]
      .includes('develop_tool');
    const label = tools.length === 1 ? `${developToolLabel(tools[0])} Actions`
      : tools.length > 1 && !toolAxis ? `${tools.length} Selected Tools · ${metric.label}` : metric.label;
    return config.chartType === stackScales(config)?.share ? `${label} (%)` : label;
  }
  if (metric.kind === 'count') return countLabel(config, media);
  if (config.metric === 'photos_per_shooting_day') return `${MEDIA_NOUNS[media]} per Shooting Day`;
  if (metric.kind === 'filtered_count' && config.chartType === stackScales(config)?.share) {
    return `Share of ${metric.plural} (%)`;
  }
  if (metric.kind === 'share') {
    if (!withinX(config)) return `% of ${countUnit(config, media)}`;
    const label = DIMENSION_LABELS.get(config.xDim) ?? config.xDim;
    // Lowercase the words in the heading but keep acronyms such as ISO.
    return `% within ${label.replace(/[A-Z][a-z]+/g, word => word.toLowerCase())}`;
  }
  const unit = membershipUnit(config);
  if (metric.kind === 'running' && unit) return `Cumulative ${unit}`;
  return compact && metric.compactLabel ? metric.compactLabel : metric.label;
}

export function formatEditTimeValue(seconds: number | null): string {
  return formatEditDuration(seconds, 'full');
}

export function formatTableMetricValue(metric: MetricKey, value: number | null): string {
  if (isEditTimeMetric(metric)) return formatEditTimeValue(value);
  const unit = METRIC_DEFINITIONS[metric]?.unit;
  if (unit === 'MB') return formatStorageMb(value);
  if (value !== null && (unit === 'f/' || unit === 'mm')) {
    const number = value.toLocaleString(undefined, { minimumFractionDigits: 1 });
    return unit === 'f/' ? `f/${number}` : `${number} mm`;
  }
  return formatMetricCell(value, 'table', metric);
}

export const FOCAL_SOURCE_FILTER_HINT = 'Compare the total across EXIF, Database and Override.';

export function formatFocal35Sources({ focal35Native, focal35Database, focal35Override }: {
  focal35Native?: number;
  focal35Database?: number;
  focal35Override?: number;
}, target: 'table' | 'csv') {
  if (focal35Native === undefined || focal35Database === undefined || focal35Override === undefined) {
    return formatMetricCell(null, target);
  }
  return [focal35Native, focal35Database, focal35Override].map(value => formatMetricCell(value, target)).join(' / ');
}

export const EDIT_TIME_UNAVAILABLE = 'No matching photos have enough recorded Develop history for this estimate.';

export function captureMeasurementUnavailable(metric: MetricKey): string | undefined {
  if (metric === 'total_video_minutes') return 'No matching videos have a recorded duration';
  if (metric === 'pick_share_of_flags') return 'No matching entries are flagged Picked or Rejected';
  if (METRIC_DEFINITIONS[metric]?.kind === 'per_day') return 'No matching entries have a valid capture date';
}

export function editTimeNote(config: Pick<ExplorerChartConfig, 'chartType' | 'metric' | 'xDim' | 'yMetric'>) {
  const metrics = [config.metric, config.chartType === 'scatter' ? config.yMetric ?? 'count' : 'count'].filter(isEditTimeMetric);
  if (!metrics.length) return;
  const standard = !metrics.includes('median_edit_seconds_60') && !metrics.includes('median_edit_seconds_300');
  const estimate = standard ? `Estimated from gaps up to ${STANDARD_EDIT_GAP_SECONDS / 60} min`
    : 'Estimated from Develop history';
  return config.xDim === 'edit_year' ? `${estimate} · Date filters apply to capture dates` : `${estimate} · Capture dates`;
}

export function populationValue(row: Counts) {
  if (row.row_count === undefined) return '';
  const matches = row.row_count.toLocaleString();
  if (row.denominator_count !== undefined) {
    return `${(row.eligible_count ?? row.row_count).toLocaleString()} of ${row.denominator_count.toLocaleString()}`;
  }
  if (row.eligible_count !== undefined) return `${row.eligible_count.toLocaleString()} of ${matches}`;
  return matches;
}

// Show gaps even when no value can be plotted. Keep ordinary counts and
// complete photographic measurements terse, but always identify memberships.
export function populationDetail(config: Context, row: Counts, media: MediaFilter = 'photos') {
  if (row.row_count === undefined) return '';
  if (config.metric === 'median_first_export_days') {
    const excluded = row.negative_delay_count ?? 0;
    const qualifier = excluded > 0 ? ` · ${excluded.toLocaleString()} excluded (export before capture)` : '';
    return `${populationValue(row)} ${activityUnit('captures', media, row.row_count)} with a valid delay${qualifier}`;
  }
  if (config.xDim === 'edit_year') {
    const photos = activityUnit('captures', 'photos', row.row_count);
    return `${row.row_count.toLocaleString()} ${photos} with an estimate`;
  }
  const measured = row.eligible_count !== undefined;
  // A perfect rate for a single shot is otherwise indistinguishable from
  // a perfect rate over an entire trip. Each group's row count is its base.
  const kind = METRIC_DEFINITIONS[config.metric]?.kind;
  if (kind === 'per_day' && row.eligible_count !== undefined && row.denominator_count !== undefined) {
    const days = row.denominator_count;
    if (!days) return 'No valid capture dates in this group';
    const count = row.eligible_count;
    const unit = config.metric === 'picks_per_shooting_day' ? 'picks' : countUnit(config, media);
    return `${count.toLocaleString()} ${count === 1 ? unit.slice(0, -1) : unit} across ${days.toLocaleString()} shooting ${days === 1 ? 'day' : 'days'}`;
  }
  const groupedRate = kind === 'rate' &&
    config.chartType !== 'world_map' && config.chartType !== 'heatmap';
  const editTime = isEditTimeMetric(config.metric);
  const showMeasuredCount = config.metric === 'median_file_size_mb' || config.metric === 'total_video_minutes' || editTime;
  if (!groupedRate && !showMeasuredCount && kind !== 'filtered_count' &&
      !membershipUnit(config) && row.denominator_count === undefined &&
      (!measured || row.eligible_count === row.row_count)) return '';
  const unit = countUnit(config, media);
  const noun = (row.denominator_count ?? row.row_count) === 1 ? unit.slice(0, -1) : unit;
  if (config.metric === 'flag_coverage') return `${populationValue(row)} ${noun} flagged`;
  if (config.metric === 'pick_share_of_flags') return `${populationValue(row)} flagged ${noun} picked`;
  if (config.metric === 'total_video_minutes') return `${populationValue(row)} ${noun} with a recorded duration`;
  if (config.metric === 'recorded_export_rate') {
    return measured ? `${populationValue(row)} ${noun} with a recorded export` : 'Export metadata unavailable';
  }
  if (editTime) return measured ? `${populationValue(row)} ${noun} with an estimate` : '';
  if (isCullingRateStack(config)) {
    const condition = config.metric === 'pick_rate' ? 'picked' : 'rated 3★+';
    return `${populationValue(row)} ${noun} ${condition}`;
  }
  return `${populationValue(row)} ${noun}${measured ? ' measured' : ''}`;
}
