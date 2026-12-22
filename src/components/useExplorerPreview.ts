import { useMemo } from 'react';
import { formatChartDataSummary } from '../lib/chartOptions';
import { isMapChart } from '../lib/explorerRules';
import type { ExplorerChartConfig, GlobalFilters, ResolvedTheme } from '../types/photo';
import { buildExplorerCardOptions } from './EChart';
import { useExplorerData } from './useExplorerData';

// Preview and saved cards must agree about which groups are plotted.
// Keep map rendering in the map card so changing modes preserves its camera.
export function useExplorerPreview(config: ExplorerChartConfig, filters: GlobalFilters, theme: ResolvedTheme) {
  const data = useExplorerData(config, filters);
  const { displayConfig, rows, heatCells, issue, limitNote, pagination, loading } = data;
  const { media } = filters;
  const table = config.chartType === 'table';
  const map = isMapChart(config.chartType);
  const option = useMemo(() => {
    if (issue || table || map) return {};
    return buildExplorerCardOptions({ ...displayConfig, media }, rows, heatCells, theme).option;
  }, [displayConfig, rows, heatCells, theme, media, issue, table, map]);

  const empty = config.chartType === 'heatmap' ? !heatCells.length : !rows.length;
  const emptyMessage = issue ?? (!loading && empty ? 'No matching data' : undefined);
  const summary = table ? `${pagination.total.toLocaleString()} rows`
    : map ? '' : formatChartDataSummary(config, rows, heatCells) + limitNote;
  return { ...data, table, map, option, summary, emptyMessage };
}
