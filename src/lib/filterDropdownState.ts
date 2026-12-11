export interface FilterOptionItem {
  value: string;
  label: string;
  count?: number;
  keywords?: string[];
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
  linkedTargetSectionId?: string;
  linkedMembersByGroup?: Record<string, string[]>;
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

export type LinkedCheckState = 'checked' | 'unchecked' | 'mixed';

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
        if (sec.linkedTargetSectionId) break;
        if (v.kind === 'checkbox' && v.mode === 'custom') return true;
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
  return Boolean(item.keywords?.some((k) => k.toLowerCase().includes(q)));
}

export function getLinkedGroupCheckState(
  targetState: CheckboxSectionValue | undefined,
  memberValues: readonly string[]
): LinkedCheckState {
  if (!targetState || targetState.mode === 'all' || memberValues.length === 0) {
    return 'unchecked';
  }
  const selectedSet = new Set(targetState.selected);
  let matched = 0;
  for (const m of memberValues) {
    if (selectedSet.has(m)) matched += 1;
  }
  if (matched === 0) return 'unchecked';
  if (matched === memberValues.length) return 'checked';
  return 'mixed';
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

function resolveTargetAndValues(
  sections: readonly FilterSectionConfig[],
  section: CheckboxSectionConfig,
  optionValues: readonly string[]
): { targetSection: CheckboxSectionConfig; targetValues: string[] } {
  if (section.linkedTargetSectionId) {
    const target = sections.find((s) => s.id === section.linkedTargetSectionId);
    if (target?.kind === 'checkbox') {
      const expanded = new Set<string>();
      for (const optVal of optionValues) {
        const members = section.linkedMembersByGroup?.[optVal] ?? [];
        for (const m of members) expanded.add(m);
      }
      return { targetSection: target, targetValues: Array.from(expanded) };
    }
  }
  return { targetSection: section, targetValues: [...optionValues] };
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

  const next: FilterDropdownValue = { ...value };

  if (sec.linkedTargetSectionId) {
    const { targetSection, targetValues } = resolveTargetAndValues(sections, sec, [optionValue]);
    const prevTarget = next[targetSection.id];
    const currentState: CheckboxSectionValue =
      prevTarget?.kind === 'checkbox'
        ? prevTarget
        : { kind: 'checkbox', mode: 'all', selected: [] };

    const groupState = getLinkedGroupCheckState(currentState, targetValues);
    const nextSet = new Set(currentState.mode === 'custom' ? currentState.selected : []);

    if (groupState === 'checked') {
      for (const m of targetValues) nextSet.delete(m);
    } else {
      for (const m of targetValues) nextSet.add(m);
    }

    next[targetSection.id] = {
      kind: 'checkbox',
      mode: 'custom',
      selected: dedupeInOrder(nextSet, targetSection.options),
    };
    clearAlternativeRadios(sections, next, sec.clearsRadioSectionIds);
    clearAlternativeRadios(sections, next, targetSection.clearsRadioSectionIds);
    return next;
  }

  const prev = next[sec.id];
  const currentSelected = prev?.kind === 'checkbox' && prev.mode === 'custom' ? prev.selected : [];
  const nextSet = new Set(currentSelected);
  if (nextSet.has(optionValue)) {
    nextSet.delete(optionValue);
  } else {
    nextSet.add(optionValue);
  }

  next[sec.id] = {
    kind: 'checkbox',
    mode: 'custom',
    selected: dedupeInOrder(nextSet, sec.options),
  };
  clearAlternativeRadios(sections, next, sec.clearsRadioSectionIds);
  return next;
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

  const next: FilterDropdownValue = { ...value };
  const { targetSection, targetValues } = resolveTargetAndValues(sections, sec, [optionValue]);

  next[targetSection.id] = {
    kind: 'checkbox',
    mode: 'custom',
    selected: dedupeInOrder(targetValues, targetSection.options),
  };
  clearAlternativeRadios(sections, next, sec.clearsRadioSectionIds);
  clearAlternativeRadios(sections, next, targetSection.clearsRadioSectionIds);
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
  const { targetSection, targetValues } = resolveTargetAndValues(sections, sec, visibleValues);
  const prev = next[targetSection.id];
  const existing = prev?.kind === 'checkbox' && prev.mode === 'custom' ? prev.selected : [];
  const nextSet = new Set(existing);

  if (action === 'select') {
    for (const v of targetValues) nextSet.add(v);
  } else {
    for (const v of targetValues) nextSet.delete(v);
  }

  next[targetSection.id] = {
    kind: 'checkbox',
    mode: 'custom',
    selected: dedupeInOrder(nextSet, targetSection.options),
  };
  clearAlternativeRadios(sections, next, sec.clearsRadioSectionIds);
  clearAlternativeRadios(sections, next, targetSection.clearsRadioSectionIds);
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

  const matchedByTarget = new Map<string, Set<string>>();
  const radioToClear = new Set<string>();
  let totalCheckboxMatches = 0;

  for (const sec of sections) {
    if (sec.kind !== 'checkbox') continue;
    const matchedOpts = sec.options.filter((opt) => !opt.disabled && matchesSearch(opt, searchQuery));
    if (matchedOpts.length === 0) continue;

    totalCheckboxMatches += matchedOpts.length;
    const { targetSection, targetValues } = resolveTargetAndValues(
      sections,
      sec,
      matchedOpts.map((o) => o.value)
    );
    let set = matchedByTarget.get(targetSection.id);
    if (!set) {
      set = new Set<string>();
      matchedByTarget.set(targetSection.id, set);
    }
    for (const v of targetValues) set.add(v);

    for (const rId of sec.clearsRadioSectionIds ?? []) radioToClear.add(rId);
    for (const rId of targetSection.clearsRadioSectionIds ?? []) radioToClear.add(rId);
  }

  if (totalCheckboxMatches > 0) {
    const next: FilterDropdownValue = { ...currentDraft };
    for (const [targetId, values] of matchedByTarget.entries()) {
      const targetSec = sections.find((s) => s.id === targetId);
      const validOrder = targetSec?.kind === 'checkbox' ? targetSec.options : undefined;
      next[targetId] = {
        kind: 'checkbox',
        mode: 'custom',
        selected: dedupeInOrder(values, validOrder),
      };
    }
    clearAlternativeRadios(sections, next, Array.from(radioToClear));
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
