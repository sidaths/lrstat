import { expect, it } from 'vitest';
import { createEmptyFilterOptions } from '../../lib/duckdbEngine';
import { resolveSearchEnter, toggleCheckboxOption } from '../../lib/filterDropdownState';
import { buildWhereClause, createDefaultFilters } from '../../lib/sqlQueryBuilder';
import { filterKey, readSelectionFilters } from '../../lib/urlState';
import type { GlobalFilters } from '../../types/photo';
import { editPicker } from '../editPicker';

it.each([
  ['yes', 'edited', 'TRUE'],
  ['no', 'unedited', 'FALSE'],
])('keeps edit=%s consistent across saved filters, the picker and SQL', (code, status, edited) => {
  const key = `edit=${code}&bw=1`;
  const filters = readSelectionFilters(key)!;
  const picker = editPicker(filters, createEmptyFilterOptions().editCounts, true);
  expect(picker.value.status).toEqual({ kind: 'radio', value: status });
  const applied = picker.apply(picker.value);
  expect(filterKey(applied)).toBe(key);
  expect(buildWhereClause(applied)).toContain(`is_edited = ${edited} AND is_bw = TRUE`);
});

it('moves a single linked style into Edit style and preserves its link until the selection changes', () => {
  const filters: GlobalFilters = { ...createDefaultFilters(), editFeatures: ['bw'] };
  const picker = editPicker(filters, createEmptyFilterOptions().editCounts, true);
  expect(picker.apply(picker.value)).toEqual(filters);
  expect(picker.value.styles).toMatchObject({ selected: ['bw'] });
  expect(picker.value.features).toMatchObject({ selected: [] });

  const draft = toggleCheckboxOption(picker.sections, picker.value, 'features', 'masks');
  expect(picker.apply(draft)).toEqual({ ...filters, editFeatures: ['masks'], onlyBw: true });
});

it('preserves mixed linked edit types as alternatives and intersects them with selected styles', () => {
  const filters: GlobalFilters = {
    ...createDefaultFilters(),
    editFeatures: ['bw', 'masks'],
    onlyHdr: true,
  };
  const picker = editPicker(filters, createEmptyFilterOptions().editCounts, true);
  expect(picker.sections).toContainEqual(expect.objectContaining({ label: 'Edit Types (any match)' }));
  expect(picker.apply(picker.value)).toEqual(filters);
  expect(buildWhereClause(picker.apply(picker.value)))
    .toContain('(is_bw = TRUE OR has_masks = TRUE) AND is_hdr = TRUE');

  const draft = toggleCheckboxOption(picker.sections, picker.value, 'styles', 'bw');
  expect(buildWhereClause(picker.apply(draft)))
    .toContain('(is_bw = TRUE OR has_masks = TRUE) AND is_hdr = TRUE AND is_bw = TRUE');
});

it('keeps search open when HDR matches both Edit style and Edit Types', () => {
  for (const editFeatures of [[], ['hdr_edit', 'masks']] as const) {
    const filters: GlobalFilters = { ...createDefaultFilters(), editFeatures: [...editFeatures] };
    const picker = editPicker(filters, createEmptyFilterOptions().editCounts, true);
    expect(resolveSearchEnter(picker.sections, picker.value, 'HDR')).toEqual({
      applied: false, nextValue: picker.value,
    });
    expect(resolveSearchEnter(picker.sections, picker.value, 'B&W')).toMatchObject({
      applied: true, nextValue: { styles: { selected: ['bw'] } },
    });
  }
});

it('finds the B&W style by name and leaves overlapping mix tools for manual selection', () => {
  const picker = editPicker(createDefaultFilters(), createEmptyFilterOptions().editCounts, true);
  const styles = picker.sections.filter(section => section.id === 'styles');
  for (const search of ['Black and White', 'Black & White']) {
    expect(resolveSearchEnter(styles, picker.value, search)).toMatchObject({
      applied: true, nextValue: { styles: { selected: ['bw'] } },
    });
  }
  expect(resolveSearchEnter([...styles, {
    id: 'features', kind: 'checkbox', label: 'Edit Types',
    options: [{ value: 'global_bw_mix', label: 'Global Black & White Mix' }],
  }], picker.value, 'Black & White')).toEqual({ applied: false, nextValue: picker.value });
});
