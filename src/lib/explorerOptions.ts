import {
  CALENDAR_BREAKDOWNS,
  type CalendarBreakdown, type ChartKind, type DimensionKey, type ExplorerChartConfig,
  type MetricKey, type SeriesOrder, type SortOrder,
} from '../types/photo';
import type { SelectOptionGroup } from './selectDropdownState';
import { EVENT_COUNTS, isActivityMetric, METRIC_DEFINITIONS } from './metrics';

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

export const OVERVIEW_YEAR_CAMERA: ExplorerChartConfig = {
  xDim: 'year',
  yDim: 'month',
  breakdownDim: 'camera',
  metric: 'count',
  chartType: 'stacked_bar',
  topN: 10,
  sortOrder: 'dim_asc',
  hideUnknown: false,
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
      { value: 'calendar', label: 'Calendar', keywords: ['activity', 'daily', 'shooting', 'develop', 'export'] },
      { value: 'scatter', label: 'Scatter Plot', keywords: ['comparison', 'points', 'correlation', 'crop'] },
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
      { value: 'gps_clusters', label: 'GPS Clusters', keywords: ['geo', 'locations', 'coordinates', 'map'] },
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
      {
        value: 'develop_tool', label: 'Develop Tool', keywords: ['slider', 'operation', 'clarity', 'history'],
        description: 'Group Develop actions by the tool used for each edit',
      },
    ],
  },
  {
    id: 'photo-dates', label: 'Photo Dates',
    options: [
      { value: 'capture_year', label: 'Capture Year', description: 'Year the photo was taken on the camera clock' },
      {
        value: 'last_export_month', label: 'Last Export Month (UTC)', keywords: ['monthly', 'output'],
        description: 'Year and month of the latest export recorded for each item',
      },
      {
        value: 'last_export_date', label: 'Last Export Date (UTC)', keywords: ['day', 'output'],
        description: 'Day of the latest export recorded for each item',
      },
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
      {
        value: 'lens_brand_source', label: 'Lens Brand Source',
        keywords: ['provenance', 'inferred', 'confirmed', 'cleanup', 'unresolved'],
        description: 'How the lens brand was identified',
      },
      { value: 'lens_type', label: 'Lens Type', keywords: ['prime', 'zoom', 'fixed'] },
      { value: 'lens_speed_class', label: 'Lens Speed (Max Aperture)', keywords: ['fast', 'bright', 'f/1.4', 'f/2.8', 'slow'] },
      { value: 'lens_aperture_type', label: 'Aperture Type', keywords: ['constant', 'variable', 'zoom'] },
      { value: 'lens_focal_class', label: 'Primary Focal Class', keywords: ['wide', 'standard', 'portrait', 'telephoto'] },
      { value: 'lens_focal_coverage', label: 'Focal Coverage (Overlap)', keywords: ['zoom', 'range', 'overlap', 'wide', 'telephoto'] },
      {
        value: 'lens_trait', label: 'Lens Trait',
        keywords: ['macro', 'stabilized', 'is', 'vr', 'oss', 'tilt-shift', 'teleconverter',
          'fisheye', 'panoramic', 'variable aperture'],
      },
      { value: 'focal_length_35mm_bucket', label: 'Focal Length (35mm)', keywords: ['wide', 'telephoto', 'equivalent'] },
      {
        value: 'focal_length_35mm_source', label: 'Focal Length (35mm) Source',
        keywords: ['provenance', 'exif', 'native', 'database', 'override', 'equivalent'],
        description: 'Recorded in EXIF or calculated with a crop factor',
      },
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
      {
        value: 'exposure_compensation', label: 'Exposure Compensation', keywords: ['bias', 'ev', 'stops', 'xmp'],
        description: 'Negative, zero or positive compensation at capture',
      },
      {
        value: 'exposure_compensation_thirds', label: 'Exposure Compensation (⅓ EV)', keywords: ['bias', 'stops', 'xmp'],
        description: 'Recorded compensation rounded to the nearest third of a stop',
      },
      {
        value: 'nonzero_compensation_thirds', label: 'Nonzero Compensation (⅓ EV)', keywords: ['bias', 'stops', 'xmp'],
        description: 'Recorded compensation in third-stop bins, excluding the zero bin',
      },
      { value: 'exposure_program', label: 'Exposure Program', keywords: ['manual', 'priority', 'mode', 'xmp'] },
      { value: 'metering_mode', label: 'Metering Mode', keywords: ['spot', 'pattern', 'average', 'xmp'] },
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
      { value: 'file_format', label: 'File Format', keywords: ['raw', 'dng', 'jpeg'] },
      { value: 'file_extension', label: 'File Extension', keywords: ['raw', 'arw', 'nef', 'cr2', 'cr3', 'dng', 'mp4'] },
      {
        value: 'is_virtual_copy', label: 'Copy Status',
        keywords: ['original', 'virtual copy', 'duplicate'],
        description: 'Select “Include virtual copies” in Media to compare both groups',
      },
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
      {
        value: 'saved_mask_type', label: 'Saved Mask Type',
        keywords: ['masks', 'ai', 'people', 'subject', 'objects', 'sky', 'landscape', 'background', 'brush', 'gradient', 'range'],
        description: 'Mask types recorded in the saved edit. Each item counts once per type.',
      },
      {
        value: 'saved_develop_tool', label: 'Saved Develop Tool',
        keywords: ['active', 'adjustment', 'final', 'global', 'local', 'texture', 'dehaze', 'clarity', 'point color'],
        description: 'Active global and local adjustments in the settings at scan time. Each photo counts once per tool.',
      },
      {
        value: 'develop_tool_actions', label: 'Develop Tool Actions', keywords: ['history', 'intensity', 'edits'],
        description: 'Recognized Develop tool actions outside likely batches, per photo with a history summary',
      },
      { value: 'merge_type', label: 'Photo Merge (HDR/Pano)', keywords: ['hdr', 'panorama', 'stitch'] },
      { value: 'retouch_type', label: 'Retouch / Generative Tool', keywords: ['heal', 'clone', 'generative'] },
      { value: 'enhance_type', label: 'AI Enhance / Denoise', keywords: ['denoise', 'super resolution'] },
      { value: 'white_balance', label: 'White Balance', keywords: ['as shot', 'custom', 'wb'] },
      { value: 'process_version', label: 'Process Version', keywords: ['pv', 'engine'] },
      { value: 'crop_status', label: 'Crop Status', keywords: ['cropped', 'uncropped', 'aspect'] },
      {
        value: 'has_profile_corrections', label: 'Lens Profile Corrections',
        keywords: ['optics', 'lens correction', 'distortion', 'vignette'],
        description: 'Whether Lightroom recorded profile corrections as enabled',
      },
      {
        value: 'has_ca_removal', label: 'Chromatic Aberration Removal',
        keywords: ['optics', 'ca', 'lens correction', 'color fringing', 'defringe'],
        description: 'Whether Lightroom recorded this setting as enabled',
      },
    ],
  },
  {
    id: 'organization',
    label: 'Tags & Collections',
    options: [
      { value: 'keyword', label: 'Keyword', keywords: ['unnest', 'tag', 'iptc'] },
      { value: 'collection', label: 'Collection', keywords: ['unnest', 'album', 'set'] },
      {
        value: 'has_faces', label: 'Face Records',
        keywords: ['people', 'faces', 'face recognition', 'detected'],
        description: 'Whether Lightroom saved any face records for each entry',
      },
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

const calendarGroups = DIMENSION_GROUPS.map(group => ({
  ...group,
  options: group.options.flatMap(option => {
    if (option.value === 'develop_tool') return []; // Offered with availability checks below.
    const value = CALENDAR_BREAKDOWNS.find(dimension => dimension === option.value);
    return value ? [{ ...option, value }] : [];
  }),
})).filter(group => group.options.length);

export function calendarBreakdownGroups(
  developing: boolean, hasTools: boolean,
): SelectOptionGroup<CalendarBreakdown | 'auto'>[] {
  return [
    {
      id: 'calendar-breakdown', label: 'Cell Details',
      options: [
        { value: 'auto', label: 'Automatic', description: 'Develop Tool when available for Develop Actions, otherwise Country' },
        { value: 'none', label: 'None' },
        {
          value: 'develop_tool', label: 'Develop Tool', disabled: !developing || !hasTools,
          keywords: ['operation', 'action', 'edit'],
          description: !developing ? 'Switch the calendar to Develop Actions'
            : !hasTools ? 'This snapshot does not include tools by hour' : 'Recorded actions by tool',
        },
      ],
    },
    ...calendarGroups,
  ];
}

function metricOption(value: MetricKey, keywords: string[]) {
  return { value, label: METRIC_DEFINITIONS[value].label, keywords };
}

export const CROP_METRICS: SelectOptionGroup<MetricKey> = {
  id: 'crop', label: 'Crop & Framing',
  options: [
    metricOption('crop_rate', ['cropping', 'percent']),
    metricOption('avg_frame_retained_pct', ['cropping', 'retention']),
    metricOption('cropped_count', ['cropping', 'total']),
  ],
};

export const METRIC_GROUPS: SelectOptionGroup<MetricKey>[] = [
  {
    id: 'volume',
    label: 'Volume & Activity',
    options: [
      metricOption('count', ['total', 'shots', 'number']),
      metricOption('pct', ['% of total', 'percent', 'share', 'ratio']),
      metricOption('cumulative', ['running total', 'growth']),
      metricOption('distinct_days', ['active days', 'calendar']),
      metricOption('total_megapixels', ['resolution', 'pixels']),
      {
        ...metricOption('total_file_size_mb', ['storage', 'bytes', 'disk', 'total']),
        description: 'Sum of known catalog sizes, counting each source file once per group',
      },
      {
        ...metricOption('median_file_size_mb', ['storage', 'bytes', 'typical', 'extension']),
        description: 'Median of known catalog sizes, counting each source file once per group',
      },
    ],
  },
  {
    id: 'culling',
    label: 'Culling & Quality',
    options: [
      metricOption('pick_rate', ['flag', 'picked', 'selection']),
      metricOption('rated_3_plus_rate', ['stars', 'rating', 'rate']),
      {
        ...metricOption('recorded_export_rate', ['output', 'delivery', 'share']),
        description: 'Share of matching items with a recorded last export date',
      },
    ],
  },
  {
    id: 'exif',
    label: 'Exposure & Optics',
    options: [
      metricOption('avg_iso', ['sensitivity', 'mean']),
      metricOption('median_iso', ['sensitivity', 'middle']),
      metricOption('avg_focal_length_35mm', ['equivalent', 'mm']),
      metricOption('avg_focal_length', ['native', 'mm']),
      metricOption('avg_crop_factor', ['sensor', 'multiplier']),
      metricOption('avg_aperture', ['f-stop', 'actual']),
      metricOption('avg_aperture_35mm', ['dof', 'equivalent']),
    ],
  },
  {
    id: 'develop',
    label: 'Develop',
    options: [
      {
        ...metricOption('edited_rate', ['adjusted', 'develop', 'share', 'percent']),
        description: 'Share of matching entries marked edited in Lightroom',
      },
      ...(['median_edit_seconds_60', 'median_edit_seconds_120', 'median_edit_seconds_300'] as const).map(metric => ({
        ...metricOption(metric, ['history', 'duration', 'timing']),
        description: 'Median among photos with enough recorded history to estimate a duration at this maximum gap',
      })),
    ],
  },
];

const METRIC_ORDER: SelectOptionGroup<SortOrder> = {
  id: 'metric', label: 'By Metric Value',
  options: [
    { value: 'metric_desc', label: 'Metric Descending', keywords: ['highest', 'top'] },
    { value: 'metric_asc', label: 'Metric Ascending', keywords: ['lowest', 'bottom'] },
  ],
};

// Only describe text sorts as alphabetic. Ranges and calendar labels
// follow their underlying values, and some categories have a fixed order.
const NAME_DIMENSIONS = new Set<DimensionKey>([
  'camera', 'camera_brand', 'camera_type', 'camera_mount', 'lens', 'lens_brand', 'lens_trait',
  'lens_brand_source', 'focal_length_35mm_source', 'exposure_program', 'metering_mode',
  'country', 'state', 'city', 'shoot_name', 'root_folder', 'file_format', 'file_extension', 'color_label',
  'orientation', 'edit_status', 'merge_type', 'retouch_type', 'enhance_type', 'white_balance',
  'crop_status', 'keyword', 'collection', 'has_profile_corrections', 'has_ca_removal',
  'has_faces', 'is_virtual_copy', 'develop_tool', 'saved_mask_type', 'saved_develop_tool',
]);

export function hasAlphabeticOrder(dimension: DimensionKey | 'none'): boolean {
  return dimension !== 'none' && NAME_DIMENSIONS.has(dimension);
}

function dimensionLabels(dimension: DimensionKey | 'none') {
  if (hasAlphabeticOrder(dimension)) return ['Alphabetic A–Z', 'Alphabetic Z–A'];
  if (dimension === 'year' || dimension === 'capture_year' || dimension === 'year_month' ||
      dimension === 'last_export_month' || dimension === 'last_export_date') return ['Oldest first', 'Newest first'];
  return ['Ascending', 'Descending'];
}

function frequencyOrder(useMetric: boolean): SelectOptionGroup<SortOrder> {
  return {
    id: 'frequency', label: 'By Frequency',
    options: [
      {
        value: useMetric ? 'metric_desc' : 'frequency_desc', label: 'Most frequent first',
        keywords: ['count', 'volume', 'top', 'descending'],
      },
      {
        value: useMetric ? 'metric_asc' : 'frequency_asc', label: 'Least frequent first',
        keywords: ['count', 'volume', 'ascending'],
      },
    ],
  };
}

function dimensionOrder(xDim: DimensionKey | 'none'): SelectOptionGroup<SortOrder> {
  const [ascending, descending] = dimensionLabels(xDim);
  return {
    id: 'dimension', label: 'By Dimension',
    options: [
      { value: 'dim_asc', label: ascending, keywords: ['chronological', 'a-z', 'ascending'] },
      { value: 'dim_desc', label: descending, keywords: ['reverse', 'z-a', 'descending'] },
    ],
  };
}

export function primaryOrderGroups({ xDim, metric }: ExplorerChartConfig): SelectOptionGroup<SortOrder>[] {
  const dimension = dimensionOrder(xDim);
  const kind = METRIC_DEFINITIONS[metric]?.kind;
  if (kind === 'running') return [dimension];
  if (kind === 'count' || kind === 'share') return [frequencyOrder(true), dimension];
  return [METRIC_ORDER, frequencyOrder(false), dimension];
}

export function seriesOrderGroups(dimension: ExplorerChartConfig['breakdownDim']): SelectOptionGroup<SeriesOrder>[] {
  const [ascending, descending] = dimensionLabels(dimension);
  return [{
    id: 'series-order', label: 'Series Order',
    options: [
      { value: 'dim_asc', label: ascending },
      { value: 'dim_desc', label: descending },
      { value: 'frequency', label: 'Most frequent first' },
    ],
  }];
}

export const DIMENSION_LABELS = new Map<DimensionKey, string>(
  DIMENSION_GROUPS.flatMap((g) => g.options.map((o) => [o.value, o.label]))
);

export function dimensionLabel(dim: DimensionKey, metric: MetricKey): string {
  const label = DIMENSION_LABELS.get(dim) ?? dim;
  if (!isActivityMetric(metric) || !['year', 'year_month', 'month', 'day_of_week', 'hour'].includes(dim)) return label;
  return `${metric === 'export_events' ? 'Export' : 'Edit'} ${label} (UTC)`;
}

export function dimensionGroups<T extends DimensionKey | 'none'>(
  groups: SelectOptionGroup<T>[], metric: MetricKey, hasTools: boolean,
): SelectOptionGroup<T>[] {
  return groups.map(group => {
    if (group.id === 'photo-dates') {
      return isActivityMetric(metric) ? group : { ...group, options: group.options.filter(o => o.value !== 'capture_year') };
    }
    if (group.id !== 'time') return group;
    const label = metric === 'develop_actions' ? 'Develop Event' : metric === 'export_events' ? 'Export Event' : group.label;
    const options = group.options.filter(o => o.value !== 'develop_tool' || metric === 'develop_actions').map(option => {
      if (option.value === 'develop_tool' && !hasTools) {
        return { ...option, disabled: true, description: 'Reimport the catalog for dated tools' };
      }
      return option.value === 'none' ? option : { ...option, label: dimensionLabel(option.value, metric) };
    });
    return { ...group, label, options };
  });
}

// Keep URL validation in sync with the choices available in the editor.
function values<T extends string>(groups: SelectOptionGroup<T>[]): readonly T[] {
  return groups.flatMap(group => group.options.map(option => option.value));
}

export const CHART_TYPES = values(CHART_TYPE_GROUPS);
export const DIMENSIONS = values(DIMENSION_GROUPS);
// Keep a saved axis editable until the user chooses a new one. It must
// never be offered by a picker or reach a query (see chartIssue).
export const RETIRED_PROJECTION = 'lens_projection' as DimensionKey;
export const READABLE_DIMENSIONS = [...DIMENSIONS, RETIRED_PROJECTION];
export const METRICS = [...values(METRIC_GROUPS), EVENT_COUNTS.develop, EVENT_COUNTS.exports];
export const SORT_ORDERS = values([METRIC_ORDER, frequencyOrder(false), dimensionOrder('none')]);
