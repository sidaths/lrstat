import type { DimensionKey, ExplorerChartConfig, MediaFilter } from '../types/photo';
import type { ExplorerRow } from './duckdbEngine';
import type { DevelopToolUse } from './developActivity';
import { toolUseShare, type DevelopToolColumns } from './developToolTable';
import { formatActivityMedianDate } from './dateFilters';
import { medianAxis } from './medianRules';
import { countUnit, denominatorScope, formatFocal35Sources } from './metricPresentation';
import { dimensionLabel } from './explorerOptions';
import { formatMetricCell, isActivityMetric, isEditTimeMetric, METRIC_DEFINITIONS } from './metrics';
import { selectedDevelopTools } from './developToolSelection';
import { hasTableBreakdown } from './tableColumns';

const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
const FOCAL_SOURCE_HEADER = 'focal_length_35mm_sources_exif_database_override';

export function developToolUseCsv(dimension: DimensionKey, data: DevelopToolUse, tools: DevelopToolColumns) {
  const header = [dimension, 'photos_with_summaries', 'matching_photos',
    ...tools.flatMap(({ key }) => [`${key}_count`, `${key}_percent`])];
  return [header.join(','), ...data.groups.map(({ group, covered, matching }, index) => [
    quote(group), covered, matching,
    ...tools.flatMap(({ counts }) => [counts[index], toolUseShare(counts[index], covered)]),
  ].join(','))].join('\n');
}

export function explorerCsv(config: ExplorerChartConfig, rows: readonly ExplorerRow[], media: MediaFilter) {
  const { xDim, metric, yMetric } = config;
  if (config.chartType === 'table' && config.tableColumns) {
    const columns = config.tableColumns;
    const split = hasTableBreakdown(config);
    const header = [xDim, ...(split ? [config.breakdownDim] : []),
      ...columns.flatMap(key => key === 'focal_length_35mm_sources' ? [FOCAL_SOURCE_HEADER]
        : key === 'edit_estimate_count' ? [key, 'matching_photos'] : [key])];
    return [header.join(','), ...rows.map(row => [
      quote(row.x_val), ...(split ? [quote(row.series_val)] : []),
      ...columns.flatMap(key => {
        if (key === 'focal_length_35mm_sources') return [formatFocal35Sources(row, 'csv')];
        const value = formatMetricCell(row.tableValues?.[key] ?? null, 'csv', key);
        return key === 'edit_estimate_count' ? [value, row.edit_estimate_population] : [value];
      }),
    ].join(','))].join('\n');
  }
  if (config.chartType === 'scatter') {
    const unit = countUnit({ ...config, metric: 'count' }, media);
    // Both axes have independent measurement coverage. Only crop analyses
    // need the extra counts, and either axis may already give the crop count.
    const axes = [metric, yMetric];
    const crops = axes.includes('crop_rate') || axes.includes('avg_frame_retained_pct');
    const addCount = crops && !axes.includes('cropped_count');
    const header = [
      xDim, metric, yMetric, 'row_count', 'count_unit',
      'eligible_count', 'denominator_count', 'eligible_y_count', 'denominator_y_count',
      ...(addCount ? ['cropped_count'] : []), ...(crops ? ['measured_crops'] : []),
    ];
    return [header.join(','), ...rows.map(row => [
      quote(row.x_val), formatMetricCell(row.metric_val, 'csv'), formatMetricCell(row.metric_y_val ?? null, 'csv'),
      row.row_count, unit, row.eligible_count, row.denominator_count, row.eligible_y_count, row.denominator_y_count,
      ...(addCount ? [row.cropped_count] : []), ...(crops ? [row.measured_crops] : []),
    ].join(','))].join('\n');
  }

  const unit = countUnit(config, media);
  const scope = denominatorScope(config);
  const series = config.chartType === 'heatmap' ? config.yDim : config.breakdownDim;
  const activity = isActivityMetric(metric);
  const editTime = isEditTimeMetric(metric);
  const exportDelay = metric === 'median_first_export_days';
  const perDay = METRIC_DEFINITIONS[metric].kind === 'per_day';
  const isoRange = metric === 'iso_percentile_range';
  const focalSources = metric === 'focal_length_35mm_sources';
  const editCoverage = metric === 'edit_estimate_count';
  const reportMetric = editTime || exportDelay || isoRange || editCoverage || metric === 'total_video_minutes';
  const tools = metric === 'develop_actions' ? selectedDevelopTools(config) : [];
  const activityMedian = activity && medianAxis(config) === 'x';
  const context = activity ? [
    quote(dimensionLabel(xDim, metric)),
    series === 'none' ? '' : quote(dimensionLabel(series, metric)),
    tools.length > 1 ? quote(tools.join(',')) : tools[0] ?? '',
    ...(config.activityRange ? [config.activityRange.from ?? '', config.activityRange.to ?? ''] : []),
  ] : [];
  const header = [
    'x_value', 'series', 'metric_value', 'row_count', 'count_unit',
    'eligible_count', 'denominator_count', 'denominator_scope',
    ...(perDay ? ['denominator_unit'] : []),
    ...(activity ? ['x_dimension', 'series_dimension', 'develop_tool'] : []),
    ...(activity && config.activityRange ? ['activity_from_utc', 'activity_to_utc'] : []),
    ...(activityMedian ? ['median_date_utc'] : []),
    ...(exportDelay ? ['negative_delay_count'] : []),
    ...(isoRange ? ['iso_p10', 'iso_p90'] : []),
    ...(focalSources ? [FOCAL_SOURCE_HEADER] : []),
    ...(editCoverage ? ['matching_photos'] : []),
    ...(reportMetric ? ['metric'] : []),
  ];
  return [header.join(','), ...rows.map(row => [
    quote(row.x_val), quote(row.series_val), formatMetricCell(row.metric_val, 'csv', metric),
    row.row_count, unit, row.eligible_count,
    scope === 'group' && !(metric === 'recorded_export_rate' && row.metric_val === null)
      ? row.denominator_count ?? row.row_count : row.denominator_count, scope,
    ...(perDay ? ['shooting_days'] : []),
    ...context,
    ...(activityMedian ? [formatActivityMedianDate(row.x_median)] : []),
    ...(exportDelay ? [row.negative_delay_count] : []),
    ...(isoRange ? [formatMetricCell(row.iso_p10 ?? null, 'csv'), formatMetricCell(row.iso_p90 ?? null, 'csv')] : []),
    ...(focalSources ? [formatFocal35Sources(row, 'csv')] : []),
    ...(editCoverage ? [row.edit_estimate_population] : []),
    ...(reportMetric ? [metric] : []),
  ].join(','))].join('\n');
}
