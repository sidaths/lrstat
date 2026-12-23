import { SAVED_MASK_TYPES } from './savedMaskTypes';

// Keep chart groups, CSV, calendar details and the Tool picker in agreement.
// Raw tool keys are stable identifiers, including in saved chart URLs.
export const DEVELOP_TOOL_LABELS = new Map([
  ['hsl_hue', 'HSL Hue'],
  ['hsl_saturation', 'HSL Saturation'],
  ['hsl_luminance', 'HSL Luminance'],
  ...SAVED_MASK_TYPES.map(({ key, label }) => [key, `${label} Mask`] as const),
  ['mask_depth_range', 'Depth Range Mask'],
  ['mask_unspecified', 'Unspecified Mask'],
]);

export function developToolLabel(key: string) {
  return DEVELOP_TOOL_LABELS.get(key)
    ?? key.replaceAll('_', ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase());
}
