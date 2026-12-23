// The positions are inferred from maskTypeStatus and saved corrections.
// The leftmost character is bit 0. Keep unverified positions unnamed.
export const SAVED_MASK_TYPES = [
  { key: 'mask_subject', label: 'Subject', bit: 1 << 0, ai: true },
  { key: 'mask_sky', label: 'Sky', bit: 1 << 1, ai: true },
  { key: 'mask_background', label: 'Background', bit: 1 << 2, ai: true },
  { key: 'mask_landscape', label: 'Landscape', bit: 1 << 3, ai: true },
  { key: 'mask_people', label: 'People', bit: 1 << 5, ai: true },
  { key: 'mask_objects', label: 'Objects', bit: 1 << 12, ai: true },
  { key: 'mask_brush', label: 'Brush', bit: 1 << 6, ai: false },
  { key: 'mask_linear_gradient', label: 'Linear Gradient', bit: 1 << 7, ai: false },
  { key: 'mask_radial_gradient', label: 'Radial Gradient', bit: 1 << 8, ai: false },
  { key: 'mask_color_range', label: 'Color Range', bit: 1 << 9, ai: false },
  { key: 'mask_luminance_range', label: 'Luminance Range', bit: 1 << 10, ai: false },
] as const;

export type SavedMaskKey = typeof SAVED_MASK_TYPES[number]['key'];
export const AI_MASK_BITS = SAVED_MASK_TYPES.reduce((bits, type) => type.ai ? bits | type.bit : bits, 0);
export const UNMAPPED_MASK_BITS = 0x3fff & ~SAVED_MASK_TYPES.reduce((bits, type) => bits | type.bit, 0);
