import type { ActivityType, CalendarBreakdown, CalendarOpening } from '../types/photo';
import { formatIsoYear, parseIsoDate } from './dateFilters';

export interface CalendarRow {
  date: string | null;
  hour: number | null;
  count: number;
  catalog_count: number;
}

export interface CalendarBreakdownRow {
  cell: string;
  label: string;
  count: number;
}

export const DEFAULT_CALENDAR_BREAKDOWNS = {
  captures: 'camera',
  develop: 'develop_tool',
  exports: 'capture_year',
} as const satisfies Record<ActivityType, CalendarBreakdown>;

export function calendarBreakdownFor(
  metric: ActivityType, breakdown: CalendarBreakdown | undefined, hasDevelopTools: boolean,
): { breakdown: CalendarBreakdown; missingTools: boolean } {
  const selected = breakdown ?? DEFAULT_CALENDAR_BREAKDOWNS[metric];
  const missingTools = selected === 'develop_tool' && (metric !== 'develop' || !hasDevelopTools);
  return { breakdown: missingTools ? 'country' : selected, missingTools };
}

export function indexCalendarBreakdown(rows: readonly CalendarBreakdownRow[]) {
  const cells = new Map<string, CalendarBreakdownRow[]>();
  for (const row of rows) {
    const cell = cells.get(row.cell);
    if (cell) cell.push(row);
    else cells.set(row.cell, [row]);
  }
  return cells;
}

export function validCalendarPeriod(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value === 'all' || /^\d{3}0s$/.test(value)) return true;
  if (/^\d{4}$/.test(value)) return Boolean(parseIsoDate(value + '-01-01'));
  if (/^\d{4}-\d{2}$/.test(value)) return Boolean(parseIsoDate(value + '-01'));
  return Boolean(parseIsoDate(value));
}

export function calendarDecade(date: string) {
  return date.slice(0, 3) + '0s';
}

export function calendarPeriodPath(period: string) {
  if (period === 'all') return ['all'];
  if (period.endsWith('s')) return ['all', period];
  return ['all', calendarDecade(period), ...[4, 7, 10].filter(n => n <= period.length).map(n => period.slice(0, n))];
}

export function calendarOpeningPeriod(open: CalendarOpening | undefined, first?: string, last?: string, today?: string) {
  if (open === 'all') return 'all';
  if (open) {
    const anchor = last ?? today;
    if (!anchor) return 'all';
    if (open === 'decade') return calendarDecade(anchor);
    return anchor.slice(0, { year: 4, month: 7, day: 10 }[open]);
  }
  if (!first || !last) return 'all';
  const firstPath = calendarPeriodPath(first);
  return calendarPeriodPath(last).reverse().find(period => firstPath.includes(period)) ?? 'all';
}

const monthFormats = {
  full: new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
  short: new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' }),
  compact: new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' }),
};
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone: 'UTC' });
const weekdayDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: 'UTC' });

export function calendarPeriodLabel(period: string, format: keyof typeof monthFormats = 'full'): string {
  if (period === 'all') return 'Decades';
  if (period.length <= 5) return period;
  if (period.length === 7) return monthFormats[format].format(parseIsoDate(period + '-01')!);
  return (format === 'full' ? weekdayDate : fullDate).format(parseIsoDate(period)!);
}

export function calendarPeriodBounds(period: string): [string, string] | null {
  if (period === 'all') return null;
  if (period.endsWith('s')) {
    const start = period.slice(0, 4);
    return [start === '0000' ? '0001-01-01' : start + '-01-01', period.slice(0, 3) + '9-12-31'];
  }
  if (period.length === 4) return [period + '-01-01', period + '-12-31'];
  if (period.length === 7) {
    const last = parseIsoDate(period + '-01')!;
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    return [period + '-01', last.toISOString().slice(0, 10)];
  }
  return [period, period];
}

export function stepCalendarPeriod(period: string, step: -1 | 1): string | null {
  if (period === 'all') return null;
  if (period.length <= 5) {
    const decade = period.endsWith('s');
    const year = Number(period.slice(0, 4)) + step * (decade ? 10 : 1);
    return year < (decade ? 0 : 1) || year > 9999 ? null : formatIsoYear(year) + (decade ? 's' : '');
  }
  const month = period.length === 7;
  const date = parseIsoDate(month ? period + '-01' : period)!;
  if (month) date.setUTCMonth(date.getUTCMonth() + step);
  else date.setUTCDate(date.getUTCDate() + step);
  const next = date.toISOString().slice(0, period.length);
  return validCalendarPeriod(next) ? next : null;
}

interface CalendarTotal {
  count: number;
  catalogCount: number;
  activeDays: number;
}

export function indexCalendarDays(rows: readonly CalendarRow[]) {
  const totals = new Map<string, CalendarTotal>();
  let first: string | undefined;
  let last: string | undefined;
  let firstSelected: string | undefined;
  let latestSelected: string | undefined;
  let missing = 0;
  for (const { date, count, catalog_count } of rows) {
    if (date === null) {
      missing += count;
      continue;
    }
    if (!parseIsoDate(date)) continue;
    first ??= date;
    last = date;
    if (count > 0) {
      firstSelected ??= date;
      latestSelected = date;
    }
    for (const period of calendarPeriodPath(date)) {
      const total = totals.get(period) ?? { count: 0, catalogCount: 0, activeDays: 0 };
      total.count += count;
      total.catalogCount += catalog_count;
      if (count > 0) total.activeDays++;
      totals.set(period, total);
    }
  }
  return { totals, first, last, firstSelected, latestSelected, missing };
}

export function calendarChildren(period: string, first?: string, last?: string): string[] {
  if (period === 'all') {
    if (!first || !last) return [];
    const start = Number(calendarDecade(first).slice(0, 4));
    const end = Number(calendarDecade(last).slice(0, 4));
    return Array.from({ length: (end - start) / 10 + 1 }, (_, index) => formatIsoYear(start + index * 10) + 's');
  }
  if (period.endsWith('s')) {
    return Array.from({ length: 10 }, (_, index) => period.slice(0, 3) + index).filter(validCalendarPeriod);
  }
  if (period.length === 4) {
    return Array.from({ length: 12 }, (_, index) => period + '-' + String(index + 1).padStart(2, '0'));
  }
  if (period.length === 7) {
    const [, lastDay] = calendarPeriodBounds(period)!;
    return Array.from({ length: Number(lastDay.slice(-2)) }, (_, index) => period + '-' + String(index + 1).padStart(2, '0'));
  }
  return [];
}
