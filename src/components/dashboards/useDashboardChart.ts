import { useMemo } from 'react';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { buildExplorerCardOptions } from '../EChart';
import { useExplorerData } from '../useExplorerData';
import type { DashboardProps } from './types';

export function useDashboardChart(
  config: ExplorerChartConfig,
  filters: GlobalFilters,
  theme: DashboardProps['theme']
) {
  const data = useExplorerData(config, filters);
  const { displayConfig, rows, heatCells } = data;
  const { media } = filters;
  const { option } = useMemo(
    () => buildExplorerCardOptions({ ...displayConfig, media }, rows, heatCells, theme),
    [displayConfig, media, rows, heatCells, theme]
  );
  return { ...data, option };
}
