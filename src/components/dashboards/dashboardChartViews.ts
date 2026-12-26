import { OVERVIEW_YEAR_CAMERA } from '../../lib/explorerOptions';
import { MEDIA_NOUNS } from '../../lib/metricPresentation';
import type { ExplorerViewConfig, GlobalFilters } from '../../types/photo';

type VerticalScale = 'stacked_bar' | 'stacked_bar_100';
type Media = GlobalFilters['media'];

export function yearViews(chartType: VerticalScale) {
  const models = { ...OVERVIEW_YEAR_CAMERA, chartType };
  return [
    { label: 'Models', config: models },
    { label: 'Brands', config: { ...models, breakdownDim: 'camera_brand', topN: 10 } },
    { label: 'Sensor', config: { ...models, breakdownDim: 'sensor_format', topN: 10 } },
  ] satisfies DashboardChartView[];
}

interface DashboardChartView {
  label: string;
  config: ExplorerViewConfig;
}

const ACTIVITY_CONFIG: ExplorerViewConfig = {
  chartType: 'heatmap',
  xDim: 'year',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 50,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

export function activityViews(media: Media) {
  return [
    { label: MEDIA_NOUNS[media], config: ACTIVITY_CONFIG },
    { label: 'Days', config: { ...ACTIVITY_CONFIG, metric: 'distinct_days' } },
    { label: 'Calendar', config: { ...ACTIVITY_CONFIG, chartType: 'calendar' } },
  ] satisfies DashboardChartView[];
}

const TOP_KEYWORDS_CONFIG: ExplorerViewConfig = {
  chartType: 'stacked_hbar',
  xDim: 'keyword',
  yDim: 'month',
  breakdownDim: 'year',
  metric: 'count',
  xTopN: 18,
  topN: 50,
  sortOrder: 'metric_desc',
  hideUnknown: true,
  showUnknownBreakdown: true,
};

export function tagViews(xDim: 'keyword' | 'collection') {
  const byYear = { ...TOP_KEYWORDS_CONFIG, xDim };
  return [
    { label: 'Year', config: byYear },
    { label: 'Flag', config: { ...byYear, breakdownDim: 'pick_label' } },
  ] satisfies DashboardChartView[];
}

export const TOP_COUNTRIES_CONFIG: ExplorerViewConfig = {
  chartType: 'hbar',
  xDim: 'country',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 18,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

export function countryViews(media: Media) {
  return [
    { label: MEDIA_NOUNS[media], config: TOP_COUNTRIES_CONFIG },
    { label: 'Shooting days', config: { ...TOP_COUNTRIES_CONFIG, metric: 'distinct_days' } },
    { label: 'All countries', config: { ...TOP_COUNTRIES_CONFIG, chartType: 'table' } },
  ] satisfies DashboardChartView[];
}

const GPS_BY_YEAR_BASE: Omit<ExplorerViewConfig, 'chartType'> = {
  xDim: 'year',
  yDim: 'month',
  breakdownDim: 'gps_status',
  metric: 'count',
  topN: 5,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

export function gpsYearViews(chartType: VerticalScale) {
  const gps = { ...GPS_BY_YEAR_BASE, chartType };
  return [
    { label: 'GPS', config: gps },
    { label: 'Place names', config: { ...gps, breakdownDim: 'location_source' } },
  ] satisfies DashboardChartView[];
}

const GPS_BREAKDOWN_CONFIG: ExplorerViewConfig = {
  chartType: 'pie',
  xDim: 'gps_status',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 5,
  sortOrder: 'dim_asc',
  hideUnknown: false,
};

export const LOCATION_BREAKDOWN_VIEWS = [
  { label: 'GPS Data', config: GPS_BREAKDOWN_CONFIG },
  { label: 'Location Names', config: { ...GPS_BREAKDOWN_CONFIG, xDim: 'location_source' } },
] satisfies DashboardChartView[];
