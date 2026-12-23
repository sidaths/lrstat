import type { GlobalFilters } from '../types/photo';

export const EDIT_STYLES = [
  { key: 'hdr_edit', field: 'onlyHdr', label: 'HDR Edit', keywords: ['hdr'] },
  { key: 'bw', field: 'onlyBw', label: 'B&W', keywords: ['black & white', 'black and white'] },
] as const;

export function singleFeatureStyle(filters: Pick<GlobalFilters, 'editFeatures' | 'editFeaturesMatchNone'>) {
  if (filters.editFeaturesMatchNone || filters.editFeatures.length !== 1) return undefined;
  return EDIT_STYLES.find(style => style.key === filters.editFeatures[0])?.key;
}
