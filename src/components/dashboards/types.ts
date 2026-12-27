import type { ExplorerChartConfig, GlobalFilters, GpsViewportBounds, SnapshotMetadata } from '../../types/photo';
import type { DashboardViewKey, ViewSelections } from '../../lib/urlState';

export interface DashboardProps {
  viewSelections?: ViewSelections;
  onSelectView?: (key: DashboardViewKey, index: number) => void;
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  metadata?: SnapshotMetadata | null;
  onCrossFilter: (patch: Partial<GlobalFilters>) => void;
  onAddToDashboard?: (config: ExplorerChartConfig) => (title: string, trigger: HTMLButtonElement) => void;
  onOpenInExplorer: (config: ExplorerChartConfig, bounds?: GpsViewportBounds | null) => void;
}
