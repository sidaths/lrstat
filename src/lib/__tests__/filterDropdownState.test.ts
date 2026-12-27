import { describe, expect, it } from 'vitest';
import { compressYearRuns } from '../dateFilters';
import {
  bulkUpdateShown,
  sectionCountsCurrent,
  checkboxRows,
  checkboxValue,
  computeDateDecades,
  createDefaultDropdownValue,
  filterDatePresets,
  filterSectionInitiallyExpanded,
  filterSectionSelectionSummary,
  isFilterGroupInitiallyExpanded,
  withMissingSelections,
  gearSelection,
  getDateDraftError,
  clearGearInclusions,
  toggleModelExclusion,
  selectedPresetYears,
  isDropdownValueActive,
  parseDateEntry,
  pickCalendarDay,
  resolveSearchEnter,
  selectOnlyOption,
  selectRadioOption,
  toggleCheckboxOption,
  toggleDatePreset,
  type CheckboxSectionConfig,
  type CheckboxSectionValue,
  type FilterSectionConfig,
  type RadioSectionConfig,
} from '../filterDropdownState';

const GEAR_SECTIONS: FilterSectionConfig[] = [
  {
    id: 'brands',
    kind: 'checkbox',
    label: 'Brands',
    gear: 'brand',
    options: [
      { value: 'Sony', label: 'Sony', count: 200 },
      { value: 'Canon', label: 'Canon', count: 50 },
    ],
  },
  {
    id: 'models',
    kind: 'checkbox',
    label: 'Models',
    gear: 'model',
    modelBrands: new Map([
      ['Sony A7 IV', ['Sony']], ['Sony A7R V', ['Sony']], ['Canon R5', ['Canon']],
      ['Shared', ['Sony', 'Canon']],
    ]),
    options: [
      { value: 'Sony A7 IV', label: 'Sony A7 IV', count: 120, brands: ['Sony'] },
      { value: 'Sony A7R V', label: 'Sony A7R V', count: 80, brands: ['Sony'] },
      { value: 'Canon R5', label: 'Canon R5', count: 50, brands: ['Canon'] },
    ],
  },
];

const ALTERNATIVE_SECTIONS: FilterSectionConfig[] = [
  {
    id: 'status',
    kind: 'radio',
    label: 'Edit Status',
    defaultValue: 'all',
    alternativeToSectionIds: ['features'],
    options: [
      { value: 'all', label: 'All photos', count: 1000 },
      { value: 'edited', label: 'Edited', count: 600 },
      { value: 'unedited', label: 'Not edited', count: 400 },
    ],
  },
  {
    id: 'features',
    kind: 'checkbox',
    label: 'Edit Types',
    clearsRadioSectionIds: ['status'],
    options: [
      { value: 'cropped', label: 'Cropped', count: 300 },
      { value: 'ai_masks', label: 'AI Masks', count: 150 },
    ],
  },
];

const INDEPENDENT_SECTIONS: FilterSectionConfig[] = [
  {
    id: 'gps',
    kind: 'radio',
    label: 'GPS',
    defaultValue: 'all',
    options: [
      { value: 'all', label: 'Any GPS status', count: 500 },
      { value: 'with_gps', label: 'GPS available', count: 300 },
      { value: 'without_gps', label: 'No GPS', count: 200 },
    ],
  },
  {
    id: 'countries',
    kind: 'checkbox',
    label: 'Countries',
    options: [
      { value: 'Japan', label: 'Japan', count: 120 },
      { value: 'Iceland', label: 'Iceland', count: 80 },
      { value: 'Italy', label: 'Italy', count: 60 },
    ],
  },
];

describe('checkbox rows with no matches', () => {
  const countries: CheckboxSectionConfig = {
    kind: 'checkbox', id: 'countries', label: 'Countries', options: [],
  };
  const list = (counts: (number | undefined)[], canCollapse = true, selected: string[] = []) => {
    const options = counts.map((count, i) => ({ value: String(i), label: String(i), count }));
    const draft = { countries: checkboxValue(selected, false) };
    const { rows, zeroCount } = checkboxRows(countries, options, draft, {
      canCollapse, expanded: false,
    });
    return { values: rows.map(row => row.option.value), zeroCount };
  };

  it('requires a positive count and at least two unchecked zeros', () => {
    expect(list([0, 0, 0])).toEqual({ values: ['0', '1', '2'], zeroCount: 0 });
    expect(list([0, 5, 0], true, ['2'])).toEqual({ values: ['0', '1', '2'], zeroCount: 0 });
    expect(list([0, 5, 0, undefined])).toEqual({ values: ['1', '3'], zeroCount: 2 });
    expect(list([0, 5, 0], false)).toEqual({ values: ['0', '1', '2'], zeroCount: 0 });
  });

  it('preserves unavailable selections and exclusions alongside matching rows', () => {
    const draft = { models: { ...checkboxValue(['Lost'], false), excluded: ['Gone'] } };
    const [section] = withMissingSelections([{
      kind: 'checkbox', id: 'models', gear: 'model', label: 'Models',
      options: ['A', 'B', 'C'].map(value => ({ value, label: value, count: value === 'B' ? 1 : 0 })),
    }], draft);
    if (section.kind !== 'checkbox') throw new Error('Expected model checkboxes');
    const { rows, zeroCount } = checkboxRows(section, section.options, draft, {
      canCollapse: true, expanded: false,
    });
    expect(zeroCount).toBe(2);
    expect(rows.map(row => row.option.label)).toEqual(['Lost (unavailable)', 'Gone (unavailable)', 'B']);
  });

  it('trusts static counts only while the other restrictions still apply', () => {
    const applied = { countries: checkboxValue([], false), offline: { kind: 'toggle' as const, checked: true } };
    const draft = { ...applied, countries: checkboxValue(['Japan'], false) };
    expect(sectionCountsCurrent(countries, draft, applied)).toBe(true);
    expect(sectionCountsCurrent(countries, {
      ...draft, offline: { kind: 'toggle', checked: false },
    }, applied)).toBe(false);
    const edits = createDefaultDropdownValue(ALTERNATIVE_SECTIONS);
    const changed = selectRadioOption(ALTERNATIVE_SECTIONS, edits, 'status', 'unedited');
    const features = ALTERNATIVE_SECTIONS[1];
    if (features.kind !== 'checkbox') throw new Error('Expected edit type checkboxes');
    expect(sectionCountsCurrent(features, changed, edits)).toBe(true);
  });
});

describe('filter group disclosures', () => {
  const options = Array.from({ length: 21 }, (_, i) => ({ value: String(i), label: `Option ${i}`, count: 1 }));
  const radio: RadioSectionConfig = {
    id: 'folders', kind: 'radio', label: 'Folders', defaultValue: '', optionPageSize: 20,
    options: [{ value: '', label: 'All folders' }, ...options],
  };

  it('opens groups with twenty choices and closes larger groups before paging', () => {
    expect(isFilterGroupInitiallyExpanded(20)).toBe(true);
    expect(isFilterGroupInitiallyExpanded(21)).toBe(false);
    expect(filterSectionInitiallyExpanded({ ...radio, options: radio.options.slice(0, 21) }, {}, true)).toBe(true);
    expect(filterSectionInitiallyExpanded(radio, {}, true)).toBe(false);
  });

  it('does not count folded zero-match rows but includes selected zero-match rows', () => {
    const group: CheckboxSectionConfig = {
      kind: 'checkbox', id: 'countries', label: 'Countries', optionPageSize: 5,
      options: [...options.slice(0, 20),
        ...['zero', 'absent', 'missing'].map(value => ({ value, label: value, count: 0 }))],
    };
    expect(filterSectionInitiallyExpanded(group, {}, true)).toBe(true);
    expect(filterSectionInitiallyExpanded(group, {}, false)).toBe(false);
    expect(filterSectionInitiallyExpanded(group, { countries: checkboxValue(['zero'], false) }, true)).toBe(false);
  });

  it('summarizes selected display names, explicit empty selections and model exclusions', () => {
    const group: CheckboxSectionConfig = { kind: 'checkbox', id: 'models', label: 'Models', options };
    expect(filterSectionSelectionSummary(group, {
      ...checkboxValue(['2'], false), excluded: ['3', '4'],
    })).toBe('Option 2 · 2 excluded');
    expect(filterSectionSelectionSummary(group, checkboxValue(['1', '2'], false))).toBe('2 selected');
    expect(filterSectionSelectionSummary(group, checkboxValue([], true))).toBe('None selected');
    expect(filterSectionSelectionSummary(group, checkboxValue([], false))).toBe('');
    expect(filterSectionSelectionSummary(radio, { kind: 'radio', value: '2' })).toBe('Option 2');
    expect(filterSectionSelectionSummary({
      id: 'offlineGps', kind: 'toggle', label: 'Offline Lookup',
      defaultChecked: true, optionLabel: 'Include offline GPS countries',
    }, { kind: 'toggle', checked: false })).toBe('Off');
  });
});

describe('filterDropdownState', () => {
  it('leaves the draft intact when a legacy lens class and focal coverage share a search value', () => {
    const band = 'Wide (24–<35mm)';
    const sections: FilterSectionConfig[] = [
      { id: 'class', kind: 'checkbox', label: 'Saved Primary Lens Class', options: [{ value: band, label: band }] },
      { id: 'coverage', kind: 'checkbox', label: 'Focal Coverage', options: [{ value: band, label: band }] },
    ];
    const draft = { ...createDefaultDropdownValue(sections), class: checkboxValue([band], false) };
    expect(resolveSearchEnter(sections, draft, 'Wide')).toEqual({ applied: false, nextValue: draft });
  });

  it('treats models and brands as one inclusion rule without dropping exclusions', () => {
    const value = createDefaultDropdownValue(GEAR_SECTIONS);
    const byBrand = toggleCheckboxOption(GEAR_SECTIONS, value, 'brands', 'Sony');
    const byBoth = toggleCheckboxOption(GEAR_SECTIONS, byBrand, 'models', 'Canon R5');
    const excluded = toggleModelExclusion(byBoth, 'Sony A7 IV');
    const all = clearGearInclusions(excluded);
    expect(gearSelection(all)).toEqual({
      brands: [], models: [], excluded: ['Sony A7 IV'], matchNone: false,
    });
    expect(gearSelection(excluded)).toMatchObject({ brands: ['Sony'], models: ['Canon R5'] });
  });

  it('returns to all gear only after the last brand and model are removed', () => {
    let val = createDefaultDropdownValue(GEAR_SECTIONS);
    expect(gearSelection(val)).toEqual({ brands: [], models: [], excluded: [], matchNone: false });
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Sony');
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'models', 'Canon R5');
    expect(gearSelection(val)).toEqual({
      brands: ['Sony'], models: ['Canon R5'], excluded: [], matchNone: false,
    });
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Sony');
    expect(gearSelection(val)).toMatchObject({ brands: [], models: ['Canon R5'], matchNone: false });
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'models', 'Canon R5');
    expect(isDropdownValueActive(GEAR_SECTIONS, val)).toBe(false);
    val = bulkUpdateShown(GEAR_SECTIONS, val, 'models', ['Sony A7 IV', 'Sony A7R V'], 'select');
    expect(gearSelection(val)).toMatchObject({
      brands: [], models: ['Sony A7 IV', 'Sony A7R V'], matchNone: false,
    });
  });

  it('absorbs covered models in both selection orders and keeps exclusions', () => {
    let val = createDefaultDropdownValue(GEAR_SECTIONS);
    val = bulkUpdateShown(GEAR_SECTIONS, val, 'models', ['Sony A7 IV', 'Canon R5'], 'select');
    val = toggleModelExclusion(val, 'Sony A7R V');
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Sony');
    expect(gearSelection(val)).toEqual({
      brands: ['Sony'], models: ['Canon R5'], excluded: ['Sony A7R V'], matchNone: false,
    });
    val = bulkUpdateShown(GEAR_SECTIONS, val, 'models', ['Sony A7 IV', 'Sony A7R V'], 'select');
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Sony');
    expect(gearSelection(val)).toEqual({
      brands: [], models: ['Canon R5'], excluded: ['Sony A7R V'], matchNone: false,
    });
    val = bulkUpdateShown(GEAR_SECTIONS, val, 'brands', ['Canon'], 'select');
    expect(gearSelection(val).models).toEqual([]);
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Canon');
    expect(gearSelection(val)).toEqual({
      brands: [], models: [], matchNone: false, excluded: ['Sony A7R V'],
    });
  });

  it('clears an empty selection from a link when the last brand is unticked', () => {
    const none = { ...createDefaultDropdownValue(GEAR_SECTIONS), models: checkboxValue([], true) };
    expect(gearSelection(none).matchNone).toBe(true);
    const sony = toggleCheckboxOption(GEAR_SECTIONS, none, 'brands', 'Sony');
    const all = toggleCheckboxOption(GEAR_SECTIONS, sony, 'brands', 'Sony');
    expect(isDropdownValueActive(GEAR_SECTIONS, all)).toBe(false);
  });

  it('keeps stale and shared names until all their brands are covered', () => {
    let val = createDefaultDropdownValue(GEAR_SECTIONS);
    val = bulkUpdateShown(GEAR_SECTIONS, val, 'models', ['Shared', 'Canon renamed'], 'select');
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Canon');
    expect(gearSelection(val).models).toEqual(['Shared', 'Canon renamed']);
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Sony');
    expect(gearSelection(val).models).toEqual(['Canon renamed']);
  });

  it('subtracts from all or a brand and clears both sections on only', () => {
    let val = createDefaultDropdownValue(GEAR_SECTIONS);
    val = toggleModelExclusion(val, 'Sony A7 IV');
    expect(isDropdownValueActive(GEAR_SECTIONS, val)).toBe(true);
    expect(gearSelection(val)).toMatchObject({ matchNone: false, excluded: ['Sony A7 IV'] });
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Sony');
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'models', 'Canon R5');
    expect(gearSelection(val)).toEqual({
      brands: ['Sony'], models: ['Canon R5'], excluded: ['Sony A7 IV'], matchNone: false,
    });
    expect(gearSelection(toggleModelExclusion(val, 'Sony A7 IV')).excluded).toEqual([]);
    expect(gearSelection(selectOnlyOption(GEAR_SECTIONS, val, 'brands', 'Canon'))).toEqual({
      brands: ['Canon'], models: [], excluded: [], matchNone: false,
    });
    expect(gearSelection(selectOnlyOption(GEAR_SECTIONS, val, 'models', 'Sony A7 IV'))).toEqual({
      brands: [], models: ['Sony A7 IV'], excluded: [], matchNone: false,
    });
  });

  it('retains missing or renamed selections and exclusions once each for removal', () => {
    const sections = withMissingSelections(GEAR_SECTIONS, {
      brands: { kind: 'checkbox', mode: 'custom', selected: ['Sony', 'Lost'] },
      models: { kind: 'checkbox', mode: 'custom', selected: ['Old'], excluded: ['Old', 'Gone'] },
    });
    expect(sections[0]).toMatchObject({ options: expect.arrayContaining([
      expect.objectContaining({ value: 'Lost', count: 0 }),
      expect.objectContaining({ value: 'Sony', count: 200 }),
    ]) });
    const models = sections[1];
    expect(models.kind === 'checkbox' && models.options.map(o => o.value)).toEqual(
      ['Old', 'Gone', 'Sony A7 IV', 'Sony A7R V', 'Canon R5']
    );
  });

  it('switches modes between alternative radio and checkbox sections', () => {
    let val = createDefaultDropdownValue(ALTERNATIVE_SECTIONS);

    // Choose Edited radio
    val = selectRadioOption(ALTERNATIVE_SECTIONS, val, 'status', 'edited');
    expect(val.status).toEqual({ kind: 'radio', value: 'edited' });
    expect(isDropdownValueActive(ALTERNATIVE_SECTIONS, val)).toBe(true);

    // Checking a rule clears the radio back to default 'all'
    val = toggleCheckboxOption(ALTERNATIVE_SECTIONS, val, 'features', 'ai_masks');
    expect(val.status).toEqual({ kind: 'radio', value: 'all' });
    expect(val.features).toEqual({ kind: 'checkbox', mode: 'custom', selected: ['ai_masks'] });

    // Choosing a radio result clears selected rules
    val = selectRadioOption(ALTERNATIVE_SECTIONS, val, 'status', 'unedited');
    expect(val.status).toEqual({ kind: 'radio', value: 'unedited' });
    expect(val.features).toEqual({ kind: 'checkbox', mode: 'all', selected: [] });
  });

  it('keeps a brand search narrow when a model belongs to two brands', () => {
    const sections = structuredClone(GEAR_SECTIONS);
    const models = sections[1];
    if (models.kind !== 'checkbox') throw new Error('Expected models');
    models.options.push({ value: 'Shared', label: 'Shared', brands: ['Canon', 'Sony'] });
    const value = createDefaultDropdownValue(sections);
    expect(gearSelection(resolveSearchEnter(sections, value, 'Sony').nextValue)).toMatchObject({
      brands: ['Sony'], models: [],
    });
    expect(gearSelection(resolveSearchEnter(sections, value, 'Shared').nextValue)).toMatchObject({
      brands: [], models: ['Shared'],
    });
  });

  it('restores all countries without changing GPS and preserves an empty link on a no-op', () => {
    const all = selectRadioOption(INDEPENDENT_SECTIONS,
      createDefaultDropdownValue(INDEPENDENT_SECTIONS), 'gps', 'with_gps');
    const japan = toggleCheckboxOption(INDEPENDENT_SECTIONS, all, 'countries', 'Japan');
    expect(toggleCheckboxOption(INDEPENDENT_SECTIONS, japan, 'countries', 'Japan')).toEqual(all);
    const clearJapan = (draft: typeof all) =>
      bulkUpdateShown(INDEPENDENT_SECTIONS, draft, 'countries', ['Japan'], 'deselect');
    expect(clearJapan(japan)).toEqual(all);
    expect(clearJapan(all)).toEqual(all);
    const none = { ...all, countries: checkboxValue([], true) };
    expect(clearJapan(none)).toEqual(none);
  });

  it('preserves hidden selections during bulk select/deselect shown and narrows on (only)', () => {
    let val = createDefaultDropdownValue(INDEPENDENT_SECTIONS);
    // Select Italy first
    val = toggleCheckboxOption(INDEPENDENT_SECTIONS, val, 'countries', 'Italy');
    // Search "J" -> only Japan is shown; Select all shown adds Japan while keeping Italy
    val = bulkUpdateShown(INDEPENDENT_SECTIONS, val, 'countries', ['Japan'], 'select');
    expect((val.countries as CheckboxSectionValue).selected).toEqual(['Japan', 'Italy']);

    // Deselect all shown for ['Japan'] removes Japan and keeps Italy
    val = bulkUpdateShown(INDEPENDENT_SECTIONS, val, 'countries', ['Japan'], 'deselect');
    expect((val.countries as CheckboxSectionValue).selected).toEqual(['Italy']);

    // (only) always records the selected brand, even a single-model brand.
    const onlySony = selectOnlyOption(
      GEAR_SECTIONS,
      createDefaultDropdownValue(GEAR_SECTIONS),
      'brands',
      'Sony'
    );
    expect(gearSelection(onlySony)).toMatchObject({ brands: ['Sony'], models: [] });
  });

  it('applies Enter-in-search rules for checkboxes vs single vs multiple radio matches', () => {
    // A brand match includes that brand without enumerating its models.
    const sonyEnter = resolveSearchEnter(
      GEAR_SECTIONS,
      createDefaultDropdownValue(GEAR_SECTIONS),
      'Sony'
    );
    expect(sonyEnter.applied).toBe(true);
    expect(gearSelection(sonyEnter.nextValue)).toMatchObject({ brands: ['Sony'], models: [] });
    const modelEnter = resolveSearchEnter(GEAR_SECTIONS, sonyEnter.nextValue, 'A7');
    expect(gearSelection(modelEnter.nextValue)).toMatchObject({
      brands: [], models: ['Sony A7 IV', 'Sony A7R V'],
    });

    // Zero checkbox matches + single radio match applies that radio
    const noGpsEnter = resolveSearchEnter(
      INDEPENDENT_SECTIONS,
      createDefaultDropdownValue(INDEPENDENT_SECTIONS),
      'No GPS'
    );
    expect(noGpsEnter.applied).toBe(true);
    expect(noGpsEnter.nextValue.gps).toEqual({ kind: 'radio', value: 'without_gps' });

    // Zero checkbox matches + multiple radio matches stays open
    const multiRadioEnter = resolveSearchEnter(
      INDEPENDENT_SECTIONS,
      createDefaultDropdownValue(INDEPENDENT_SECTIONS),
      'GPS'
    );
    expect(multiRadioEnter.applied).toBe(false);

    // Zero matches stays open
    const zeroEnter = resolveSearchEnter(
      INDEPENDENT_SECTIONS,
      createDefaultDropdownValue(INDEPENDENT_SECTIONS),
      'zzzz'
    );
    expect(zeroEnter.applied).toBe(false);
  });

  it('tracks optional inclusive date-range bounds as active', () => {
    const sections: FilterSectionConfig[] = [
      {
        id: 'dates',
        kind: 'date-range',
        label: 'Capture Dates',
        minDate: '2020-01-01',
        maxDate: '2024-12-31',
        availableYears: [2020, 2021, 2022, 2023, 2024],
      },
    ];
    let val = createDefaultDropdownValue(sections);
    expect(val.dates).toEqual({ kind: 'date-range', from: null, to: null });
    expect(isDropdownValueActive(sections, val)).toBe(false);
    val = { dates: parseDateEntry('2023-03-01..') };
    expect(isDropdownValueActive(sections, val)).toBe(true);
    expect(val.dates).toEqual({ kind: 'date-range', from: '2023-03-01', to: null });
    val = { dates: parseDateEntry('2023-03-01..2023-06-30') };
    expect(val.dates).toEqual({ kind: 'date-range', from: '2023-03-01', to: '2023-06-30' });
    val = { dates: parseDateEntry('') };
    expect(isDropdownValueActive(sections, val)).toBe(false);
  });

  it.each([
    ['2024-02-29', '2024-02-29', '2024-02-29'],
    [' 20240229 ', '2024-02-29', '2024-02-29'],
    ['00010101..9999-12-31', '0001-01-01', '9999-12-31'],
    ['2024-01-31 → 20240229', '2024-01-31', '2024-02-29'],
    ['20240131->20240229', '2024-01-31', '2024-02-29'],
    ['..2024-01-31', null, '2024-01-31'],
    ['2024-01-31..', '2024-01-31', null],
    [' ', null, null],
  ])('parses date entry %j', (text, from, to) => {
    const range = parseDateEntry(text);
    expect(range).toEqual({ kind: 'date-range', from, to });
    expect(getDateDraftError(range)).toBeNull();
  });

  it.each([
    ['2024-01', 'Complete or clear the date'],
    ['2024-01-31..202402', 'Complete or clear the date'],
    ['2023-02-29', 'Enter a valid date (year 1–9999)'],
    ['0000-01-01', 'Enter a valid date (year 1–9999)'],
    ['10000-01-01', 'Enter a valid date (year 1–9999)'],
    [' .. ', 'Enter a valid date (year 1–9999)'],
    ['2024-01-31..2024-02-01..', 'Enter a valid date (year 1–9999)'],
    ['2024-01-31..2024-01-01', 'Start must come first'],
  ])('validates date entry %j', (text, error) => {
    expect(getDateDraftError(parseDateEntry(text))).toBe(error);
  });

  it('starts a calendar range and completes it in either direction or on the same day', () => {
    const first = pickCalendarDay({ kind: 'date-range', from: null, to: null, years: [2020, 2024] }, '2024-01-02');
    expect(first).toEqual({ kind: 'date-range', from: '2024-01-02', to: null, pending: true });
    expect(getDateDraftError(first)).toBe('Pick end date');
    expect(pickCalendarDay(first, '2024-01-01')).toEqual(parseDateEntry('2024-01-01..2024-01-02'));
    expect(pickCalendarDay(first, '2024-01-03')).toEqual(parseDateEntry('2024-01-02..2024-01-03'));
    const same = pickCalendarDay(first, '2024-01-02');
    expect(same).toEqual(parseDateEntry('2024-01-02'));
    expect(getDateDraftError(same)).toBeNull();
    expect(pickCalendarDay(same, '2024-01-02')).toEqual(first);
    expect(pickCalendarDay(parseDateEntry('2024-01'), '2024-01-02')).toEqual(first);
  });

  it('filters decade and year chips and resolves Enter strictly by trailing s or prefix', () => {
    const years = [1998, 2000, 2001, 2004, 2009, 2015, 2022, 2023, 2024];
    const sections: FilterSectionConfig[] = [
      { id: 'dates', kind: 'date-range', label: 'Capture Dates', availableYears: years },
    ];
    const draft = createDefaultDropdownValue(sections);

    expect(computeDateDecades(years)).toEqual([2020, 2010, 2000, 1990]);
    expect(filterDatePresets(years, '')).toEqual({
      decades: [2020, 2010, 2000, 1990],
      years: [2024, 2023, 2022, 2015, 2009, 2004, 2001, 2000, 1998],
    });

    // '2004' shows only the matching year chip and selects 2004 on Enter.
    expect(filterDatePresets(years, '2004')).toEqual({ decades: [], years: [2004] });
    expect(resolveSearchEnter(sections, draft, '2004')).toEqual({
      applied: true,
      nextValue: { dates: { kind: 'date-range', from: '2004-01-01', to: '2004-12-31' } },
    });

    // '2000' surfaces both 2000s and 2000, but Enter picks ONLY 2000 without 's'.
    expect(filterDatePresets(years, '2000')).toEqual({ decades: [2000], years: [2000] });
    expect(resolveSearchEnter(sections, draft, '2000')).toEqual({
      applied: true,
      nextValue: { dates: { kind: 'date-range', from: '2000-01-01', to: '2000-12-31' } },
    });

    // '2000s' surfaces and selects the decade.
    expect(filterDatePresets(years, '2000s')).toEqual({ decades: [2000], years: [] });
    expect(resolveSearchEnter(sections, draft, '2000s')).toEqual({
      applied: true,
      nextValue: { dates: { kind: 'date-range', from: '2000-01-01', to: '2009-12-31' } },
    });
    expect(resolveSearchEnter(sections, draft, '2020S')).toEqual({
      applied: true,
      nextValue: { dates: { kind: 'date-range', from: '2020-01-01', to: '2029-12-31' } },
    });

    // '200' / '200*' selects all matching 200* years.
    expect(filterDatePresets(years, '200')).toEqual({
      decades: [2000],
      years: [2009, 2004, 2001, 2000],
    });
    expect(resolveSearchEnter(sections, draft, '200')).toEqual({
      applied: true,
      nextValue: { dates: { kind: 'date-range', from: '2000-01-01', to: '2009-12-31' } },
    });
    expect(resolveSearchEnter(sections, draft, '202*')).toEqual({
      applied: true,
      nextValue: { dates: { kind: 'date-range', from: '2022-01-01', to: '2024-12-31' } },
    });

    // Missing year '2000' without 's' must never fall back to the 2000s decade.
    const no2000: FilterSectionConfig[] = [
      { id: 'dates', kind: 'date-range', label: 'Capture Dates', availableYears: [2001, 2004] },
    ];
    expect(resolveSearchEnter(no2000, draft, '2000').applied).toBe(false);
    expect(resolveSearchEnter(sections, draft, '198').applied).toBe(false);
    expect(resolveSearchEnter(sections, draft, '2004s').applied).toBe(false);
  });

  it('highlights only complete years, including early dates, and clears presets for partial drafts', () => {
    expect(selectedPresetYears(parseDateEntry('0099-01-01..0100-12-31'))).toEqual(new Set([99, 100]));
    for (const entry of ['2024-01-02..2025-12-31', '..2024-12-31', '2024-01-01..', '2024-01..2024-12-31']) {
      expect(selectedPresetYears(parseDateEntry(entry)).size).toBe(0);
    }
  });

  it('selects inclusive year and decade ranges and can add them without toggling', () => {
    const anchor = Array.from({ length: 10 }, (_, i) => 2020 + i);
    const draft = { dates: parseDateEntry('2020-01-01..2029-12-31') };
    const backwards = toggleDatePreset(draft, 'dates', [2017], false, anchor);
    expect(backwards.dates).toEqual(parseDateEntry('2017-01-01..2029-12-31'));
    expect(toggleDatePreset(backwards, 'dates', [2017], false, anchor)).toEqual(backwards);
    const sparse = toggleDatePreset(draft, 'dates', [2010], true);
    const extended = toggleDatePreset(sparse, 'dates', [2032], true, anchor);
    expect(extended.dates).toMatchObject({ years: [2010, ...anchor, 2030, 2031, 2032] });
    expect(toggleDatePreset(extended, 'dates', [2032], true, anchor)).toEqual(extended);
    expect(sparse.dates).toMatchObject({ years: [2010, ...anchor] });
  });

  it('supports Cmd/Ctrl multi-select of disjoint years and decades', () => {
    const years = [1998, 2000, 2001, 2004, 2009, 2015, 2022, 2023, 2024];
    const sections: FilterSectionConfig[] = [
      { id: 'dates', kind: 'date-range', label: 'Date Range', availableYears: years },
    ];
    let val = createDefaultDropdownValue(sections);

    // Select 2020, then Cmd/Ctrl+click 2024 -> disjoint [2020, 2024].
    val = toggleDatePreset(val, 'dates', [2020], false);
    expect(selectedPresetYears(val.dates)).toEqual(new Set([2020]));
    val = toggleDatePreset(val, 'dates', [2024], true);
    expect(val.dates).toEqual({ kind: 'date-range', from: null, to: null, years: [2020, 2024] });
    expect(selectedPresetYears(val.dates)).toEqual(new Set([2020, 2024]));
    expect(isDropdownValueActive(sections, val)).toBe(true);

    // Cmd/Ctrl+click 2020 again -> collapses back to single year 2024.
    val = toggleDatePreset(val, 'dates', [2020], true);
    expect(val.dates).toEqual({ kind: 'date-range', from: '2024-01-01', to: '2024-12-31' });

    // Multi-select two disjoint decades -> 2000s and 2020s both active.
    const d2000 = Array.from({ length: 10 }, (_, i) => 2000 + i);
    const d2020 = Array.from({ length: 10 }, (_, i) => 2020 + i);
    val = toggleDatePreset(createDefaultDropdownValue(sections), 'dates', d2020, false);
    val = toggleDatePreset(val, 'dates', d2000, true);
    expect(val.dates).toEqual({
      kind: 'date-range',
      from: null,
      to: null,
      years: [...d2000, ...d2020],
    });
    expect(selectedPresetYears(val.dates)).toEqual(new Set([...d2000, ...d2020]));

    // Adjacent multi-select normalizes back to a contiguous full-year span.
    val = toggleDatePreset(createDefaultDropdownValue(sections), 'dates', [2022], false);
    val = toggleDatePreset(val, 'dates', [2023], true);
    expect(val.dates).toEqual({ kind: 'date-range', from: '2022-01-01', to: '2023-12-31' });

    // Compressing sorted unique year runs.
    expect(compressYearRuns([2024, 2020, 2022, 2021, 2020, 2025])).toEqual([
      [2020, 2022],
      [2024, 2025],
    ]);

    // Single decade highlights both the decade and year chips beneath it.
    const d2010 = Array.from({ length: 10 }, (_, i) => 2010 + i);
    val = toggleDatePreset(createDefaultDropdownValue(sections), 'dates', d2000, false);
    expect(selectedPresetYears(val.dates)).toEqual(new Set(d2000));

    // Consecutive decades keep both decade chips and their years highlighted.
    val = toggleDatePreset(val, 'dates', d2010, true);
    expect(val.dates).toEqual({ kind: 'date-range', from: '2000-01-01', to: '2019-12-31' });
    expect(selectedPresetYears(val.dates)).toEqual(new Set([...d2000, ...d2010]));

    // Plain-clicking a subset narrows to it instead of clearing.
    const narrowed = toggleDatePreset(val, 'dates', d2000, false);
    expect(narrowed.dates).toEqual({ kind: 'date-range', from: '2000-01-01', to: '2009-12-31' });
    const narrowedYear = toggleDatePreset(narrowed, 'dates', [2004], false);
    expect(narrowedYear.dates).toEqual({ kind: 'date-range', from: '2004-01-01', to: '2004-12-31' });

    // Cmd/Ctrl-clicking a subset removes just that subset.
    const without2010s = toggleDatePreset(val, 'dates', d2010, true);
    expect(without2010s.dates).toEqual({ kind: 'date-range', from: '2000-01-01', to: '2009-12-31' });
    const without2004 = toggleDatePreset(narrowed, 'dates', [2004], true);
    expect(selectedPresetYears(without2004.dates)).toEqual(new Set(d2000.filter(year => year !== 2004)));
  });
});
