import { duckdbEngine, type FilterOptions } from '../lib/duckdbEngine';
import { deriveExposureFacets, exposureOrder, type ExposureSelection } from '../lib/exposureFacets';
import {
  checkboxValue, resolveCheckbox, type CheckboxSectionConfig, type FilterDropdownValue,
} from '../lib/filterDropdownState';
import type { GlobalFilters } from '../types/photo';
import { SearchableFilterDropdown } from './SearchableFilterDropdown';

const FIELDS = [
  { key: 'isoBuckets', label: 'ISO', noun: 'ISO values', keywords: ['ISO', 'sensitivity'] },
  {
    key: 'apertureBuckets', label: 'Shot Aperture', noun: 'shot apertures',
    keywords: ['aperture', 'f-stop'],
  },
  {
    key: 'shutterBuckets', label: 'Shutter Speed', noun: 'shutter speeds',
    keywords: ['shutter speed', 'exposure time'],
  },
] as const;

const defaultSummary = 'All exposures';

export function exposureSummary(filters: GlobalFilters) {
  const parts = [];
  for (const { key, label, noun } of FIELDS) {
    const selected = filters[key];
    if (filters[`${key}MatchNone`]) {
      parts.push(`No ${noun} (0)`);
    } else if (selected.length > 0) {
      const prefix = key === 'isoBuckets' || selected.includes('Unknown') ? label + ' ' : '';
      parts.push(prefix + [...selected].sort(exposureOrder[key]).join(', '));
    }
  }
  return parts.join(' · ');
}

function exposureSelection(draft: FilterDropdownValue): ExposureSelection {
  const iso = resolveCheckbox(draft.isoBuckets);
  const aperture = resolveCheckbox(draft.apertureBuckets);
  const shutter = resolveCheckbox(draft.shutterBuckets);
  return {
    isoBuckets: iso.selected,
    isoBucketsMatchNone: iso.matchNone,
    apertureBuckets: aperture.selected,
    apertureBucketsMatchNone: aperture.matchNone,
    shutterBuckets: shutter.selected,
    shutterBucketsMatchNone: shutter.matchNone,
  };
}

export function ExposureFilter({ filters, options, onChange }: {
  filters: GlobalFilters;
  options: FilterOptions['exposure'];
  onChange: (next: GlobalFilters) => void;
}) {
  const value: FilterDropdownValue = {};
  for (const { key } of FIELDS) {
    value[key] = checkboxValue(filters[key], filters[`${key}MatchNone`]);
  }

  const draftSections = (draft: FilterDropdownValue): CheckboxSectionConfig[] => {
    const facets = deriveExposureFacets(options, exposureSelection(draft));
    return FIELDS.map(({ key, label, noun, keywords }) => ({
      id: key,
      kind: 'checkbox',
      label,
      unrestricted: { label: `All ${noun}`, count: facets[key].all },
      options: facets[key].buckets.map(bucket => ({
        ...bucket, label: bucket.value, keywords: [...keywords],
      })),
    }));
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
