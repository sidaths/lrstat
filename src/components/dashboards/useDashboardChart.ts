import { useMemo } from 'react';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { buildExplorerCardOptions } from '../EChart';
import { useExplorerData } from '../useExplorerData';
import type { DashboardProps } from './types';

export const DASHBOARD_CHART_ERROR = 'Unable to load chart data';

export function useDashboardChart(
  config: ExplorerChartConfig,
  filters: GlobalFilters,
  theme: DashboardProps['theme']
) {
  const data = useExplorerData(config, filters, true, DASHBOARD_CHART_ERROR);
  const { displayConfig, rows, heatCells } = data;
  const { media } = filters;
  const { option } = useMemo(
    () => buildExplorerCardOptions({ ...displayConfig, media }, rows, heatCells, theme),
    [displayConfig, media, rows, heatCells, theme]
  );
  return { ...data, option };
}
