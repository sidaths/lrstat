import { DATE_PRESETS, DATE_PRESET_LABELS, formatIsoYear } from '../lib/dateFilters';
import {
  bulkUpdateShown, checkboxRows, filterDatePresets, getDateDraftError, parseDateEntry, selectedPresetYears,
  selectRadioOption, setToggleValue, toggleCheckboxOption, toggleDatePreset, toggleModelExclusion,
  type DateRangeSectionValue, type FilterDropdownValue, type FilterOptionItem, type FilterSectionConfig,
} from '../lib/filterDropdownState';
import { indexFilterOptions, searchFilterOptions, type FilterOptionIndex } from '../lib/filterSearch';
import type { FilterPicker } from './filterPicker';

export interface SearchField {
  picker: FilterPicker;
  section: FilterSectionConfig;
  label: string;
  index: FilterOptionIndex;
}

interface VisibleSearchGroup {
  field: SearchField;
  options: FilterOptionItem[];
}

function dateOptions(years: number[]) {
  const presets = filterDatePresets(years, '');
  return [
    ...DATE_PRESETS.map(value => ({ value, label: DATE_PRESET_LABELS[value] })),
    ...presets.years.map(year => ({ value: String(year), label: formatIsoYear(year) })),
    ...presets.decades.map(year => ({ value: year + 's', label: formatIsoYear(year) + 's' })),
  ];
}

// Reuse normalized text across drafts for large lists like keywords and shoots.
// Lifetime is bounded by the option arrays and the open dialog.
export function createFieldIndexer() {
  const cache = new WeakMap<FilterOptionItem[], FilterOptionIndex>();
  return (picker: FilterPicker, section: FilterSectionConfig): SearchField => {
    const options = section.kind === 'date-range' ? dateOptions(section.availableYears)
      : section.kind === 'toggle' ? [{ value: section.id, label: section.optionLabel }]
        : section.options;
    let index = cache.get(options);
    if (!index) {
      index = indexFilterOptions(options);
      cache.set(options, index);
    }
    return { picker, section, label: section.label ?? picker.label, index };
  };
}

function typedRange(query: string) {
  if (!/^(?:\d{4}-?\d{2}-?\d{2}|\.\.|→|->)/.test(query)) return;
  const range = parseDateEntry(query);
  if (!getDateDraftError(range)) return range;
}

function findOptions(field: SearchField, query: string, limit: number) {
  const { picker, section, label, index } = field;
  const match = searchFilterOptions(index, query, limit, picker.label + ' ' + label);
  // A field name like "Lens Type" should lead partial matches such as
  // "Lens Blur" in Edit Types.
  if (query.toLowerCase() === label.toLowerCase()) return { ...match, rank: 0 };
  if (section.kind === 'date-range') {
    const range = typedRange(query);
    if (range) {
      const display = range.from === range.to ? range.from! : (range.from ?? '…') + ' → ' + (range.to ?? '…');
      return { options: [{ value: query, label: display }], rank: 0, total: 1 };
    }
  }
  return match;
}

// A field name alone can match every keyword or shoot in the catalog.
// Reserve a preview for each field, then expand complete groups in rank
// order. Show more is independent so opening one group never shrinks another.
const AUTO_EXPAND_ROWS = 100;

export function searchGroups(
  fields: SearchField[], query: string, scoped: boolean, limits: Record<string, number>,
) {
  const preview = scoped ? 12 : 6;
  const groups = fields.flatMap(field => {
    const key = field.picker.id + '/' + field.section.id;
    const limit = Math.max(limits[key] ?? 0, query ? AUTO_EXPAND_ROWS : preview);
    const result = findOptions(field, query, limit);
    return result.total ? [{ ...result, field, key }] : [];
  }).sort((a, b) => a.rank - b.rank);
  if (!query) return groups;

  let remaining = AUTO_EXPAND_ROWS - groups.reduce((n, group) => n + Math.min(preview, group.total), 0);
  for (const group of groups) {
    const extra = group.total - preview;
    if (extra <= 0) continue;
    if (extra <= remaining) remaining -= extra;
    else group.options = group.options.slice(0, limits[group.key] ?? preview);
  }
  return groups;
}

function dateChoice(value: string, current: DateRangeSectionValue, selected: Set<number>) {
  const preset = DATE_PRESETS.find(key => key === value);
  if (preset) return { checked: current.datePreset === preset, date: { ...emptyRange, datePreset: preset } };
  const range = typedRange(value);
  if (range) return { checked: range.from === current.from && range.to === current.to, date: range };
  const decade = value.endsWith('s');
  const first = parseInt(value, 10);
  const years = Array.from({ length: decade ? 10 : 1 }, (_, i) => first + i).filter(y => y > 0);
  return { checked: years.every(year => selected.has(year)), years };
}
const emptyRange: DateRangeSectionValue = { kind: 'date-range', from: null, to: null };

export function searchRows({ picker, section }: SearchField, options: FilterOptionItem[]) {
  const { sections, value } = picker;
  const current = value[section.id];
  if (section.kind === 'checkbox') {
    const { rows } = checkboxRows(section, options, value, { canCollapse: false, expanded: true });
    return rows.map(({ option, checked, covered, isExcluded }) => ({
      option, checked, excluded: isExcluded,
      toggle: () => covered || isExcluded
        ? toggleModelExclusion(value, option.value)
        : toggleCheckboxOption(sections, value, section.id, option.value),
    }));
  }
  const years = selectedPresetYears(current);
  return options.map(option => {
    let checked: boolean;
    let toggle: () => FilterDropdownValue;
    if (section.kind === 'toggle') {
      checked = current?.kind === 'toggle' && current.checked;
      toggle = () => setToggleValue(value, section.id, !checked);
    } else if (section.kind === 'radio') {
      checked = current?.kind === 'radio' && current.value === option.value;
      toggle = () => selectRadioOption(sections, value, section.id, checked ? section.defaultValue : option.value);
    } else {
      const choice = dateChoice(option.value, current?.kind === 'date-range' ? current : emptyRange, years);
      checked = choice.checked;
      toggle = () => choice.years
        ? toggleDatePreset(value, section.id, choice.years, true)
        : { ...value, [section.id]: checked ? emptyRange : choice.date! };
    }
    return { option, checked, excluded: false, toggle };
  });
}

function canSelectGroup({ field: { picker, section }, options }: VisibleSearchGroup, groups: readonly VisibleSearchGroup[]) {
  if (!options.length) return false;
  if (section.kind === 'radio') {
    // Choosing an edit status would clear the edit types in these results.
    return options.length === 1 && !groups.some(({ field }) =>
      field.picker.id === picker.id && field.section.kind === 'checkbox' &&
      (section.alternativeToSectionIds?.includes(field.section.id) ||
        field.section.clearsRadioSectionIds?.includes(section.id)));
  }
  // Years and decades form a union, but a relative preset or a typed range
  // occupies the whole date field.
  return section.kind !== 'date-range' || options.length === 1 || options.every(({ value }) => /^\d{1,4}s?$/.test(value));
}

function selectGroup({ field: { picker, section }, options }: VisibleSearchGroup, value: FilterDropdownValue) {
  const current = value[section.id];
  switch (section.kind) {
    case 'checkbox': {
      const { rows } = checkboxRows(section, options, value, { canCollapse: false, expanded: true });
      const additions: string[] = [];
      const restored = new Set<string>();
      for (const { option, checked, covered, isExcluded } of rows) {
        if (!checked && !covered) additions.push(option.value);
        if (isExcluded) restored.add(option.value);
      }
      const next = additions.length
        ? bulkUpdateShown(picker.sections, value, section.id, additions, 'select')
        : value;
      const checkbox = next[section.id];
      return restored.size && checkbox?.kind === 'checkbox'
        ? { ...next, [section.id]: { ...checkbox, excluded: checkbox.excluded?.filter(model => !restored.has(model)) } }
        : next;
    }
    case 'radio': {
      const option = options[0].value;
      return current?.kind === 'radio' && current.value === option
        ? value : selectRadioOption(picker.sections, value, section.id, option);
    }
    case 'toggle':
      return current?.kind === 'toggle' && current.checked ? value : setToggleValue(value, section.id, true);
    case 'date-range': {
      const selected = selectedPresetYears(current);
      const missing = new Set<number>();
      for (const option of options) {
        const choice = dateChoice(option.value, current?.kind === 'date-range' ? current : emptyRange, selected);
        if (choice.checked) continue;
        if (choice.date) return { ...value, [section.id]: choice.date };
        for (const year of choice.years) {
          if (!selected.has(year)) missing.add(year);
        }
      }
      return missing.size ? toggleDatePreset(value, section.id, [...missing], true) : value;
    }
  }
}

// Share eligibility between the hint and Enter. Only build drafts on Enter.
export function planSearchSelection(groups: readonly VisibleSearchGroup[]) {
  const selectable = groups.filter(group => canSelectGroup(group, groups));
  return {
    hasConflicts: selectable.length < groups.length,
    needsChoice: groups.length > 0 && !selectable.length,
    select() {
      const changed: Record<string, FilterDropdownValue> = {};
      for (const group of selectable) {
        const { id, value } = group.field.picker;
        const draft = changed[id] ?? value;
        const next = selectGroup(group, draft);
        if (draft !== next) changed[id] = next;
      }
      return changed;
    },
  };
}
