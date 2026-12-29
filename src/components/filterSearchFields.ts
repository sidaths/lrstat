import { DATE_PRESETS, DATE_PRESET_LABELS, formatIsoYear } from '../lib/dateFilters';
import {
  checkboxRows, filterDatePresets, getDateDraftError, parseDateEntry, selectedPresetYears,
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

export function findOptions(field: SearchField, query: string, limit: number) {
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
