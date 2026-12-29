import { useId, useMemo, useState } from 'react';
import {
  formatActiveFilterMergeWarning,
  type FilterGain,
} from '../lib/cleanupFilterImpact';
import { duckdbEngine, type FilterOptions } from '../lib/duckdbEngine';
import { isDropdownValueActive } from '../lib/filterDropdownState';
import { filterSearchShortcuts } from '../lib/filterSearchShortcuts';
import { createDefaultFilters } from '../lib/catalogFilters';
import type { GlobalFilters } from '../types/photo';
import { FilterBarLayout, type FilterSelection, type FilterSelectionDialogKind } from './FilterBarLayout';
import { SearchableFilterDropdown } from './SearchableFilterDropdown';
import { FilterSearchDialog } from './FilterSearchDialog';
import { GEAR_FILTER_FIELDS, useFilterPickers, type FilterCountsStatus } from './useFilterPickers';

const SLASH_PREFERENCE = 'lrstat.searchSlash';

interface GlobalFilterBarProps {
  revision: number;
  filters: GlobalFilters;
  options: FilterOptions;
  countsStatus: FilterCountsStatus;
  onChange: (next: GlobalFilters) => void;
  activeSelectionDialog?: FilterSelectionDialogKind | null;
  onOpenSelectionDialog: (kind: FilterSelectionDialogKind | null) => void;
  cleanupMergeImpact?: { revision: number; gains: FilterGain[] };
  onDismissCleanupMergeImpact?: (revision: number) => void;
}

// Links target display names. Check the complete catalog so a selection
// with zero matches in the current population can remain in the link.
function MissingGearFilters({ gear, filters, onChange }: Pick<GlobalFilterBarProps, 'filters' | 'onChange'> & {
  gear: keyof typeof GEAR_FILTER_FIELDS;
}) {
  const { models, brands, exclusions } = GEAR_FILTER_FIELDS[gear];
  const selectedModels = filters[models];
  const selectedBrands = filters[brands];
  const excludedModels = filters[exclusions];
  if (!selectedModels.length && !selectedBrands.length && !excludedModels.length) return null;

  const index = duckdbEngine.gearBrands[models];
  const availableBrands = new Set(selectedBrands.length ? [...index.values()].flat() : []);
  const missing = [
    ...selectedBrands.filter(brand => !availableBrands.has(brand)),
    ...selectedModels.filter(model => !index.has(model)),
  ];
  const missingExclusions = excludedModels.filter(model => !index.has(model));
  if (!missing.length && !missingExclusions.length) return null;

  return <div className="sample-banner" role="status">
    <span style={{ overflowWrap: 'anywhere' }}>
      {!!missing.length && <>Selected {models} or brands missing from this catalog — {missing.join(', ')}. </>}
      {!!missingExclusions.length && <>These {gear} exclusions have no effect — {missingExclusions.join(', ')}.</>}
    </span>
    <button type="button" className="btn btn-sm" onClick={() => onChange({
      ...filters,
      [models]: selectedModels.filter(model => index.has(model)),
      [brands]: selectedBrands.filter(brand => availableBrands.has(brand)),
      [exclusions]: excludedModels.filter(model => index.has(model)),
    })}>Remove missing {gear} filters</button>
  </div>;
}

function MissingCountryFilters({ filters, onChange }: Pick<GlobalFilterBarProps, 'filters' | 'onChange'>) {
  const available = duckdbEngine.catalogCountries;
  const missing = filters.countries.filter(country => !available.has(country));
  if (!missing.length) return null;
  const retained = filters.countries.filter(country => available.has(country));

  return <div className="sample-banner" role="status">
    <span style={{ overflowWrap: 'anywhere' }}>
      {missing.join(', ')} {missing.length === 1 ? 'is' : 'are'} missing from this catalog.
      {' '}Choose a replacement in Locations or remove {missing.length === 1 ? 'it' : 'them'}.
      {!retained.length && ' Removing the missing filters selects all countries.'}
    </span>
    <button type="button" className="btn btn-sm" onClick={() => onChange({ ...filters, countries: retained })}>
      Remove missing country filters
    </button>
  </div>;
}

function CleanupMergeFilterWarning({
  cleanupMergeImpact,
  onDismiss,
}: {
  cleanupMergeImpact?: { revision: number; gains: FilterGain[] };
  onDismiss?: (revision: number) => void;
}) {
  if (!cleanupMergeImpact) return null;
  return (
    <div className="sample-banner" role="status">
      <span style={{ overflowWrap: 'anywhere' }}>
        {formatActiveFilterMergeWarning(cleanupMergeImpact.gains)}
      </span>
      {onDismiss && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onDismiss(cleanupMergeImpact.revision)}
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function GlobalFilterBar({
  revision,
  filters,
  options,
  countsStatus,
  onChange,
  activeSelectionDialog,
  onOpenSelectionDialog,
  cleanupMergeImpact,
  onDismissCleanupMergeImpact,
}: GlobalFilterBarProps) {
  const controlsId = useId();
  const [slashEnabled, setSlashEnabled] = useState(() => {
    if (typeof window === 'undefined') return true;
    try { return localStorage.getItem(SLASH_PREFERENCE) !== 'off'; } catch { return true; }
  });
  const shortcuts = useMemo(() => filterSearchShortcuts(
    typeof navigator === 'undefined' ? { platform: '', userAgent: '' } : navigator, slashEnabled
  ), [slashEnabled]);
  function changeSlash(enabled: boolean) {
    setSlashEnabled(enabled);
    try {
      if (enabled) localStorage.removeItem(SLASH_PREFERENCE);
      else localStorage.setItem(SLASH_PREFERENCE, 'off');
    } catch { /* Keep the preference for this session. */ }
  }
  const countScope = useMemo(() => ({ filters, revision }), [filters, revision]);
  const pickers = useFilterPickers(filters, options, countsStatus, revision);
  const selections: FilterSelection[] = pickers.flatMap(({ id, sections, value, summary }) =>
    isDropdownValueActive(sections, value) ? [{ icon: id, label: summary }] : []);

  return (
    <>
      <FilterBarLayout
        shortcuts={shortcuts}
        selections={selections}
        media={filters.media}
        counts={countsStatus === 'ready' ? {
          matching: options.mediaCounts[filters.media],
          eligible: options.mediaTotals[filters.media],
        } : countsStatus}
        controlsId={controlsId}
        onReset={() => onChange(createDefaultFilters())}
        activeSelectionDialog={activeSelectionDialog}
        onOpenSelectionDialog={onOpenSelectionDialog}
        extras={
          <>
            <MissingGearFilters gear="camera" filters={filters} onChange={onChange} />
            <MissingGearFilters gear="lens" filters={filters} onChange={onChange} />
            <MissingCountryFilters filters={filters} onChange={onChange} />
            <CleanupMergeFilterWarning
              cleanupMergeImpact={cleanupMergeImpact}
              onDismiss={onDismissCleanupMergeImpact}
            />
          </>
        }
      >
        {pickers.map(({ id, apply, ...picker }) => (
          <SearchableFilterDropdown
            {...picker}
            key={id === 'exposure' || id === 'rating' ? `${id}-${revision}` : id}
            id={id}
            onApply={draft => onChange(apply(draft))}
            draftCount={id === 'media' || id === 'exposure' ? undefined : {
              scope: countScope,
              query: draft => duckdbEngine.queryFilterCount(apply(draft)),
            }}
          />
        ))}
      </FilterBarLayout>
      {activeSelectionDialog === 'search' && (
        <FilterSearchDialog key={revision} filters={filters} options={options}
          applyShortcut={shortcuts.applyShortcut}
          slash={shortcuts.supportsSlash ? { enabled: slashEnabled, change: changeSlash } : undefined}
          countsStatus={countsStatus} pickers={pickers} onApply={onChange}
          onClose={() => onOpenSelectionDialog(null)} />
      )}
    </>
  );
}
