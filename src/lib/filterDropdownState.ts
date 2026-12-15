import { uncoveredModels, type ModelBrands } from './gearBrands';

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
  showBulkActions?: boolean;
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

export interface ToggleSectionValue {
  kind: 'toggle';
  checked: boolean;
}

export type SectionValue =
  | RadioSectionValue
  | CheckboxSectionValue
  | RangeSectionValue
  | ToggleSectionValue;

export type FilterDropdownValue = Record<string, SectionValue>;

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

export function gearSelection(value: FilterDropdownValue) {
  const b = value.brands?.kind === 'checkbox' ? value.brands : undefined;
  const m = value.models?.kind === 'checkbox' ? value.models : undefined;
  const brands = b?.selected ?? [];
  const models = m?.selected ?? [];
  const matchNone = brands.length === 0 && models.length === 0 &&
    (b?.mode === 'custom' || m?.mode === 'custom');
  return { brands, models, matchNone, excluded: m?.excluded ?? [] };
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
  }

  next[sec.id] = {
    ...(prev?.kind === 'checkbox' ? prev : {}),
    kind: 'checkbox',
    mode: 'custom',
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
      if (selected !== models.selected) next.models = { ...models, selected };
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

  return { applied: false, nextValue: currentDraft };
}
