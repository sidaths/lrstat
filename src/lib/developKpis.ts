import type { DevelopKpiKey } from '../types/photo';

// The tile and its filter must agree even when another Edits choice is active.
export const DEVELOP_KPIS = {
  adjusted: { label: 'Adjusted', predicate: "edit_state = 'Adjusted'" },
  cropped: { label: 'Cropped', predicate: 'is_cropped' },
  masks: { label: 'Masks', predicate: 'has_masks' },
  ai_masks: { label: 'AI Masks', predicate: 'has_ai_masks' },
  generative_remove: { label: 'Generative Remove', predicate: 'has_generative_remove' },
  merged: { label: 'HDR Merge / Panos', predicate: '(is_hdr_merge OR is_pano)' },
  ai_denoise: { label: 'AI Denoise', predicate: 'is_ai_denoise' },
  hdr_edit: { label: 'HDR Edit Mode', predicate: 'is_hdr' },
  external_edit: { label: 'External / PS Edits', predicate: 'is_external_edit' },
} satisfies Record<DevelopKpiKey, { label: string; predicate: string }>;

export const DEVELOP_KPI_KEYS = Object.keys(DEVELOP_KPIS) as DevelopKpiKey[];
