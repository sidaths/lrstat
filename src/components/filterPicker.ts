import type { GlobalFilters } from '../types/photo';
import type { CardFilterGroup } from '../lib/cardFilters';
import type { FilterDropdownValue, FilterSectionConfig } from '../lib/filterDropdownState';
import type { DraftOptions } from './SearchableFilterDropdown';

// The toolbar and Search filters share a single definition of each field.
// A combined draft passes the selections from earlier pickers as its base.
export interface FilterPicker {
  id: string;
  group: CardFilterGroup;
  label: string;
  defaultSummary: string;
  summary: string;
  wrapSummaryAt?: string;
  sections: FilterSectionConfig[];
  value: FilterDropdownValue;
  apply: (draft: FilterDropdownValue, base?: GlobalFilters) => GlobalFilters;
  loadDraftOptions?: () => Promise<DraftOptions>;
  deriveDraft?: DraftOptions;
  searchPlaceholder: string;
}
