import type { LensSpecOverride } from '../lib/lensSpecOverrides';
import type { SavedMaskKey } from '../lib/savedMaskTypes';
import type { SavedDevelopToolKey } from '../lib/savedDevelopTools';

// The sample and existing snapshots record inference without the method.
export const OFFLINE_GPS_SOURCES = ['offline_gps', 'gps_polygon', 'gps_coastal'] as const;
export type LocationSource = 'lightroom' | 'none' | typeof OFFLINE_GPS_SOURCES[number];

export const LOCATION_SOURCE_LABELS: Record<LocationSource, string> = {
  lightroom: 'Included in Lightroom',
  gps_polygon: 'GPS polygon match',
  gps_coastal: 'GPS coastal estimate',
  offline_gps: 'Filled by LRStat',
  none: 'No Location Name',
};

export type Orientation = 'Landscape' | 'Portrait' | 'Square' | 'Unknown';

export interface RegexRule {
  id: string;
  pattern: string;
  replacement: string;
  enabled: boolean;
  updatedAt?: string;
}

export interface AliasRule {
  id: string;
  from: string;
  to: string;
  enabled: boolean;
  updatedAt?: string;
}

export interface FieldCleanupRules {
  regexes: RegexRule[];
  aliases: AliasRule[];
  postRegexes?: RegexRule[];
}

export interface CleanupRules {
  camera: FieldCleanupRules;
  lens: FieldCleanupRules;
  country: FieldCleanupRules;
  cameraBrand: FieldCleanupRules;
  lensBrand: FieldCleanupRules;
  cropFactor: FieldCleanupRules;
}

export type MediaFilter = 'photos' | 'all' | 'videos';

export type PickFilter = 'all' | 'picked' | 'unflagged' | 'rejected';

export type GpsFilter = 'all' | 'with_gps' | 'without_gps';

export type EditStatusFilter = 'all' | 'edited' | 'unedited';

export interface GpsViewportBounds {
  minLat: number;
  maxLat: number;
  // West and east edges in [-180, 180]. West > east crosses the antimeridian.
  minLon: number;
  maxLon: number;
}

export type EditFeatureKey =
  | 'cropped'
  | 'masks'
  | 'ai_masks'
  | SavedMaskKey
  | SavedDevelopToolKey
  | 'mask_unknown'
  | 'bw'
  | 'hdr_edit'
  | 'hdr_merge'
  | 'pano'
  | 'point_color'
  | 'lens_blur'
  | 'heal'
  | 'clone'
  | 'content_aware_remove'
  | 'generative_remove'
  | 'ai_denoise'
  | 'super_res'
  | 'raw_details'
  | 'external_edit';

export type DatePreset = 'this_year' | 'last_year' | 'last_12_months';
export type DevelopKpiKey =
  | 'adjusted' | 'cropped' | 'masks' | 'ai_masks' | 'generative_remove'
  | 'merged' | 'ai_denoise' | 'hdr_edit' | 'external_edit';

export interface GlobalFilters {
  datePreset: DatePreset | null;
  yearFrom: number | null;
  yearTo: number | null;
  dateFrom: string | null;
  dateTo: string | null;
  years: number[];
  cameras: string[];
  excludedCameras: string[];
  camerasMatchNone: boolean;
  cameraBrands: string[];
  sensorFormats: string[];
  sensorFormatsMatchNone: boolean;
  cameraTypes: string[];
  cameraTypesMatchNone: boolean;
  cameraMounts: string[];
  cameraMountsMatchNone: boolean;
  lenses: string[];
  excludedLenses: string[];
  lensesMatchNone: boolean;
  lensBrands: string[];
  lensTypes: string[];
  lensTypesMatchNone: boolean;
  lensSpeedClasses: string[];
  lensSpeedClassesMatchNone: boolean;
  lensApertureTypes: string[];
  lensApertureTypesMatchNone: boolean;
  lensFocalClasses: string[];
  lensFocalClassesMatchNone: boolean;
  lensFocalCoverages: string[];
  lensFocalCoveragesMatchNone: boolean;
  lensTraits: string[];
  lensTraitsMatchNone: boolean;
  countries: string[];
  countriesMatchNone: boolean;
  cities: string[];
  citiesMatchNone: boolean;
  fileFormats: string[];
  fileFormatsMatchNone: boolean;
  media: MediaFilter;
  minRating: number;
  ratings: number[];
  ratingsMatchNone: boolean;
  pick: PickFilter;
  picks: Exclude<PickFilter, 'all'>[];
  picksMatchNone: boolean;
  gps: GpsFilter;
  colorLabels: string[];
  colorLabelsMatchNone: boolean;
  editStatus: EditStatusFilter;
  editFeatures: EditFeatureKey[];
  editFeaturesMatchNone: boolean;
  developKpis: DevelopKpiKey[];
  onlyHdr: boolean;
  onlyBw: boolean;
  includeOfflineGps: boolean;
  excludeInvalidDates: boolean;
  includeSuspectedClockResets: boolean;
  excludeVirtualCopies: boolean;
  locationBounds: GpsViewportBounds | null;
  focalLengthBucket: string | null;
  focalLength35mmBuckets: string[];
  focalLength35mmBucketsMatchNone: boolean;
  apertureBuckets: string[];
  apertureBucketsMatchNone: boolean;
  isoBuckets: string[];
  isoBucketsMatchNone: boolean;
  shutterBuckets: string[];
  shutterBucketsMatchNone: boolean;
  keywords: string[];
  collection: string | null;
  shootNames: string[];
}

export type ChartKind =
  | 'bar'
  | 'hbar'
  | 'stacked_bar'
  | 'stacked_bar_100'
  | 'stacked_hbar'
  | 'stacked_hbar_100'
  | 'line'
  | 'area'
  | 'pie'
  | 'treemap'
  | 'heatmap'
  | 'calendar'
  | 'world_map'
  | 'gps_clusters'
  | 'scatter'
  | 'develop-tool-table'
  | 'table';

export type DimensionKey =
  | 'year'
  | 'edit_year'
  | 'capture_year'
  | 'capture_date'
  | 'year_month'
  | 'last_export_month'
  | 'last_export_date'
  | 'month'
  | 'day_of_week'
  | 'hour'
  | 'camera'
  | 'camera_brand'
  | 'sensor_format'
  | 'camera_type'
  | 'camera_mount'
  | 'crop_factor'
  | 'lens'
  | 'lens_brand'
  | 'lens_brand_source'
  | 'lens_type'
  | 'lens_speed_class'
  | 'lens_aperture_type'
  | 'lens_focal_class'
  | 'lens_focal_coverage'
  | 'lens_trait'
  | 'focal_length_bucket'
  | 'focal_length_35mm_bucket'
  | 'focal_length_35mm_source'
  | 'aperture_bucket'
  | 'aperture_35mm_bucket'
  | 'shutter_bucket'
  | 'iso_bucket'
  | 'exposure_compensation'
  | 'exposure_compensation_thirds'
  | 'nonzero_compensation_thirds'
  | 'exposure_program'
  | 'metering_mode'
  | 'country'
  | 'state'
  | 'city'
  | 'gps_status'
  | 'location_source'
  | 'shoot_name'
  | 'root_folder'
  | 'file_format'
  | 'file_extension'
  | 'is_virtual_copy'
  | 'rating'
  | 'pick_label'
  | 'color_label'
  | 'orientation'
  | 'edit_status'
  | 'edit_state'
  | 'develop_tool'
  | 'develop_tool_actions'
  | 'saved_mask_type'
  | 'saved_develop_tool'
  | 'merge_type'
  | 'retouch_type'
  | 'enhance_type'
  | 'white_balance'
  | 'process_version'
  | 'crop_status'
  | 'has_profile_corrections'
  | 'has_ca_removal'
  | 'has_faces'
  | 'keyword'
  | 'collection';

export type MetricKey =
  | 'crop_rate'
  | 'cropped_count'
  | 'avg_frame_retained_pct'
  | 'count'
  | 'pct'
  | 'cumulative'
  | 'pick_count'
  | 'reject_count'
  | 'picks_per_shooting_day'
  | 'photos_per_shooting_day'
  | 'flag_coverage'
  | 'pick_share_of_flags'
  | 'pick_rate'
  | 'rated_3_plus_rate'
  | 'recorded_export_rate'
  | 'median_first_export_days'
  | 'export_events'
  | 'develop_actions'
  | 'edited_rate'
  | 'avg_iso'
  | 'median_iso'
  | 'iso_p10'
  | 'iso_p90'
  | 'iso_percentile_range'
  | 'avg_focal_length'
  | 'avg_focal_length_35mm'
  | 'focal_length_35mm_sources'
  | 'avg_aperture'
  | 'avg_aperture_35mm'
  | 'avg_crop_factor'
  | 'distinct_days'
  | 'first_use'
  | 'most_recent_use'
  | 'total_file_size_mb'
  | 'median_file_size_mb'
  | 'total_video_minutes'
  | 'total_edit_seconds'
  | 'edit_estimate_count'
  | 'avg_edit_seconds'
  | 'median_edit_seconds_60'
  | 'median_edit_seconds_120'
  | 'median_edit_seconds_300'
  | 'total_megapixels';

export type SortOrder = 'metric_desc' | 'metric_asc' | 'dim_asc' | 'dim_desc' | 'frequency_desc' | 'frequency_asc';

export type SeriesOrder = 'frequency' | 'dim_asc' | 'dim_desc';

export type TopSeriesMode = 'count' | 'percentile';

export type ColorScaleMode = 'adaptive' | 'linear' | 'log';

export const ACTIVITY_TYPES = ['captures', 'develop', 'exports'] as const;
export type ActivityType = typeof ACTIVITY_TYPES[number];

export const CALENDAR_OPENINGS = ['all', 'decade', 'year', 'month', 'day'] as const;
export type CalendarOpening = typeof CALENDAR_OPENINGS[number];

export type CalendarBreakdown = ExplorerViewConfig['breakdownDim'];

export interface ActivityDateRange {
  from: string | null;
  to: string | null;
}

export interface ExplorerViewConfig {
  chartType: ChartKind;
  xDim: DimensionKey;
  yDim: DimensionKey; // used when chartType === 'heatmap'
  breakdownDim: DimensionKey | 'none';
  metric: MetricKey;
  // Explicit metric columns of a standalone table, in display order.
  // The ranking metric is included even when it is not the first column.
  tableColumns?: MetricKey[];
  // Include history entries attributed to likely batch edits in tool-use tables.
  includeLikelyBatches?: true;
  // Round the source averages to whole ISO and one decimal place for aperture.
  roundExposureAverages?: true;
  // Keep the original single key for saved views and links.
  developTool?: string;
  developTools?: string[];
  // Inclusive UTC days for recorded actions and exports in this view only.
  activityRange?: ActivityDateRange;
  // Scatter groups by xDim, using metric and yMetric as coordinates.
  yMetric?: MetricKey;
  // Denominator floor for single-axis rates, or minimum group count for scatter.
  minGroupSize?: number;
  showThreshold?: true;
  scatterRank?: 'cropped';
  scatterView?: 'table' | 'plot';
  calendarMetric?: ActivityType;
  // Omit for Auto. An exact period takes precedence over the opening resolution.
  calendarOpen?: CalendarOpening;
  calendarPeriod?: string;
  calendarBreakdowns?: Partial<Record<ActivityType, CalendarBreakdown>>;
  topN: number;
  topMode?: TopSeriesMode | 'all';
  topPercentile?: number;
  pieRemainder?: true;
  xTopN?: number;
  xTopMode?: TopSeriesMode;
  xTopPercentile?: number;
  sortOrder: SortOrder;
  // Heatmaps used to ignore topN and sortOrder. Only these fields limit or reorder their axes.
  heatmapXLimit?: number;
  heatmapYLimit?: number;
  heatmapXOrder?: SortOrder;
  heatmapYOrder?: SortOrder;
  seriesOrder?: SeriesOrder;
  hideUnknown: boolean;
  excludeUnrated?: true;
  showExcludeUnrated?: true;
  showUnknownBreakdown?: boolean;
  colorScale?: ColorScaleMode;
  median?: 'off' | 'x' | 'y';
}

// The selected view is the chart config queried and displayed. Labels
// are in tab order. Alternates follow the same order, skipping active.
// The default, unnamed single view needs no additional workspace state.
export interface ExplorerChartConfig extends ExplorerViewConfig {
  viewSwitch?: {
    active: number;
    labels: string[];
    alternates: ExplorerViewConfig[];
  };
}

export type SavedChartWidth = 'third' | 'half' | 'two_thirds' | 'full';

export type SavedChartHeight = 'half' | 'full';

export interface SavedChart {
  id: string;
  title: string;
  width: SavedChartWidth;
  height?: SavedChartHeight;
  row?: number;
  config: ExplorerChartConfig;
  fixedFilterKey?: string;
  createdAt: string;
}

export type ThemePreference = 'system' | 'light' | 'dark';

export type ResolvedTheme = 'dark' | 'light';

export interface LensDecision {
  id: string;
  updatedAt?: string;
  cameraRaw: string;
  lensRaw: string;
  body?: string;
  from?: string;
  to?: string;
  model?: string;
  brand?: string;
  unresolved?: boolean;
  enabled: boolean;
}

export interface LensProfile {
  snapshotId: string;
  catalogId?: string;
  name: string;
  scanAt?: string;
  itemCount?: number;
  decisions: LensDecision[];
}

export interface SavedSelection {
  id: string;
  name: string;
  filterKey: string;
}

export interface Dashboard {
  id: string;
  name: string;
  icon: string;
  charts: SavedChart[];
}

export interface DashboardNavigation {
  order: string[];
  hidden: string[];
  home: string;
}

export interface WorkspaceConfig {
  version: number;
  theme: ThemePreference;
  cleanupRules: CleanupRules;
  lensProfiles?: LensProfile[];
  // User-supplied optical data belongs to a model across catalogs and bodies.
  lensSpecs?: LensSpecOverride[];
  dashboards: Dashboard[];
  dashboardNavigation: DashboardNavigation;
  savedSelections?: SavedSelection[];
}

export interface EmbeddedSnapshotMetadata {
  schemaVersion: number;
  sourceFileName: string;
  sourceFileSizeBytes?: number;
  ingestedAt: string;
  scanDurationMs?: number;
  bytesReadFromDisk?: number;
  withGpsCount?: number;
  withoutGpsCount?: number;
  lightroomLocationCount?: number;
  offlineGpsFilled?: number;
  catalogDbVersion?: string;
  catalogId?: string;
}

export interface SnapshotMetadata {
  schemaVersion?: number;
  sourceFileName: string;
  sourceFileSizeBytes?: number;
  ingestedAt: string;
  scanDurationMs?: number;
  bytesReadFromDisk?: number;
  totalRows: number;
  photoCount: number;
  videoCount: number;
  withGpsCount: number;
  withoutGpsCount: number;
  lightroomLocationCount?: number;
  offlineGpsFilled?: number;
  parquetBytes: number;
  catalogDbVersion?: string;
  catalogId?: string;
}

export interface IngestProgress {
  stage: 'opening' | 'reading_lookups' | 'querying_photos' | 'building_parquet' | 'saving_snapshot' | 'done';
  percent: number | null;
  message: string;
  rowsProcessed?: number;
  totalRows?: number;
  scanElapsedMs?: number;
  editEstimate?: { seconds: number; photos: number };
  scanStats?: {
    photoCount: number;
    videoCount: number;
    withGpsCount: number;
  };
}
