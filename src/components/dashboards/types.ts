import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';

export interface DashboardProps {
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  onCrossFilter: (patch: Partial<GlobalFilters>) => void;
  onOpenInExplorer: (config: ExplorerChartConfig) => void;
}
