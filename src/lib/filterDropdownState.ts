import { coveredByBrand, uncoveredModels, type ModelBrands } from './gearBrands';
import { dateBoundsError, formatIsoYear, isDateFilterYear, yearSetFilter } from './dateFilters';

export interface FilterOptionItem {
  value: string;
  label: string;
  count?: number;
  keywords?: string[];
  brands?: string[];
  disabled?: boolean;
}

export interface RadioSectionConfig {
  id: string;
  kind: 'radio';
  label: string;
  defaultValue: string;
  clearedValue?: string;
  options: FilterOptionItem[];
  alternativeToSectionIds?: string[];
}

export interface CheckboxSectionConfig {
  id: string;
  kind: 'checkbox';
  label: string;
  options: FilterOptionItem[];
  clearsRadioSectionIds?: string[];
  gear?: 'brand' | 'model';
  modelBrands?: ModelBrands;
  /** Removing this restriction can also include entries with no recorded value. */
  unrestricted?: { label: string; count?: number };
}

export interface RangeSectionConfig {
  id: string;
  kind: 'range';
  label: string;
  fromLabel?: string;
  toLabel?: string;
  availableValues?: number[];
  min?: number;
  max?: number;
  placeholderFrom?: string;
  placeholderTo?: string;
}

export interface DateRangeSectionConfig {
  id: string;
  kind: 'date-range';
  label: string;
  fromLabel?: string;
  toLabel?: string;
  minDate?: string | null;
  maxDate?: string | null;
  availableYears?: number[];
}

export interface ToggleSectionConfig {
  id: string;
  kind: 'toggle';
  label: string;
  optionLabel: string;
  count?: number;
  defaultChecked: boolean;
}

export type FilterSectionConfig =
  | RadioSectionConfig
  | CheckboxSectionConfig
  | RangeSectionConfig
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

export interface RangeSectionValue {
  kind: 'range';
  from: number | null;
  to: number | null;
}

export interface DateRangeSectionValue {
  kind: 'date-range';
  from: string | null;
  to: string | null;
  fromIncomplete?: boolean;
  toIncomplete?: boolean;
  years?: number[];
}

export interface ToggleSectionValue {
  kind: 'toggle';
  checked: boolean;
}

export type SectionValue =
  | RadioSectionValue
  | CheckboxSectionValue
  | RangeSectionValue
  | DateRangeSectionValue
  | ToggleSectionValue;

export type FilterDropdownValue = Record<string, SectionValue>;

// Static counts omit the field itself, both halves of a gear picker and
// alternative edit status. Other draft changes can make a zero match again.
export function checkboxCountsCurrent(
  section: CheckboxSectionConfig,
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

// Keep unavailable values in the editable list even if a cleanup rule,
// population change or different catalog removes the last matching row.
export function withMissingSelections(
  sections: FilterSectionConfig[],
  value: FilterDropdownValue
): FilterSectionConfig[] {
  return sections.map(sec => {
    const v = value[sec.id];
    if (sec.kind !== 'checkbox' || v?.kind !== 'checkbox') return sec;
    const missing = new Set([...v.selected, ...(v.excluded ?? [])]);
    if (missing.size === 0) return sec;
    for (const option of sec.options) missing.delete(option.value);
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
      case 'range':
        result[sec.id] = { kind: 'range', from: null, to: null };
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

export function isDropdownValueActive(
  sections: readonly FilterSectionConfig[],
  value: FilterDropdownValue
): boolean {
  for (const sec of sections) {
    const v = value[sec.id];
    if (!v) continue;
    switch (sec.kind) {
      case 'radio':
        if (v.kind === 'radio' && v.value !== sec.defaultValue) return true;
        break;
      case 'checkbox':
        if (v.kind === 'checkbox' && (v.mode === 'custom' || v.excluded?.length)) return true;
        break;
      case 'range':
        if (v.kind === 'range' && (v.from !== null || v.to !== null)) return true;
        break;
      case 'date-range':
        if (
          v.kind === 'date-range' &&
          (v.from !== null || v.to !== null || (v.years?.length ?? 0) > 0)
        ) {
          return true;
        }
        break;
      case 'toggle':
        if (v.kind === 'toggle' && v.checked !== sec.defaultChecked) return true;
        break;
    }
  }
  return false;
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
        value: sec.clearedValue ?? sec.defaultValue,
      };
    }
  }
}

function dedupeInOrder(values: Iterable<string>, validOrder?: readonly FilterOptionItem[]): string[] {
  const set = new Set(values);
  if (!validOrder) return Array.from(set);
  const ordered: string[] = [];
  for (const opt of validOrder) {
    if (set.has(opt.value)) {
      ordered.push(opt.value);
      set.delete(opt.value);
    }
  }
  for (const rem of set) ordered.push(rem);
  return ordered;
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

  next[sec.id] = {
    ...(prev?.kind === 'checkbox' ? prev : {}),
    kind: 'checkbox',
    mode: nextSet.size ? 'custom' : 'all',
    selected: dedupeInOrder(nextSet, sec.options),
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

export function setRangeBounds(
  value: FilterDropdownValue,
  sectionId: string,
  patch: { from?: number | null; to?: number | null }
): FilterDropdownValue {
  const prev = value[sectionId];
  const curFrom = prev?.kind === 'range' ? prev.from : null;
  const curTo = prev?.kind === 'range' ? prev.to : null;
  return {
    ...value,
    [sectionId]: {
      kind: 'range',
      from: patch.from !== undefined ? patch.from : curFrom,
      to: patch.to !== undefined ? patch.to : curTo,
    },
  };
}

export function setDateRangeBounds(
  value: FilterDropdownValue,
  sectionId: string,
  bounds: Partial<Pick<DateRangeSectionValue, 'from' | 'to' | 'fromIncomplete' | 'toIncomplete'>>
): FilterDropdownValue {
  const prev = value[sectionId]?.kind === 'date-range' ? value[sectionId] : undefined;
  const from = bounds.from !== undefined ? bounds.from : prev?.from ?? null;
  const to = bounds.to !== undefined ? bounds.to : prev?.to ?? null;
  const fromIncomplete = bounds.fromIncomplete ?? prev?.fromIncomplete ?? false;
  const toIncomplete = bounds.toIncomplete ?? prev?.toIncomplete ?? false;
  if (prev && prev.from === from && prev.to === to
    && Boolean(prev.fromIncomplete) === fromIncomplete && Boolean(prev.toIncomplete) === toIncomplete) {
    return value;
  }
  const next: DateRangeSectionValue = { kind: 'date-range', from, to };
  if (fromIncomplete) next.fromIncomplete = true;
  if (toIncomplete) next.toIncomplete = true;
  return { ...value, [sectionId]: next };
}

export function getDateDraftError(range: DateRangeSectionValue): string | null {
  if (range.fromIncomplete || range.toIncomplete) return 'Complete or clear the date';
  const error = dateBoundsError(range.from, range.to);
  if (error === 'invalid') return 'Enter a valid date (year 1–9999)';
  return error === 'reversed' ? 'Start must come first' : null;
}

function expandFullYearSpan(cur: DateRangeSectionValue | undefined): number[] {
  if (!cur) return [];
  if (cur.years && cur.years.length > 0) return [...cur.years];
  if (
    cur.from &&
    cur.to &&
    /^\d{4}-01-01$/.test(cur.from) &&
    /^\d{4}-12-31$/.test(cur.to)
  ) {
    const start = Number(cur.from.slice(0, 4));
    const end = Number(cur.to.slice(0, 4));
    if (start > 0 && end >= start) {
      return Array.from({ length: end - start + 1 }, (_, i) => start + i);
    }
  }
  return [];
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

export function isDatePresetActive(
  cur: SectionValue | undefined,
  presetYears: readonly number[]
): boolean {
  if (cur?.kind !== 'date-range' || presetYears.length === 0) return false;
  const selected = new Set(expandFullYearSpan(cur));
  return selected.size > 0 && presetYears.every((y) => selected.has(y));
}

export function toggleDatePreset(
  value: FilterDropdownValue,
  sectionId: string,
  presetYears: readonly number[],
  multi: boolean
): FilterDropdownValue {
  const prev = value[sectionId]?.kind === 'date-range' ? value[sectionId] : undefined;
  const sortedPreset = [...new Set(presetYears)].sort((a, b) => a - b);
  const currentYears = expandFullYearSpan(prev);
  if (!multi) {
    const exactMatch =
      currentYears.length === sortedPreset.length &&
      sortedPreset.every((y, i) => currentYears[i] === y);
    return {
      ...value,
      [sectionId]: exactMatch
        ? { kind: 'date-range', from: null, to: null }
        : normalizePresetYears(sortedPreset),
    };
  }
  const next = new Set(currentYears);
  const allSelected = sortedPreset.every((y) => next.has(y));
  if (allSelected) {
    for (const y of sortedPreset) next.delete(y);
  } else {
    for (const y of sortedPreset) next.add(y);
  }
  return {
    ...value,
    [sectionId]: normalizePresetYears(next),
  };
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

function resolveDateRangeEnter(
  sec: DateRangeSectionConfig,
  currentDraft: FilterDropdownValue,
  query: string
): { applied: boolean; nextValue: FilterDropdownValue } {
  const q = query.trim().toLowerCase();
  const availableYears = sec.availableYears;
  const availableDecades = availableYears ? computeDateDecades(availableYears) : null;

  const decadeMatch = /^(\d{1,4})s$/.exec(q);
  if (decadeMatch) {
    const decade = Number(decadeMatch[1]);
    if (decade % 10 !== 0 || (availableDecades && !availableDecades.includes(decade))) {
      return { applied: false, nextValue: currentDraft };
    }
    return {
      applied: true,
      nextValue: {
        ...currentDraft,
        [sec.id]: datePresetRange(Math.max(1, decade), decade + 9),
      },
    };
  }

  const year = Number(q);
  if (/^\d{4}$/.test(q) || (/^\d{1,3}$/.test(q) && availableYears?.includes(year))) {
    if (!isDateFilterYear(year) || (availableYears && !availableYears.includes(year))) {
      return { applied: false, nextValue: currentDraft };
    }
    return {
      applied: true,
      nextValue: {
        ...currentDraft,
        [sec.id]: datePresetRange(year, year),
      },
    };
  }

  const prefixMatch = /^(\d{1,3})\*?$/.exec(q);
  if (prefixMatch && availableYears) {
    const prefix = prefixMatch[1];
    const matched = availableYears.filter((y) => String(y).padStart(4, '0').startsWith(prefix));
    if (matched.length === 0) {
      return { applied: false, nextValue: currentDraft };
    }
    return {
      applied: true,
      nextValue: {
        ...currentDraft,
        [sec.id]: datePresetRange(Math.min(...matched), Math.max(...matched)),
      },
    };
  }

  return { applied: false, nextValue: currentDraft };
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
  for (const sec of sections) {
    if (sec.kind !== 'checkbox') continue;
    const items = sec.options.filter(opt => !opt.disabled && matchesSearch(opt, searchQuery));
    if (items.length) matches.set(sec, items);
  }

  if (matches.size > 0) {
    const gear = [...matches.keys()].some(sec => sec.gear);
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

  const matchedRadios: { sectionId: string; optionValue: string }[] = [];
  for (const sec of sections) {
    if (sec.kind !== 'radio') continue;
    for (const opt of sec.options) {
      if (!opt.disabled && matchesSearch(opt, searchQuery)) {
        matchedRadios.push({ sectionId: sec.id, optionValue: opt.value });
      }
    }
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
    return resolveDateRangeEnter(dateSection, currentDraft, searchQuery);
  }

  return { applied: false, nextValue: currentDraft };
}
