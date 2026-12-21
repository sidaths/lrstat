import { duckdbEngine, type FilterOptions } from '../lib/duckdbEngine';
import { deriveExposureFacets, type ExposureFilterKey, type ExposureSelection } from '../lib/exposureFacets';
import type { FilterDropdownValue, RadioSectionConfig } from '../lib/filterDropdownState';
import type { GlobalFilters } from '../types/photo';
import { SearchableFilterDropdown } from './SearchableFilterDropdown';

const FIELDS = [
  { key: 'isoBucket', label: 'ISO', all: 'All ISO values', keywords: ['ISO', 'sensitivity'] },
  {
    key: 'apertureBucket', label: 'Shot Aperture', all: 'All shot apertures',
    keywords: ['aperture', 'f-stop'],
  },
  {
    key: 'shutterBucket', label: 'Shutter Speed', all: 'All shutter speeds',
    keywords: ['shutter speed', 'exposure time'],
  },
] as const;

const allValue = '';
const defaultSummary = 'All exposures';

export function exposureSummary(filters: GlobalFilters) {
  const parts = [];
  for (const { key, label } of FIELDS) {
    const selected = filters[key];
    if (selected) {
      const prefix = key === 'isoBucket' || selected === 'Unknown' ? label + ' ' : '';
      parts.push(prefix + selected);
    }
  }
  return parts.join(' · ');
}

function selectedBucket(draft: FilterDropdownValue, key: ExposureFilterKey): string | null {
  const field = draft[key];
  return field?.kind === 'radio' ? field.value || null : null;
}

function exposureSelection(draft: FilterDropdownValue): ExposureSelection {
  return {
    isoBucket: selectedBucket(draft, 'isoBucket'),
    apertureBucket: selectedBucket(draft, 'apertureBucket'),
    shutterBucket: selectedBucket(draft, 'shutterBucket'),
  };
}

export function ExposureFilter({ filters, options, onChange }: {
  filters: GlobalFilters;
  options: FilterOptions['exposure'];
  onChange: (next: GlobalFilters) => void;
}) {
  const value: FilterDropdownValue = {};
  for (const { key } of FIELDS) {
    value[key] = { kind: 'radio', value: filters[key] ?? allValue };
  }

  const draftSections = (draft: FilterDropdownValue): RadioSectionConfig[] => {
    const selection = exposureSelection(draft);
    const facets = deriveExposureFacets(options, selection);
    return FIELDS.map(({ key, label, all, keywords }) => {
      const selected = selection[key];
      const { all: matchAll, buckets } = facets[key];
      const choices = buckets.map(bucket => ({ ...bucket, label: bucket.value, keywords: [...keywords] }));
      if (selected && !buckets.some(bucket => bucket.value === selected)) {
        // Preserve a selection restored from a link even if this catalog lacks it.
        choices.unshift({ value: selected, label: selected + ' (unavailable)', count: 0, keywords: [...keywords] });
      }

      return {
        id: key,
        kind: 'radio',
        label,
        defaultValue: allValue,
        options: [{ value: allValue, label: all, count: matchAll }, ...choices],
      };
    });
  };

  const applyDraft = (draft: FilterDropdownValue): GlobalFilters => ({
    ...filters, ...exposureSelection(draft),
  });

  return (
    <SearchableFilterDropdown
      id="exposure"
      label="Exposure"
      headerLabel="Exposure"
      summary={exposureSummary(filters) || defaultSummary}
      defaultSummary={defaultSummary}
      sections={draftSections}
      value={value}
      searchPlaceholder="Search ISO, aperture or shutter…"
      onApply={draft => onChange(applyDraft(draft))}
      getDraftCount={draft => duckdbEngine.queryFilterCount(applyDraft(draft))}
    />
  );
}
