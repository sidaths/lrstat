import { useMemo } from 'react';
import { formatChartDataSummary } from '../lib/chartOptions';
import { isMapChart } from '../lib/explorerRules';
import { buildScatterOption, hasScatterPoint, scatterSummary } from '../lib/scatter';
import type { ExplorerChartConfig, GlobalFilters, ResolvedTheme } from '../types/photo';
import { buildExplorerCardOptions } from './EChart';
import { useExplorerData } from './useExplorerData';

// Preview and saved cards must agree about which groups are plotted.
// Keep map rendering in the map card so changing modes preserves its camera.
export function useExplorerPreview(config: ExplorerChartConfig, filters: GlobalFilters, theme: ResolvedTheme) {
  const data = useExplorerData(config, filters);
  const { displayConfig, rows, heatCells, issue, limitNote, pagination, loading } = data;
  const { media } = filters;
  const scatter = config.chartType === 'scatter';
  const table = config.chartType === 'table' || (scatter && config.scatterView === 'table');
  const map = isMapChart(config.chartType);
  const option = useMemo(() => {
    if (issue || table || map) return {};
    if (scatter) return buildScatterOption(displayConfig, rows, theme, media);
    return buildExplorerCardOptions({ ...displayConfig, media }, rows, heatCells, theme).option;
  }, [displayConfig, rows, heatCells, theme, media, issue, table, map, scatter]);

  const empty = config.chartType === 'heatmap' ? !heatCells.length : !rows.length;
  const emptyMessage = issue ?? (loading ? undefined : empty ? 'No matching data'
    : scatter && !table && !rows.some(hasScatterPoint) ? 'No groups have both measurements' : undefined);
  const summary = scatter ? scatterSummary(config, rows, media)
    : table ? `${pagination.total.toLocaleString()} rows`
    : map ? '' : formatChartDataSummary(config, rows, heatCells) + limitNote;
  return { ...data, scatter, table, map, option, summary, emptyMessage };
}
