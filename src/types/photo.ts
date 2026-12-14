// The sample and existing snapshots record inference without the method.
export const OFFLINE_GPS_SOURCES = ['offline_gps', 'gps_polygon', 'gps_coastal'] as const;
export type LocationSource = 'lightroom' | 'none' | typeof OFFLINE_GPS_SOURCES[number];

export type Orientation = 'Landscape' | 'Portrait' | 'Square' | 'Unknown';

export interface PhotoRecord {
  id: number;
  capture_time: string | null;
  year: number | null;
  month: number | null;
  day: number | null;
  hour: number | null;
  day_of_week: number | null; // 0 = Sun .. 6 = Sat
  date_valid: boolean;

  camera_raw: string;
  camera_sn: string;
  lens_raw: string;

  focal_length: number | null;
  focal_length_bucket: string;
  focal_length_35mm_raw?: number | null;
  sensor_crop_factor?: number | null;
  focal_length_35mm?: number | null;
  focal_length_35mm_bucket?: string;
  sensor_format?: string;
  camera_type?: string;
  camera_mount?: string;
  aperture: number | null;
  aperture_bucket: string;
  aperture_35mm?: number | null;
  aperture_35mm_bucket?: string;
  shutter_seconds: number | null;
  shutter_label: string;
  shutter_bucket: string;
  iso: number | null;
  iso_bucket: string;
  flash_fired: boolean;

  has_gps: boolean;
  lat: number | null;
  lon: number | null;
  country_raw: string;
  iso_country_code: string;
  state: string;
  city: string;
  sub_location: string;
  location_source: LocationSource;

  rating: number; // 0..5 (0 = unrated)
  pick: number; // -1 = reject, 0 = none, 1 = pick
  color_label: string;
  file_format: string;
  is_virtual_copy: boolean;
  is_video: boolean;
  video_duration: number | null;

  width: number | null;
  height: number | null;
  megapixels: number | null;
  aspect_ratio: number | null;
  orientation: Orientation;
  crop_ratio: number | null;

  is_edited: boolean;
  edit_state: 'Adjusted' | 'Reset' | 'Untouched';
  is_cropped: boolean;
  is_bw: boolean;
  is_hdr: boolean;
  has_masks: boolean;
  has_ai_masks: boolean;
  has_point_color: boolean;
  has_lens_blur: boolean;
  has_profile_corrections: boolean;
  has_ca_removal: boolean;
  process_version: string;
  white_balance: string;
  has_retouch: boolean;
  has_heal: boolean;
  has_clone: boolean;
  has_content_aware_remove: boolean;
  has_generative_remove: boolean;
  is_hdr_merge: boolean;
  is_pano: boolean;
  is_ai_denoise: boolean;
  is_super_res: boolean;
  is_raw_details: boolean;
  is_external_edit: boolean;
  face_count: number;

  root_folder: string;
  folder_path: string;
  shoot_name: string;

  keywords: string[];
  collections: string[];
}

export interface RegexRule {
  id: string;
  pattern: string;
  replacement: string;
  enabled: boolean;
}

export interface AliasRule {
  id: string;
  from: string;
  to: string;
  enabled: boolean;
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

export interface GlobalFilters {
  yearFrom: number | null;
  yearTo: number | null;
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
  countries: string[];
  countriesMatchNone: boolean;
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
  onlyEdited: boolean;
  editStatus: EditStatusFilter;
  editFeatures: EditFeatureKey[];
  editFeaturesMatchNone: boolean;
  onlyHdr: boolean;
  onlyBw: boolean;
  includeOfflineGps: boolean;
  excludeInvalidDates: boolean;
  includeSuspectedClockResets: boolean;
  excludeVirtualCopies: boolean;
  locationBounds: GpsViewportBounds | null;
  focalLengthBucket: string | null;
  focalLength35mmBucket: string | null;
  apertureBucket: string | null;
  isoBucket: string | null;
  shutterBucket: string | null;
  keyword: string | null;
  collection: string | null;
  shootName: string | null;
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
  | 'world_map'
  | 'table';

export type DimensionKey =
  | 'year'
  | 'year_month'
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
  | 'focal_length_bucket'
  | 'focal_length_35mm_bucket'
  | 'aperture_bucket'
  | 'aperture_35mm_bucket'
  | 'shutter_bucket'
  | 'iso_bucket'
  | 'country'
  | 'state'
  | 'city'
  | 'gps_status'
  | 'location_source'
  | 'shoot_name'
  | 'root_folder'
  | 'file_format'
  | 'rating'
  | 'pick_label'
  | 'color_label'
  | 'orientation'
  | 'edit_status'
  | 'edit_state'
  | 'merge_type'
  | 'retouch_type'
  | 'enhance_type'
  | 'white_balance'
  | 'process_version'
  | 'crop_status'
  | 'keyword'
  | 'collection';

export type MetricKey =
  | 'count'
  | 'pct'
  | 'cumulative'
  | 'pick_rate'
  | 'rated_3_plus_rate'
  | 'avg_iso'
  | 'median_iso'
  | 'avg_focal_length'
  | 'avg_focal_length_35mm'
  | 'avg_aperture'
  | 'avg_aperture_35mm'
  | 'avg_crop_factor'
  | 'distinct_days'
  | 'total_megapixels';

export type SortOrder = 'metric_desc' | 'metric_asc' | 'dim_asc' | 'dim_desc';

export type TopSeriesMode = 'count' | 'percentile';

export type ColorScaleMode = 'adaptive' | 'linear';

export interface ExplorerChartConfig {
  chartType: ChartKind;
  xDim: DimensionKey;
  yDim: DimensionKey; // used when chartType === 'heatmap'
  breakdownDim: DimensionKey | 'none';
  metric: MetricKey;
  topN: number;
  topMode?: TopSeriesMode;
  topPercentile?: number;
  sortOrder: SortOrder;
  hideUnknown: boolean;
  colorScale?: ColorScaleMode;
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
  createdAt: string;
}

export type ThemePreference = 'system' | 'light' | 'dark';

export type ResolvedTheme = 'dark' | 'light';

export interface LensDecision {
  id: string;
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
  name: string;
  decisions: LensDecision[];
}

export interface WorkspaceConfig {
  version: number;
  theme: ThemePreference;
  cleanupRules: CleanupRules;
  lensProfiles?: LensProfile[];
  savedCharts: SavedChart[];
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
  lightroomLocationCount: number;
  offlineGpsFilled: number;
  parquetBytes: number;
  catalogDbVersion?: string;
}

export interface IngestProgress {
  stage: 'opening' | 'reading_lookups' | 'querying_photos' | 'normalizing' | 'building_parquet' | 'done';
  percent: number;
  message: string;
  rowsProcessed?: number;
  totalRows?: number;
}
