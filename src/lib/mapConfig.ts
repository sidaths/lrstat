import { dashboardViews } from './chartViews';
import type { ExplorerViewConfig } from '../types/photo';

export const WORLD_PHOTO_MAP: ExplorerViewConfig = {
  chartType: 'world_map',
  xDim: 'country',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 50,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

export const WORLD_PHOTO_COVERAGE = dashboardViews([
  { label: 'Countries', config: WORLD_PHOTO_MAP },
  { label: 'Clusters', config: { ...WORLD_PHOTO_MAP, chartType: 'gps_clusters' } },
]);
