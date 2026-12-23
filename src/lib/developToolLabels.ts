// Keep chart groups, CSV, calendar details and the Tool picker in agreement.
// Raw tool keys are stable identifiers, including in saved chart URLs.
export const DEVELOP_TOOL_LABELS = new Map([
  ['hsl_hue', 'HSL Hue'],
  ['hsl_saturation', 'HSL Saturation'],
  ['hsl_luminance', 'HSL Luminance'],
  ['mask_subject', 'Subject Mask'],
  ['mask_sky', 'Sky Mask'],
  ['mask_background', 'Background Mask'],
  ['mask_landscape', 'Landscape Mask'],
  ['mask_people', 'People Mask'],
  ['mask_objects', 'Objects Mask'],
  ['mask_brush', 'Brush Mask'],
  ['mask_linear_gradient', 'Linear Gradient Mask'],
  ['mask_radial_gradient', 'Radial Gradient Mask'],
  ['mask_color_range', 'Color Range Mask'],
  ['mask_luminance_range', 'Luminance Range Mask'],
  ['mask_depth_range', 'Depth Range Mask'],
  ['mask_unspecified', 'Unspecified Mask'],
]);

export function developToolLabel(key: string) {
  return DEVELOP_TOOL_LABELS.get(key)
    ?? key.replaceAll('_', ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase());
}
