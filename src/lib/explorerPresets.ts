import { WORLD_PHOTO_COVERAGE, WORLD_PHOTO_MAP } from './mapConfig';
import { CROP_SCATTER_VIEWS } from './scatterConfig';
import type { ActivityType, ExplorerChartConfig, ExplorerViewConfig } from '../types/photo';
import {
  CHART_TYPE_GROUPS, DEFAULT_EXPLORER_CONFIG, DEVELOP_TOOL_KEYWORDS, DEVELOP_TOOL_TABLE_CONFIG, DEVELOP_TOOL_TABLE_TITLE,
  dimensionLabel,
} from './explorerOptions';
import { dashboardViews, selectChartView } from './chartViews';
import { DEFAULT_GROUP_SIZE } from './explorerRules';
import { explorerPanelKey } from './urlState';
import { explorerSubject } from './explorerSubjects';
import { developToolLabel } from './developToolLabels';
import { SAVED_DEVELOP_TOOLS } from './savedDevelopTools';
import { ACTIVITIES, METRIC_DEFINITIONS } from './metrics';

export interface ExplorerPreset {
  label: string;
  config: ExplorerChartConfig;
  keywords?: readonly string[];
}

export const PRESETS_PER_PAGE = 10;

const SENSOR_FORMATS_BY_YEAR: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG,
  breakdownDim: 'sensor_format',
};

const DAY_HOUR_HEATMAP: ExplorerViewConfig = {
  chartType: 'heatmap',
  xDim: 'hour',
  yDim: 'day_of_week',
  breakdownDim: 'none',
  metric: 'count',
  topN: 15,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const EQUIVALENT_FOCAL_LENGTH: ExplorerViewConfig = {
  chartType: 'bar',
  xDim: 'focal_length_35mm_bucket',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 15,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const PICKS_BY_FOCAL_LENGTH: ExplorerViewConfig = {
  ...EQUIVALENT_FOCAL_LENGTH,
  metric: 'pick_rate',
  minGroupSize: DEFAULT_GROUP_SIZE,
};

const FOCAL_LENGTH_BY_CAMERA: ExplorerViewConfig = {
  ...EQUIVALENT_FOCAL_LENGTH,
  chartType: 'line',
  breakdownDim: 'camera',
  metric: 'pct',
  topN: 6,
};

const TOP_CITIES_TREEMAP: ExplorerViewConfig = {
  ...WORLD_PHOTO_MAP,
  chartType: 'treemap',
  xDim: 'city',
  topN: 25,
};

const PHOTOS_BY_HOUR: ExplorerViewConfig = {
  chartType: 'line',
  xDim: 'hour',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 24,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const PICKS_BY_HOUR: ExplorerViewConfig = {
  ...PHOTOS_BY_HOUR, metric: 'pick_rate', minGroupSize: DEFAULT_GROUP_SIZE,
};

const TOP_SHOOTING_DAYS: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'hbar', xDim: 'capture_date', breakdownDim: 'none',
  sortOrder: 'metric_desc', topN: 10,
};

const KEYWORD_TREEMAP: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'treemap', xDim: 'keyword', breakdownDim: 'none',
  sortOrder: 'metric_desc', topN: 15,
};

const CAMERA_MODES: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'stacked_hbar_100', xDim: 'camera_type',
  breakdownDim: 'exposure_program', showUnknownBreakdown: true,
};

const FOCAL_TREND: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'line', breakdownDim: 'camera_type',
  metric: 'avg_focal_length_35mm', median: 'y',
};

const STORAGE_BY_EXTENSION: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'hbar', xDim: 'file_extension', breakdownDim: 'none',
  metric: 'total_file_size_mb', sortOrder: 'metric_desc', hideUnknown: false,
};

const EXPORT_RATE_BY_FLAG: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG,
  chartType: 'bar',
  xDim: 'pick_label',
  breakdownDim: 'none',
  metric: 'recorded_export_rate',
  topMode: 'all',
};

const EDIT_ACTIONS_BY_FLAG: ExplorerViewConfig = {
  ...EXPORT_RATE_BY_FLAG,
  chartType: 'stacked_bar_100',
  breakdownDim: 'develop_tool_actions',
  metric: 'count',
  topN: 4,
  seriesOrder: 'dim_asc',
};

const SAVED_DEVELOP_BY_TOOL = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'hbar', xDim: 'saved_develop_tool', breakdownDim: 'none',
  topN: 12, sortOrder: 'metric_desc', hideUnknown: true,
} as const satisfies ExplorerViewConfig;

export const SAVED_DEVELOP_TOOLS_CONFIG = dashboardViews([
  { label: 'By Tool', config: SAVED_DEVELOP_BY_TOOL },
  {
    label: 'All Tools',
    config: { ...SAVED_DEVELOP_BY_TOOL, chartType: 'table', hideUnknown: false },
  },
  {
    label: 'By Year',
    config: {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'heatmap', yDim: 'saved_develop_tool', breakdownDim: 'none',
      hideUnknown: true,
    },
  },
]);

const EXPOSURE_THIRDS: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG,
  chartType: 'bar',
  xDim: 'exposure_compensation_thirds',
  breakdownDim: 'none',
};

const EXPORTS_BY_YEAR: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', breakdownDim: 'none', metric: 'export_events',
};

const DEVELOP_BY_YEAR: ExplorerViewConfig = { ...EXPORTS_BY_YEAR, metric: 'develop_actions' };

const ANNUAL: ExplorerViewConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', breakdownDim: 'none',
};

const SHOOT_FLAGS: ExplorerViewConfig = {
  ...ANNUAL, metric: 'flag_coverage', chartType: 'hbar', xDim: 'shoot_name',
  sortOrder: 'frequency_desc', minGroupSize: 1,
};

function gearHistory(xDim: 'lens' | 'camera') {
  const gear: ExplorerViewConfig = { ...ANNUAL, chartType: 'table', xDim, sortOrder: 'metric_desc' };
  return dashboardViews([
    {
      label: 'Use Dates',
      config: { ...gear, metric: 'most_recent_use', tableColumns: ['first_use', 'most_recent_use'] },
    },
    {
      label: 'Active Days',
      config: { ...gear, metric: 'distinct_days', tableColumns: ['distinct_days', 'photos_per_shooting_day'] },
    },
    { label: 'Pick Rate', config: { ...gear, metric: 'pick_rate', minGroupSize: 1 } },
  ]);
}

const ISO_RANGE: ExplorerViewConfig = {
  ...ANNUAL, chartType: 'line', metric: 'iso_percentile_range',
};

const FIRST_EXPORT: ExplorerViewConfig = { ...ANNUAL, metric: 'median_first_export_days' };

export const EXPLORER_PRESETS: readonly ExplorerPreset[] = [
  {
    label: 'Camera Models / Year (100%)',
    config: DEFAULT_EXPLORER_CONFIG,
  },
  {
    label: 'Activity Calendar',
    config: { ...DEFAULT_EXPLORER_CONFIG, chartType: 'calendar', breakdownDim: 'none' },
  },
  {
    label: 'Top Shooting Days',
    keywords: ['capture date', 'daily', 'busiest', 'productive', 'photos', 'flags', 'count'],
    config: dashboardViews([
      { label: 'Total', config: TOP_SHOOTING_DAYS },
      { label: 'Picks', config: { ...TOP_SHOOTING_DAYS, metric: 'pick_count' } },
      { label: 'Rejects', config: { ...TOP_SHOOTING_DAYS, metric: 'reject_count' } },
    ]),
  },
  {
    label: 'Shooting Day Averages',
    keywords: ['productivity', 'per active day', 'volume', 'photos per day', 'picks per day'],
    config: dashboardViews([
      { label: 'Picks per Day', config: { ...ANNUAL, metric: 'picks_per_shooting_day' } },
      { label: 'Volume per Day', config: { ...ANNUAL, metric: 'photos_per_shooting_day' } },
      { label: 'Active Days', config: { ...ANNUAL, metric: 'distinct_days' } },
    ]),
  },
  {
    label: 'Flag Coverage',
    keywords: ['culling', 'flagged', 'picked', 'rejected', 'trip'],
    config: dashboardViews([
      { label: 'By Year', config: { ...ANNUAL, metric: 'flag_coverage', minGroupSize: 1 } },
      { label: 'By Shoot', config: SHOOT_FLAGS },
      { label: 'Picks Among Flags', config: { ...SHOOT_FLAGS, metric: 'pick_share_of_flags' } },
      {
        label: 'Compare Shoots',
        config: {
          ...SHOOT_FLAGS, chartType: 'scatter', yMetric: 'pick_share_of_flags', minGroupSize: 2, topN: 20,
        },
      },
    ]),
  },
  {
    label: 'Lens History',
    keywords: ['gear', 'recent', 'last used', 'recency', 'equipment', 'capture date'],
    config: gearHistory('lens'),
  },
  {
    label: 'Camera History',
    keywords: ['gear', 'recent', 'last used', 'recency', 'equipment', 'capture date'],
    config: gearHistory('camera'),
  },
  {
    label: 'Video Duration',
    keywords: ['minutes', 'clips', 'footage', 'movies'],
    config: dashboardViews([
      {
        label: 'By Year',
        config: { ...DEFAULT_EXPLORER_CONFIG, chartType: 'stacked_bar', metric: 'total_video_minutes', hideUnknown: false },
      },
      {
        label: 'By Camera',
        config: {
          ...ANNUAL, chartType: 'hbar', metric: 'total_video_minutes', xDim: 'camera',
          sortOrder: 'metric_desc', hideUnknown: false,
        },
      },
    ]),
  },
  {
    label: 'ISO Percentiles',
    keywords: ['P10', 'P90', 'median', 'range', 'sensitivity', 'spread'],
    config: dashboardViews([
      { label: 'By Hour', config: { ...ISO_RANGE, xDim: 'hour' } },
      { label: 'By Year', config: ISO_RANGE },
      { label: 'By Camera', config: { ...ISO_RANGE, chartType: 'table', xDim: 'camera' } },
    ]),
  },
  {
    label: 'Time to First Recorded Export',
    keywords: ['turnaround', 'delay', 'capture to export', 'days', 'history', 'first export'],
    config: dashboardViews([
      { label: 'By Capture Year', config: FIRST_EXPORT },
      { label: 'By Shoot', config: { ...FIRST_EXPORT, chartType: 'table', xDim: 'shoot_name', sortOrder: 'frequency_desc' } },
    ]),
  },
  {
    label: 'Lens Use vs Pick Rate',
    keywords: ['gear', 'frequency', 'active days', 'keepers'],
    config: {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'scatter', xDim: 'lens', breakdownDim: 'none',
      metric: 'distinct_days', yMetric: 'pick_rate', sortOrder: 'metric_desc', topN: 20,
      minGroupSize: DEFAULT_GROUP_SIZE, showThreshold: true,
    },
  },
  {
    label: 'Shoot, Edit and Export',
    keywords: ['workflow', 'rhythm', 'weekday', 'time of day'],
    config: dashboardViews([
      { label: 'Captures (camera)', config: DAY_HOUR_HEATMAP },
      { label: 'Edits (UTC)', config: { ...DAY_HOUR_HEATMAP, metric: 'develop_actions' } },
      { label: 'Exports (UTC)', config: { ...DAY_HOUR_HEATMAP, metric: 'export_events' } },
    ]),
  },
  {
    label: 'Top Keywords',
    keywords: ['tags', 'subjects', 'topics'],
    config: dashboardViews([
      { label: 'Total', config: KEYWORD_TREEMAP },
      { label: 'Picks', config: { ...KEYWORD_TREEMAP, metric: 'pick_count' } },
    ]),
  },
  {
    label: 'Modes by Camera Type',
    keywords: ['manual', 'priority', 'spot', 'shooting modes'],
    config: dashboardViews([
      { label: 'Exposure Program', config: CAMERA_MODES },
      { label: 'Metering Mode', config: { ...CAMERA_MODES, breakdownDim: 'metering_mode' } },
    ]),
  },
  {
    label: 'Focal Length over Time',
    keywords: ['actual', 'equivalent', 'trend', 'median'],
    config: dashboardViews([
      { label: '35mm Equivalent', config: FOCAL_TREND },
      { label: 'Actual', config: { ...FOCAL_TREND, metric: 'avg_focal_length' } },
    ]),
  },
  {
    label: 'Recorded Storage',
    keywords: ['disk', 'space', 'size', 'format', 'bytes'],
    config: dashboardViews([
      { label: 'By Extension', config: STORAGE_BY_EXTENSION },
      { label: 'By Camera', config: { ...STORAGE_BY_EXTENSION, xDim: 'camera' } },
      {
        label: 'By Year',
        config: { ...STORAGE_BY_EXTENSION, chartType: 'bar', xDim: 'year', sortOrder: 'dim_asc' },
      },
    ]),
  },
  {
    label: 'Exports by Year',
    config: EXPORTS_BY_YEAR,
  },
  {
    label: 'Exports by Month',
    config: { ...EXPORTS_BY_YEAR, chartType: 'line', xDim: 'year_month' },
  },
  {
    label: 'Exports by Camera',
    config: { ...EXPORTS_BY_YEAR, chartType: 'hbar', xDim: 'camera', sortOrder: 'metric_desc', topN: 10 },
  },
  {
    label: 'Export Year × Capture Year',
    config: { ...EXPORTS_BY_YEAR, chartType: 'heatmap', yDim: 'capture_year' },
  },
  {
    label: 'Export Calendar',
    config: { ...DEFAULT_EXPLORER_CONFIG, chartType: 'calendar', breakdownDim: 'none', calendarMetric: 'exports' },
  },
  {
    label: 'Develop Actions by Edit Year',
    config: DEVELOP_BY_YEAR,
  },
  {
    label: 'Total Edit Time by Shoot',
    config: {
      ...DEVELOP_BY_YEAR, chartType: 'hbar', xDim: 'shoot_name', metric: 'total_edit_seconds',
      sortOrder: 'metric_desc',
    },
    keywords: ['estimate', 'duration', 'trip', 'folder', 'ranking', 'most editing'],
  },
  {
    label: 'Compare Develop Tools',
    config: { ...DEVELOP_BY_YEAR, chartType: 'line', breakdownDim: 'develop_tool', topN: 5 },
    keywords: [...DEVELOP_TOOL_KEYWORDS, 'line', 'trend', 'edit year', 'median'],
  },
  {
    label: 'Develop Tools by Edit Year',
    config: { ...DEVELOP_BY_YEAR, chartType: 'stacked_bar', breakdownDim: 'develop_tool' },
    keywords: DEVELOP_TOOL_KEYWORDS,
  },
  {
    label: DEVELOP_TOOL_TABLE_TITLE,
    config: DEVELOP_TOOL_TABLE_CONFIG,
    keywords: ['table', 'history', 'share', 'coverage', 'batches', 'editing habits'],
  },
  {
    label: 'Develop Actions by Weekday and Hour',
    config: { ...DAY_HOUR_HEATMAP, metric: 'develop_actions' },
  },
  {
    label: 'Develop Calendar',
    config: { ...DEFAULT_EXPLORER_CONFIG, chartType: 'calendar', breakdownDim: 'none', calendarMetric: 'develop' },
  },
  {
    label: 'Saved Develop Tools',
    config: SAVED_DEVELOP_TOOLS_CONFIG,
    keywords: ['settings', 'adjustments', 'slider', ...SAVED_DEVELOP_TOOLS.map(tool => tool.label)],
  },
  {
    label: 'Saved Mask Types',
    config: dashboardViews([
      {
        label: 'By Type',
        config: {
          ...DEFAULT_EXPLORER_CONFIG, chartType: 'hbar', xDim: 'saved_mask_type', breakdownDim: 'none',
          topMode: 'all', sortOrder: 'metric_desc', hideUnknown: false,
        },
      },
      {
        label: 'By Year',
        config: {
          ...DEFAULT_EXPLORER_CONFIG, chartType: 'heatmap', yDim: 'saved_mask_type', breakdownDim: 'none',
          hideUnknown: false,
        },
      },
    ]),
  },
  {
    label: 'Lenses / Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Lens Brands / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens_brand',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Crop Factor / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'crop_factor',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Sensor Format / Year',
    config: SENSOR_FORMATS_BY_YEAR,
  },
  {
    label: 'Lens Mount / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'camera_mount',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Day × Hour Heatmap',
    config: DAY_HOUR_HEATMAP,
  },
  {
    label: 'Pick Rate by Lens',
    config: {
      chartType: 'hbar',
      xDim: 'lens',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      minGroupSize: DEFAULT_GROUP_SIZE,
      topN: 15,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Countries by Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'country',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'GPS Coverage / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'gps_status',
      metric: 'count',
      topN: 5,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Process Version / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'process_version',
      metric: 'count',
      topN: 8,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Retouch Tools',
    config: {
      chartType: 'hbar',
      xDim: 'retouch_type',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 10,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Camera Brands Share',
    config: {
      chartType: 'pie',
      xDim: 'camera_brand',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 10,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Focal Length (35mm)',
    config: EQUIVALENT_FOCAL_LENGTH,
  },
  {
    label: 'Aperture Distribution',
    config: {
      chartType: 'bar',
      xDim: 'aperture_bucket',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'ISO × Shutter Heatmap',
    config: {
      chartType: 'heatmap',
      xDim: 'iso_bucket',
      yDim: 'shutter_bucket',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Median ISO Trend',
    config: {
      chartType: 'line',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'median_iso',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Rated 3★+ by Month',
    config: {
      chartType: 'line',
      xDim: 'month',
      yDim: 'year',
      breakdownDim: 'none',
      metric: 'rated_3_plus_rate',
      minGroupSize: DEFAULT_GROUP_SIZE,
      topN: 12,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Cumulative Growth',
    config: {
      chartType: 'area',
      xDim: 'year_month',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'cumulative',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'World Photo Coverage',
    config: WORLD_PHOTO_COVERAGE,
  },
  {
    label: 'Crop Aggressiveness by Lens',
    config: dashboardViews(CROP_SCATTER_VIEWS.map(({ label, config }) => ({
      label, config: { ...config, minGroupSize: undefined },
    }))),
  },
  {
    label: 'World Photo Map',
    config: WORLD_PHOTO_MAP,
  },
  {
    label: 'Top Cities Treemap',
    config: TOP_CITIES_TREEMAP,
  },
  {
    label: 'Rating × Pick Table',
    config: {
      chartType: 'table',
      xDim: 'rating',
      yDim: 'month',
      breakdownDim: 'pick_label',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Edit Status / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'edit_status',
      metric: 'count',
      topN: 5,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'AI Enhance / Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'enhance_type',
      metric: 'count',
      topN: 8,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Focal Length by Camera',
    config: FOCAL_LENGTH_BY_CAMERA,
  },
  {
    label: 'ISO by Hour × Year',
    config: {
      chartType: 'heatmap',
      xDim: 'hour',
      yDim: 'year',
      breakdownDim: 'none',
      metric: 'median_iso',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'AI Denoise by ISO',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'iso_bucket',
      yDim: 'month',
      breakdownDim: 'enhance_type',
      metric: 'count',
      topN: 6,
      sortOrder: 'dim_asc',
      hideUnknown: false,
    },
  },
  {
    label: 'Pick Rate by Focal Length',
    config: PICKS_BY_FOCAL_LENGTH,
  },
  {
    label: 'Pick Rate by Hour',
    config: PICKS_BY_HOUR,
  },
  {
    label: 'Avg Aperture by Focal Length',
    config: {
      chartType: 'line',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'avg_aperture',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: '35mm DoF Eq. by Sensor',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'sensor_format',
      yDim: 'month',
      breakdownDim: 'aperture_35mm_bucket',
      metric: 'count',
      topN: 8,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Focal × Aperture Heatmap',
    config: {
      chartType: 'heatmap',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'aperture_bucket',
      breakdownDim: 'none',
      metric: 'count',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Shooting Days / Year',
    config: {
      chartType: 'bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'distinct_days',
      topN: 15,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Shooting Days / Month',
    config: {
      chartType: 'bar',
      xDim: 'month',
      yDim: 'year',
      breakdownDim: 'none',
      metric: 'distinct_days',
      topN: 12,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Pick Rate by Country',
    config: {
      chartType: 'world_map',
      xDim: 'country',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      topN: 50,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Top Trips by Pick Rate',
    config: {
      chartType: 'hbar',
      xDim: 'shoot_name',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      minGroupSize: DEFAULT_GROUP_SIZE,
      topN: 15,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Orientation by Lens',
    config: {
      chartType: 'stacked_hbar_100',
      xDim: 'lens',
      yDim: 'month',
      breakdownDim: 'orientation',
      metric: 'count',
      topN: 6,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Crop Share by Focal Length',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'focal_length_35mm_bucket',
      yDim: 'month',
      breakdownDim: 'crop_status',
      metric: 'count',
      topN: 4,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Total Megapixels by Camera',
    config: {
      chartType: 'hbar',
      xDim: 'camera',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'total_megapixels',
      topN: 12,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Location Source Mix',
    config: {
      chartType: 'pie',
      xDim: 'location_source',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'count',
      topN: 6,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Prime vs. Zoom / Year',
    config: {
      chartType: 'stacked_bar_100',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens_type',
      metric: 'count',
      topN: 6,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Pick Rate by Lens Speed',
    config: {
      chartType: 'bar',
      xDim: 'lens_speed_class',
      yDim: 'month',
      breakdownDim: 'none',
      metric: 'pick_rate',
      minGroupSize: DEFAULT_GROUP_SIZE,
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Focal Coverage by Camera',
    config: {
      chartType: 'stacked_hbar_100',
      xDim: 'camera',
      yDim: 'month',
      breakdownDim: 'lens_focal_coverage',
      metric: 'count',
      topN: 8,
      sortOrder: 'metric_desc',
      hideUnknown: true,
    },
  },
  {
    label: 'Lens Traits / Year',
    config: {
      chartType: 'stacked_bar',
      xDim: 'year',
      yDim: 'month',
      breakdownDim: 'lens_trait',
      metric: 'count',
      topN: 10,
      sortOrder: 'dim_asc',
      hideUnknown: true,
    },
  },
  {
    label: 'Camera Use over Time',
    config: {
      ...DEFAULT_EXPLORER_CONFIG,
      viewSwitch: {
        active: 0,
        labels: ['Camera Models', 'Camera Brands', 'Sensor Formats'],
        alternates: [
          { ...DEFAULT_EXPLORER_CONFIG, breakdownDim: 'camera_brand' },
          SENSOR_FORMATS_BY_YEAR,
        ],
      },
    },
  },
  {
    label: 'Focal Length and Picks',
    config: {
      ...EQUIVALENT_FOCAL_LENGTH,
      viewSwitch: {
        active: 0,
        labels: ['Photo Counts', 'Pick Rate', 'By Camera'],
        alternates: [PICKS_BY_FOCAL_LENGTH, FOCAL_LENGTH_BY_CAMERA],
      },
    },
  },
  {
    label: 'Photo Locations',
    config: {
      ...WORLD_PHOTO_MAP,
      viewSwitch: {
        active: 0,
        labels: ['World Map', 'Country Table', 'City Treemap'],
        alternates: [
          { ...WORLD_PHOTO_MAP, chartType: 'table' },
          TOP_CITIES_TREEMAP,
        ],
      },
    },
  },
  {
    label: 'Shooting Rhythm',
    config: {
      ...DAY_HOUR_HEATMAP,
      viewSwitch: {
        active: 0,
        labels: ['Day × Hour', 'Photos by Hour', 'Pick Rate by Hour'],
        alternates: [
          PHOTOS_BY_HOUR,
          PICKS_BY_HOUR,
        ],
      },
    },
  },
  {
    label: 'Recorded Export Rate by Flag',
    config: dashboardViews([
      { label: 'By Flag', config: EXPORT_RATE_BY_FLAG },
      {
        label: 'By Year',
        config: { ...EXPORT_RATE_BY_FLAG, xDim: 'year', breakdownDim: 'pick_label', seriesOrder: 'dim_asc' },
      },
    ]),
  },
  {
    label: 'Develop Intensity by Flag',
    config: dashboardViews([
      { label: 'Tool Actions', config: EDIT_ACTIONS_BY_FLAG },
      ...([
        [1, 'median_edit_seconds_60'],
        [2, 'median_edit_seconds_120'],
        [5, 'median_edit_seconds_300'],
      ] as const).map(([minutes, metric]) => ({
        label: `Median · ${minutes} min gap`,
        config: { ...EXPORT_RATE_BY_FLAG, metric },
      })),
    ]),
  },
  {
    label: 'Exposure Compensation in Third Stops',
    config: dashboardViews([
      { label: 'All Readings', config: EXPOSURE_THIRDS },
      {
        label: 'Without Zero Bin',
        config: { ...EXPOSURE_THIRDS, xDim: 'nonzero_compensation_thirds' },
      },
    ]),
  },
  {
    label: 'Orientation Mix by Capture Year',
    config: {
      ...DEFAULT_EXPLORER_CONFIG,
      breakdownDim: 'orientation',
      topN: 4,
      showUnknownBreakdown: true,
    },
  },
  {
    label: 'Median File Size by Extension',
    config: {
      ...EXPORT_RATE_BY_FLAG,
      chartType: 'hbar',
      xDim: 'file_extension',
      metric: 'median_file_size_mb',
      sortOrder: 'metric_desc',
      hideUnknown: false,
    },
  },
];

const featuredPresetLabels = [
  'Camera Models / Year (100%)', 'Top Shooting Days', 'Shooting Day Averages', 'Activity Calendar',
  'Develop Actions by Edit Year', 'Exports by Year', 'Photo Locations', 'Shoot, Edit and Export',
  'Lens Use vs Pick Rate', 'Saved Develop Tools',
];
let sessionPresets: readonly ExplorerPreset[] | undefined;

export const STARTING_EXPLORER_CONFIGS = {
  captures: DEFAULT_EXPLORER_CONFIG,
  develop: DEVELOP_BY_YEAR,
  exports: EXPORTS_BY_YEAR,
} satisfies Record<ActivityType, ExplorerChartConfig>;

const chartTypeLabel = new Map(CHART_TYPE_GROUPS.flatMap(group => group.options.map(
  ({ value, label }) => [value, label] as const,
)));

/**
 * Returns a shuffled copy of `items` using Fisher-Yates without mutating input.
 */
export function shufflePresets<T>(
  items: readonly T[],
  rng: () => number = Math.random
): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.max(0, Math.floor(rng() * (i + 1))));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Feature examples across subjects and styles. Rotate the other presets
 * between sessions and spread multi-view examples across the pages.
 */
export function getSessionExplorerPresets(): readonly ExplorerPreset[] {
  if (sessionPresets) return sessionPresets;
  const featured = featuredPresetLabels.map(label => EXPLORER_PRESETS.find(preset => preset.label === label)!);
  const remaining = EXPLORER_PRESETS.filter(preset => !featured.includes(preset));
  const presets = [...featured, ...shufflePresets(remaining.filter(preset => !preset.config.viewSwitch))];
  const examples = shufflePresets(remaining.filter(preset => preset.config.viewSwitch));
  // As the gallery grows, one example per page leaves a run of multi-view
  // presets at the end. Distribute them through the full shuffled list.
  examples.forEach((preset, index) => {
    const position = Math.floor(index * remaining.length / examples.length);
    presets.splice(featured.length + position, 0, preset);
  });
  sessionPresets = presets;
  return sessionPresets;
}

export function explorerPresetConfig({ config }: ExplorerPreset, subject: ActivityType): ExplorerChartConfig {
  if (explorerSubject(config) === subject) return config;
  // Prefer a view of the current subject when the preset has one.
  for (const index of config.viewSwitch?.labels.keys() ?? []) {
    const view = selectChartView(config, index);
    if (explorerSubject(view) === subject) return view;
  }
  return config;
}

function viewSearchLabels(view: ExplorerViewConfig) {
  const labels = [chartTypeLabel.get(view.chartType), ACTIVITIES[explorerSubject(view)].shortLabel];
  // Calendar has its own activity picker. Other charts retain unused
  // settings such as the heatmap's second dimension when changing type.
  if (view.chartType === 'calendar') return labels;
  if (view.chartType === 'develop-tool-table') return [...labels, dimensionLabel(view.xDim, view.metric)];
  const metrics = view.chartType === 'table' ? view.tableColumns ?? [view.metric] : [view.metric];
  labels.push(...metrics.map(metric => METRIC_DEFINITIONS[metric].label), dimensionLabel(view.xDim, view.metric));
  if (view.chartType === 'scatter' && view.yMetric) labels.push(METRIC_DEFINITIONS[view.yMetric].label);
  if (view.chartType === 'heatmap') labels.push(dimensionLabel(view.yDim, view.metric));
  if (view.breakdownDim !== 'none') labels.push(dimensionLabel(view.breakdownDim, view.metric));
  return labels;
}

export function filterExplorerPresets(
  presets: readonly ExplorerPreset[], query: string, recordedTools?: readonly string[],
): readonly ExplorerPreset[] {
  const text = query.trim().toLowerCase();
  if (!text) return presets;
  const terms = text.split(/\s+/);
  const tools = recordedTools?.map(developToolLabel).join(' ');
  return presets.filter(({ label, config, keywords }) => {
    const views = [config, ...(config.viewSwitch?.alternates ?? [])];
    const names = [
      label, ...(config.viewSwitch?.labels ?? []), ...(keywords ?? []),
      ...views.flatMap(viewSearchLabels),
      views.some(view => view.breakdownDim === 'develop_tool') ? tools : '',
    ].join(' ').toLowerCase();
    return terms.every(term => names.includes(term));
  });
}

/**
 * Slices `items` into a page and clamps `page` to `[0, totalPages - 1]`.
 */
export function paginatePresets<T>(
  items: readonly T[],
  page: number,
  pageSize = PRESETS_PER_PAGE
): { items: T[]; page: number; totalPages: number } {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const totalPages = Math.max(1, Math.ceil(items.length / safePageSize));
  const normalized = Number.isFinite(page) ? Math.floor(page) : 0;
  const clampedPage = Math.min(totalPages - 1, Math.max(0, normalized));
  const start = clampedPage * safePageSize;
  return {
    items: items.slice(start, start + safePageSize),
    page: clampedPage,
    totalPages,
  };
}

// A chart can keep the preset title when its threshold or control placement changes.
function presetTitleFields({ minGroupSize, showThreshold, showExcludeUnrated, ...view }: ExplorerViewConfig) {
  return view;
}

function panelKeyForTitle({ viewSwitch, ...view }: ExplorerChartConfig) {
  return explorerPanelKey({
    ...presetTitleFields(view),
    ...(viewSwitch && { viewSwitch: { ...viewSwitch, alternates: viewSwitch.alternates.map(presetTitleFields) } }),
  });
}

/** Returns the index of the first matching preset, or `-1` if none match. */
export function findMatchingPresetIndex(
  config: ExplorerChartConfig,
  presets: readonly ExplorerPreset[],
  { forTitle = false }: { forTitle?: boolean } = {},
): number {
  const panelKey = forTitle ? panelKeyForTitle : explorerPanelKey;
  const key = panelKey(config);
  return presets.findIndex(preset => panelKey(preset.config) === key);
}
