import { useMemo } from 'react';
import { activityDateSummary } from '../lib/dateFilters';
import { formatChartDataSummary, heatmapDisplayAxes } from '../lib/chartOptions';
import { topDevelopToolUse } from '../lib/developActivity';
import { developToolUseMessage, developToolUseSummary, type DevelopToolColumns } from '../lib/developToolTable';
import { duckdbEngine } from '../lib/duckdbEngine';
import { hasAlphabeticOrder } from '../lib/explorerOptions';
import { captureMeasurementUnavailable, EDIT_TIME_UNAVAILABLE, editTimeNote } from '../lib/metricPresentation';
import { ACTIVITIES, eventType, isActivityMetric, isEditTimeMetric, METRIC_DEFINITIONS } from '../lib/metrics';
import {
  canLimitExplorerCategories, isMapChart, minimumRateGroupSize, supportsUnratedExclusion,
  usesSeparateExplorerCategoryLimit,
} from '../lib/explorerRules';
import { buildScatterOption, hasScatterPoint, scatterSummary } from '../lib/scatter';
import type { ExplorerChartConfig, GlobalFilters, MetricKey, ResolvedTheme } from '../types/photo';
import { buildExplorerCardOptions } from './EChart';
import { useExplorerData } from './useExplorerData';
import { developToolLabel } from '../lib/developToolLabels';
import { selectedDevelopTools } from '../lib/developToolSelection';

const noToolColumns: DevelopToolColumns = [];

function usesDimension(config: ExplorerChartConfig, dimension: ExplorerChartConfig['xDim']) {
  const second = config.chartType === 'heatmap' ? config.yDim : config.breakdownDim;
  return config.xDim === dimension || second === dimension;
}

function captureMetricNote(metric: MetricKey, filters: GlobalFilters): string | undefined {
  if (metric === 'median_first_export_days') {
    const availability = duckdbEngine.activityCapabilities().exports
      ? 'Dates come from retained Export history and can be incomplete. Exports dated before capture are excluded.'
      : 'Dated export history is unavailable in this snapshot. Reimport the Lightroom catalog to include retained history.';
    return `Median calendar-day estimate from camera-local capture to the first recorded UTC export. ${availability}`;
  }
  if (metric === 'recorded_export_rate') return 'Presence of a recorded last export date';
  if (metric === 'median_file_size_mb') return 'One recorded measurement per source file';
  if (metric === 'focal_length_35mm_sources') return '35mm sources show EXIF / Database / Override. Sorting and filtering use the total.';
  if (metric === 'total_video_minutes') return filters.media === 'photos'
    ? 'Video duration is blank in Photos only' : 'Based on videos with recorded durations';
  if (METRIC_DEFINITIONS[metric]?.kind === 'per_day') return 'Based on matching entries with valid capture dates';
  if (METRIC_DEFINITIONS[metric]?.kind === 'date') return 'Valid camera-local capture dates in the current selection';
}

function measurementNote(config: ExplorerChartConfig, filters: GlobalFilters): string | undefined {
  if (config.metric === 'median_first_export_days' && !config.tableColumns) return captureMetricNote(config.metric, filters);
  const tools = usesDimension(config, 'saved_develop_tool');
  const masks = usesDimension(config, 'saved_mask_type');
  if (isActivityMetric(config.metric)) {
    const { summary, axis } = ACTIVITIES[eventType(config.metric)];
    const membership = tools && masks ? 'tool and mask type pair' : tools ? 'tool' : masks ? 'mask type' : undefined;
    const detail = membership ? ` · Each event counts once per ${membership} saved at scan time` : '';
    const range = config.activityRange;
    const dates = range ? activityDateSummary(axis, range, filters) : 'Date filters use capture dates';
    const selected = config.metric === 'develop_actions' ? selectedDevelopTools(config) : [];
    const pooled = selected.length > 1 && !usesDimension(config, 'develop_tool');
    const names = pooled ? selected.slice(0, 3).map(developToolLabel).join(', ') : '';
    const additional = pooled && selected.length > 3 ? ` +${selected.length - 3} more` : '';
    return `${summary} · ${dates}${detail}${pooled ? ` · ${names}${additional}` : ''}`;
  }
  if (tools && masks) return 'Tool and mask pairs share a photo · A local tool may belong to a different mask';
  if (tools || masks) {
    const year = usesDimension(config, 'year') ? 'Grouped by capture year · ' : '';
    return year + (tools
      ? 'Each photo counts once per tool active at scan time · Incomplete settings appear under Unknown when shown'
      : 'Each item counts once per saved type · Unidentified masks appear under Unknown');
  }
  if (usesDimension(config, 'develop_tool_actions')) {
    return 'Recognized tool actions outside likely batches';
  }
  return captureMetricNote(config.metric, filters);
}

function measurementMessage(config: ExplorerChartConfig, empty: boolean, noValues: boolean) {
  if (empty && config.xDim === 'edit_year') return 'No recorded gaps between eligible tool actions.';
  if (empty && usesDimension(config, 'saved_develop_tool')) {
    return 'No saved Develop tools for this selection. Reimport an older snapshot’s Lightroom catalog to add them.';
  }
  if (empty && usesDimension(config, 'saved_mask_type')) return 'No matching saved mask types for this selection.';
  if (empty && config.metric === 'export_events') return 'No dated exports recorded for this selection.';
  if (empty && config.metric === 'develop_actions') return 'No matching dated Develop actions for this selection.';
  if (config.metric === 'recorded_export_rate' && noValues && !empty) {
    return 'Export metadata is unavailable in this snapshot. Reimport the Lightroom catalog to refresh it.';
  }
  if (empty && config.metric === 'total_video_minutes') return 'No videos match the current filters';
  if (!empty && noValues) {
    const unavailable = captureMeasurementUnavailable(config.metric);
    if (unavailable) return unavailable;
  }
  if (config.metric === 'median_file_size_mb' && noValues && !empty) return 'No recorded source file sizes for this selection.';
  if (config.metric === 'median_first_export_days' && noValues && !empty) {
    return 'No valid capture-to-export delays in this selection.';
  }
  if (isEditTimeMetric(config.metric) && noValues && !empty) {
    return EDIT_TIME_UNAVAILABLE;
  }
  if (empty && (config.breakdownDim === 'develop_tool_actions' || config.xDim === 'develop_tool_actions')) {
    return 'No Develop tool history for this selection. Reimport older snapshots to add available history.';
  }
  if (empty && config.xDim === 'exposure_compensation_thirds') return 'No recorded exposure compensation readings.';
  if (empty && config.xDim === 'nonzero_compensation_thirds') return 'No recorded readings outside the zero bin.';
}

function suggestPlotLimit(config: ExplorerChartConfig, columns: number, rows: number) {
  if (config.chartType === 'pie' && canLimitExplorerCategories(config)) {
    const patch: Partial<ExplorerChartConfig> = {
      ...(usesSeparateExplorerCategoryLimit(config)
        ? { xTopN: 10, xTopMode: undefined } : { topN: 10, topMode: 'count' }),
      sortOrder: 'metric_desc', pieRemainder: true,
    };
    return { label: 'Show Top 10 + Other', patch };
  }
  if (config.chartType === 'heatmap') {
    const patch: Partial<ExplorerChartConfig> = {};
    const limits: string[] = [];
    if (columns > 24) {
      patch.heatmapXLimit = 24;
      patch.heatmapXOrder = config.heatmapXOrder ?? (hasAlphabeticOrder(config.xDim) ? 'frequency_desc' : undefined);
      limits.push('24 columns');
    }
    if (rows > 16) {
      patch.heatmapYLimit = 16;
      patch.heatmapYOrder = config.heatmapYOrder ?? (hasAlphabeticOrder(config.yDim) ? 'frequency_desc' : undefined);
      limits.push('16 rows');
    }
    return { label: `Show up to ${limits.join(' and ')}`, patch };
  }
}

// Preview and saved cards must agree about which groups are plotted.
// Keep map rendering in the map card so changing modes preserves its camera.
export function useExplorerPreview(config: ExplorerChartConfig, filters: GlobalFilters, theme: ResolvedTheme, failureMessage?: string) {
  const calendar = config.chartType === 'calendar';
  const data = useExplorerData(config, filters, !calendar, failureMessage);
  const { displayConfig, rows, heatCells, heatmap, developToolUse, issue, topLimitReached, pagination, loading } = data;
  const { media } = filters;
  const scatter = config.chartType === 'scatter';
  const toolTable = config.chartType === 'develop-tool-table';
  const table = config.chartType === 'table' || toolTable || (scatter && config.scatterView === 'table');
  const includeBatches = !!config.includeLikelyBatches;
  const toolColumns = useMemo(() => developToolUse ? topDevelopToolUse(developToolUse, includeBatches) : noToolColumns,
    [developToolUse, includeBatches]);
  const tableColumns = config.chartType === 'table' ? config.tableColumns : undefined;
  const multipleMetrics = tableColumns !== undefined && tableColumns.length > 1;
  const map = isMapChart(config.chartType);
  const axes = useMemo(() => heatmap && heatmapDisplayAxes(displayConfig, heatmap), [displayConfig, heatmap]);
  const { option, emptyMessage: plotMessage, plotLimit } = useMemo(() => {
    if (issue || table || map || calendar) return { option: {} };
    if (scatter) return { option: buildScatterOption(displayConfig, rows, theme, media) };
    return buildExplorerCardOptions({ ...displayConfig, media, scrollLongBars: true }, rows, heatCells, theme, axes);
  }, [displayConfig, rows, heatCells, theme, media, issue, table, map, scatter, calendar, axes]);

  if (toolTable) {
    const summary = developToolUse ? developToolUseSummary(developToolUse, toolColumns, config.xDim, config.hideUnknown) : '';
    const emptyMessage = issue ?? (loading ? undefined
      : developToolUseMessage(developToolUse ?? null, toolColumns, config.xDim, config.hideUnknown, media));
    return {
      ...data, scatter, table, map, calendar, option, summary, emptyMessage, toolColumns,
      suggestion: undefined, measurementNote: '',
    };
  }

  const emptyIntersection = heatmap && heatmap.xs.length > 0 && heatmap.ys.length > 0 && !heatCells.length;
  const empty = config.chartType === 'heatmap' ? !heatCells.length && !emptyIntersection : !rows.length;
  const measurements = config.chartType === 'heatmap' ? heatCells : rows;
  const durationNote = tableColumns
    ? tableColumns.some(isEditTimeMetric) ? 'Edit time estimates use retained Develop history' : undefined
    : editTimeNote(config);
  const minimum = minimumRateGroupSize(config)?.toLocaleString();
  const minimumUnit = config.metric === 'pick_share_of_flags' ? 'flagged entries' : 'observations';
  const ratedOnly = config.excludeUnrated && supportsUnratedExclusion(config);
  const noMatchingGroups = ratedOnly ? 'No rated entries match the current filters'
    : minimum ? `No matching groups with at least ${minimum} ${minimumUnit}` : 'No matching data';
  const photosOnly = !multipleMetrics && config.metric === 'total_video_minutes' && media === 'photos';
  const mediaMessage = photosOnly ? 'Photos only is selected. Include videos in Media to see recorded durations.' : undefined;
  const emptyMessage = issue ?? mediaMessage ?? plotMessage ?? (loading ? undefined
    : (multipleMetrics ? undefined
      : measurementMessage(config, empty, measurements.length > 0 && measurements.every(row => row.metric_val === null)))
      ?? (empty ? noMatchingGroups
        : scatter && !table && !rows.some(hasScatterPoint) ? 'No groups have both measurements' : undefined));
  const note = [...new Set([
    measurementNote(config, filters),
    ...(tableColumns?.map(metric => captureMetricNote(metric, filters)) ?? []),
    durationNote,
    minimum ? `At least ${minimum} ${minimumUnit} per group` : undefined,
    ratedOnly ? 'Unrated excluded' : undefined,
    heatmap && config.metric === 'pct' ? 'Shares use the counts in cells retained by both axes' : undefined,
    emptyIntersection ? 'The selected X and Y categories have no matching cells' : undefined,
    'dataZoom' in option && option.dataZoom ? 'Browse the bars with the row controls, scrollbar or arrow keys' : undefined,
  ])].filter(Boolean).join(' · ');
  const limitedEditTime = !!durationNote && topLimitReached && config.breakdownDim === 'none';
  const limitedShootingDays = config.xDim === 'capture_date' && topLimitReached;
  const topCategories = (limitedEditTime || limitedShootingDays) && config.sortOrder === 'metric_desc'
    || limitedShootingDays && config.sortOrder === 'frequency_desc';
  const limitNote = (limitedEditTime || limitedShootingDays) && !topCategories ? '' : data.limitNote;
  const dateMetric = METRIC_DEFINITIONS[config.metric]?.kind === 'date';
  const summary = scatter ? [scatterSummary(config, rows, media), durationNote].filter(Boolean).join(' · ')
    : table ? `${pagination.total.toLocaleString()} rows` + (note && (tableColumns || minimum || ratedOnly || isActivityMetric(config.metric)
      || durationNote || dateMetric || config.metric === 'median_first_export_days' || config.metric === 'focal_length_35mm_sources') ? ` · ${note}` : '')
    : map || calendar ? '' : formatChartDataSummary(config, rows, heatCells, axes, topCategories)
      + (topCategories ? '' : limitNote) + (note ? ` · ${note}` : '');
  const suggestion = plotLimit && suggestPlotLimit(config, plotLimit.columns, plotLimit.rows);
  return { ...data, limitNote, scatter, table, map, calendar, option, summary, emptyMessage, suggestion, measurementNote: note, toolColumns };
}
