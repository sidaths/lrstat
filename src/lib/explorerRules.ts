import type { ActivityType, CalendarBreakdown, ChartKind, DimensionKey, ExplorerChartConfig, MetricKey, SeriesOrder } from '../types/photo';
import { DEFAULT_CALENDAR_BREAKDOWNS, validCalendarPeriod } from './activityCalendar';
import { ACTIVITY_TYPES, CALENDAR_OPENINGS } from '../types/photo';
import { CROP_METRICS, DEFAULT_EXPLORER_CONFIG, DEVELOP_TOOL_TABLE_CONFIG, DIMENSIONS, RETIRED_PROJECTION } from './explorerOptions';
import { validActivityRange } from './dateFilters';
import { selectedDevelopTools } from './developToolSelection';
import { isDevelopToolUseDimension } from './developToolUseDimensions';
import { isMedianChoice } from './medianRules';
import { ACTIVITIES, eventType, isActivityMetric, isCountMetric, isTableOnlyMetric, METRIC_DEFINITIONS, metricSortOrder, type CullingRate } from './metrics';
import { supportsExposureAverageRounding, tableMetricCapacity, validTableColumns } from './tableColumns';

export function supportsBreakdown(chart: ChartKind): boolean {
  return !['pie', 'treemap', 'world_map', 'gps_clusters', 'scatter', 'heatmap', 'calendar', 'develop-tool-table'].includes(chart);
}

export function isMapChart(chart: ChartKind) {
  return chart === 'world_map' || chart === 'gps_clusters';
}

export function validCalendarBreakdown(activity: ActivityType, value: unknown): value is CalendarBreakdown {
  if (value === 'none') return true;
  if (value === 'develop_tool') return activity === 'develop';
  if (value === 'edit_year') return false;
  return DIMENSIONS.some(dimension => dimension === value);
}

export const DEFAULT_GROUP_SIZE = 50;
export const MAX_GROUP_SIZE = 1_000_000;
export function defaultExplorerGroupSize(config: Pick<ExplorerChartConfig, 'chartType' | 'tableColumns'>): number {
  return config.chartType === 'table' && config.tableColumns ? 1 : DEFAULT_GROUP_SIZE;
}

export function validGroupSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_GROUP_SIZE;
}

type StackContext = Pick<ExplorerChartConfig, 'chartType' | 'metric'> &
  Partial<Pick<ExplorerChartConfig, 'xDim' | 'breakdownDim'>>;

// These year groups are disjoint and use a shared denominator per camera
// or lens. Ordinary rate breakdowns still have separate denominators.
export function isCullingRateStack<T extends StackContext>(config: T): config is T & { metric: CullingRate } {
  const { chartType, xDim, breakdownDim, metric } = config;
  return (chartType === 'stacked_hbar' || chartType === 'stacked_bar')
    && (xDim === 'camera' || xDim === 'lens') && breakdownDim === 'year'
    && (metric === 'pick_rate' || metric === 'rated_3_plus_rate');
}

export function supportsRateMinimum(config: ExplorerChartConfig): boolean {
  return isCullingRateStack(config) || ['bar', 'hbar', 'line', 'area', 'table'].includes(config.chartType)
    && (config.breakdownDim === 'none' || config.breakdownDim === config.xDim)
    && METRIC_DEFINITIONS[config.metric]?.kind === 'rate' && !metricIssue(config, config.metric);
}

export function supportsGroupSize(config: ExplorerChartConfig): boolean {
  return config.chartType === 'scatter' || supportsRateMinimum(config);
}

export function minimumRateGroupSize(config: ExplorerChartConfig): number | undefined {
  const size = config.minGroupSize;
  return supportsRateMinimum(config) && validGroupSize(size) && size > 1 ? size : undefined;
}

export function supportsUnratedExclusion(config: ExplorerChartConfig): boolean {
  return config.xDim === 'rating' && config.metric === 'count'
    && (config.breakdownDim === 'none' || config.breakdownDim === 'rating')
    && ['bar', 'hbar', 'line', 'area', 'pie', 'treemap', 'table'].includes(config.chartType);
}

export const SERIES_ORDERS = ['frequency', 'dim_asc', 'dim_desc'] as const satisfies readonly SeriesOrder[];

const cumulativeAxes = new Set<DimensionKey>([
  'year', 'year_month', 'capture_date', 'month', 'day_of_week', 'hour', 'rating', 'crop_factor',
  'last_export_month', 'last_export_date',
  'sensor_format', 'focal_length_bucket', 'focal_length_35mm_bucket', 'iso_bucket',
  'shutter_bucket', 'aperture_bucket', 'aperture_35mm_bucket',
]);

export function supportsEditYear({ chartType, metric }: Pick<ExplorerChartConfig, 'chartType' | 'metric'>): boolean {
  return metric === 'total_edit_seconds' && ['bar', 'hbar', 'line', 'area', 'table'].includes(chartType);
}

/** A stack or slice is meaningful only when its pieces can be added. */
export function metricIssue(
  { chartType, xDim, breakdownDim }: Omit<StackContext, 'metric'>,
  metric: MetricKey | 'keeper_rate'
): string | null {
  if (chartType === 'develop-tool-table') {
    return metric === 'count' ? null : 'Recorded Develop Tool Use has its own tool columns.';
  }
  // Local storage and imported workspace JSON can both contain this retired metric.
  if (metric === 'keeper_rate') {
    return 'Keeper Rate combined flags and stars. Choose Pick Rate or Rated 3★ or Higher in Explorer.';
  }
  if (!Object.hasOwn(METRIC_DEFINITIONS, metric)) return 'Choose a supported metric in Explorer.';
  if (xDim === 'edit_year') {
    if (!supportsEditYear({ chartType, metric })) {
      return 'Choose Total Edit Time in a bar, line, area or data table to group by Edit Year.';
    }
    if (breakdownDim && breakdownDim !== 'none') return 'Edit Year uses one total per year.';
  }
  if (isTableOnlyMetric(metric) && chartType !== 'table') {
    return metric === 'edit_estimate_count' ? 'Choose Data Table to show edit time coverage.'
      : 'Choose Data Table to show 35mm source counts.';
  }
  if (metric === 'iso_percentile_range') {
    if (chartType !== 'line' && chartType !== 'table') return 'Choose Line or Data Table to show the ISO percentile range.';
    if (breakdownDim && breakdownDim !== 'none' && breakdownDim !== xDim) {
      return 'Choose no breakdown to show one ISO percentile range per category.';
    }
  }
  const { kind } = METRIC_DEFINITIONS[metric];
  if (kind === 'date' && chartType !== 'table') return 'Choose Data Table to display a date for each group.';
  if (metric === 'median_first_export_days' && !['bar', 'hbar', 'line', 'area', 'table'].includes(chartType)) {
    return 'Choose a grouped bar, line, area or data table for export delays.';
  }
  if (chartType === 'gps_clusters') return metric === 'count' ? null : 'GPS clusters show counts only.';
  if (isActivityMetric(metric) && (chartType === 'scatter' || chartType === 'world_map')) {
    return 'Choose a bar, line, area, heatmap, pie, treemap or table for recorded activity.';
  }
  if (chartType === 'scatter') {
    if (metric === 'total_video_minutes') {
      return 'Choose a chart or table that shows total recorded duration for matching videos.';
    }
    return kind === 'share' || kind === 'running' ? 'Choose a metric calculated within each group.' : null;
  }
  if (CROP_METRICS.options.some(option => option.value === metric)) return 'Choose Scatter Plot to use crop metrics.';
  const additive = isCountMetric(metric) || kind === 'sum';
  if (chartType === 'pie' || chartType === 'treemap') {
    return additive ? null : 'Slices require an additive metric. Choose a count or Total Megapixels.';
  }
  if (chartType.startsWith('stacked_') && !additive && kind !== 'share' &&
      !isCullingRateStack({ chartType, xDim, breakdownDim, metric })) {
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
  if (chartType === 'calendar') return null;
  if (chartType === 'develop-tool-table' && !isDevelopToolUseDimension(xDim)) {
    return 'Choose a supported dimension for Recorded Develop Tool Use.';
  }
  const second = chartType === 'heatmap' ? config.yDim : breakdownDim;
  if (second === 'edit_year') return 'Edit Year is available only as the primary dimension.';
  if (xDim === RETIRED_PROJECTION || second === RETIRED_PROJECTION) {
    return 'Lens Projection is no longer available. Choose a replacement dimension in Explorer.';
  }
  const problem = metricIssue(config, config.metric);
  if (problem) return problem;
  if (config.tableColumns !== undefined && !validTableColumns(config, config.tableColumns)) {
    return 'Choose supported table columns within the column limit.';
  }
  if (config.roundExposureAverages !== undefined &&
      (config.roundExposureAverages !== true || !supportsExposureAverageRounding(config))) {
    return 'Exposure rounding requires Average ISO or Average Aperture in a data table.';
  }
  if ((xDim === 'develop_tool' || second === 'develop_tool') && config.metric !== 'develop_actions') {
    return 'Choose Develop Actions to group by Develop Tool.';
  }
  if (supportsGroupSize(config) &&
      config.minGroupSize !== undefined && !validGroupSize(config.minGroupSize)) {
    return 'Choose a valid minimum group size.';
  }
  if (chartType === 'scatter') {
    if (!config.yMetric || config.metric === config.yMetric) return 'Choose two different metrics for the scatter plot.';
    const yIssue = metricIssue(config, config.yMetric);
    if (yIssue) return yIssue;
    if (config.topMode === 'percentile') return 'Choose All or Top N for scatter plots.';
  }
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

const FIXED_CATEGORY_DIMS = new Set<DimensionKey>([
  'capture_year',
  'edit_year',
  'year_month',
  'last_export_month',
  'last_export_date',
  'month',
  'day_of_week',
  'hour',
  'crop_factor',
  'sensor_format',
  'camera_type',
  'lens_type',
  'lens_speed_class',
  'lens_aperture_type',
  'lens_focal_class',
  'lens_brand_source',
  'focal_length_35mm_source',
  'exposure_compensation',
  'exposure_compensation_thirds',
  'nonzero_compensation_thirds',
  'develop_tool_actions',
  'exposure_program',
  'metering_mode',
  'has_profile_corrections',
  'has_ca_removal',
  'has_faces',
  'is_virtual_copy',
]);

function fixedCategoryDimension(dimension: DimensionKey): boolean {
  return FIXED_CATEGORY_DIMS.has(dimension) || dimension.endsWith('_bucket');
}

/** Whether the primary (X) dimension supports Top N / Percentile limiting. */
export function canLimitExplorerCategories(
  config: Pick<ExplorerChartConfig, 'chartType' | 'xDim' | 'metric' | 'developTool' | 'developTools'>
): boolean {
  const { chartType, xDim, metric } = config;
  if (chartType === 'scatter') return true;
  if (chartType === 'heatmap' || chartType === 'calendar' || isMapChart(chartType) ||
      chartType === 'table' || chartType === 'develop-tool-table') {
    return false;
  }
  if (xDim === 'develop_tool' && selectedDevelopTools(config).length) return false;
  if (chartType === 'pie') return true;
  if (METRIC_DEFINITIONS[metric]?.kind === 'running') {
    return false;
  }
  if (xDim === 'year') return chartType === 'bar' || chartType === 'hbar' || chartType.startsWith('stacked_');
  if (fixedCategoryDimension(xDim)) {
    return false;
  }
  return true;
}

/** Keep Explorer controls in sync with what the query actually ranks. */
export function explorerLimitTarget(config: ExplorerChartConfig): 'series' | 'categories' | null {
  const { chartType, xDim, breakdownDim } = config;
  if (chartType === 'heatmap') return null;
  if (supportsBreakdown(chartType) && breakdownDim !== 'none' && breakdownDim !== xDim) return 'series';
  return canLimitExplorerCategories(config) ? 'categories' : null;
}

/** Display order applies to plotted series. Tables can still group their rows. */
export function canOrderExplorerSeries(config: ExplorerChartConfig): boolean {
  return config.chartType !== 'table' && explorerLimitTarget(config) === 'series';
}

// Older single-axis Year charts can carry an inactive topN. Use xTop for
// explicit Year limits so those charts still include every year.
export function usesSeparateExplorerCategoryLimit(config: ExplorerChartConfig): boolean {
  return config.chartType !== 'scatter' && canLimitExplorerCategories(config)
    && (config.xDim === 'year' || explorerLimitTarget(config) === 'series'
      || (config.chartType === 'pie' && fixedCategoryDimension(config.xDim)));
}

export function normalizeLimitCount(value: number, target: 'series' | 'categories'): number {
  return Math.max(target === 'series' ? 2 : 1, Math.min(50, Math.trunc(value)));
}

export function validHeatmapLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 50;
}

export function normalizeLimitPercentile(value = 90): number {
  return Math.max(50, Math.min(99, Math.round(value)));
}

// A share within each category is the 100% scale of a count stack.
// Without a breakdown, a share uses the entire selection instead.
export function stackScales({ chartType, xDim, breakdownDim }: ExplorerChartConfig) {
  if (breakdownDim === 'none' || breakdownDim === xDim) return;
  if (chartType === 'stacked_bar' || chartType === 'stacked_bar_100') {
    return { count: 'stacked_bar', share: 'stacked_bar_100' } as const;
  }
  if (chartType === 'stacked_hbar' || chartType === 'stacked_hbar_100') {
    return { count: 'stacked_hbar', share: 'stacked_hbar_100' } as const;
  }
}

/** Use the same representation for edits, incoming links and saved views. */
export function normalizeExplorerView(config: ExplorerChartConfig): ExplorerChartConfig {
  if (config.chartType === 'develop-tool-table') {
    return {
      ...DEVELOP_TOOL_TABLE_CONFIG,
      xDim: config.xDim !== 'capture_year' && isDevelopToolUseDimension(config.xDim)
        ? config.xDim : DEVELOP_TOOL_TABLE_CONFIG.xDim,
      hideUnknown: config.xDim === 'capture_date' || config.hideUnknown,
      ...(config.includeLikelyBatches === true && { includeLikelyBatches: true }),
      ...(Object.hasOwn(config, 'viewSwitch') && { viewSwitch: config.viewSwitch }),
    };
  }
  if (config.chartType === 'gps_clusters') {
    // Coordinates and zoom belong to the live card, never the saved query.
    return {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'gps_clusters', xDim: 'country', breakdownDim: 'none',
      ...(config.viewSwitch && { viewSwitch: config.viewSwitch }),
    };
  }
  if (config.chartType === 'calendar') {
    const calendarPeriod = validCalendarPeriod(config.calendarPeriod) ? config.calendarPeriod : undefined;
    const calendarBreakdowns: NonNullable<ExplorerChartConfig['calendarBreakdowns']> = {};
    for (const activity of ACTIVITY_TYPES) {
      const breakdown = config.calendarBreakdowns?.[activity];
      if (validCalendarBreakdown(activity, breakdown) && breakdown !== DEFAULT_CALENDAR_BREAKDOWNS[activity]) {
        // Older calendars offered Capture Year as a separate choice for Captures.
        calendarBreakdowns[activity] = activity === 'captures' && breakdown === 'capture_year' ? 'year' : breakdown;
      }
    }
    return {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'calendar', breakdownDim: 'none',
      ...(config.calendarMetric && config.calendarMetric !== 'captures' &&
        ACTIVITY_TYPES.includes(config.calendarMetric) && { calendarMetric: config.calendarMetric }),
      ...(config.calendarMetric && config.calendarMetric !== 'captures' && validActivityRange(config.activityRange)
        && { activityRange: config.activityRange }),
      ...(calendarPeriod && { calendarPeriod }),
      ...(config.calendarOpen && CALENDAR_OPENINGS.includes(config.calendarOpen) &&
        { calendarOpen: config.calendarOpen }),
      ...(Object.keys(calendarBreakdowns).length > 0 && { calendarBreakdowns }),
      ...(config.colorScale === 'linear' && { colorScale: config.colorScale }),
      ...(config.viewSwitch && { viewSwitch: config.viewSwitch }),
    };
  }
  const next = { ...config };
  delete next.includeLikelyBatches;
  if (next.tableColumns && next.breakdownDim === next.xDim) {
    next.breakdownDim = 'none';
    delete next.showUnknownBreakdown;
  }
  if (!validTableColumns(next, next.tableColumns)) delete next.tableColumns;
  if (next.roundExposureAverages !== true || !supportsExposureAverageRounding(next)) delete next.roundExposureAverages;
  if (!supportsUnratedExclusion(next)) {
    delete next.excludeUnrated;
    delete next.showExcludeUnrated;
  }
  if (next.chartType !== 'world_map' && next.colorScale === 'log') delete next.colorScale;
  if (!isActivityMetric(next.metric) || !validActivityRange(next.activityRange)) delete next.activityRange;
  delete next.calendarMetric;
  delete next.calendarOpen;
  delete next.calendarPeriod;
  delete next.calendarBreakdowns;
  const tools = next.metric === 'develop_actions' ? selectedDevelopTools(next) : [];
  delete next.developTool;
  delete next.developTools;
  if (tools.length === 1) next.developTool = tools[0];
  if (tools.length > 1) next.developTools = [...tools];
  if (supportsGroupSize(next)) next.minGroupSize ??= defaultExplorerGroupSize(next);
  else {
    delete next.minGroupSize;
    delete next.showThreshold;
  }
  if (next.chartType === 'scatter') {
    if (next.topMode === 'percentile') delete next.topMode;
    delete next.topPercentile;
    delete next.colorScale;
    if (next.scatterRank === 'cropped') next.sortOrder = 'metric_desc';
  } else {
    delete next.yMetric;
    delete next.scatterRank;
    delete next.scatterView;
  }
  const scale = stackScales(next);
  if (scale && next.metric === 'pct') {
    next.chartType = scale.share;
    next.metric = 'count';
  }
  if (next.seriesOrder === undefined || !canOrderExplorerSeries(next)) delete next.seriesOrder;
  const target = explorerLimitTarget(next);
  if (target) next.topN = normalizeLimitCount(next.topN, target);
  if (next.topMode === 'percentile' || next.topPercentile !== undefined) {
    next.topPercentile = normalizeLimitPercentile(next.topPercentile);
  }
  if (next.topMode === 'all' && target === 'series') delete next.topMode;
  if (next.chartType !== 'pie' || !canLimitExplorerCategories(next)) {
    delete next.pieRemainder;
  }

  if (next.chartType === 'heatmap') {
    if (!validHeatmapLimit(next.heatmapXLimit)) delete next.heatmapXLimit;
    if (!validHeatmapLimit(next.heatmapYLimit)) delete next.heatmapYLimit;
    if (next.heatmapXOrder === 'dim_asc') delete next.heatmapXOrder;
    if (next.heatmapYOrder === 'dim_asc') delete next.heatmapYOrder;
  } else {
    delete next.heatmapXLimit;
    delete next.heatmapYLimit;
    delete next.heatmapXOrder;
    delete next.heatmapYOrder;
  }

  if (!usesSeparateExplorerCategoryLimit(next)) {
    delete next.xTopN;
    delete next.xTopMode;
    delete next.xTopPercentile;
  } else if (next.xTopMode === 'percentile') {
    next.xTopPercentile = normalizeLimitPercentile(next.xTopPercentile);
    delete next.xTopN;
  } else {
    if (next.xTopN !== undefined) next.xTopN = normalizeLimitCount(next.xTopN, 'categories');
    delete next.xTopMode;
    delete next.xTopPercentile;
  }
  return next;
}

function useCaptureDates(view: ExplorerChartConfig) {
  if (view.xDim === 'capture_year') view.xDim = 'year';
  if (view.breakdownDim === 'capture_year') view.breakdownDim = 'year';
  if (view.yDim === 'capture_year') view.yDim = 'year';
}

/** Resolve dependent controls when editing. Keep unsupported metrics visible for repair. */
export function configureExplorer(config: ExplorerChartConfig): ExplorerChartConfig {
  const next = { ...config };
  if (next.chartType === 'world_map') next.xDim = 'country';
  if (!isActivityMetric(next.metric)) useCaptureDates(next);
  if (!supportsBreakdown(next.chartType) || next.breakdownDim === next.xDim) next.breakdownDim = 'none';
  if (next.breakdownDim === 'none') delete next.showUnknownBreakdown;
  next.sortOrder = metricSortOrder(next.metric, next.sortOrder);
  if (next.heatmapXOrder) next.heatmapXOrder = metricSortOrder(next.metric, next.heatmapXOrder);
  if (next.heatmapYOrder) next.heatmapYOrder = metricSortOrder(next.metric, next.heatmapYOrder);
  if (next.median !== undefined && !isMedianChoice(next, next.median)) delete next.median;
  if (next.viewSwitch) {
    next.viewSwitch = { ...next.viewSwitch, alternates: next.viewSwitch.alternates.map(normalizeExplorerView) };
  }
  return normalizeExplorerView(next);
}

/** Keep the user's sort and limits attached to the controls they edited. */
export function editExplorer(
  config: ExplorerChartConfig, patch: Partial<ExplorerChartConfig>
): ExplorerChartConfig {
  const updated = { ...config, ...patch };
  if (updated.chartType === 'develop-tool-table') return configureExplorer(updated);
  if (config.chartType === 'develop-tool-table' && patch.metric === undefined && updated.chartType !== 'calendar') {
    updated.metric = 'develop_actions';
  }
  if (config.tableColumns && config.breakdownDim === config.xDim && !Object.hasOwn(patch, 'breakdownDim')) {
    updated.breakdownDim = 'none';
  }
  if (patch.chartType && patch.chartType !== config.chartType && patch.metric === undefined &&
      (METRIC_DEFINITIONS[config.metric]?.kind === 'date' || config.metric === 'median_first_export_days' ||
        isTableOnlyMetric(config.metric)) &&
      metricIssue(updated, config.metric)) {
    updated.metric = config.metric === 'edit_estimate_count' && !metricIssue(updated, 'total_edit_seconds')
      ? 'total_edit_seconds' : 'count';
  }
  if (config.chartType === 'calendar' && updated.chartType === 'calendar' &&
      config.calendarMetric === updated.calendarMetric &&
      (config.activityRange?.from !== updated.activityRange?.from || config.activityRange?.to !== updated.activityRange?.to)) {
    delete updated.calendarPeriod;
  }
  if (config.chartType !== 'calendar' && updated.chartType === 'calendar') {
    updated.calendarMetric ??= eventType(config.metric);
  } else if (config.chartType === 'calendar' && updated.chartType !== 'calendar' && !patch.metric) {
    updated.metric = ACTIVITIES[config.calendarMetric ?? 'captures'].metric;
  }
  if (updated.xDim === 'edit_year') {
    if (!supportsEditYear(updated) || (patch.breakdownDim && patch.breakdownDim !== 'none')) {
      updated.xDim = 'year';
    } else {
      updated.breakdownDim = 'none';
    }
  }
  if (config.metric === 'iso_percentile_range' && updated.metric === config.metric &&
      (updated.chartType !== config.chartType || updated.breakdownDim !== config.breakdownDim) &&
      metricIssue(updated, updated.metric)) {
    updated.metric = updated.chartType === 'calendar' || metricIssue(updated, 'median_iso') ? 'count' : 'median_iso';
  }
  if (isActivityMetric(updated.metric) && updated.chartType === 'world_map') updated.metric = 'count';
  if (config.chartType !== 'scatter' && updated.chartType === 'scatter') {
    if (metricIssue(updated, updated.metric)) updated.metric = 'count';
    updated.yMetric ??= updated.metric === 'pick_rate' ? 'count' : 'pick_rate';
    updated.sortOrder = patch.sortOrder ?? 'frequency_desc';
  } else if (config.chartType === 'scatter' && updated.chartType !== 'scatter') {
    if (metricIssue(updated, updated.metric)) updated.metric = 'count';
  }
  // Scatter's floor applies to the group as a whole; a rate's floor applies
  // to its denominator. Switching between them starts with the new default.
  if ((config.chartType === 'scatter') !== (updated.chartType === 'scatter')) {
    updated.minGroupSize = patch.minGroupSize;
  }
  const changedTools = Object.hasOwn(patch, 'developTools') || Object.hasOwn(patch, 'developTool');
  if (changedTools && !Object.hasOwn(patch, 'developTools')) delete updated.developTools;
  if (changedTools && !Object.hasOwn(patch, 'developTool')) delete updated.developTool;
  const tools = selectedDevelopTools(updated);
  if (changedTools && tools.length === 1 && updated.breakdownDim === 'develop_tool') {
    updated.breakdownDim = 'none';
  } else if (!changedTools && tools.length === 1 &&
      (patch.breakdownDim === 'develop_tool' || patch.xDim === 'develop_tool' || patch.yDim === 'develop_tool')) {
    delete updated.developTool;
  }
  if (tools.length > 1 && supportsBreakdown(updated.chartType) && updated.xDim !== 'develop_tool' &&
      (changedTools || (patch.chartType && !supportsBreakdown(config.chartType)))) {
    updated.breakdownDim = 'develop_tool';
  }
  if (updated.chartType === 'heatmap' && updated.xDim !== 'develop_tool' && tools.length > 1 &&
      (changedTools || (patch.chartType && config.breakdownDim === 'develop_tool'))) {
    updated.yDim = 'develop_tool';
  }
  if (updated.metric !== 'develop_actions') {
    if (updated.breakdownDim === 'develop_tool') updated.breakdownDim = 'none';
    if (updated.xDim === 'develop_tool') updated.xDim = updated.yDim === 'year' ? 'month' : 'year';
    if (updated.yDim === 'develop_tool') updated.yDim = updated.xDim === 'month' ? 'year' : 'month';
  }
  if (!isActivityMetric(updated.metric) && isActivityMetric(config.metric)) {
    // Two independent clocks become the same axis in a capture chart.
    useCaptureDates(updated);
    if (updated.xDim === 'year' && updated.yDim === 'year') updated.yDim = 'month';
    if (updated.xDim === 'year' && updated.breakdownDim === 'year') updated.breakdownDim = 'none';
  }
  if (updated.breakdownDim === 'none' && (changedTools && tools.length === 1 || isActivityMetric(config.metric) && updated.metric !== config.metric)) {
    if (updated.chartType === 'stacked_bar_100' || updated.chartType === 'stacked_bar') updated.chartType = 'bar';
    if (updated.chartType === 'stacked_hbar_100' || updated.chartType === 'stacked_hbar') updated.chartType = 'hbar';
  }
  const nextMetric = METRIC_DEFINITIONS[updated.metric];
  if (updated.metric !== config.metric && nextMetric?.kind === 'date' && patch.sortOrder === undefined) {
    updated.sortOrder = nextMetric.defaultSortOrder;
  }
  // Picks and rejects can re-rank a Top N by count. Rates and measurements
  // keep the original frequency. Dates already have their own default.
  if (updated.metric !== config.metric && (config.metric === 'count' || config.metric === 'pct') &&
      nextMetric?.kind !== 'filtered_count' && nextMetric?.kind !== 'date') {
    if (patch.sortOrder === undefined) {
      if (config.sortOrder === 'metric_desc') updated.sortOrder = 'frequency_desc';
      if (config.sortOrder === 'metric_asc') updated.sortOrder = 'frequency_asc';
    }
    for (const key of ['heatmapXOrder', 'heatmapYOrder'] as const) {
      if (Object.hasOwn(patch, key)) continue;
      if (config[key] === 'metric_desc') updated[key] = 'frequency_desc';
      if (config[key] === 'metric_asc') updated[key] = 'frequency_asc';
    }
  }
  if (updated.breakdownDim !== config.breakdownDim) delete updated.seriesOrder;
  // Scatter has a single group limit even for Year. Moving between
  // dimensions never needs the separate category and series budgets.
  if (config.chartType === 'scatter' && updated.chartType === 'scatter') return configureExplorer(updated);
  if ((config.xDim === 'year') !== (updated.xDim === 'year')) {
    updated.xTopN = patch.xTopN;
    updated.xTopMode = patch.xTopMode;
    updated.xTopPercentile = patch.xTopPercentile;
  }
  const from = explorerLimitTarget(config);
  const to = explorerLimitTarget(updated);
  if (from === 'categories' && config.xDim !== 'year' && to === 'series') {
    // topN used to limit X. Give the new series its own budget, even
    // when the old category limit was a percentage.
    updated.topN = patch.topN ?? DEFAULT_EXPLORER_CONFIG.topN;
    updated.topMode = patch.topMode;
    updated.topPercentile = patch.topPercentile;
    if (updated.xDim !== 'year' && patch.xTopN === undefined && patch.xTopMode === undefined) {
      if (config.topMode === 'percentile') {
        updated.xTopMode = 'percentile';
        updated.xTopPercentile = config.topPercentile;
      } else if (config.topMode !== 'all') {
        updated.xTopN = config.topN;
      }
    }
  } else if (to === 'categories' && updated.xDim !== 'year' &&
             patch.topMode === undefined && patch.topN === undefined &&
             (from === 'series' || config.xDim === 'year')) {
    // Year always has its own budget. A replacement dimension starts
    // with all categories, regardless of the old series limit.
    if (config.xDim === 'year') {
      updated.topMode = 'all';
    } else if (config.xTopMode === 'percentile') {
      updated.topMode = 'percentile';
      updated.topPercentile = config.xTopPercentile;
    } else if (config.xTopN !== undefined) {
      updated.topMode = 'count';
      updated.topN = config.xTopN;
    } else {
      updated.topMode = 'all';
    }
  }
  if (updated.xDim === 'capture_date' && config.xDim !== updated.xDim &&
      (updated.chartType === 'bar' || updated.chartType === 'hbar' || updated.chartType.startsWith('stacked_')) &&
      canLimitExplorerCategories(updated)) {
    if (patch.sortOrder === undefined && config.sortOrder === DEFAULT_EXPLORER_CONFIG.sortOrder) {
      updated.sortOrder = 'metric_desc';
    }
    const uncappedBreakdown = from === 'series' && config.xTopN === undefined && config.xTopMode !== 'percentile';
    if (config.xDim === 'year' || !canLimitExplorerCategories(config) || uncappedBreakdown) {
      // Start a day bar with a bounded result when changing from an
      // uncapped category axis. Carry over an explicit annual limit.
      const yearLimit = config.xDim === 'year' ? config : undefined;
      const percentile = yearLimit?.xTopMode === 'percentile';
      const count = yearLimit?.xTopN ?? DEFAULT_EXPLORER_CONFIG.topN;
      if (usesSeparateExplorerCategoryLimit(updated)) {
        if (!Object.hasOwn(patch, 'xTopN') && !Object.hasOwn(patch, 'xTopMode')) {
          updated.xTopN = percentile ? undefined : count;
          updated.xTopMode = percentile ? 'percentile' : undefined;
          updated.xTopPercentile = yearLimit?.xTopPercentile;
        }
      } else if (patch.topMode === undefined && patch.topN === undefined) {
        updated.topN = count;
        updated.topMode = percentile ? 'percentile' : 'count';
        updated.topPercentile = yearLimit?.xTopPercentile;
      }
    }
  }
  if (updated.chartType === 'table' && config.tableColumns && !Object.hasOwn(patch, 'tableColumns')) {
    const columns = config.tableColumns.includes(updated.metric) ? config.tableColumns
      : config.tableColumns.map(metric => metric === config.metric ? updated.metric : metric);
    // Keep the ranking metric when changing to a narrower table grouping.
    const remaining = columns.filter(metric => metric !== updated.metric).slice(0, tableMetricCapacity(updated) - 1);
    updated.tableColumns = columns.filter(metric => metric === updated.metric || remaining.includes(metric));
  }
  return configureExplorer(updated);
}
