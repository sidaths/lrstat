import { coveredByBrand, uncoveredModels, type ModelBrands } from './gearBrands';
import {
  DATE_PRESETS, DATE_PRESET_LABELS, dateBoundsError, formatIsoYear, isDateFilterYear, parseIsoDate, yearSetFilter,
} from './dateFilters';
import type { DatePreset } from '../types/photo';

export interface FilterOptionItem {
  value: string;
  label: string;
  accessibleLabel?: string;
  group?: string;
  count?: number;
  keywords?: readonly string[];
  brands?: string[];
}

export interface RadioSectionConfig {
  id: string;
  kind: 'radio';
  label: string;
  defaultValue: string;
  options: FilterOptionItem[];
  alternativeToSectionIds?: string[];
  optionPageSize?: number;
  showOnlyAction?: boolean;
}

export interface CheckboxSectionConfig {
  id: string;
  kind: 'checkbox';
  label: string;
  options: FilterOptionItem[];
  /** Organize the options visually within one shared checkbox selection. */
  groups?: readonly { id: string; label: string; initiallyExpanded?: boolean }[];
  clearsRadioSectionIds?: string[];
  optionPageSize?: number;
  /** Require an explicit choice when the search also matches another section. */
  singleSectionSearch?: boolean;
  gear?: 'brand' | 'model';
  modelBrands?: ModelBrands;
  /** Removing this restriction can also include entries with no recorded value. */
  unrestricted?: { label: string; count?: number };
}

export interface DateRangeSectionConfig {
  id: string;
  kind: 'date-range';
  label: string;
  minDate?: string | null;
  maxDate?: string | null;
  availableYears: number[];
  relativePresets?: boolean;
}

export interface ToggleSectionConfig {
  id: string;
  kind: 'toggle';
  label?: string;
  optionLabel: string;
  count?: number;
  defaultChecked: boolean;
}

export type FilterSectionConfig =
  | RadioSectionConfig
  | CheckboxSectionConfig
  | DateRangeSectionConfig
  | ToggleSectionConfig;

export interface RadioSectionValue {
  kind: 'radio';
  value: string;
}

export interface CheckboxSectionValue {
  kind: 'checkbox';
  mode: 'all' | 'custom';
  selected: string[];
  excluded?: string[];
}

export interface DateRangeSectionValue {
  kind: 'date-range';
  from: string | null;
  to: string | null;
  pending?: boolean;
  years?: number[];
  datePreset?: DatePreset;
}

export interface ToggleSectionValue {
  kind: 'toggle';
  checked: boolean;
}

export type SectionValue =
  | RadioSectionValue
  | CheckboxSectionValue
  | DateRangeSectionValue
  | ToggleSectionValue;

export type FilterDropdownValue = Record<string, SectionValue>;

// Static counts omit the field itself, both halves of a gear picker and
// alternative edit status. Other draft changes can make a zero match again.
export function sectionCountsCurrent(
  section: Pick<CheckboxSectionConfig, 'id' | 'gear' | 'clearsRadioSectionIds'>,
  draft: FilterDropdownValue,
  applied: FilterDropdownValue,
) {
  if (section.gear) return true;
  return Object.keys(draft).every(id =>
    id === section.id || section.clearsRadioSectionIds?.includes(id) ||
    draft[id] === applied[id] || JSON.stringify(draft[id]) === JSON.stringify(applied[id])
  );
}

// Keep the full option set for search and editing. Only the rendered list
// can shrink, and a user must always be able to undo an existing choice.
export function checkboxRows(
  section: CheckboxSectionConfig,
  options: readonly FilterOptionItem[],
  draft: FilterDropdownValue,
  { canCollapse, expanded }: { canCollapse: boolean; expanded: boolean },
) {
  const state = draft[section.id];
  const selected = new Set(state?.kind === 'checkbox' ? state.selected : []);
  const excluded = new Set(state?.kind === 'checkbox' ? state.excluded : []);
  const brands = new Set(draft.brands?.kind === 'checkbox' ? draft.brands.selected : []);
  const rows = options.map(option => {
    const isExcluded = excluded.has(option.value);
    const covered = !!section.modelBrands && coveredByBrand(option.value, brands, section.modelBrands);
    const checked = selected.has(option.value) || (covered && !isExcluded);
    const collapsible = option.count === 0 && !checked && !isExcluded;
    return { option, isExcluded, covered, checked, collapsible };
  });
  if (canCollapse && options.some(option => (option.count ?? 0) > 0)) {
    const visible = rows.filter(row => !row.collapsible);
    const zeroCount = rows.length - visible.length;
    if (zeroCount >= 2) return { rows: expanded ? rows : visible, zeroCount };
  }
  return { rows, zeroCount: 0 };
}

const MAX_EXPANDED_OPTIONS = 20;

export function isFilterGroupInitiallyExpanded(optionCount: number): boolean {
  return optionCount <= MAX_EXPANDED_OPTIONS;
}

export function filterSectionInitiallyExpanded(
  section: FilterSectionConfig, value: FilterDropdownValue, canCollapseZeros: boolean,
): boolean {
  if (section.kind === 'checkbox') {
    if (section.groups?.length) return true;
    const { rows } = checkboxRows(section, section.options, value, { canCollapse: canCollapseZeros, expanded: false });
    return isFilterGroupInitiallyExpanded(rows.length);
  }
  if (section.kind === 'radio') {
    // A catalog list can include an unrestricted choice alongside its values.
    return isFilterGroupInitiallyExpanded(section.options.filter(option => option.value !== '').length);
  }
  return true;
}

export function filterSelectionSummary(labels: readonly string[]): string {
  if (labels.length === 1) return labels[0];
  return labels.length ? `${labels.length.toLocaleString()} selected` : 'None selected';
}

export function filterSectionSelectionSummary(section: FilterSectionConfig, value: SectionValue | undefined) {
  if (section.kind === 'radio') {
    const selected = value?.kind === 'radio' ? value.value : section.defaultValue;
    return section.options.find(option => option.value === selected)?.label ?? selected;
  }
  if (section.kind === 'toggle') {
    const checked = value?.kind === 'toggle' ? value.checked : section.defaultChecked;
    return checked ? section.optionLabel : 'Off';
  }
  if (section.kind !== 'checkbox' || value?.kind !== 'checkbox') return;
  const selected = value.mode === 'custom'
    ? filterSelectionSummary(value.selected.length === 1
      ? [section.options.find(option => option.value === value.selected[0])?.label ?? value.selected[0]]
      : value.selected) : '';
  const excluded = value.excluded?.length ? `${value.excluded.length.toLocaleString()} excluded` : '';
  return [selected, excluded].filter(Boolean).join(' · ');
}

// Keep unavailable values in the editable list even if a cleanup rule,
// population change or different catalog removes the last matching row.
export function withMissingSelections(
  sections: FilterSectionConfig[],
  value: FilterDropdownValue
): FilterSectionConfig[] {
  return sections.map(sec => {
    if (sec.kind !== 'checkbox' && sec.kind !== 'radio') return sec;
    const v = value[sec.id];
    const selected = sec.kind === 'checkbox' && v?.kind === 'checkbox'
      ? [...v.selected, ...(v.excluded ?? [])]
      : sec.kind === 'radio' && v?.kind === 'radio' && v.value !== sec.defaultValue
        ? [v.value] : [];
    const missing = new Set(selected);
    if (missing.size === 0) return sec;
    for (const option of sec.options) {
      if (missing.delete(option.value) && !missing.size) break;
    }
    if (missing.size === 0) return sec;
    const extra = Array.from(missing, value => ({ value, label: `${value} (unavailable)`, count: 0 }));
    return { ...sec, options: [...extra, ...sec.options] };
  });
}

// A saved link can request an empty result. Unticking the last inclusion
// in the picker always removes the restriction.
export function checkboxValue(selected: readonly string[], matchNone: boolean): CheckboxSectionValue {
  return {
    kind: 'checkbox',
    mode: matchNone || selected.length ? 'custom' : 'all',
    selected: matchNone ? [] : [...selected],
  };
}

export function resolveCheckbox(section: FilterDropdownValue[string]) {
  const custom = section?.kind === 'checkbox' && section.mode === 'custom';
  const selected = custom ? section.selected : [];
  return { selected, matchNone: custom && selected.length === 0 };
}

export function gearSelection(value: FilterDropdownValue) {
  const b = value.brands?.kind === 'checkbox' ? value.brands : undefined;
  const m = value.models?.kind === 'checkbox' ? value.models : undefined;
  const brands = b?.selected ?? [];
  const models = m?.selected ?? [];
  const matchNone = brands.length === 0 && models.length === 0 &&
    (b?.mode === 'custom' || m?.mode === 'custom');
  return { brands, models, matchNone, excluded: m?.excluded ?? [] };
}

// All clears brands and models together. Exclusions have their own undo buttons.
export function clearGearInclusions(value: FilterDropdownValue): FilterDropdownValue {
  const { excluded } = gearSelection(value);
  return {
    ...value,
    brands: checkboxValue([], false),
    models: { ...checkboxValue([], false), excluded },
  };
}

export function toggleModelExclusion(value: FilterDropdownValue, model: string): FilterDropdownValue {
  const models = value.models;
  if (models?.kind !== 'checkbox') return value;
  const excluded = new Set(models.excluded);
  if (!excluded.delete(model)) excluded.add(model);
  return { ...value, models: { ...models, excluded: [...excluded] } };
}

export function createDefaultDropdownValue(
  sections: readonly FilterSectionConfig[]
): FilterDropdownValue {
  const result: FilterDropdownValue = {};
  for (const sec of sections) {
    switch (sec.kind) {
      case 'radio':
        result[sec.id] = { kind: 'radio', value: sec.defaultValue };
        break;
      case 'checkbox':
        result[sec.id] = { kind: 'checkbox', mode: 'all', selected: [] };
        break;
      case 'date-range':
        result[sec.id] = { kind: 'date-range', from: null, to: null };
        break;
      case 'toggle':
        result[sec.id] = { kind: 'toggle', checked: sec.defaultChecked };
        break;
    }
  }
  return result;
}

export function isFilterSectionActive(section: FilterSectionConfig, value: SectionValue | undefined): boolean {
  switch (section.kind) {
    case 'radio':
      return value?.kind === 'radio' && value.value !== section.defaultValue;
    case 'checkbox':
      return value?.kind === 'checkbox' && (value.mode === 'custom' || (value.excluded?.length ?? 0) > 0);
    case 'date-range':
      return value?.kind === 'date-range' &&
        (!!value.datePreset || value.from !== null || value.to !== null || (value.years?.length ?? 0) > 0);
    case 'toggle':
      return value?.kind === 'toggle' && value.checked !== section.defaultChecked;
  }
}

export function isDropdownValueActive(
  sections: readonly FilterSectionConfig[],
  value: FilterDropdownValue
): boolean {
  return sections.some(section => isFilterSectionActive(section, value[section.id]));
}

export function matchesSearch(item: FilterOptionItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (item.label.toLowerCase().includes(q)) return true;
  if (item.value.toLowerCase().includes(q)) return true;
  if (item.brands?.some(brand => brand.toLowerCase().includes(q))) return true;
  return Boolean(item.keywords?.some((k) => k.toLowerCase().includes(q)));
}

function clearAlternativeRadios(
  sections: readonly FilterSectionConfig[],
  next: FilterDropdownValue,
  radioIds?: readonly string[]
): void {
  if (!radioIds || radioIds.length === 0) return;
  for (const radioId of radioIds) {
    const sec = sections.find((s) => s.id === radioId);
    if (sec?.kind === 'radio') {
      next[radioId] = {
        kind: 'radio',
        value: sec.defaultValue,
      };
    }
  }
}

export function selectRadioOption(
  sections: readonly FilterSectionConfig[],
  value: FilterDropdownValue,
  sectionId: string,
  optionValue: string
): FilterDropdownValue {
  const sec = sections.find((s) => s.id === sectionId);
  if (!sec || sec.kind !== 'radio') return value;

  const next: FilterDropdownValue = {
    ...value,
    [sectionId]: { kind: 'radio', value: optionValue },
  };

  if (sec.alternativeToSectionIds) {
    for (const altId of sec.alternativeToSectionIds) {
      const altSec = sections.find((s) => s.id === altId);
      if (altSec?.kind === 'checkbox') {
        next[altId] = { kind: 'checkbox', mode: 'all', selected: [] };
      }
    }
  }

  return next;
}

export function toggleCheckboxOption(
  sections: readonly FilterSectionConfig[],
  value: FilterDropdownValue,
  sectionId: string,
  optionValue: string
): FilterDropdownValue {
  const sec = sections.find((s) => s.id === sectionId);
  if (!sec || sec.kind !== 'checkbox') return value;

  const prev = value[sec.id];
  const selected = prev?.kind === 'checkbox' && prev.selected.includes(optionValue);
  return bulkUpdateShown(sections, value, sectionId, [optionValue], selected ? 'deselect' : 'select');
}

export function selectOnlyOption(
  sections: readonly FilterSectionConfig[],
  value: FilterDropdownValue,
  sectionId: string,
  optionValue: string
): FilterDropdownValue {
  const sec = sections.find((s) => s.id === sectionId);
  if (!sec) return value;

  if (sec.kind === 'radio') {
    return selectRadioOption(sections, value, sectionId, optionValue);
  }
  if (sec.kind !== 'checkbox') return value;

  // Brands and models are a single facet. "Only" replaces both and clears
  // exclusions. Other pickers can have unrelated sibling sections.
  const next = sec.gear ? createDefaultDropdownValue(sections) : { ...value };
  next[sectionId] = { kind: 'checkbox', mode: 'custom', selected: [optionValue] };
  clearAlternativeRadios(sections, next, sec.clearsRadioSectionIds);
  return next;
}

export function bulkUpdateShown(
  sections: readonly FilterSectionConfig[],
  value: FilterDropdownValue,
  sectionId: string,
  visibleValues: readonly string[],
  action: 'select' | 'deselect'
): FilterDropdownValue {
  const sec = sections.find((s) => s.id === sectionId);
  if (!sec || sec.kind !== 'checkbox') return value;

  const next: FilterDropdownValue = { ...value };
  const prev = next[sec.id];
  const existing = prev?.kind === 'checkbox' && prev.mode === 'custom' ? prev.selected : [];
  const nextSet = new Set(existing);

  if (action === 'select') {
    for (const v of visibleValues) nextSet.add(v);
  } else {
    for (const v of visibleValues) nextSet.delete(v);
    // Leave the draft alone if no checked choices match the search.
    if (nextSet.size === existing.length) return value;
  }

  // Keep display order and append any missing values from a saved filter.
  const selected: string[] = [];
  for (const option of sec.options) {
    if (nextSet.delete(option.value)) selected.push(option.value);
  }
  selected.push(...nextSet);
  next[sec.id] = {
    ...(prev?.kind === 'checkbox' ? prev : {}),
    kind: 'checkbox',
    mode: selected.length ? 'custom' : 'all',
    selected,
  };
  // Absorb models in the draft immediately so unticking a brand in
  // this same interaction cannot bring individual selections back.
  if (sec.gear && action === 'select') {
    const models = next.models;
    const brands = next.brands;
    const modelSection = sections.find(s => s.kind === 'checkbox' && s.gear === 'model');
    if (models?.kind === 'checkbox' && brands?.kind === 'checkbox' &&
        modelSection?.kind === 'checkbox' && modelSection.modelBrands) {
      const selected = uncoveredModels(models.selected, brands.selected, modelSection.modelBrands);
      // Removing a brand later must not revive an empty filter from a link.
      next.models = { ...models, mode: selected.length ? 'custom' : 'all', selected };
    }
  }
  clearAlternativeRadios(sections, next, sec.clearsRadioSectionIds);
  return next;
}

function isIncompleteDate(date: string | null): boolean {
  return date !== null && date.length < 10 && /^[\d-]+$/.test(date);
}

export function parseDateEntry(text: string): DateRangeSectionValue {
  const entry = text.trim();
  const [from, end, extra] = entry.split(/\.\.|→|->/).map(bound =>
    bound.trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') || null
  );
  if (extra !== undefined || (from === null && end === null)) {
    return { kind: 'date-range', from: entry, to: null };
  }
  const to = end === undefined && parseIsoDate(from) ? from : end ?? null;
  return { kind: 'date-range', from, to };
}

export function pickCalendarDay(range: DateRangeSectionValue | undefined, date: string): DateRangeSectionValue {
  const start = range?.pending ? range.from : null;
  if (!start) return { kind: 'date-range', from: date, to: null, pending: true };
  return start <= date
    ? { kind: 'date-range', from: start, to: date }
    : { kind: 'date-range', from: date, to: start };
}

export function getDateDraftError(range: DateRangeSectionValue): string | null {
  if (range.pending) return 'Pick end date';
  if (isIncompleteDate(range.from) || isIncompleteDate(range.to)) return 'Complete or clear the date';
  const error = dateBoundsError(range.from, range.to);
  if (error === 'invalid') return 'Enter a valid date (year 1–9999)';
  return error === 'reversed' ? 'Start must come first' : null;
}

// Build the set once per draft, even when every year in a long range is visible.
export function selectedPresetYears(range: SectionValue | undefined): Set<number> {
  if (range?.kind !== 'date-range') return new Set();
  if (range.years?.length) return new Set(range.years);
  const selected = new Set<number>();
  if (range.from?.endsWith('-01-01') && range.to?.endsWith('-12-31')) {
    const from = parseIsoDate(range.from)?.getUTCFullYear();
    const to = parseIsoDate(range.to)?.getUTCFullYear();
    if (from && to) {
      for (let year = from; year <= to; year++) selected.add(year);
    }
  }
  return selected;
}

export function matchingRelativePresets(section: DateRangeSectionConfig, search: string): DatePreset[] {
  return section.relativePresets
    ? DATE_PRESETS.filter(value => matchesSearch({ value, label: DATE_PRESET_LABELS[value] }, search))
    : [];
}

function datePresetRange(from: number, to: number): DateRangeSectionValue {
  return { kind: 'date-range', from: `${formatIsoYear(from)}-01-01`, to: `${formatIsoYear(to)}-12-31` };
}

function normalizePresetYears(years: Iterable<number>): DateRangeSectionValue {
  const normalized = yearSetFilter(years);
  if (normalized.yearFrom !== null && normalized.yearTo !== null) {
    return datePresetRange(normalized.yearFrom, normalized.yearTo);
  }
  return normalized.years.length
    ? { kind: 'date-range', from: null, to: null, years: normalized.years }
    : { kind: 'date-range', from: null, to: null };
}

export function toggleDatePreset(
  value: FilterDropdownValue,
  sectionId: string,
  presetYears: readonly number[],
  multi: boolean,
  rangeAnchor?: readonly number[],
): FilterDropdownValue {
  const selected = selectedPresetYears(value[sectionId]);
  if (rangeAnchor?.length) {
    // Include both full endpoints, even for decades and missing catalog years.
    const from = Math.min(...rangeAnchor, ...presetYears);
    const to = Math.max(...rangeAnchor, ...presetYears);
    if (!multi) return { ...value, [sectionId]: datePresetRange(from, to) };
    for (let year = from; year <= to; year++) selected.add(year);
  } else {
    const included = presetYears.every(year => selected.has(year));
    if (!multi) {
      const exact = included && selected.size === presetYears.length;
      return { ...value, [sectionId]: normalizePresetYears(exact ? [] : presetYears) };
    }
    for (const year of presetYears) {
      if (included) selected.delete(year);
      else selected.add(year);
    }
  }
  return { ...value, [sectionId]: normalizePresetYears(selected) };
}

export function computeDateDecades(years: readonly number[]): number[] {
  const decades = new Set<number>();
  for (const year of years) {
    if (isDateFilterYear(year)) {
      decades.add(Math.floor(year / 10) * 10);
    }
  }
  return Array.from(decades).sort((a, b) => b - a);
}

export function filterDatePresets(
  years: readonly number[],
  query: string
): { decades: number[]; years: number[] } {
  const sortedYears = Array.from(new Set(years)).sort((a, b) => b - a);
  const allDecades = computeDateDecades(sortedYears);
  const q = query.trim().toLowerCase().replace(/\*+$/, '');
  if (!q) {
    return { decades: allDecades, years: sortedYears };
  }
  const decades = allDecades.filter((d) => `${String(d).padStart(4, '0')}s`.startsWith(q) || `${d}s`.startsWith(q));
  const matchedYears = sortedYears.filter((y) => formatIsoYear(y).startsWith(q) || String(y) === q);
  return { decades, years: matchedYears };
}

function searchDatePreset(years: readonly number[], query: string): DateRangeSectionValue | null {
  const q = query.trim().toLowerCase();
  const decadeMatch = /^(\d{1,4})s$/.exec(q);
  if (decadeMatch) {
    const decade = Number(decadeMatch[1]);
    return computeDateDecades(years).includes(decade)
      ? datePresetRange(Math.max(1, decade), decade + 9) : null;
  }

  const year = Number(q);
  if (/^\d{1,4}$/.test(q) && isDateFilterYear(year) && years.includes(year)) {
    return datePresetRange(year, year);
  }
  const prefix = /^(\d{1,3})\*?$/.exec(q)?.[1];
  if (!prefix) return null;
  const matches = years.filter(y => formatIsoYear(y).startsWith(prefix));
  return matches.length ? datePresetRange(Math.min(...matches), Math.max(...matches)) : null;
}

export function setToggleValue(
  value: FilterDropdownValue,
  sectionId: string,
  checked: boolean
): FilterDropdownValue {
  return {
    ...value,
    [sectionId]: {
      kind: 'toggle',
      checked,
    },
  };
}

export function resolveSearchEnter(
  sections: readonly FilterSectionConfig[],
  currentDraft: FilterDropdownValue,
  searchQuery: string
): { applied: boolean; nextValue: FilterDropdownValue } {
  if (!searchQuery.trim()) {
    return { applied: true, nextValue: currentDraft };
  }

  const matches = new Map<CheckboxSectionConfig, FilterOptionItem[]>();
  const matchedRadios: { sectionId: string; optionValue: string }[] = [];
  for (const sec of sections) {
    if (sec.kind === 'checkbox') {
      const items = sec.options.filter(opt => matchesSearch(opt, searchQuery));
      if (items.length) matches.set(sec, items);
    } else if (sec.kind === 'radio') {
      for (const opt of sec.options) {
        if (matchesSearch(opt, searchQuery)) {
          matchedRadios.push({ sectionId: sec.id, optionValue: opt.value });
        }
      }
    }
  }

  if (matches.size > 0) {
    // A search can find both a file format and a folder with the same name.
    if (matchedRadios.length > 0) return { applied: false, nextValue: currentDraft };
    const matchingSections = [...matches.keys()];
    const gear = matchingSections.some(sec => sec.gear);
    if (matches.size > 1 && !gear) {
      if (matchingSections.some(sec => sec.singleSectionSearch)) {
        return { applied: false, nextValue: currentDraft };
      }
      // A legacy edit type or lens class can share a value with another
      // facet. Let the user choose which restriction to apply.
      const values = [...matches.values()].flatMap(items => items.map(item => item.value));
      if (new Set(values).size !== values.length) return { applied: false, nextValue: currentDraft };
    }
    const next = gear ? createDefaultDropdownValue(sections) : { ...currentDraft };
    const matchedBrands = new Set<string>();
    for (const [sec, items] of matches) {
      if (sec.gear !== 'brand') continue;
      for (const item of items) matchedBrands.add(item.value);
    }
    for (const [sec, items] of matches) {
      // Enter on a brand should not add every matching model as well.
      // A model-only query always keeps the exact matching names.
      const selected = items
        .filter(item => !item.brands?.some(b => matchedBrands.has(b)))
        .map(item => item.value);
      if (!selected.length) continue;
      next[sec.id] = { kind: 'checkbox', mode: 'custom', selected };
      clearAlternativeRadios(sections, next, sec.clearsRadioSectionIds);
    }
    return { applied: true, nextValue: next };
  }

  if (matchedRadios.length === 1) {
    const match = matchedRadios[0];
    return {
      applied: true,
      nextValue: selectRadioOption(sections, currentDraft, match.sectionId, match.optionValue),
    };
  }

  const dateSection = sections.find((sec): sec is DateRangeSectionConfig => sec.kind === 'date-range');
  if (dateSection) {
    const preset = searchDatePreset(dateSection.availableYears, searchQuery);
    if (preset) return { applied: true, nextValue: { ...currentDraft, [dateSection.id]: preset } };
    const relative = matchingRelativePresets(dateSection, searchQuery);
    if (relative.length === 1) {
      return {
        applied: true,
        nextValue: {
          ...currentDraft, [dateSection.id]: { kind: 'date-range', from: null, to: null, datePreset: relative[0] },
        },
      };
    }
  }

  return { applied: false, nextValue: currentDraft };
}
