import { expect, it } from 'vitest';
import { createDevelopHistoryAccumulator } from '../developHistory';

type HistoryRow = [image: number, date: unknown, name: unknown, video?: boolean];

function summarize(rows: HistoryRow[]) {
  const accumulator = createDevelopHistoryAccumulator();
  for (const row of rows) accumulator.append(...row);
  accumulator.finish();
  return accumulator.forPhoto;
}

it('retains per-photo counts and threshold sensitivity from consecutive tool activity', () => {
  const photo = 2 ** 32 + 1;
  const read = summarize([
    [1, null, 'Exposure'],
    [photo, 100, 'Import'],
    [photo, 110, 'Exposure'],
    [photo, 120, 'Exposure'],
    [photo, 200, 'Crop Rectangle'],
    [photo, 410, 'Add Subject'],
    [photo, 820, 'Mask 1: Exposure'],
    [photo, 830, 'Preset: Fixture private name'],
    [photo, 840, 'Enable Lens Profile'],
    [photo, 850, 'My exposure and crop notes'],
  ]);

  expect(read(photo)).toEqual({
    develop_history_steps: 9,
    develop_history_unknown_steps: 1,
    develop_history_undated_steps: 0,
    develop_history_tool_steps: 5,
    develop_history_settings_steps: 2,
    develop_history_batch_steps: 0,
    develop_history_sessions: 3,
    develop_history_intervals: 2,
    develop_history_seconds_60: 10,
    develop_history_seconds_120: 90,
    develop_history_seconds_300: 300,
    develop_history_edit_years: [{ edit_year: 2001, seconds: 90 }],
    activity_hours: [{ epoch_hour: 271752, develop_actions: 5, export_events: 0 }],
    develop_tool_hours: [
      { epoch_hour: 271752, tool: 'crop', actions: 1 },
      { epoch_hour: 271752, tool: 'exposure', actions: 2 },
      { epoch_hour: 271752, tool: 'local_exposure', actions: 1 },
      { epoch_hour: 271752, tool: 'mask_subject', actions: 1 },
    ],
    develop_history_tool_counts: [
      { tool: 'crop', individual_count: 1, batch_count: 0 },
      { tool: 'exposure', individual_count: 2, batch_count: 0 },
      { tool: 'local_exposure', individual_count: 1, batch_count: 0 },
      { tool: 'mask_subject', individual_count: 1, batch_count: 0 },
    ],
  });
  expect(read(1)).toMatchObject({
    develop_history_tool_steps: 1,
    develop_history_undated_steps: 1,
    activity_hours: [],
    develop_tool_hours: [],
    develop_history_sessions: null,
    develop_history_intervals: 0,
    develop_history_seconds_120: null,
    develop_history_edit_years: [],
  });
  expect(read(99)).toMatchObject({
    develop_history_steps: 0,
    develop_history_sessions: null,
    develop_history_tool_counts: [],
    develop_history_edit_years: [],
    activity_hours: [],
    develop_tool_hours: [],
  });
});

it('attributes each qualifying gap to the UTC year of its later action', () => {
  const newYear = (Date.UTC(2024, 0, 1) - Date.UTC(2001, 0, 1)) / 1000;
  const fraction = 2 ** -23;
  const read = summarize([
    [1, newYear - 100.5, 'Exposure'],
    [1, newYear - 20.5, 'Contrast'],
    [1, newYear - fraction, 'Exposure'],
    [1, newYear, 'Dehaze'],
    [1, newYear + 120, 'Texture'],
    [1, newYear + 240.125, 'Crop Rectangle'],
    [2, newYear + 240.25, 'Exposure'],
    [1, newYear + 240.375, 'Shadows'],
    [1, newYear + 241.125, 'Blacks'],
  ]);

  expect(read(1)).toMatchObject({
    develop_history_seconds_120: 221.25,
    develop_history_edit_years: [
      { edit_year: 2023, seconds: 100.5 - fraction },
      { edit_year: 2024, seconds: 120.75 + fraction },
    ],
  });
  expect(read(2).develop_history_edit_years).toEqual([]);
});

it('counts occupied UTC hours per still, including repeat exports without retaining labels', () => {
  const read = summarize([
    [1, null, 'Export: no timestamp'],
    [1, 0, 'Exposure'],
    [2, 10, 'Export'],
    [1, 3599.9, ' EXPORT: Personal destination '],
    [2, 3599.9, 'Import'],
    [1, 3599.99, 'Export (2 files)'],
    [1, 3600, 'Export'],
    [1, 3601, 'Preset: Some settings'],
    [1, 3602, 'Exported settings'],
    [1, 86399, 'Mask 1: Exposure'],
    [1, 86400, 'Contrast'],
  ]);
  expect(read(1).activity_hours).toEqual([
    { epoch_hour: 271752, develop_actions: 1, export_events: 2 },
    { epoch_hour: 271753, develop_actions: 0, export_events: 1 },
    { epoch_hour: 271775, develop_actions: 1, export_events: 0 },
    { epoch_hour: 271776, develop_actions: 1, export_events: 0 },
  ]);
  expect(read(2).activity_hours).toEqual([{ epoch_hour: 271752, develop_actions: 0, export_events: 1 }]);
  expect(read(1).develop_tool_hours).toEqual([
    { epoch_hour: 271752, tool: 'exposure', actions: 1 },
    { epoch_hour: 271775, tool: 'local_exposure', actions: 1 },
    { epoch_hour: 271776, tool: 'contrast', actions: 1 },
  ]);
  expect(read(2).develop_tool_hours).toEqual([]);
  expect(read(1)).toMatchObject({
    develop_history_unknown_steps: 1, develop_history_undated_steps: 1,
    develop_history_tool_steps: 3, develop_history_settings_steps: 1,
  });
  expect(JSON.stringify(read(1))).not.toContain('Personal destination');
});

it('groups tool counts by photo and UTC hour independently of edit order', () => {
  const read = summarize([
    [1, 3580, 'Exposure'], [2, 3581, 'Exposure'], [1, 3582, 'Contrast'],
    [1, 3599, 'Exposure'], [1, 3600, 'Exposure'], [1, 3600, 'Contrast'],
    [1, 3601, 'Preset: private'], [1, 3602, 'unknown'], [1, 3603, 'Export'],
  ]);
  expect(read(1).develop_tool_hours).toEqual([
    { epoch_hour: 271752, tool: 'contrast', actions: 1 },
    { epoch_hour: 271752, tool: 'exposure', actions: 2 },
    { epoch_hour: 271753, tool: 'contrast', actions: 1 },
    { epoch_hour: 271753, tool: 'exposure', actions: 1 },
  ]);
  expect(read(2).develop_tool_hours).toEqual([{ epoch_hour: 271752, tool: 'exposure', actions: 1 }]);
});

it('keeps multi-photo exports and excludes batch tool changes across an hour boundary', () => {
  const a = createDevelopHistoryAccumulator();
  for (let id = 1; id <= 5; id++) a.append(id, 3599.5 + id / 5, 'Tint');
  for (let id = 1; id <= 5; id++) a.append(id, 3601, 'Export');
  a.finish();
  for (let id = 1; id <= 5; id++) {
    expect(a.forPhoto(id)).toMatchObject({
      develop_history_batch_steps: 1,
      develop_history_tool_steps: 0,
      activity_hours: [{ epoch_hour: 271753, develop_actions: 0, export_events: 1 }],
      develop_tool_hours: [],
    });
  }
});

it('keeps recorded local sliders distinct from global sliders and masks', () => {
  const read = summarize([
    [1, 10, 'Exposure'],
    [1, 11, 'Update Exposure Adjustment'],
    [1, 12, 'Update Color Temperature Adjustment'],
    [1, 13, 'Mask 12 Inverted: Update Exposure Adjustment'],
    [1, 14, 'Mask 12: Add Linear Gradient'],
    [1, 15, 'Add Spot Removal'],
    [1, 16, 'Update Heal'],
    [1, 17, 'Update Private Name Adjustment'],
    [1, 18, 'Fixture Custom Mask: Update Texture Adjustment'],
    [1, 19, 'Fixture Custom Mask: Update Dehaze Adjustment'],
    [1, 20, 'Fixture Custom Mask: Update Private Name Adjustment'],
    [1, 21, 'Preset: Fixture Custom Mask: Update Texture Adjustment'],
  ]);
  expect(read(1)).toMatchObject({
    develop_history_settings_steps: 1,
    develop_history_unknown_steps: 2,
    develop_history_tool_counts: [
      { tool: 'exposure', individual_count: 1, batch_count: 0 },
      { tool: 'local_dehaze', individual_count: 1, batch_count: 0 },
      { tool: 'local_exposure', individual_count: 2, batch_count: 0 },
      { tool: 'local_temperature', individual_count: 1, batch_count: 0 },
      { tool: 'local_texture', individual_count: 1, batch_count: 0 },
      { tool: 'mask_linear_gradient', individual_count: 1, batch_count: 0 },
      { tool: 'retouch', individual_count: 2, batch_count: 0 },
    ],
  });
  expect(JSON.stringify(read(1))).not.toContain('Fixture Custom Mask');
});

it('records global and local Point Color changes and resets, HSL controls, and grading', () => {
  const names = [
    'Point Color', 'Point Color 1: Hue Shift', 'Point Color 1: Sat. Shift',
    'Point Color 2: Added', 'Point Color 2: Range', 'Reset Point Color',
    'Mask 1: Point Color 1: Lum. Range Updated',
    'Mask 2 Inverted: Point Color 1: Hue/Sat. Shift',
    'Fixture Custom Mask: Update Point Colors',
    'Reset Mask 2 Point Color Adjustments',
    'Red Hue Shift', 'Blue Saturation Shift', 'Aqua Luminance Shift', 'Saturation',
    'Color Grading Balance', 'Color Grading Blending', 'Split Toning Balance',
    'Highlight Saturation', 'Global Hue', 'Midtone Luminance',
    'Point Color 1: Fixture private action', 'Fixture Hue Shift',
    'Camera Profile: Point Color 1: Range',
  ];
  const read = summarize(names.map((name, index) => [1, index, name]));
  expect(read(1)).toMatchObject({
    develop_history_steps: names.length,
    develop_history_settings_steps: 1,
    develop_history_unknown_steps: 2,
    develop_history_tool_steps: 20,
    activity_hours: [{ epoch_hour: 271752, develop_actions: 20, export_events: 0 }],
    develop_tool_hours: [
      { epoch_hour: 271752, tool: 'color_grading', actions: 6 },
      { epoch_hour: 271752, tool: 'hsl_hue', actions: 1 },
      { epoch_hour: 271752, tool: 'hsl_luminance', actions: 1 },
      { epoch_hour: 271752, tool: 'hsl_saturation', actions: 1 },
      { epoch_hour: 271752, tool: 'local_point_color', actions: 3 },
      { epoch_hour: 271752, tool: 'local_point_color_reset', actions: 1 },
      { epoch_hour: 271752, tool: 'point_color', actions: 5 },
      { epoch_hour: 271752, tool: 'point_color_reset', actions: 1 },
      { epoch_hour: 271752, tool: 'saturation', actions: 1 },
    ],
  });
});

it('uses a single mask family for explicit modern and legacy mask actions', () => {
  const names = [
    'Add People', 'Delete Person 1', 'Add Sky', 'Add Background',
    'Subtract Subject', 'Add Landscape', 'Add Objects', 'Update Object 2',
    'Add Color Range', 'Range Mask Type: Color', 'Range Mask Type: Luminance',
    'Update Luminance Range Mask', 'Add Depth Range', 'Add Linear Gradient',
    'Update Graduated Filter', 'Add Radial Gradient', 'Add Radial Filter',
    'Add Brush Stroke', 'Add Brush', 'Invert Mask 8',
    'Range Mask Type: Off', 'Enable Masks', 'Mask 2: Update Exposure Adjustment',
  ];
  const read = summarize(names.map((name, index) => [1, index, name]));
  expect(read(1)).toMatchObject({
    develop_history_tool_steps: names.length,
    develop_history_unknown_steps: 0,
    activity_hours: [{ epoch_hour: 271752, develop_actions: names.length, export_events: 0 }],
    develop_tool_hours: [
      { epoch_hour: 271752, tool: 'local_exposure', actions: 1 },
      { epoch_hour: 271752, tool: 'mask_background', actions: 1 },
      { epoch_hour: 271752, tool: 'mask_brush', actions: 2 },
      { epoch_hour: 271752, tool: 'mask_color_range', actions: 2 },
      { epoch_hour: 271752, tool: 'mask_depth_range', actions: 1 },
      { epoch_hour: 271752, tool: 'mask_landscape', actions: 1 },
      { epoch_hour: 271752, tool: 'mask_linear_gradient', actions: 2 },
      { epoch_hour: 271752, tool: 'mask_luminance_range', actions: 2 },
      { epoch_hour: 271752, tool: 'mask_objects', actions: 2 },
      { epoch_hour: 271752, tool: 'mask_people', actions: 2 },
      { epoch_hour: 271752, tool: 'mask_radial_gradient', actions: 2 },
      { epoch_hour: 271752, tool: 'mask_sky', actions: 1 },
      { epoch_hour: 271752, tool: 'mask_subject', actions: 1 },
      { epoch_hour: 271752, tool: 'mask_unspecified', actions: 3 },
    ],
  });
});

it('recognizes legacy sliders, settings and process maintenance as distinct actions', () => {
  const read = summarize([
    [1, 1, 'Black Clipping'],
    [1, 2, 'Fill Light'],
    [1, 3, 'White Balance: As Shot'],
    [1, 4, 'New Remove Spot'],
    [1, 5, 'Range Mask Type: Luminance'],
    [1, 6, 'Add Brush Stroke'],
    [1, 7, 'Synchronize Local Adjustments'],
    [1, 8, 'Synchronize Camera Profile: Synthetic Name'],
    [1, 9, 'Multiple Settings'],
    [1, 10, 'Update to Current Process (2012)'],
  ]);
  expect(read(1)).toMatchObject({
    develop_history_settings_steps: 3,
    develop_history_unknown_steps: 0,
    develop_history_tool_steps: 6,
    develop_history_tool_counts: [
      { tool: 'black_clipping', individual_count: 1, batch_count: 0 },
      { tool: 'fill_light', individual_count: 1, batch_count: 0 },
      { tool: 'mask_brush', individual_count: 1, batch_count: 0 },
      { tool: 'mask_luminance_range', individual_count: 1, batch_count: 0 },
      { tool: 'retouch', individual_count: 1, batch_count: 0 },
      { tool: 'white_balance', individual_count: 1, batch_count: 0 },
    ],
  });
});

it('rejects intervening activity from any item and ambiguous timestamp groups', () => {
  const read = summarize([
    [1, 1, 'Exposure'],
    [1, 1, 'Blacks'],
    [1, 5, 'Clarity'],
    [1, 9, 'Some unrecognized action'],
    [1, 13, 'Exposure'],
    [2, 13, 'Exposure', true],
    [1, 14, 'Tint'],
    [2, 18, 'Export', true],
    [1, 21, 'Crop Angle'],
    [1, 22, 'Reset Settings'],
    [1, 25, 'Vibrance'],
    [2, 27, 'Hue', true],
    [1, 30, 'Highlights'],
    [1, 105, 'Highlights'],
  ]);
  expect(read(1)).toMatchObject({
    develop_history_tool_steps: 9,
    develop_history_sessions: 5,
    develop_history_intervals: 2,
    develop_history_seconds_60: 4,
    develop_history_seconds_120: 79,
    develop_history_seconds_300: 79,
  });
});

it('uses row-centered inclusive batch windows and distinct items with exactly matching labels', () => {
  const read = summarize([
    [1, 49, 'Exposure'],
    [1, 49, 'Exposure'],
    [2, 49, 'Exposure'],
    [3, 50, 'Exposure'],
    [4, 51, 'Exposure'],
    [5, 51, 'Exposure', true],
    [6, 51, ' Exposure'],
    [7, 100, 'Mask 1: Exposure'],
    [8, 100, 'Mask 2: Exposure'],
    [9, 100, 'Mask 3: Exposure'],
    [10, 100, 'Mask 4: Exposure'],
    [11, 100, 'Mask 5: Exposure'],
    [1, 110, 'Paste Settings'],
    [2, 110, 'Paste Settings'],
    [3, 110, 'Paste Settings'],
    [4, 111, 'Paste Settings'],
    [5, 111, 'Paste Settings', true],
  ]);
  expect(read(1)).toMatchObject({ develop_history_tool_steps: 2, develop_history_batch_steps: 1 });
  expect(read(3)).toMatchObject({
    develop_history_tool_steps: 0,
    develop_history_settings_steps: 0,
    develop_history_batch_steps: 2,
    develop_history_sessions: null,
    develop_history_tool_counts: [{ tool: 'exposure', individual_count: 0, batch_count: 1 }],
  });
  expect(read(4)).toMatchObject({ develop_history_tool_steps: 1, develop_history_batch_steps: 1 });
  expect(read(6).develop_history_batch_steps).toBe(0);
  expect(read(7).develop_history_batch_steps).toBe(0);
});

it('preserves missing durations even when a higher threshold has an interval', () => {
  const read = summarize([
    [1, 10, 'Crop Rectangle'],
    [1, 211, 'Crop Angle'],
    [2, 550, 'Exposure'],
    [2, 550, 'Whites'],
  ]);
  expect(read(1)).toMatchObject({
    develop_history_sessions: 2,
    develop_history_intervals: 0,
    develop_history_seconds_60: null,
    develop_history_seconds_120: null,
    develop_history_seconds_300: 201,
  });
  expect(read(2)).toMatchObject({
    develop_history_sessions: 1,
    develop_history_intervals: 0,
    develop_history_seconds_300: null,
  });
});

it('keeps batch windows and intervals aligned when the streaming buffer rolls forward', () => {
  const accumulator = createDevelopHistoryAccumulator();
  for (let i = 0; i < 5000; i++) accumulator.append(1, i * 3, 'Exposure');
  for (let image = 1; image <= 5; image++) accumulator.append(image, 15000, 'Exposure');
  accumulator.append(1, 15003, 'Exposure');
  accumulator.finish();

  expect(accumulator.forPhoto(1)).toMatchObject({
    develop_history_tool_steps: 5001,
    develop_history_batch_steps: 1,
    develop_history_sessions: 2,
    develop_history_intervals: 4999,
    develop_history_seconds_120: 14997,
  });
  expect(accumulator.forPhoto(5)).toMatchObject({
    develop_history_tool_steps: 0,
    develop_history_batch_steps: 1,
    develop_history_sessions: null,
  });
});

it('separates source and maintenance labels from adjustments and rejects unknown labels and dates', () => {
  const read = summarize([
    [1, null, '曝光度'],
    [1, '0010', 'Exposure'],
    [1, Number.POSITIVE_INFINITY, 'Crop Angle'],
    [1, 13, 'From a Lightroom Exposure Preset'],
    [1, 14, 'Update to Current Process Version'],
    [1, 15, 'Lens Profile Setup: Generic'],
    [1, 16, 'Mask 2: Preset: Synthetic Private Name'],
    [1, 17, 'Add Subject with private name'],
    [1, 18, 'Camera Profile: ' + 'X'.repeat(257)],
    [1, 19, null],
  ]);
  expect(read(1)).toMatchObject({
    develop_history_steps: 10,
    develop_history_unknown_steps: 4,
    develop_history_undated_steps: 3,
    develop_history_tool_steps: 2,
    develop_history_settings_steps: 2,
    develop_history_sessions: null,
    develop_history_seconds_300: null,
  });
});
