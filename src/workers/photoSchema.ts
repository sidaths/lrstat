import type { LocationSource } from '../types/photo';

export interface DevelopHistoryToolCount {
  tool: string;
  individual_count: number;
  batch_count: number;
}

export interface ActivityHour {
  epoch_hour: number;
  develop_actions: number;
  export_events: number;
}

export interface DevelopToolHour {
  epoch_hour: number;
  tool: string;
  actions: number;
}

export interface DevelopEditYear {
  edit_year: number;
  seconds: number;
}

// The normalized row represents an image ID as an exact JS number.
// The Arrow encoder widens it to a signed 64-bit integer on the wire.
type PhotoValues = {
  id: number;
  int: number;
  nullableInt: number | null;
  nullableInt16: number | null;
  nullableInt64: bigint | null;
  nullableFloat: number | null;
  text: string;
  nullableText: string | null;
  locationSource: LocationSource;
  editState: 'Adjusted' | 'Reset' | 'Untouched';
  flag: boolean;
  labels: string[];
  nullableToolCounts: DevelopHistoryToolCount[] | null;
  nullableActivityHours: ActivityHour[] | null;
  nullableDevelopToolHours: DevelopToolHour[] | null;
  nullableDevelopEditYears: DevelopEditYear[] | null;
};

// Keep snapshot order independent of the Lightroom SELECT list. One source
// column can expand into several fields, and some values come from lookups.
export const photoSchema = {
  id: 'id',
  capture_time: 'nullableText',
  year: 'nullableInt',
  month: 'nullableInt',
  day: 'nullableInt',
  hour: 'nullableInt',
  day_of_week: 'nullableInt',
  date_valid: 'flag',
  camera_raw: 'text',
  camera_sn: 'text',
  lens_raw: 'text',
  focal_length: 'nullableFloat',
  focal_length_bucket: 'text',
  focal_length_35mm_raw: 'nullableFloat',
  aperture: 'nullableFloat',
  aperture_bucket: 'text',
  shutter_seconds: 'nullableFloat',
  shutter_label: 'text',
  shutter_bucket: 'text',
  iso: 'nullableInt',
  iso_bucket: 'text',
  flash_fired: 'flag',
  has_gps: 'flag',
  lat: 'nullableFloat',
  lon: 'nullableFloat',
  country_raw: 'text',
  iso_country_code: 'text',
  state: 'text',
  city: 'text',
  sub_location: 'text',
  location_source: 'locationSource',
  rating: 'int',
  pick: 'int',
  color_label: 'text',
  file_format: 'text',
  is_virtual_copy: 'flag',
  is_video: 'flag',
  video_duration: 'nullableFloat',
  width: 'nullableInt',
  height: 'nullableInt',
  megapixels: 'nullableFloat',
  aspect_ratio: 'nullableFloat',
  orientation: 'text',
  crop_ratio: 'nullableFloat',
  is_edited: 'flag',
  edit_state: 'editState',
  is_cropped: 'flag',
  is_bw: 'flag',
  is_hdr: 'flag',
  has_masks: 'flag',
  mask_type_bits: 'nullableInt16',
  has_ai_masks: 'flag',
  has_point_color: 'flag',
  has_lens_blur: 'flag',
  has_profile_corrections: 'flag',
  has_ca_removal: 'flag',
  process_version: 'text',
  white_balance: 'text',
  has_retouch: 'flag',
  has_heal: 'flag',
  has_clone: 'flag',
  has_content_aware_remove: 'flag',
  has_generative_remove: 'flag',
  is_hdr_merge: 'flag',
  is_pano: 'flag',
  is_ai_denoise: 'flag',
  is_super_res: 'flag',
  is_raw_details: 'flag',
  is_external_edit: 'flag',
  face_count: 'int',
  root_folder: 'text',
  folder_path: 'text',
  shoot_name: 'text',
  keywords: 'labels',
  collections: 'labels',
  file_extension: 'nullableText',
  file_size_bytes: 'nullableInt64',
  source_file_id: 'nullableInt64',
  last_export_time: 'nullableText',
  develop_history_steps: 'nullableInt',
  develop_history_unknown_steps: 'nullableInt',
  develop_history_undated_steps: 'nullableInt',
  develop_history_tool_steps: 'nullableInt',
  develop_history_batch_steps: 'nullableInt',
  develop_history_settings_steps: 'nullableInt',
  develop_history_sessions: 'nullableInt',
  develop_history_intervals: 'nullableInt',
  develop_history_seconds_60: 'nullableFloat',
  develop_history_seconds_120: 'nullableFloat',
  develop_history_seconds_300: 'nullableFloat',
  develop_history_tool_counts: 'nullableToolCounts',
  xmp_status: 'nullableText',
  xmp_exposure_bias_ev: 'nullableFloat',
  xmp_exposure_program: 'nullableInt',
  xmp_metering_mode: 'nullableInt',
  xmp_focal_length_35mm: 'nullableFloat',
  xmp_gps_altitude: 'nullableFloat',
  xmp_gps_altitude_ref: 'nullableInt',
  activity_hours: 'nullableActivityHours',
  develop_tool_hours: 'nullableDevelopToolHours',
  saved_develop_global_1: 'nullableInt',
  saved_develop_global_2: 'nullableInt',
  saved_develop_local: 'nullableInt',
  develop_history_edit_years: 'nullableDevelopEditYears',
} as const satisfies Record<string, keyof PhotoValues>;

export type NormalizedPhotoRow = {
  -readonly [Key in keyof typeof photoSchema]: PhotoValues[(typeof photoSchema)[Key]];
};

export type DevelopHistoryFields = Pick<NormalizedPhotoRow,
  (`develop_history_${string}` | 'activity_hours' | 'develop_tool_hours') & keyof NormalizedPhotoRow>;

export const emptyXmp = {
  xmp_status: null,
  xmp_exposure_bias_ev: null,
  xmp_exposure_program: null,
  xmp_metering_mode: null,
  xmp_focal_length_35mm: null,
  xmp_gps_altitude: null,
  xmp_gps_altitude_ref: null,
} satisfies Pick<NormalizedPhotoRow, `xmp_${string}` & keyof NormalizedPhotoRow>;
