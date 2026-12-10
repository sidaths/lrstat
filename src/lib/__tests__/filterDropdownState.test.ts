import { describe, expect, it } from 'vitest';
import {
  bulkUpdateShown,
  createDefaultDropdownValue,
  getLinkedGroupCheckState,
  isDropdownValueActive,
  resolveSearchEnter,
  selectOnlyOption,
  selectRadioOption,
  setRangeBounds,
  toggleCheckboxOption,
  type CheckboxSectionValue,
  type FilterSectionConfig,
} from '../filterDropdownState';

const LINKED_SECTIONS: FilterSectionConfig[] = [
  {
    id: 'brands',
    kind: 'checkbox',
    label: 'Brands',
    linkedTargetSectionId: 'models',
    linkedMembersByGroup: {
      Sony: ['Sony A7 IV', 'Sony A7R V'],
      Canon: ['Canon R5'],
    },
    options: [
      { value: 'Sony', label: 'Sony', count: 200 },
      { value: 'Canon', label: 'Canon', count: 50 },
    ],
  },
  {
    id: 'models',
    kind: 'checkbox',
    label: 'Models',
    options: [
      { value: 'Sony A7 IV', label: 'Sony A7 IV', count: 120, keywords: ['Sony'] },
      { value: 'Sony A7R V', label: 'Sony A7R V', count: 80, keywords: ['Sony'] },
      { value: 'Canon R5', label: 'Canon R5', count: 50, keywords: ['Canon'] },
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
  it('handles linked parent groups with checked, unchecked, and mixed states', () => {
    let val = createDefaultDropdownValue(LINKED_SECTIONS);
    expect(isDropdownValueActive(LINKED_SECTIONS, val)).toBe(false);

    // Selecting Sony checks both Sony models
    val = toggleCheckboxOption(LINKED_SECTIONS, val, 'brands', 'Sony');
    expect(isDropdownValueActive(LINKED_SECTIONS, val)).toBe(true);
    let models = val.models as CheckboxSectionValue;
    expect(models).toEqual({ kind: 'checkbox', mode: 'custom', selected: ['Sony A7 IV', 'Sony A7R V'] });
    expect(getLinkedGroupCheckState(models, ['Sony A7 IV', 'Sony A7R V'])).toBe('checked');
    expect(getLinkedGroupCheckState(models, ['Canon R5'])).toBe('unchecked');

    // Unchecking one Sony model turns Sony into mixed
    val = toggleCheckboxOption(LINKED_SECTIONS, val, 'models', 'Sony A7R V');
    models = val.models as CheckboxSectionValue;
    expect(models.selected).toEqual(['Sony A7 IV']);
    expect(getLinkedGroupCheckState(models, ['Sony A7 IV', 'Sony A7R V'])).toBe('mixed');

    // Clicking mixed Sony checks all Sony models again
    val = toggleCheckboxOption(LINKED_SECTIONS, val, 'brands', 'Sony');
    models = val.models as CheckboxSectionValue;
    expect(models.selected).toEqual(['Sony A7 IV', 'Sony A7R V']);
    expect(getLinkedGroupCheckState(models, ['Sony A7 IV', 'Sony A7R V'])).toBe('checked');

    // Clicking checked Sony unchecks all Sony models, leaving an explicitly empty custom selection
    val = toggleCheckboxOption(LINKED_SECTIONS, val, 'brands', 'Sony');
    models = val.models as CheckboxSectionValue;
    expect(models).toEqual({ kind: 'checkbox', mode: 'custom', selected: [] });
    expect(isDropdownValueActive(LINKED_SECTIONS, val)).toBe(true);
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

    // (only) on a linked brand narrows to just that brand's models
    const onlySony = selectOnlyOption(
      LINKED_SECTIONS,
      createDefaultDropdownValue(LINKED_SECTIONS),
      'brands',
      'Sony'
    );
    expect((onlySony.models as CheckboxSectionValue).selected).toEqual(['Sony A7 IV', 'Sony A7R V']);
  });

  it('applies Enter-in-search rules for checkboxes vs single vs multiple radio matches', () => {
    // Checkbox match applies matching models (and expands brand matches)
    const sonyEnter = resolveSearchEnter(
      LINKED_SECTIONS,
      createDefaultDropdownValue(LINKED_SECTIONS),
      'Sony'
    );
    expect(sonyEnter.applied).toBe(true);
    expect((sonyEnter.nextValue.models as CheckboxSectionValue).selected).toEqual([
      'Sony A7 IV',
      'Sony A7R V',
    ]);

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
