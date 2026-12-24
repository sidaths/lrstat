import { expect, it } from 'vitest';
import { indexCalendarBreakdown } from '../activityCalendar';
import { buildCalendarHourChart, calendarHourTotals } from '../activityCalendarChart';
import { extractLegendNames } from '../chartOptions';

it('stacks each selected hour by category while retaining empty hours and unknown times', () => {
  const date = '2020-02-29';
  const { totals, activeHours, unknown } = calendarHourTotals([
    { date, hour: 8, count: 3, catalog_count: 3 },
    { date, hour: 9, count: 0, catalog_count: 5 },
    { date, hour: null, count: 4, catalog_count: 4 },
  ]);
  const index = indexCalendarBreakdown([
    { cell: '08:00', label: 'United Kingdom', count: 2 },
    { cell: '08:00', label: 'Iceland', count: 1 },
    { cell: 'Unknown hour', label: 'Iceland', count: 4 },
  ]);
  const { option } = buildCalendarHourChart(totals, 'captures', 'country', index, 'dark');
  expect({ activeHours, unknown }).toEqual({ activeHours: 1, unknown: 4 });
  expect(totals).toHaveLength(25);
  expect(option.xAxis).toMatchObject({ data: totals.map(([hour]) => hour) });
  expect(extractLegendNames(option)).toEqual(['Iceland', 'United Kingdom']);
  const series = option.series as { name: string; stack: string; data: number[] }[];
  expect(series.map(({ stack }) => stack)).toEqual(['total', 'total']);
  expect(series.map(({ data }) => [data[8], data[9], data[24]])).toEqual([[1, 0, 4], [2, 0, 0]]);
});

it('keeps overlapping memberships and leaves hours without matching groups empty', () => {
  const index = indexCalendarBreakdown([
    { cell: '08:00', label: 'Sky', count: 2 },
    { cell: '08:00', label: 'Subject', count: 2 },
    { cell: '10:00', label: 'Sky', count: 1 },
  ]);
  const { option, details } = buildCalendarHourChart(
    [['08:00', 2], ['09:00', 3], ['10:00', 4]], 'captures', 'saved_mask_type', index, 'dark',
  );
  expect(option.series).toMatchObject([
    { name: 'Sky', data: [2, 0, 1] },
    { name: 'Subject', data: [2, 0, 0] },
  ]);
  expect(details).toEqual(Array.from(index.values()).flat());
});

it('uses exact hour totals when recorded tool counts are incomplete', () => {
  const index = indexCalendarBreakdown([
    { cell: '10:00', label: 'tone_curve', count: 3 },
    { cell: '11:00', label: 'crop', count: 2 },
  ]);
  const totals: Parameters<typeof buildCalendarHourChart>[0] = [['10:00', 4], ['11:00', 1]];
  const { details } = buildCalendarHourChart(totals, 'develop', 'develop_tool', index, 'light');
  expect(details).toEqual([
    { cell: '10:00', label: 'Tone Curve', count: 3 },
    { cell: '10:00', label: 'Unknown', count: 1 },
    { cell: '11:00', label: 'Unknown', count: 1 },
  ]);
});

it('labels a single category and shows a plain bar when the breakdown is off or unavailable', () => {
  const index = indexCalendarBreakdown([{ cell: '10:00', label: 'Canon', count: 4 }]);
  const totals: Parameters<typeof buildCalendarHourChart>[0] = [['10:00', 4]];
  const { option } = buildCalendarHourChart(totals, 'captures', 'camera_brand', index, 'light');
  expect(extractLegendNames(option)).toEqual(['Canon']);
  for (const [breakdown, rows] of [['none', index], ['camera_brand', undefined]] as const) {
    const { option, details } = buildCalendarHourChart(totals, 'captures', breakdown, rows, 'light');
    expect(option.legend).toBeUndefined();
    expect(option.series).toMatchObject([{ name: 'Captures', type: 'bar', data: [4] }]);
    expect(details).toEqual([]);
  }
});
