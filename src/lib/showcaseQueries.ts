import type { ExplorerChartConfig, GlobalFilters } from '../types/photo';
import { DEFAULT_EXPLORER_CONFIG, OVERVIEW_YEAR_CAMERA } from './explorerOptions';
import { configureExplorer } from './explorerRules';
import { createDefaultFilters } from './sqlQueryBuilder';

function showcaseQuery(config: Partial<ExplorerChartConfig>, filters?: Partial<GlobalFilters>) {
  return {
    config: configureExplorer({ ...DEFAULT_EXPLORER_CONFIG, ...config }),
    filters: { ...createDefaultFilters(), ...filters },
  };
}

const comparisonCameras = ['Canon EOS 5D Mark IV', 'Sony α7R III'];

export const SHOWCASE_CLUSTERS = {
  filters: createDefaultFilters(),
  gridStepDeg: 1.5,
};

export const SHOWCASE_DEVELOP = { filters: createDefaultFilters() };

// Each welcome chart and its sample link use the same query and population.
export const SHOWCASE_QUERIES = {
  yearCamera: { config: OVERVIEW_YEAR_CAMERA, filters: createDefaultFilters() },
  hour: showcaseQuery({ chartType: 'area', xDim: 'hour', breakdownDim: 'none' }),
  isoByHour: showcaseQuery({ chartType: 'heatmap', xDim: 'hour', yDim: 'year', metric: 'median_iso' }),
  countries: showcaseQuery({ chartType: 'world_map', xDim: 'country', sortOrder: 'metric_desc' }),
  locations: showcaseQuery({ chartType: 'pie', xDim: 'location_source', sortOrder: 'metric_desc' }),
  picks: showcaseQuery(
    { chartType: 'hbar', xDim: 'lens', breakdownDim: 'none', metric: 'pick_rate', sortOrder: 'metric_desc' },
    { cameras: ['Canon EOS 5D Mark IV'], focalLength35mmBuckets: ['50–69 mm'] }
  ),
  ratings: showcaseQuery(
    { chartType: 'treemap', xDim: 'rating', sortOrder: 'metric_desc' },
    { editStatus: 'edited' }
  ),
  denoise: showcaseQuery(
    { chartType: 'stacked_bar_100', xDim: 'iso_bucket', breakdownDim: 'enhance_type', hideUnknown: false },
    { yearFrom: 2023, yearTo: 2026, editStatus: 'edited' }
  ),
  cameras: showcaseQuery({ chartType: 'stacked_bar' }, { cameras: comparisonCameras }),
  focal: showcaseQuery({ chartType: 'line', xDim: 'focal_length_35mm_bucket' }, { cameras: comparisonCameras }),
};
