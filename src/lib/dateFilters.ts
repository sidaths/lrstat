import type { GlobalFilters } from '../types/photo';

type DateFilters = Pick<GlobalFilters, 'yearFrom' | 'yearTo' | 'dateFrom' | 'dateTo' | 'years'>;

export function createDateFilters(overrides: Partial<DateFilters> = {}): DateFilters {
  return { yearFrom: null, yearTo: null, dateFrom: null, dateTo: null, years: [], ...overrides };
}

export function hasDateFilter(filters: DateFilters): boolean {
  return filters.years.length > 0 || filters.dateFrom !== null || filters.dateTo !== null
    || filters.yearFrom !== null || filters.yearTo !== null;
}

export function toggleYearFilter(filters: DateFilters, year: number): DateFilters {
  const sameYear = filters.yearFrom === year && filters.yearTo === year
    && filters.dateFrom === null && filters.dateTo === null && filters.years.length === 0;
  return createDateFilters(sameYear ? {} : { yearFrom: year, yearTo: year });
}

export function formatIsoYear(year: number): string {
  return String(year).padStart(4, '0');
}

export function isDateFilterYear(year: number): boolean {
  return Number.isInteger(year) && year >= 1 && year <= 9999;
}

export function parseIsoDate(value: string | null | undefined): Date | null {
  const match = value && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1) return null;
  // setUTCFullYear preserves years 1–99, which Date.UTC treats as 1901–1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day ? date : null;
}

export function dateBoundsError(from: string | null, to: string | null): 'invalid' | 'reversed' | null {
  if ((from !== null && !parseIsoDate(from)) || (to !== null && !parseIsoDate(to))) return 'invalid';
  if (from !== null && to !== null && from > to) return 'reversed';
  return null;
}

function sortedYears(years: Iterable<number>): number[] {
  return [...new Set(years)].filter(isDateFilterYear).sort((a, b) => a - b);
}

export function yearSetFilter(years: Iterable<number>): DateFilters {
  const sorted = sortedYears(years);
  if (sorted.length === 0) return createDateFilters();
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return last - first + 1 === sorted.length
    ? createDateFilters({ yearFrom: first, yearTo: last })
    : createDateFilters({ years: sorted });
}

export function compressYearRuns(years: readonly number[]): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  for (const year of sortedYears(years)) {
    const last = runs.at(-1);
    if (last && year === last[1] + 1) last[1] = year;
    else runs.push([year, year]);
  }
  return runs;
}

export const CAPTURE_DAY_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

function formatCaptureDay(value: string): string {
  const date = parseIsoDate(value);
  return date ? CAPTURE_DAY_FORMAT.format(date) : value;
}

function isDecade(start: number, end: number): boolean {
  return start % 10 === 0 && end === start + 9;
}

function formatYearRun(start: number, end: number): string {
  if (start === end) return String(start);
  return isDecade(start, end) ? `${start}s` : `${start}–${end}`;
}

export function formatDateFilter(filters: DateFilters): string {
  const { dateFrom, dateTo, yearFrom, yearTo, years } = filters;
  if (years.length > 0) {
    const runs = compressYearRuns(years);
    if (runs.length <= 2) return runs.map(([start, end]) => formatYearRun(start, end)).join(', ');
    if (runs.every(([start, end]) => isDecade(start, end))) return `${runs.length} decades`;
    if (runs.every(([start, end]) => start === end)) return `${runs.length} years`;
    return `${runs.length} date ranges`;
  }
  if (dateFrom !== null || dateTo !== null) {
    const from = dateFrom === null ? null : formatCaptureDay(dateFrom);
    const to = dateTo === null ? null : formatCaptureDay(dateTo);
    if (from === null) return `Up to ${to}`;
    if (to === null) return `From ${from}`;
    return dateFrom === dateTo ? from : `${from} – ${to}`;
  }
  if (yearFrom !== null && yearTo !== null) return formatYearRun(yearFrom, yearTo);
  if (yearFrom !== null) return `From ${yearFrom}`;
  if (yearTo !== null) return `Up to ${yearTo}`;
  return 'All dates';
}
