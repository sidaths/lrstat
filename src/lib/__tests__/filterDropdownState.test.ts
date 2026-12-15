import { describe, expect, it } from 'vitest';
import {
  bulkUpdateShown,
  createDefaultDropdownValue,
  withMissingSelections,
  gearSelection,
  toggleModelExclusion,
  isDropdownValueActive,
  resolveSearchEnter,
  selectOnlyOption,
  selectRadioOption,
  setRangeBounds,
  toggleCheckboxOption,
  type CheckboxSectionValue,
  type FilterSectionConfig,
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
    clearedValue: 'all',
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

describe('filterDropdownState', () => {
  it('keeps explicit brands distinct from all known models or an empty choice', () => {
    let val = createDefaultDropdownValue(GEAR_SECTIONS);
    expect(gearSelection(val)).toEqual({ brands: [], models: [], excluded: [], matchNone: false });
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Sony');
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'models', 'Canon R5');
    expect(gearSelection(val)).toEqual({
      brands: ['Sony'], models: ['Canon R5'], excluded: [], matchNone: false,
    });
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'brands', 'Sony');
    val = toggleCheckboxOption(GEAR_SECTIONS, val, 'models', 'Canon R5');
    expect(gearSelection(val).matchNone).toBe(true);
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
    expect(gearSelection(val).matchNone).toBe(true);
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

  it('tracks optional inclusive range bounds as active', () => {
    const sections: FilterSectionConfig[] = [
      { id: 'years', kind: 'range', label: 'Years', availableValues: [2020, 2021, 2022] },
    ];
    let val = createDefaultDropdownValue(sections);
    expect(isDropdownValueActive(sections, val)).toBe(false);
    val = setRangeBounds(val, 'years', { from: 2021 });
    expect(isDropdownValueActive(sections, val)).toBe(true);
    expect(val.years).toEqual({ kind: 'range', from: 2021, to: null });
  });
});
