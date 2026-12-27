import type { ActivityDateRange, DatePreset, GlobalFilters } from '../types/photo';

type DateFilters = Pick<GlobalFilters, 'datePreset' | 'yearFrom' | 'yearTo' | 'dateFrom' | 'dateTo' | 'years'>;

export const DATE_PRESET_LABELS = {
  this_year: 'This year',
  last_year: 'Last year',
  last_12_months: 'Last 12 months',
} satisfies Record<DatePreset, string>;

export const DATE_PRESETS = Object.keys(DATE_PRESET_LABELS) as DatePreset[];

export function createDateFilters(overrides: Partial<DateFilters> = {}): DateFilters {
  return { datePreset: null, yearFrom: null, yearTo: null, dateFrom: null, dateTo: null, years: [], ...overrides };
}

export function hasDateFilter(filters: DateFilters): boolean {
  return !!filters.datePreset || filters.years.length > 0 || filters.dateFrom !== null || filters.dateTo !== null
    || filters.yearFrom !== null || filters.yearTo !== null;
}

export function toggleYearFilter(filters: DateFilters, year: number): DateFilters {
  const sameYear = !filters.datePreset && filters.yearFrom === year && filters.yearTo === year
    && filters.dateFrom === null && filters.dateTo === null && filters.years.length === 0;
  return createDateFilters(sameYear ? {} : { yearFrom: year, yearTo: year });
}

export function formatIsoYear(year: number): string {
  return String(year).padStart(4, '0');
}

function formatIsoDay(year: number, month: number, day: number): string {
  return `${formatIsoYear(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatLocalDay(now: Date): string {
  return formatIsoDay(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function resolveDatePreset(preset: DatePreset, now = new Date()): { dateFrom: string; dateTo: string } {
  const year = now.getFullYear();
  const previous = formatIsoYear(year - 1);
  if (preset === 'last_year') return { dateFrom: `${previous}-01-01`, dateTo: `${previous}-12-31` };
  if (preset === 'this_year') {
    const current = formatIsoYear(year);
    return { dateFrom: `${current}-01-01`, dateTo: `${current}-12-31` };
  }

  const month = now.getMonth() + 1;
  // Clamp the anniversary to the last day of the month on a leap-day rollover.
  const end = new Date(0);
  end.setUTCFullYear(year - 1, month, 0);
  const start = new Date(end);
  start.setUTCDate(Math.min(now.getDate(), end.getUTCDate()) + 1);
  return { dateFrom: start.toISOString().slice(0, 10), dateTo: formatLocalDay(now) };
}

/** Activity medians retain fractions of a UTC day from recorded event hours. */
export function formatActivityMedianDate(epochDays: number | null | undefined): string {
  if (epochDays == null || !Number.isFinite(epochDays)) return '';
  const day = new Date(Math.floor(epochDays) * 86_400_000);
  return isDateFilterYear(day.getUTCFullYear()) ? day.toISOString().slice(0, 10) : '';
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

export function validActivityRange(value: unknown): value is ActivityDateRange {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { from, to } = value as ActivityDateRange;
  return (from === null || typeof from === 'string') && (to === null || typeof to === 'string')
    && (from !== null || to !== null) && !dateBoundsError(from, to);
}

export function activityDateSummary(axis: string, range: ActivityDateRange, filters: DateFilters): string {
  const dates = `${axis} dates: ${formatDateRange(range.from, range.to)}`;
  return hasDateFilter(filters) ? `${dates} · Capture dates: ${formatDateFilter(filters)}` : dates;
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
export const CAPTURE_MONTH_FORMAT = new Intl.DateTimeFormat('en-GB', {
  month: 'short', year: 'numeric', timeZone: 'UTC',
});
export const CAPTURE_DAY_MONTH_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
});
const MONTH_NAME = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });

export function endOfUtcMonth(day: Date): Date {
  const end = new Date(day);
  end.setUTCMonth(day.getUTCMonth() + 1, 0);
  return end;
}

function isDecade(start: number, end: number): boolean {
  return start % 10 === 0 && end === start + 9;
}

function formatYearRun(start: number, end: number): string {
  if (start === end) return String(start);
  return isDecade(start, end) ? `${start}s` : `${start}–${end}`;
}

export function formatDateRange(dateFrom: string | null, dateTo: string | null, style: 'filter' | 'bounds' | 'months' = 'filter'): string {
  const from = parseIsoDate(dateFrom);
  const to = parseIsoDate(dateTo);
  const first = from ? CAPTURE_DAY_FORMAT.format(from) : dateFrom;
  const last = to ? CAPTURE_DAY_FORMAT.format(to) : dateTo;
  if (first === null) return last === null ? 'All dates' : `Up to ${last}`;
  if (last === null) return `From ${first}`;
  if (dateFrom === dateTo) return first;
  if (!from || !to || from > to) return `${first} → ${last}`;

  const sameYear = from.getUTCFullYear() === to.getUTCFullYear();
  const sameMonth = sameYear && from.getUTCMonth() === to.getUTCMonth();
  if (style === 'months') {
    const endMonth = CAPTURE_MONTH_FORMAT.format(to);
    if (sameMonth) return endMonth;
    const startMonth = sameYear ? MONTH_NAME.format(from) : CAPTURE_MONTH_FORMAT.format(from);
    return `${startMonth} – ${endMonth}`;
  }
  // Both boundaries must align before dropping the day numbers.
  if (style === 'filter' && from.getUTCDate() === 1 && to.getUTCDate() === endOfUtcMonth(to).getUTCDate()) {
    if (from.getUTCMonth() === 0 && to.getUTCMonth() === 11) {
      return formatYearRun(from.getUTCFullYear(), to.getUTCFullYear());
    }
    const endMonth = CAPTURE_MONTH_FORMAT.format(to);
    if (sameMonth) return endMonth;
    const startMonth = sameYear ? MONTH_NAME.format(from) : CAPTURE_MONTH_FORMAT.format(from);
    return `${startMonth} → ${endMonth}`;
  }
  if (sameMonth) return `${from.getUTCDate()}${style === 'bounds' ? '–' : '-'}${last}`;
  return `${sameYear ? CAPTURE_DAY_MONTH_FORMAT.format(from) : first}${style === 'bounds' ? ' – ' : ' → '}${last}`;
}

export function formatDateFilter(filters: DateFilters): string {
  if (filters.datePreset) return DATE_PRESET_LABELS[filters.datePreset];
  const { dateFrom, dateTo, yearFrom, yearTo, years } = filters;
  if (years.length > 0) {
    const runs = compressYearRuns(years);
    if (runs.length <= 2) return runs.map(([start, end]) => formatYearRun(start, end)).join(', ');
    if (runs.every(([start, end]) => isDecade(start, end))) return `${runs.length} decades`;
    if (runs.every(([start, end]) => start === end)) return `${runs.length} years`;
    return `${runs.length} date ranges`;
  }
  if (dateFrom !== null || dateTo !== null) return formatDateRange(dateFrom, dateTo);
  if (yearFrom !== null && yearTo !== null) return formatYearRun(yearFrom, yearTo);
  if (yearFrom !== null) return `From ${yearFrom}`;
  if (yearTo !== null) return `Up to ${yearTo}`;
  return 'All dates';
}
