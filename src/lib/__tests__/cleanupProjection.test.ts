import { it, expect } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DimensionKey } from '../../types/photo';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

it('retains snapshot fields in the raw table without duplicating them in analytics', async () => {
  const encoder = createPhotoArrowAccumulator();
  for (const row of createAnalyticsCatalog()) encoder.append(row);
  const { columns, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const snapshotOnly = [
      'capture_time', 'day', 'focal_length_35mm_raw', 'shutter_label', 'flash_fired',
      'iso_country_code', 'sub_location', 'video_duration', 'width', 'height',
      'aspect_ratio', 'folder_path',
    ];
    expect(columns('photos_raw')).toEqual(expect.arrayContaining(snapshotOnly));
    const clean = columns('photos_clean');
    expect(clean).toEqual(expect.arrayContaining(['id', 'capture_date', 'lens_raw', 'lens', 'camera_sn']));
    const labels = [
      'pick_label', 'edit_status', 'merge_type', 'retouch_type', 'enhance_type',
      'crop_status', 'gps_status', 'location_source_label',
    ];
    expect([...snapshotOnly, ...labels].filter(name => clean.includes(name))).toEqual([]);
  } finally {
    close();
  }
});

it('resolves chart labels from cleaned values, including after a rule edit', async () => {
  const encoder = createPhotoArrowAccumulator();
  encoder.append({
    ...createAnalyticsCatalog()[0], is_hdr: true, is_bw: true, is_cropped: true,
    has_clone: true, has_heal: true, is_hdr_merge: true, is_pano: true,
    is_ai_denoise: true, is_super_res: true, keywords: ['Portrait'],
    has_gps: true, lat: 100, lon: 5, location_source: 'lightroom',
  });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const rules = createDefaultCleanupRules();
    rules.camera.aliases.unshift({ id: 'new', from: 'Canon EOS R5', to: 'Renamed', enabled: true });
    await engine.applyCleanupRules(rules);
    const labels: [DimensionKey, string][] = [
      ['pick_label', 'Picked'], ['edit_status', 'HDR + B&W'], ['merge_type', 'HDR Panorama'],
      ['retouch_type', 'Heal & Clone'], ['enhance_type', 'AI Denoise'], ['crop_status', 'Cropped'],
      ['gps_status', 'Without GPS'], ['location_source', 'Included in Lightroom'],
    ];
    for (const [dimension, label] of labels) {
      const cells = await engine.queryHeatmap(dimension, 'keyword', 'count', {
        ...createDefaultFilters(), cameras: ['Renamed'],
      });
      expect(cells).toEqual([{ x_val: label, y_val: 'Portrait', row_count: 1, metric_val: 1 }]);
    }
  } finally {
    close();
  }
});
