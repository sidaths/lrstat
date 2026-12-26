import { useMemo } from 'react';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { heatmapDisplayAxes } from '../../lib/chartOptions';
import { buildExplorerCardOptions } from '../EChart';
import { useExplorerData } from '../useExplorerData';
import type { DashboardProps } from './types';

export const DASHBOARD_CHART_ERROR = 'Unable to load chart data';

export function useDashboardChart(
  config: ExplorerChartConfig,
  filters: GlobalFilters,
  theme: DashboardProps['theme'],
  { fillClockHours }: Pick<Parameters<typeof buildExplorerCardOptions>[0], 'fillClockHours'> = {},
) {
  const data = useExplorerData(config, filters, true, DASHBOARD_CHART_ERROR);
  const { displayConfig, rows, heatCells, heatmap } = data;
  const { media } = filters;
  const { option, emptyMessage } = useMemo(
    () => buildExplorerCardOptions({ ...displayConfig, media, fillClockHours }, rows, heatCells, theme,
      heatmap && heatmapDisplayAxes(displayConfig, heatmap)),
    [displayConfig, media, rows, heatCells, heatmap, theme, fillClockHours]
  );
  return { ...data, option, issue: data.issue ?? emptyMessage };
}
