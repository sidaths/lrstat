import type { EditFeatureKey } from '../types/photo';
import { SAVED_MASK_TYPES, UNMAPPED_MASK_BITS } from './savedMaskTypes';
import { type SAVED_DEVELOP_COLUMNS, SAVED_DEVELOP_TOOLS } from './savedDevelopTools';

export const maskTypeTest = (bit: number) => `((mask_type_bits & ${bit}) <> 0)`;
export const unknownMaskType = `(has_masks AND (COALESCE(mask_type_bits, 0) = 0 OR ${maskTypeTest(UNMAPPED_MASK_BITS)}))`;
export const savedDevelopToolTest = ({ column, bit }: typeof SAVED_DEVELOP_TOOLS[number]) => `((${column} & ${bit}) <> 0)`;
export const EDIT_FEATURE_DEFS: readonly {
  key: EditFeatureKey;
  label: string;
  column: string;
  sourceColumn?: typeof SAVED_DEVELOP_COLUMNS[number];
}[] = [
  { key: 'cropped', label: 'Cropped', column: 'is_cropped' },
  { key: 'masks', label: 'Masks', column: 'has_masks' },
  { key: 'ai_masks', label: 'AI Masks', column: 'has_ai_masks' },
  { key: 'bw', label: 'B&W', column: 'is_bw' },
  { key: 'hdr_edit', label: 'HDR Edit', column: 'is_hdr' },
  { key: 'hdr_merge', label: 'HDR Merge', column: 'is_hdr_merge' },
  { key: 'pano', label: 'Panorama', column: 'is_pano' },
  { key: 'point_color', label: 'Point Color', column: 'has_point_color' },
  { key: 'lens_blur', label: 'Lens Blur', column: 'has_lens_blur' },
  { key: 'heal', label: 'Heal', column: 'has_heal' },
  { key: 'clone', label: 'Clone', column: 'has_clone' },
  {
    key: 'content_aware_remove',
    label: 'Content-Aware Remove',
    column: 'has_content_aware_remove',
  },
  {
    key: 'generative_remove',
    label: 'Generative Remove',
    column: 'has_generative_remove',
  },
  { key: 'ai_denoise', label: 'AI Denoise', column: 'is_ai_denoise' },
  { key: 'super_res', label: 'Super Resolution', column: 'is_super_res' },
  { key: 'raw_details', label: 'Raw Details', column: 'is_raw_details' },
  { key: 'external_edit', label: 'External Edit', column: 'is_external_edit' },
  ...SAVED_MASK_TYPES.map(({ key, label, bit }) => ({ key, label: `${label} Mask`, column: maskTypeTest(bit) })),
  { key: 'mask_unknown', label: 'Unknown Mask Type', column: unknownMaskType },
  ...SAVED_DEVELOP_TOOLS.map(tool => ({
    key: tool.id, label: tool.label, column: savedDevelopToolTest(tool), sourceColumn: tool.column,
  })),
];
