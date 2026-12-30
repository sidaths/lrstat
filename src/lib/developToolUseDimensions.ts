import type { DimensionKey } from '../types/photo';

const DEVELOP_TOOL_USE_DIMENSIONS: ReadonlySet<string> = new Set<DimensionKey>([
  'year', 'capture_year', 'capture_date', 'year_month', 'month', 'day_of_week', 'hour',
  'camera', 'camera_brand', 'sensor_format', 'camera_type', 'camera_mount', 'crop_factor',
  'lens', 'lens_brand', 'lens_brand_source', 'lens_type', 'lens_speed_class', 'lens_aperture_type',
  'lens_focal_class', 'lens_focal_coverage', 'lens_trait',
  'focal_length_bucket', 'focal_length_35mm_bucket', 'focal_length_35mm_source',
  'aperture_bucket', 'aperture_35mm_bucket', 'shutter_bucket', 'iso_bucket',
  'exposure_compensation', 'exposure_compensation_thirds', 'nonzero_compensation_thirds',
  'exposure_program', 'metering_mode',
  'country', 'state', 'city', 'gps_status', 'location_source', 'shoot_name', 'root_folder',
  'file_format', 'file_extension', 'is_virtual_copy', 'rating', 'pick_label', 'color_label', 'orientation',
  'keyword', 'collection', 'has_faces',
]);

export function isDevelopToolUseDimension(value: string): value is DimensionKey {
  return DEVELOP_TOOL_USE_DIMENSIONS.has(value);
}
