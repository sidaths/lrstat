import type { ExplorerChartConfig, GlobalFilters, SnapshotMetadata } from '../../types/photo';

export interface DashboardProps {
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  metadata?: SnapshotMetadata | null;
  onCrossFilter: (patch: Partial<GlobalFilters>) => void;
  onOpenInExplorer: (config: ExplorerChartConfig) => void;
}
