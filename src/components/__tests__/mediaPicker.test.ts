import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createEmptyFilterOptions } from '../../lib/duckdbEngine';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import { createDefaultDropdownValue } from '../../lib/filterDropdownState';
import type { GlobalFilters } from '../../types/photo';
import { GlobalFilterBar } from '../GlobalFilterBar';
import { mediaPicker } from '../mediaPicker';

function render(filters: Partial<GlobalFilters>) {
  return renderToStaticMarkup(createElement(GlobalFilterBar, {
    revision: 1,
    countsStatus: 'ready',
    filters: { ...createDefaultFilters(), ...filters },
    options: createEmptyFilterOptions(),
    onChange: () => {},
    onOpenSelectionDialog: () => {},
  }));
}

it('keeps both inclusions in one Media selection without extra filter rows', () => {
  expect(render({})).toContain('No active filters');
  expect(render({ excludeVirtualCopies: false })).toContain('Media: Photos only · Virtual copies');
  const both = render({ media: 'all', excludeVirtualCopies: false, includeSuspectedClockResets: true });
  expect(both).toContain('Media: Photos + Videos · Virtual copies · Clock resets');
  expect(both).toContain('1 active filter');
  expect(both).not.toContain('filter-chips');
  expect(both).not.toContain('1 Jan 1970');
});

it('clears only the irrelevant clock choice on applying Photos only and resets both on Clear', () => {
  const filters = { ...createDefaultFilters(), media: 'all' as const, excludeVirtualCopies: false,
    includeSuspectedClockResets: true, fileFormats: ['RAW'], ratings: [5] };
  const picker = mediaPicker(filters, createEmptyFilterOptions(), true);
  expect(picker.sections).toContainEqual(expect.objectContaining({
    optionLabel: 'Include videos with possible clock resets (1 Jan 1904 or 1970, 00:00:00)', count: 0,
  }));
  const photos = { ...picker.value, media: { kind: 'radio' as const, value: 'photos' } };
  const { sections } = picker.deriveDraft(photos);
  expect(sections.map(s => s.id)).toEqual(['media', 'copies', 'formats']);
  expect(picker.apply(photos)).toEqual({ ...filters, media: 'photos', includeSuspectedClockResets: false });
  expect(picker.apply(createDefaultDropdownValue(sections))).toEqual({
    ...createDefaultFilters(), ratings: [5],
  });
});

it('keeps a selected format editable if its only record is a virtual copy', () => {
  const picker = mediaPicker(createDefaultFilters(), {
    ...createEmptyFilterOptions(),
    mediaFacetRows: [{ format: 'RAW', isVideo: false, isVirtualCopy: true, clockReset: false, count: 1 }],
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
