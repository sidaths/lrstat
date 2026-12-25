import type { FilterOptions } from '../lib/duckdbEngine';
import { EDIT_STYLES, singleFeatureStyle } from '../lib/editStyles';
import {
  checkboxValue, resolveCheckbox, sectionCountsCurrent,
  type FilterDropdownValue, type FilterSectionConfig,
} from '../lib/filterDropdownState';
import { EDIT_FEATURE_DEFS } from '../lib/editFeatures';
import type { EditFeatureKey, EditStatusFilter, GlobalFilters } from '../types/photo';

function editStyleSelection(filters: GlobalFilters) {
  const legacyStyle = singleFeatureStyle(filters);
  const selectedStyles = EDIT_STYLES.filter(style => filters[style.field] || style.key === legacyStyle);
  const selectedFeatures = legacyStyle ? [] : filters.editFeatures;
  return { legacyStyle, selectedStyles, selectedFeatures };
}

export function editSummary(filters: GlobalFilters) {
  const { selectedStyles, selectedFeatures } = editStyleSelection(filters);
  const parts: string[] = [];
  if (filters.editFeaturesMatchNone) parts.push('No edit types (0)');
  if (filters.editStatus === 'edited') parts.push('Edited only');
  else if (filters.editStatus === 'unedited') parts.push('Not edited');
  parts.push(...selectedStyles.map(style => style.label));
  if (selectedFeatures.length === 1) {
    const key = selectedFeatures[0];
    parts.push(EDIT_FEATURE_DEFS.find(feature => feature.key === key)?.label ?? key);
  } else if (selectedFeatures.length > 1) {
    parts.push(`${selectedFeatures.length} edit types`);
  }
  return parts.join(' · ') || 'All edits';
}

export function editPicker(filters: GlobalFilters, counts: FilterOptions['editCounts'], countsReady: boolean) {
  const { legacyStyle, selectedStyles, selectedFeatures } = editStyleSelection(filters);
  const mixedStyles = EDIT_STYLES.some(style => selectedFeatures.includes(style.key));
  const status = filters.editStatus;
  const value: FilterDropdownValue = {
    status: { kind: 'radio', value: status },
    styles: checkboxValue(selectedStyles.map(style => style.key), false),
    features: checkboxValue(selectedFeatures, filters.editFeaturesMatchNone),
  };

  function apply(draft: FilterDropdownValue): GlobalFilters {
    const editStatus = draft.status?.kind === 'radio' ? draft.status.value as EditStatusFilter : 'all';
    const features = resolveCheckbox(draft.features);
    const styles = resolveCheckbox(draft.styles).selected;
    // Keep a single-feature link stable until the user clears that style or
    // makes an edit type selection. Edit styles intersect with new types.
    const keepLegacyStyle = legacyStyle && styles.includes(legacyStyle) &&
      !features.selected.length && !features.matchNone;
    return {
      ...filters,
      editStatus,
      editFeatures: keepLegacyStyle ? [legacyStyle] : features.selected as EditFeatureKey[],
      editFeaturesMatchNone: features.matchNone,
      onlyHdr: styles.includes('hdr_edit') && (legacyStyle !== 'hdr_edit' || !keepLegacyStyle || filters.onlyHdr),
      onlyBw: styles.includes('bw') && (legacyStyle !== 'bw' || !keepLegacyStyle || filters.onlyBw),
    };
  }

  function sectionsFor(draft: FilterDropdownValue): FilterSectionConfig[] {
    const styles = resolveCheckbox(draft.styles).selected;
    const styleCountsCurrent = countsReady && sectionCountsCurrent({ id: 'styles' }, draft, value);
    const typeCountsCurrent = countsReady &&
      EDIT_STYLES.every(style => styles.includes(style.key) === selectedStyles.includes(style));
    const featureOptions = EDIT_FEATURE_DEFS.flatMap(feature => {
      const isStyle = EDIT_STYLES.some(style => style.key === feature.key);
      if (isStyle && !selectedFeatures.includes(feature.key)) return [];
      return [{
        value: feature.key,
        label: isStyle ? `${feature.label} (edit type)` : feature.label,
        count: typeCountsCurrent ? counts.features[feature.key] : undefined,
      }];
    });
    return [
      {
        id: 'status', kind: 'radio', label: 'Edit Status', defaultValue: 'all',
        alternativeToSectionIds: ['features'],
        options: [
          { value: 'all', label: 'All items', count: typeCountsCurrent ? counts.all : undefined },
          { value: 'edited', label: 'Edited', count: typeCountsCurrent ? counts.edited : undefined },
          {
            value: 'unedited',
            label: 'Not edited',
            count: typeCountsCurrent ? counts.unedited : undefined,
            keywords: ['unedited', 'untouched'],
          },
        ],
      },
      {
        id: 'styles', kind: 'checkbox', label: 'Edit style',
        singleSectionSearch: true,
        unrestricted: { label: 'All edit styles' },
        options: EDIT_STYLES.map(style => ({
          value: style.key,
          label: style.label,
          keywords: [...style.keywords],
          count: styleCountsCurrent
            ? counts.styles[styles.some(key => key !== style.key) ? 'both' : style.key]
            : undefined,
        })),
      },
      {
        id: 'features', kind: 'checkbox',
        label: mixedStyles ? 'Edit Types (any match)' : 'Edit Types',
        unrestricted: { label: 'All edit types' },
        clearsRadioSectionIds: ['status'],
        options: featureOptions,
      },
    ];
  }

  return { value, sections: sectionsFor(value), sectionsFor, apply, summary: editSummary(filters) };
}
