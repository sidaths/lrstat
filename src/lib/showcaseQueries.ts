import type { ExplorerChartConfig, ExplorerViewConfig, GlobalFilters } from '../types/photo';
import { createDefaultFilters } from './catalogFilters';
import { dashboardViews, selectChartView } from './chartViews';
import { DEFAULT_EXPLORER_CONFIG, DEVELOP_TOOL_TABLE_CONFIG, OVERVIEW_YEAR_CAMERA } from './explorerOptions';
import { configureExplorer, DEFAULT_GROUP_SIZE } from './explorerRules';

function showcaseQuery(config: Partial<ExplorerChartConfig>, filters?: Partial<GlobalFilters>) {
  return {
    config: configureExplorer({ ...DEFAULT_EXPLORER_CONFIG, ...config }),
    filters: { ...createDefaultFilters(), ...filters },
  };
}

const comparisonCameras = ['Canon EOS 5D Mark IV', 'Sony α7R III'];
const annual: ExplorerViewConfig = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', breakdownDim: 'none' };
const exportsByCamera: ExplorerViewConfig = {
  ...annual, chartType: 'hbar', xDim: 'camera', metric: 'export_events', sortOrder: 'metric_desc', topN: 10,
};
const keywords: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'treemap', xDim: 'keyword', breakdownDim: 'none',
  sortOrder: 'metric_desc', topN: 15,
};
const firstExport: ExplorerViewConfig = { ...annual, metric: 'median_first_export_days' };

export const SHOWCASE_CLUSTERS = {
  filters: createDefaultFilters(),
  gridStepDeg: 1.5,
};

export const SHOWCASE_DEVELOP = { filters: createDefaultFilters() };

export interface ShowcaseBatchRow {
  year: string;
  matching: number;
  covered: number;
  outsideBatches: number;
  includingBatches: number;
}

// Each welcome chart and its sample link use the same query and population.
// Keep the few curated configurations here so the welcome page does not load
// the full Explorer gallery before the user opens a catalog.
export const SHOWCASE_QUERIES = {
  hour: showcaseQuery({ chartType: 'area', xDim: 'hour', breakdownDim: 'none' }),
  picks: showcaseQuery(
    { chartType: 'hbar', xDim: 'lens', breakdownDim: 'none', metric: 'pick_rate', sortOrder: 'metric_desc' },
    { cameras: [comparisonCameras[0]], focalLength35mmBuckets: ['50–69 mm'] }
  ),
  denoise: showcaseQuery(
    { chartType: 'stacked_bar_100', xDim: 'iso_bucket', breakdownDim: 'enhance_type', hideUnknown: false },
    { yearFrom: 2023, yearTo: 2026, editStatus: 'edited' }
  ),
  exports: showcaseQuery(dashboardViews([
    { label: 'Exports', config: exportsByCamera },
    { label: 'Export rate', config: { ...exportsByCamera, metric: 'recorded_export_rate' } },
  ]), { cameras: comparisonCameras }),
  countries: showcaseQuery({ chartType: 'world_map', xDim: 'country', sortOrder: 'metric_desc' }),
  keywords: showcaseQuery(dashboardViews([
    { label: 'Total', config: keywords },
    { label: 'Picks', config: { ...keywords, metric: 'pick_count' } },
  ], 1)),
  yearCamera: { config: OVERVIEW_YEAR_CAMERA, filters: createDefaultFilters() },
  lenses: showcaseQuery({
    chartType: 'scatter', xDim: 'lens', breakdownDim: 'none',
    metric: 'distinct_days', yMetric: 'pick_rate', sortOrder: 'metric_desc', topN: 20,
    minGroupSize: DEFAULT_GROUP_SIZE, showThreshold: true,
  }),
  focal: showcaseQuery({ chartType: 'line', xDim: 'focal_length_35mm_bucket' }, { cameras: comparisonCameras }),
  isoByHour: showcaseQuery({ chartType: 'heatmap', xDim: 'hour', yDim: 'year', metric: 'median_iso' }),
  edits: showcaseQuery(dashboardViews([
    { label: 'Photos', config: annual },
    { label: 'Edits (UTC)', config: { ...annual, metric: 'develop_actions' } },
    { label: 'Exports (UTC)', config: { ...annual, metric: 'export_events' } },
  ], 1)),
  first: showcaseQuery(dashboardViews([
    { label: 'By Capture Year', config: firstExport },
    { label: 'By Shoot', config: { ...firstExport, chartType: 'table', xDim: 'shoot_name', sortOrder: 'frequency_desc' } },
  ])),
  batch: showcaseQuery({ ...DEVELOP_TOOL_TABLE_CONFIG, includeLikelyBatches: true }),
};

export function showcaseExplorerConfig(id: keyof typeof SHOWCASE_QUERIES, viewId?: string): ExplorerChartConfig {
  const { config } = SHOWCASE_QUERIES[id];
  if (id === 'exports' && viewId === 'rate') return selectChartView(config, 1);
  if (id === 'edits' && viewId === 'photos') return selectChartView(config, 0);
  if (id === 'edits' && viewId === 'exports') return selectChartView(config, 2);
  if (id === 'batch' && viewId === 'exclude') return { ...config, includeLikelyBatches: undefined };
  return config;
}
