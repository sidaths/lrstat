import { expect, it } from 'vitest';
import {
  checkboxValue, createDefaultDropdownValue, type CheckboxSectionConfig, type DateRangeSectionConfig,
  type FilterDropdownValue, type FilterOptionItem, type FilterSectionConfig, type RadioSectionConfig,
} from '../../lib/filterDropdownState';
import type { FilterPicker } from '../filterPicker';
import { createFieldIndexer, planSearchSelection, searchGroups, searchRows } from '../filterSearchFields';

function options(...values: string[]): FilterOptionItem[] {
  return values.map(value => ({ value, label: value }));
}

function picker(id: string, sections: FilterSectionConfig[], value = createDefaultDropdownValue(sections)): FilterPicker {
  return {
    id, group: 'ratings', label: id, defaultSummary: '', summary: '', sections, value, searchPlaceholder: '',
    apply: () => { throw new Error('Selecting results should only change the draft'); },
  };
}

const index = createFieldIndexer();
const dates: DateRangeSectionConfig = {
  id: 'dates', kind: 'date-range', label: 'Dates', availableYears: [2008, 2020, 2022, 2024],
};

it('expands a typed search but keeps browsing paged, both globally and within a picker', () => {
  const models: CheckboxSectionConfig = {
    id: 'models', kind: 'checkbox', label: 'Lens Models', gear: 'model',
    options: options(...Array.from({ length: 100 }, (_, i) => `Lens ${i}`)),
  };
  const field = index(picker('lens', [models]), models);
  for (const scoped of [true, false]) {
    expect(searchGroups([field], 'Lens', scoped, {})[0].options).toEqual(models.options);
  }
  expect(searchGroups([field], '', true, {})[0].options).toHaveLength(12);
});

it('expands complete ranked groups without displacing other pages on Show more', () => {
  const fields = ['first', 'second', 'third'].map((id, i) => {
    const section: CheckboxSectionConfig = {
      id, kind: 'checkbox', label: id,
      options: options(...Array.from({ length: i === 2 ? 15 : 70 }, (_, j) => i === 1 ? `Trip ${j}` : `Day ${j} trip`)),
    };
    return index(picker(id, [section]), section);
  });
  const groups = searchGroups(fields, 'trip', false, {});
  expect(groups.map(group => [group.key, group.options.length])).toEqual([
    ['second/second', 70], ['first/first', 6], ['third/third', 15],
  ]);
  const expanded = searchGroups(fields, 'trip', false, { 'first/first': 26 });
  expect(expanded.map(group => group.options.length)).toEqual([70, 26, 15]);
});

it('adds only shown rows across pickers and sections, including an expanded page', () => {
  const street = Array.from({ length: 101 }, (_, i) => `Street ${i + 1}`);
  const keywords: CheckboxSectionConfig = {
    id: 'keywords', kind: 'checkbox', label: 'Keywords', options: options('Portrait', ...street),
  };
  const colors: CheckboxSectionConfig = {
    id: 'colors', kind: 'checkbox', label: 'Colors', options: options('Green', 'Red'),
  };
  const ratings = picker('rating', [keywords, colors], {
    keywords: checkboxValue(['Portrait', street[0]], false),
    colors: checkboxValue([], true),
    stars: checkboxValue(['5'], false),
  });
  const countries: CheckboxSectionConfig = {
    id: 'countries', kind: 'checkbox', label: 'Countries', options: options('Scotland', 'Austria'),
  };
  const location = picker('location', [countries]);
  const field = index(ratings, keywords);
  const [page] = searchGroups([field], 'Street', false, {});
  expect(page.options).toHaveLength(6);
  const [shown] = searchGroups([field], 'Street', false, { [page.key]: 6 + 20 });
  expect(shown.total).toBe(street.length);
  const groups = [
    { field, options: shown.options },
    { field: index(ratings, colors), options: colors.options.slice(0, 1) },
    { field: index(location, countries), options: countries.options.slice(0, 1) },
  ];

  const changed = planSearchSelection(groups).select();
  expect(changed).toEqual({
    rating: {
      keywords: checkboxValue(['Portrait', ...street.slice(0, 26)], false),
      colors: checkboxValue(['Green'], false),
      stars: ratings.value.stars,
    },
    location: { countries: checkboxValue(['Scotland'], false) },
  });
  expect(ratings.value.keywords).toEqual(checkboxValue(['Portrait', street[0]], false));
  expect(planSearchSelection(groups.map(group => ({ ...group, field: {
    ...group.field, picker: { ...group.field.picker, value: changed[group.field.picker.id] },
  } }))).select()).toEqual({});
});

it('restores excluded models and keeps brand coverage implicit even when models rank first', () => {
  const brands: CheckboxSectionConfig = {
    id: 'brands', kind: 'checkbox', gear: 'brand', label: 'Brands', options: options('Canon', 'Nikon'),
  };
  const models: CheckboxSectionConfig = {
    id: 'models', kind: 'checkbox', gear: 'model', label: 'Models',
    options: options('Covered', 'Uncovered', 'Shared', 'Already covered', 'Absorbed', 'Hidden exclusion', 'Manual'),
    modelBrands: new Map([
      ['Covered', ['Canon']], ['Uncovered', ['Sigma']], ['Shared', ['Canon', 'Sigma']],
      ['Already covered', ['Nikon']], ['Absorbed', ['Canon']], ['Hidden exclusion', ['Canon']],
    ]),
  };
  const camera = picker('camera', [brands, models], {
    brands: checkboxValue(['Nikon'], false),
    models: { ...checkboxValue(['Absorbed', 'Manual'], false), excluded: ['Covered', 'Uncovered', 'Hidden exclusion'] },
  });
  const modelOptions = models.options.slice(0, 4);
  const changed = planSearchSelection([
    { field: index(camera, models), options: modelOptions },
    { field: index(camera, brands), options: brands.options },
  ]).select();
  expect(changed).toEqual({ camera: {
    brands: checkboxValue(['Canon', 'Nikon'], false),
    models: { ...checkboxValue(['Uncovered', 'Shared', 'Manual'], false), excluded: ['Hidden exclusion'] },
  } });
  expect(searchRows(index({ ...camera, value: changed.camera }, models), modelOptions)
    .every(row => row.checked && !row.excluded)).toBe(true);
});

it('unions overlapping years and decades with the existing date selection', () => {
  const datePicker = picker('years', [dates], { dates: { kind: 'date-range', from: null, to: null, years: [2008, 2020] } });
  const group = { field: index(datePicker, dates), options: options('2020s', '2022', '2024') };
  const plan = planSearchSelection([group]);
  expect(plan.hasConflicts).toBe(false);
  expect(plan.select()).toEqual({ years: { dates: {
    kind: 'date-range', from: null, to: null, years: [2008, ...Array.from({ length: 10 }, (_, i) => 2020 + i)],
  } } });
});

it.each([
  ['20230105..20230106', { from: '2023-01-05', to: '2023-01-06' }],
  ['last_year', { from: null, to: null, datePreset: 'last_year' }],
])('checks a single date choice %s once', (query, result) => {
  const datePicker = picker('years', [dates]);
  const field = index(datePicker, dates);
  const [group] = searchGroups([field], query, false, {});
  const changed = planSearchSelection([group]).select();
  expect(changed).toEqual({ years: { dates: { kind: 'date-range', ...result } } });
  expect(planSearchSelection([{ ...group, field: { ...field, picker: { ...datePicker, value: changed.years } } }]).select())
    .toEqual({});
});

it.each([['this_year', 'last_year'], ['this_year', '2024']])('skips competing date choices %s and %s', (...choices) => {
  const datePicker = picker('years', [dates]);
  const group = { field: index(datePicker, dates), options: options(...choices) };
  const plan = planSearchSelection([group]);
  expect(plan.needsChoice).toBe(true);
  expect(plan.select()).toEqual({});
});

const status: RadioSectionConfig = {
  id: 'status', kind: 'radio', label: 'Edit Status', defaultValue: 'all',
  options: options('all', 'edited', 'unedited'), alternativeToSectionIds: ['features'],
};
const features: CheckboxSectionConfig = {
  id: 'features', kind: 'checkbox', label: 'Edit Types', options: options('masks'), clearsRadioSectionIds: ['status'],
};

it('accepts an unambiguous radio or toggle and leaves multiple radio matches alone', () => {
  const edits = picker('edits', [status, features]);
  const toggle = { id: 'copies', kind: 'toggle', optionLabel: 'Include virtual copies', defaultChecked: false } as const;
  const media = picker('media', [toggle]);
  const toggleGroup = { field: index(media, toggle), options: options('copies') };
  const radio = { field: index(edits, status), options: status.options };
  const plan = planSearchSelection([radio, toggleGroup]);
  expect(plan).toMatchObject({ hasConflicts: true, needsChoice: false });
  expect(plan.select()).toEqual({ media: { copies: { kind: 'toggle', checked: true } } });

  expect(planSearchSelection([{ ...radio, options: options('edited') }, toggleGroup]).select()).toEqual({
    edits: { ...edits.value, status: { kind: 'radio', value: 'edited' } },
    media: { copies: { kind: 'toggle', checked: true } },
  });
});

it('uses a visible checkbox selection when an alternative radio would clear it', () => {
  const edits = picker('edits', [status, features], {
    status: { kind: 'radio', value: 'edited' }, features: checkboxValue([], false),
  });
  const groupsFor = (value: FilterDropdownValue) => {
    const updated = { ...edits, value };
    return [
      { field: index(updated, features), options: features.options },
      { field: index(updated, status), options: options('edited') },
    ];
  };
  const plan = planSearchSelection(groupsFor(edits.value));
  expect(plan).toMatchObject({ hasConflicts: true, needsChoice: false });
  const changed = plan.select();
  expect(changed).toEqual({ edits: {
    status: { kind: 'radio', value: 'all' }, features: checkboxValue(['masks'], false),
  } });
  expect(planSearchSelection(groupsFor(changed.edits)).select()).toEqual({});
});
