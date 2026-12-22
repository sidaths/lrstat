import type { ExplorerViewConfig } from '../types/photo';
import { dashboardViews } from './chartViews';

const cropScatter: ExplorerViewConfig = {
  chartType: 'scatter',
  xDim: 'lens',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'crop_rate',
  yMetric: 'avg_frame_retained_pct',
  minGroupSize: 10,
  topN: 15,
  sortOrder: 'metric_desc',
  scatterRank: 'cropped',
  hideUnknown: true,
};

export const CROP_SCATTER_VIEWS = [
  { label: 'Table', config: { ...cropScatter, scatterView: 'table' } },
  { label: 'Plot', config: cropScatter },
] satisfies readonly { label: string; config: ExplorerViewConfig }[];

export const CROP_SCATTER_CONFIG = dashboardViews(CROP_SCATTER_VIEWS, 0);
