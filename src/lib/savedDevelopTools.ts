// Snapshot bit positions are append-only. Keep the high bit clear for INT32
// and use NULL when a settings payload cannot be interpreted.
export const SAVED_DEVELOP_COLUMNS = [
  'saved_develop_global_1',
  'saved_develop_global_2',
  'saved_develop_local',
] as const;

const globalTools = [
  ['exposure', 'Exposure'],
  ['contrast', 'Contrast'],
  ['highlights', 'Highlights'],
  ['shadows', 'Shadows'],
  ['whites', 'Whites'],
  ['blacks', 'Blacks'],
  ['brightness', 'Brightness'],
  ['fill_light', 'Fill Light'],
  ['highlight_recovery', 'Highlight Recovery'],
  ['texture', 'Texture'],
  ['clarity', 'Clarity'],
  ['dehaze', 'Dehaze'],
  ['vibrance', 'Vibrance'],
  ['saturation', 'Saturation'],
  ['white_balance', 'White Balance'],
  ['point_curve', 'Point Curve'],
  ['parametric_curve', 'Parametric Curve'],
  ['color_grading', 'Color Grading'],
  ['bw_mix', 'Black & White Mix'],
  ['calibration', 'Calibration'],
  ['sharpening', 'Sharpening'],
  ['luminance_noise', 'Luminance Noise Reduction'],
  ['color_noise', 'Color Noise Reduction'],
  ['transform', 'Transform'],
  ['grain', 'Grain'],
  ['post_crop_vignette', 'Post-Crop Vignette'],
  ['defringe', 'Defringe'],
  ['manual_lens_distortion', 'Manual Lens Distortion'],
  ['lens_vignette', 'Lens Vignetting'],
  ['point_color', 'Point Color'],
  ['red_eye', 'Red Eye Correction'],
] as const;

const hslTools = [
  ['hue_red', 'Red Hue'],
  ['hue_orange', 'Orange Hue'],
  ['hue_yellow', 'Yellow Hue'],
  ['hue_green', 'Green Hue'],
  ['hue_aqua', 'Aqua Hue'],
  ['hue_blue', 'Blue Hue'],
  ['hue_purple', 'Purple Hue'],
  ['hue_magenta', 'Magenta Hue'],
  ['saturation_red', 'Red Saturation'],
  ['saturation_orange', 'Orange Saturation'],
  ['saturation_yellow', 'Yellow Saturation'],
  ['saturation_green', 'Green Saturation'],
  ['saturation_aqua', 'Aqua Saturation'],
  ['saturation_blue', 'Blue Saturation'],
  ['saturation_purple', 'Purple Saturation'],
  ['saturation_magenta', 'Magenta Saturation'],
  ['luminance_red', 'Red Luminance'],
  ['luminance_orange', 'Orange Luminance'],
  ['luminance_yellow', 'Yellow Luminance'],
  ['luminance_green', 'Green Luminance'],
  ['luminance_aqua', 'Aqua Luminance'],
  ['luminance_blue', 'Blue Luminance'],
  ['luminance_purple', 'Purple Luminance'],
  ['luminance_magenta', 'Magenta Luminance'],
  ['glow', 'Glow'],
] as const;

const localTools = [
  ['exposure', 'Exposure'],
  ['contrast', 'Contrast'],
  ['highlights', 'Highlights'],
  ['shadows', 'Shadows'],
  ['whites', 'Whites'],
  ['blacks', 'Blacks'],
  ['brightness', 'Brightness'],
  ['texture', 'Texture'],
  ['clarity', 'Clarity'],
  ['dehaze', 'Dehaze'],
  ['temperature', 'Temperature'],
  ['tint', 'Tint'],
  ['saturation', 'Saturation'],
  ['sharpness', 'Sharpness'],
  ['noise', 'Noise Reduction'],
  ['moire', 'Moiré'],
  ['defringe', 'Defringe'],
  ['hue', 'Hue'],
  ['color', 'Color'],
  ['point_color', 'Point Color'],
  ['point_curve', 'Point Curve'],
  ['grain', 'Grain'],
  ['glow', 'Glow'],
] as const;

function describeTools<Scope extends 'global' | 'local', Name extends string>(
  scope: Scope, column: typeof SAVED_DEVELOP_COLUMNS[number], tools: readonly (readonly [Name, string])[]
) {
  const prefix = scope === 'global' ? 'Global' : 'Local';
  return tools.map(([name, label], index) => ({
    id: `${scope}_${name}` as const,
    label: `${prefix} ${label}`,
    column,
    bit: 1 << index,
  }));
}

export const SAVED_DEVELOP_TOOLS = [
  ...describeTools('global', SAVED_DEVELOP_COLUMNS[0], globalTools),
  ...describeTools('global', SAVED_DEVELOP_COLUMNS[1], hslTools),
  ...describeTools('local', SAVED_DEVELOP_COLUMNS[2], localTools),
];

export type SavedDevelopToolKey = typeof SAVED_DEVELOP_TOOLS[number]['id'];
