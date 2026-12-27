import { expect, it } from 'vitest';
import { createDateFilters, formatDateFilter, formatDateRange, resolveDatePreset } from '../dateFilters';

it.each([
  ['2026-12-01', '2026-12-04', '1-4 Dec 2026'],
  ['2024-02-29', '2024-02-29', '29 Feb 2024'],
  ['2024-01-01', '2024-01-01', '1 Jan 2024'],
  ['2024-02-15', '2024-03-03', '15 Feb → 3 Mar 2024'],
  ['2023-12-31', '2024-01-01', '31 Dec 2023 → 1 Jan 2024'],
  ['2024-02-01', '2024-02-29', 'Feb 2024'],
  ['2023-02-01', '2023-02-28', 'Feb 2023'],
  ['0099-12-01', '0099-12-31', 'Dec 99'],
  ['9999-12-01', '9999-12-31', 'Dec 9999'],
  ['2024-02-01', '2024-02-28', '1-28 Feb 2024'],
  ['2024-01-01', '2024-02-29', 'Jan → Feb 2024'],
  ['2024-01-01', '2026-08-31', 'Jan 2024 → Aug 2026'],
  ['2024-01-01', '2024-02-28', '1 Jan → 28 Feb 2024'],
  ['2024-01-02', '2026-08-31', '2 Jan 2024 → 31 Aug 2026'],
  ['2024-01-01', '2024-12-31', '2024'],
  ['2024-01-01', '2026-12-31', '2024–2026'],
  ['2020-01-01', '2029-12-31', '2020s'],
  ['2024-01-01', null, 'From 1 Jan 2024'],
  [null, '2024-01-31', 'Up to 31 Jan 2024'],
  [null, null, 'All dates'],
])('shows the same compact range in the picker and filter summary for %s to %s', (dateFrom, dateTo, expected) => {
  expect(formatDateRange(dateFrom, dateTo)).toBe(expected);
  expect(formatDateFilter(createDateFilters({ dateFrom, dateTo }))).toBe(expected);
});

it.each([
  ['2026-08-04', '2026-10-24', '4 Aug – 24 Oct 2026'],
  ['2026-08-01', '2026-08-31', '1–31 Aug 2026'],
  ['2025-01-01', '2026-12-31', '1 Jan 2025 – 31 Dec 2026'],
  ['2026-08-04', '2026-08-04', '4 Aug 2026'],
])('keeps observed date bounds from %s to %s exact', (dateFrom, dateTo, expected) => {
  expect(formatDateRange(dateFrom, dateTo, 'bounds')).toBe(expected);
});

it('shows month and year bounds for narrow summaries', () => {
  expect(formatDateRange('2025-01-04', '2026-12-24', 'months')).toBe('Jan 2025 – Dec 2026');
});

it('resolves calendar years and a trailing inclusive window using local dates', () => {
  const now = new Date(2026, 11, 25, 23, 45);
  expect(resolveDatePreset('this_year', now)).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-12-31' });
  expect(resolveDatePreset('last_year', now)).toEqual({ dateFrom: '2025-01-01', dateTo: '2025-12-31' });
  expect(resolveDatePreset('last_12_months', now)).toEqual({ dateFrom: '2025-12-26', dateTo: '2026-12-25' });
  expect(resolveDatePreset('last_12_months', new Date(2024, 1, 29)))
    .toEqual({ dateFrom: '2023-03-01', dateTo: '2024-02-29' });
  expect(resolveDatePreset('last_12_months', new Date(2025, 1, 28)))
    .toEqual({ dateFrom: '2024-02-29', dateTo: '2025-02-28' });
});
