import { useMemo } from 'react';
import { formatChartDataSummary } from '../lib/chartOptions';
import { ACTIVITIES, eventType, isActivityMetric } from '../lib/metrics';
import { isMapChart } from '../lib/explorerRules';
import { buildScatterOption, hasScatterPoint, scatterSummary } from '../lib/scatter';
import type { ExplorerChartConfig, GlobalFilters, ResolvedTheme } from '../types/photo';
import { buildExplorerCardOptions } from './EChart';
import { useExplorerData } from './useExplorerData';

function usesDimension(config: ExplorerChartConfig, dimension: ExplorerChartConfig['xDim']) {
  const second = config.chartType === 'heatmap' ? config.yDim : config.breakdownDim;
  return config.xDim === dimension || second === dimension;
}

function measurementNote(config: ExplorerChartConfig): string | undefined {
  const tools = usesDimension(config, 'saved_develop_tool');
  const masks = usesDimension(config, 'saved_mask_type');
  if (isActivityMetric(config.metric)) {
    const summary = ACTIVITIES[eventType(config.metric)].summary;
    const membership = tools && masks ? 'tool and mask type pair' : tools ? 'tool' : masks ? 'mask type' : undefined;
    const detail = membership ? ` · Each event counts once per ${membership} saved at scan time` : '';
    return `${summary} · Date filters use capture dates${detail}`;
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
  if (config.metric.startsWith('median_edit_seconds_')) {
    return 'Estimated from eligible gaps in recorded Develop history';
  }
  if (config.metric === 'recorded_export_rate') return 'Presence of a recorded last export date';
  if (config.metric === 'median_file_size_mb') return 'One recorded measurement per source file';
}

function measurementMessage(config: ExplorerChartConfig, empty: boolean, noValues: boolean) {
  if (empty && usesDimension(config, 'saved_develop_tool')) {
    return 'No saved Develop tools for this selection. Reimport an older snapshot’s Lightroom catalog to add them.';
  }
  if (empty && usesDimension(config, 'saved_mask_type')) return 'No matching saved mask types for this selection.';
  if (empty && config.metric === 'export_events') return 'No dated exports recorded for this selection.';
  if (empty && config.metric === 'develop_actions') return 'No matching dated Develop actions for this selection.';
  if (config.metric === 'recorded_export_rate' && noValues && !empty) {
    return 'Export metadata is unavailable in this snapshot. Reimport the Lightroom catalog to refresh it.';
  }
  if (config.metric === 'median_file_size_mb' && noValues && !empty) return 'No recorded source file sizes for this selection.';
  if (config.metric.startsWith('median_edit_seconds_') && noValues) {
    return 'No photos have enough recorded Develop history for this estimate.';
  }
  if (empty && (config.breakdownDim === 'develop_tool_actions' || config.xDim === 'develop_tool_actions')) {
    return 'No Develop tool history for this selection. Reimport older snapshots to add available history.';
  }
  if (empty && config.xDim === 'exposure_compensation_thirds') return 'No recorded exposure compensation readings.';
  if (empty && config.xDim === 'nonzero_compensation_thirds') return 'No recorded readings outside the zero bin.';
}

// Preview and saved cards must agree about which groups are plotted.
// Keep map rendering in the map card so changing modes preserves its camera.
export function useExplorerPreview(config: ExplorerChartConfig, filters: GlobalFilters, theme: ResolvedTheme) {
  const calendar = config.chartType === 'calendar';
  const data = useExplorerData(config, filters, !calendar);
  const { displayConfig, rows, heatCells, issue, limitNote, pagination, loading } = data;
  const { media } = filters;
  const scatter = config.chartType === 'scatter';
  const table = config.chartType === 'table' || (scatter && config.scatterView === 'table');
  const map = isMapChart(config.chartType);
  const option = useMemo(() => {
    if (issue || table || map || calendar) return {};
    if (scatter) return buildScatterOption(displayConfig, rows, theme, media);
    return buildExplorerCardOptions({ ...displayConfig, media }, rows, heatCells, theme).option;
  }, [displayConfig, rows, heatCells, theme, media, issue, table, map, scatter, calendar]);

  const empty = config.chartType === 'heatmap' ? !heatCells.length : !rows.length;
  const measurements = config.chartType === 'heatmap' ? heatCells : rows;
  const emptyMessage = issue ?? (loading ? undefined
    : measurementMessage(config, empty, measurements.every(row => row.metric_val === null))
      ?? (empty ? 'No matching data'
        : scatter && !table && !rows.some(hasScatterPoint) ? 'No groups have both measurements' : undefined));
  const note = measurementNote(config);
  const summary = scatter ? scatterSummary(config, rows, media)
    : table ? `${pagination.total.toLocaleString()} rows`
    : map || calendar ? '' : formatChartDataSummary(config, rows, heatCells) + limitNote + (note ? ` · ${note}` : '');
  return { ...data, scatter, table, map, calendar, option, summary, emptyMessage, measurementNote: note };
}
