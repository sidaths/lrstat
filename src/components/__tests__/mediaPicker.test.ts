import { expect, it } from 'vitest';
import { createEmptyFilterOptions } from '../../lib/duckdbEngine';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import { checkboxValue, createDefaultDropdownValue, resolveSearchEnter } from '../../lib/filterDropdownState';
import { mediaPicker } from '../mediaPicker';

it('clears only the irrelevant clock choice on applying Photos only and resets both on Clear', () => {
  const filters = { ...createDefaultFilters(), media: 'all' as const, excludeVirtualCopies: false,
    includeSuspectedClockResets: true, fileFormats: ['RAW'], ratings: [5] };
  const picker = mediaPicker(filters, createEmptyFilterOptions(), true);
  expect(picker.sections).toContainEqual(expect.objectContaining({
    optionLabel: 'Include videos with possible clock resets (1 Jan 1904 or 1970, 00:00:00)', count: 0,
  }));
  const photos = { ...picker.value, media: { kind: 'radio' as const, value: 'photos' } };
  const { sections } = picker.deriveDraft(photos);
  expect(sections.map(s => s.id)).toEqual(['media', 'copies', 'invalidDates', 'formats']);
  expect(picker.apply(photos)).toEqual({ ...filters, media: 'photos', includeSuspectedClockResets: false });
  expect(picker.apply(createDefaultDropdownValue(sections))).toEqual({
    ...createDefaultFilters(), ratings: [5],
  });
});

it('keeps the clock-reset choice if the draft turns invalid dates back off', () => {
  const filters = { ...createDefaultFilters(), media: 'videos' as const, includeSuspectedClockResets: true };
  const picker = mediaPicker(filters, createEmptyFilterOptions(), true);
  const draft = { ...picker.value, invalidDates: { kind: 'toggle' as const, checked: true } };
  expect(picker.deriveDraft(draft).sections.map(s => s.id)).not.toContain('clockResets');
  expect(picker.apply(draft)).toEqual({ ...filters, excludeInvalidDates: false, includeSuspectedClockResets: false });

  const restored = { ...draft, invalidDates: picker.value.invalidDates };
  expect(picker.deriveDraft(restored).sections.map(s => s.id)).toContain('clockResets');
  expect(picker.apply(restored)).toEqual(filters);
});

it('keeps a selected format editable if its only record is a virtual copy', () => {
  const picker = mediaPicker(createDefaultFilters(), {
    ...createEmptyFilterOptions(),
    mediaFacetRows: [{
      format: 'RAW', shootName: 'Root', isVideo: false, isVirtualCopy: true, dateValid: true, clockReset: false, count: 1,
    }],
  }, true);
  const draft = {
    ...picker.value, formats: { kind: 'checkbox' as const, mode: 'custom' as const, selected: ['RAW'] },
  };
  const { matching, sections } = picker.deriveDraft(draft);
  expect(matching).toBe(0);
  expect(sections.find(s => s.id === 'formats')).toMatchObject({
    options: [{ value: 'RAW', count: 0 }],
  });
  expect(picker.deriveDraft({ ...draft, copies: { kind: 'toggle', checked: true } }).matching).toBe(1);
});

it('keeps a missing shoot editable and clears a shoot independently of formats', () => {
  const filters = { ...createDefaultFilters(), shootNames: ['Missing', 'Another Missing'], fileFormats: ['RAW'] };
  const picker = mediaPicker(filters, {
    ...createEmptyFilterOptions(),
    mediaFacetRows: [{
      format: 'RAW', shootName: 'all', isVideo: false, isVirtualCopy: false, dateValid: true, clockReset: false, count: 1,
    }],
  }, true);
  const { sections, matching } = picker.deriveDraft(picker.value);
  expect(sections.at(-1)).toMatchObject({
    id: 'shoots',
    unrestricted: { label: 'All shoots / folders' },
    options: expect.arrayContaining([
      { value: 'all', label: 'all', count: 1 },
      { value: 'Missing', label: 'Missing (unavailable)', count: 0 },
      { value: 'Another Missing', label: 'Another Missing (unavailable)', count: 0 },
    ]),
  });
  expect(matching).toBe(0);
  const shoots = createDefaultDropdownValue(sections).shoots;
  expect(picker.apply({ ...picker.value, shoots })).toEqual({ ...filters, shootNames: [] });
  const draft = { ...picker.value, shoots: checkboxValue(['Missing', 'all'], false) };
  expect(picker.apply(draft)).toEqual({ ...filters, shootNames: ['Missing', 'all'] });
  expect(picker.deriveDraft(draft).matching).toBe(1);
});

it('keeps ambiguous format and folder search results open for an explicit choice', () => {
  const picker = mediaPicker(createDefaultFilters(), {
    ...createEmptyFilterOptions(),
    mediaFacetRows: [{
      format: 'RAW', shootName: 'RAW', isVideo: false, isVirtualCopy: false, dateValid: true, clockReset: false, count: 1,
    }],
  }, true);
  const { sections } = picker.deriveDraft(picker.value);
  expect(resolveSearchEnter(sections, picker.value, 'RAW')).toEqual({
    applied: false, nextValue: picker.value,
  });
});

it('explains video exclusions without counting a virtual copy twice', () => {
  const row = { format: 'MP4', shootName: 'Root', isVideo: true, isVirtualCopy: false };
  const picker = mediaPicker({ ...createDefaultFilters(), media: 'videos' }, {
    ...createEmptyFilterOptions(),
    mediaFacetRows: [
      { ...row, dateValid: true, clockReset: false, count: 8 },
      { ...row, dateValid: true, clockReset: true, count: 3 },
      { ...row, dateValid: false, clockReset: false, count: 1 },
      { ...row, dateValid: true, clockReset: true, isVirtualCopy: true, count: 1 },
      { ...row, shootName: 'Another shoot', dateValid: true, clockReset: false, isVirtualCopy: true, count: 2 },
      { ...row, format: 'MOV', dateValid: true, clockReset: false, isVirtualCopy: true, count: 3 },
    ],
  }, true);
  const inScope = { ...picker.value, formats: checkboxValue(['MP4'], false), shoots: checkboxValue(['Root'], false) };
  expect(picker.deriveDraft(inScope)).toMatchObject({
    matching: 8, warning: 'Video counts exclude 3 possible clock resets, 1 invalid date, and 1 virtual copy.',
  });
  const clocks = { ...inScope, clockResets: { kind: 'toggle' as const, checked: true } };
  expect(picker.deriveDraft(clocks)).toMatchObject({
    matching: 11, warning: 'Video counts exclude 1 invalid date and 1 virtual copy.',
  });
  expect(picker.deriveDraft({ ...inScope, copies: { kind: 'toggle', checked: true } })).toMatchObject({
    matching: 8, warning: 'Video counts exclude 4 possible clock resets and 1 invalid date.',
  });
  const invalid = { ...inScope, invalidDates: { kind: 'toggle' as const, checked: true } };
  expect(picker.deriveDraft(invalid)).toMatchObject({
    matching: 12, warning: expect.stringMatching(/^Video counts exclude 1 virtual copy\..*1904 or 1970/),
  });
});
