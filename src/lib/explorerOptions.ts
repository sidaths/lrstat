import type { ChartKind, DimensionKey, ExplorerChartConfig, MetricKey, SortOrder } from '../types/photo';
import type { SelectOptionGroup } from './selectDropdownState';
import { CULLING_RATE_LABELS } from './explorerRules';

export const DEFAULT_EXPLORER_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_bar_100',
  xDim: 'year',
  yDim: 'month',
  breakdownDim: 'camera',
  metric: 'count',
  topN: 10,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

export const CHART_TYPE_GROUPS: SelectOptionGroup<ChartKind>[] = [
  {
    id: 'bar',
    label: 'Bar Charts',
    options: [
      { value: 'bar', label: 'Bar (Vertical)', keywords: ['column', 'vertical'] },
      { value: 'hbar', label: 'Bar (Horizontal)', keywords: ['row', 'ranking'] },
      { value: 'stacked_bar', label: 'Stacked Bar (Vertical)', keywords: ['series', 'breakdown'] },
      { value: 'stacked_bar_100', label: '100% Stacked Bar (Vertical)', keywords: ['share', 'percent', 'mix'] },
      { value: 'stacked_hbar', label: 'Stacked Bar (Horizontal)', keywords: ['series', 'breakdown'] },
      { value: 'stacked_hbar_100', label: '100% Stacked Bar (Horizontal)', keywords: ['share', 'percent', 'mix'] },
    ],
  },
  {
    id: 'trend',
    label: 'Trend & Distribution',
    options: [
      { value: 'line', label: 'Line', keywords: ['trend', 'median', 'series'] },
      { value: 'area', label: 'Area', keywords: ['distribution', 'median', 'filled'] },
    ],
  },
  {
    id: 'spatial',
    label: 'Part-to-Whole & Spatial',
    options: [
      { value: 'pie', label: 'Donut / Pie', keywords: ['share', 'proportion', 'ring'] },
      { value: 'treemap', label: 'Treemap', keywords: ['hierarchy', 'proportion'] },
      { value: 'heatmap', label: '2D Heatmap', keywords: ['matrix', 'grid', 'x y'] },
      { value: 'world_map', label: 'World Map', keywords: ['geo', 'country', 'choropleth'] },
    ],
  },
  {
    id: 'data',
    label: 'Raw Data',
    options: [
      { value: 'table', label: 'Data Table', keywords: ['rows', 'csv', 'grid'] },
    ],
  },
];

export const DIMENSION_GROUPS: SelectOptionGroup<DimensionKey>[] = [
  {
    id: 'time',
    label: 'Time & Cadence',
    options: [
      { value: 'year', label: 'Year', keywords: ['annual', 'timeline'] },
      { value: 'year_month', label: 'Year-Month', keywords: ['monthly', 'timeline'] },
      { value: 'month', label: 'Month of Year', keywords: ['seasonal', 'calendar'] },
      { value: 'day_of_week', label: 'Day of Week', keywords: ['weekday', 'weekend'] },
      { value: 'hour', label: 'Hour of Day', keywords: ['time', 'cadence', '24h'] },
    ],
  },
  {
    id: 'camera',
    label: 'Camera & Sensor',
    options: [
      { value: 'camera', label: 'Camera Model', keywords: ['body', 'model'] },
      { value: 'camera_brand', label: 'Camera Brand', keywords: ['make', 'manufacturer'] },
      { value: 'sensor_format', label: 'Sensor Format', keywords: ['full frame', 'aps-c', 'mft'] },
      { value: 'camera_type', label: 'Camera Type', keywords: ['mirrorless', 'dslr', 'phone'] },
      { value: 'camera_mount', label: 'Lens Mount', keywords: ['mount', 'ef', 'rf', 'fe'] },
      { value: 'crop_factor', label: 'Crop Factor', keywords: ['multiplier', 'sensor'] },
    ],
  },
  {
    id: 'optics',
    label: 'Lens & Optics',
    options: [
      { value: 'lens', label: 'Lens', keywords: ['glass', 'optic'] },
      { value: 'lens_brand', label: 'Lens Brand', keywords: ['sigma', 'tamron', 'zeiss'] },
      { value: 'focal_length_35mm_bucket', label: 'Focal Length (35mm)', keywords: ['wide', 'telephoto', 'equivalent'] },
      { value: 'focal_length_bucket', label: 'Focal Length (Actual)', keywords: ['mm', 'native'] },
      { value: 'aperture_bucket', label: 'Aperture Bucket', keywords: ['f-stop', 'f/', 'iris'] },
      { value: 'aperture_35mm_bucket', label: 'Aperture (35mm DoF Eq.)', keywords: ['dof', 'depth of field', 'equivalent'] },
    ],
  },
  {
    id: 'exposure',
    label: 'Exposure',
    options: [
      { value: 'shutter_bucket', label: 'Shutter Speed Bucket', keywords: ['exposure', 'seconds'] },
      { value: 'iso_bucket', label: 'ISO Bucket', keywords: ['sensitivity', 'gain'] },
    ],
  },
  {
    id: 'location',
    label: 'Location & Folders',
    options: [
      { value: 'country', label: 'Country', keywords: ['travel', 'nation', 'geo'] },
      { value: 'state', label: 'State / Region', keywords: ['province', 'geo'] },
      { value: 'city', label: 'City', keywords: ['town', 'place', 'geo'] },
      { value: 'gps_status', label: 'GPS Status', keywords: ['coordinates', 'geotag'] },
      { value: 'location_source', label: 'Location Source', keywords: ['lightroom', 'offline', 'natural earth'] },
      { value: 'shoot_name', label: 'Shoot / Trip Folder', keywords: ['trip', 'session', 'event'] },
      { value: 'root_folder', label: 'Root Folder', keywords: ['directory', 'disk', 'path'] },
    ],
  },
  {
    id: 'culling',
    label: 'Culling & File',
    options: [
      { value: 'file_format', label: 'File Format', keywords: ['raw', 'dng', 'jpeg', 'cr3'] },
      { value: 'rating', label: 'Star Rating', keywords: ['stars', 'favorite'] },
      { value: 'pick_label', label: 'Pick Flag', keywords: ['picked', 'rejected', 'flag'] },
      { value: 'color_label', label: 'Color Label', keywords: ['red', 'yellow', 'green', 'blue'] },
      { value: 'orientation', label: 'Orientation', keywords: ['portrait', 'landscape', 'square'] },
    ],
  },
  {
    id: 'develop',
    label: 'Develop & AI',
    options: [
      { value: 'edit_status', label: 'Edit Status', keywords: ['edited', 'unedited'] },
      { value: 'edit_state', label: 'Develop State', keywords: ['adjusted', 'reset', 'untouched'] },
      { value: 'merge_type', label: 'Photo Merge (HDR/Pano)', keywords: ['hdr', 'panorama', 'stitch'] },
      { value: 'retouch_type', label: 'Retouch / Generative Tool', keywords: ['heal', 'clone', 'generative'] },
      { value: 'enhance_type', label: 'AI Enhance / Denoise', keywords: ['denoise', 'super resolution'] },
      { value: 'white_balance', label: 'White Balance', keywords: ['as shot', 'custom', 'wb'] },
      { value: 'process_version', label: 'Process Version', keywords: ['pv', 'engine'] },
      { value: 'crop_status', label: 'Crop Status', keywords: ['cropped', 'uncropped', 'aspect'] },
    ],
  },
  {
    id: 'organization',
    label: 'Tags & Collections',
    options: [
      { value: 'keyword', label: 'Keyword (UNNEST)', keywords: ['tag', 'iptc'] },
      { value: 'collection', label: 'Collection (UNNEST)', keywords: ['album', 'set'] },
    ],
  },
];

export const BREAKDOWN_GROUPS: SelectOptionGroup<DimensionKey | 'none'>[] = [
  {
    id: 'none',
    label: 'Series Mode',
    options: [
      { value: 'none', label: 'None (Single Series)', keywords: ['single', 'total', 'flat'] },
    ],
  },
  ...DIMENSION_GROUPS,
];

export const METRIC_GROUPS: SelectOptionGroup<MetricKey>[] = [
  {
    id: 'volume',
    label: 'Volume & Activity',
    options: [
      { value: 'count', label: 'Photo Count', keywords: ['total', 'shots', 'number'] },
      { value: 'pct', label: '% of Total', keywords: ['percent', 'share', 'ratio'] },
      { value: 'cumulative', label: 'Cumulative Count', keywords: ['running total', 'growth'] },
      { value: 'distinct_days', label: 'Distinct Shooting Days', keywords: ['active days', 'calendar'] },
      { value: 'total_megapixels', label: 'Total Megapixels (MP)', keywords: ['resolution', 'pixels'] },
    ],
  },
  {
    id: 'culling',
    label: 'Culling & Quality',
    options: [
      { value: 'pick_rate', label: CULLING_RATE_LABELS.pick_rate, keywords: ['flag', 'picked', 'selection'] },
      { value: 'rated_3_plus_rate', label: CULLING_RATE_LABELS.rated_3_plus_rate, keywords: ['stars', 'rating', 'rate'] },
    ],
  },
  {
    id: 'exif',
    label: 'Exposure & Optics',
    options: [
      { value: 'avg_iso', label: 'Average ISO', keywords: ['sensitivity', 'mean'] },
      { value: 'median_iso', label: 'Median ISO', keywords: ['sensitivity', 'middle'] },
      { value: 'avg_focal_length_35mm', label: 'Average Focal Length (35mm)', keywords: ['equivalent', 'mm'] },
      { value: 'avg_focal_length', label: 'Average Focal Length (Actual)', keywords: ['native', 'mm'] },
      { value: 'avg_crop_factor', label: 'Average Crop Factor', keywords: ['sensor', 'multiplier'] },
      { value: 'avg_aperture', label: 'Average Aperture (f/)', keywords: ['f-stop', 'actual'] },
      { value: 'avg_aperture_35mm', label: 'Average Aperture (35mm DoF Eq.)', keywords: ['dof', 'equivalent'] },
    ],
  },
];

export const SORT_ORDER_GROUPS: SelectOptionGroup<SortOrder>[] = [
  {
    id: 'metric',
    label: 'By Metric Value',
    options: [
      { value: 'metric_desc', label: 'Metric Descending', keywords: ['highest', 'top'] },
      { value: 'metric_asc', label: 'Metric Ascending', keywords: ['lowest', 'bottom'] },
    ],
  },
  {
    id: 'dimension',
    label: 'By Dimension Order',
    options: [
      { value: 'dim_asc', label: 'Dimension Ascending', keywords: ['chronological', 'a-z', 'ascending'] },
      { value: 'dim_desc', label: 'Dimension Descending', keywords: ['reverse', 'z-a', 'newest'] },
    ],
  },
];

export const DIMENSION_LABELS = new Map<DimensionKey, string>(
  DIMENSION_GROUPS.flatMap((g) => g.options.map((o) => [o.value, o.label]))
);

export const METRIC_LABELS = new Map<MetricKey, string>(
  METRIC_GROUPS.flatMap((g) => g.options.map((o) => [o.value, o.label]))
);

// Keep URL validation in sync with the choices available in the editor.
function values<T extends string>(groups: SelectOptionGroup<T>[]): readonly T[] {
  return groups.flatMap(group => group.options.map(option => option.value));
}

export const CHART_TYPES = values(CHART_TYPE_GROUPS);
export const DIMENSIONS = values(DIMENSION_GROUPS);
export const METRICS = values(METRIC_GROUPS);
export const SORT_ORDERS = values(SORT_ORDER_GROUPS);
