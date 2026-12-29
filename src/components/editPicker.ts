import type { FilterOptions } from '../lib/duckdbEngine';
import { EDIT_STYLES, singleFeatureStyle } from '../lib/editStyles';
import {
  checkboxValue, resolveCheckbox, sectionCountsCurrent,
  type CheckboxSectionConfig, type FilterDropdownValue, type FilterSectionConfig,
} from '../lib/filterDropdownState';
import { EDIT_FEATURE_DEFS } from '../lib/editFeatures';
import { DEVELOP_KPIS } from '../lib/developKpis';
import { SAVED_MASK_TYPES } from '../lib/savedMaskTypes';
import type { DevelopKpiKey, EditFeatureKey, EditStatusFilter, GlobalFilters } from '../types/photo';

const editTypeGroups = [
  { id: 'basic', label: 'Basic (Global)', initiallyExpanded: true, keys: [
    'global_exposure', 'global_contrast', 'global_highlights', 'global_shadows', 'global_whites', 'global_blacks',
    'global_brightness', 'global_fill_light', 'global_highlight_recovery', 'global_texture', 'global_clarity',
    'global_dehaze', 'global_vibrance', 'global_saturation', 'global_white_balance',
  ] },
  { id: 'curve-color', label: 'Curve & Color', keys: [
    'global_point_curve', 'global_parametric_curve', 'global_color_grading', 'global_bw_mix',
    'global_calibration', 'global_point_color', 'point_color', 'bw', 'hdr_edit',
  ] },
  { id: 'hsl', label: 'HSL', keys: EDIT_FEATURE_DEFS
    .filter(({ key }) => /^global_(hue|saturation|luminance)_/.test(key)).map(({ key }) => key) },
  { id: 'detail-lens', label: 'Detail & Lens', keys: [
    'global_sharpening', 'global_luminance_noise', 'global_color_noise',
    'global_defringe', 'global_manual_lens_distortion', 'global_lens_vignette',
  ] },
  { id: 'crop-transform', label: 'Crop & Transform', keys: ['cropped', 'global_transform'] },
  { id: 'effects', label: 'Effects', keys: [
    'global_grain', 'global_post_crop_vignette', 'global_glow', 'lens_blur',
  ] },
  { id: 'masks', label: 'Masks', keys: [
    'masks', ...SAVED_MASK_TYPES.filter(({ ai }) => !ai).map(({ key }) => key), 'mask_unknown',
  ] },
  { id: 'ai-masks', label: 'AI Masks', keys: [
    'ai_masks', ...SAVED_MASK_TYPES.filter(({ ai }) => ai).map(({ key }) => key),
  ] },
  { id: 'local', label: 'Local Adjustments', keys: EDIT_FEATURE_DEFS
    .filter(({ key }) => key.startsWith('local_')).map(({ key }) => key) },
  { id: 'remove', label: 'Remove', keys: [
    'heal', 'clone', 'content_aware_remove', 'generative_remove', 'global_red_eye',
  ] },
  { id: 'merge-enhance', label: 'Merge & Enhance', keys: [
    'hdr_merge', 'pano', 'ai_denoise', 'super_res', 'raw_details', 'external_edit',
  ] },
] satisfies readonly (NonNullable<CheckboxSectionConfig['groups']>[number] & { keys: readonly EditFeatureKey[] })[];

const featureGroups = new Map(editTypeGroups.flatMap(group => group.keys.map(key => [key, group.id] as const)));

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
  parts.push(...filters.developKpis.map(key => DEVELOP_KPIS[key].label));
  return [...new Set(parts)].join(' · ') || 'All edits';
}

export function editPicker(filters: GlobalFilters, counts: FilterOptions['editCounts'], countsReady: boolean) {
  const { legacyStyle, selectedStyles, selectedFeatures } = editStyleSelection(filters);
  const mixedStyles = EDIT_STYLES.some(style => selectedFeatures.includes(style.key));
  const status = filters.editStatus;
  const value: FilterDropdownValue = {
    status: { kind: 'radio', value: status },
    styles: checkboxValue(selectedStyles.map(style => style.key), false),
    features: checkboxValue(selectedFeatures, filters.editFeaturesMatchNone),
    ...(filters.developKpis.length > 0 && { kpis: checkboxValue(filters.developKpis, false) }),
  };

  function apply(draft: FilterDropdownValue, base = filters): GlobalFilters {
    const editStatus = draft.status?.kind === 'radio' ? draft.status.value as EditStatusFilter : 'all';
    const features = resolveCheckbox(draft.features);
    const styles = resolveCheckbox(draft.styles).selected;
    // Keep a single-feature link stable until the user clears that style or
    // makes an edit type selection. Edit styles intersect with new types.
    const keepLegacyStyle = legacyStyle && styles.includes(legacyStyle) &&
      !features.selected.length && !features.matchNone;
    return {
      ...base,
      editStatus,
      editFeatures: keepLegacyStyle ? [legacyStyle] : features.selected as EditFeatureKey[],
      editFeaturesMatchNone: features.matchNone,
      developKpis: resolveCheckbox(draft.kpis).selected as DevelopKpiKey[],
      onlyHdr: styles.includes('hdr_edit') && (legacyStyle !== 'hdr_edit' || !keepLegacyStyle || base.onlyHdr),
      onlyBw: styles.includes('bw') && (legacyStyle !== 'bw' || !keepLegacyStyle || base.onlyBw),
    };
  }

  function sectionsFor(draft: FilterDropdownValue): FilterSectionConfig[] {
    const styles = resolveCheckbox(draft.styles).selected;
    const activeKpis = resolveCheckbox(draft.kpis).selected;
    const draftFeatures = resolveCheckbox(draft.features).selected;
    const styleCountsCurrent = countsReady && sectionCountsCurrent({ id: 'styles' }, draft, value);
    const typeCountsCurrent = countsReady &&
      activeKpis.length === filters.developKpis.length &&
      EDIT_STYLES.every(style => styles.includes(style.key) === selectedStyles.includes(style));
    const featureOptions = EDIT_FEATURE_DEFS.flatMap(feature => {
      const isStyle = EDIT_STYLES.some(style => style.key === feature.key);
      if (isStyle && !selectedFeatures.includes(feature.key)) return [];
      if (activeKpis.includes(feature.key) && !draftFeatures.includes(feature.key)) return [];
      // Both the broader Point Color flag and the saved global adjustment remain selectable.
      const label = feature.key === 'global_point_color' ? feature.label : feature.label.replace(/^(Global|Local) /, '');
      return [{
        value: feature.key,
        label: isStyle ? `${label} (edit type)` : label,
        ...(label !== feature.label && { accessibleLabel: feature.label, keywords: [feature.label] }),
        group: featureGroups.get(feature.key),
        count: typeCountsCurrent ? counts.features[feature.key] : undefined,
      }];
    });
    return [
      ...(filters.developKpis.length ? [{
        id: 'kpis', kind: 'checkbox' as const,
        label: 'From Develop (match all)',
        singleSectionSearch: true,
        options: filters.developKpis.map(value => ({ value, label: DEVELOP_KPIS[value].label })),
      }] : []),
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
        label: mixedStyles || activeKpis.length ? 'Edit Types (any match)' : 'Edit Types',
        unrestricted: { label: 'All edit types' },
        clearsRadioSectionIds: ['status'],
        groups: editTypeGroups,
        options: featureOptions,
      },
    ];
  }

  return { value, sections: sectionsFor(value), sectionsFor, apply, summary: editSummary(filters) };
}
