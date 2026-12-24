import { beforeAll, expect, it } from 'vitest';
import { ACTIVITY_TYPES } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { BREAKDOWN_GROUPS, DEFAULT_EXPLORER_CONFIG, dimensionGroups } from '../explorerOptions';
import { membershipUnit } from '../metricPresentation';
import { ACTIVITIES } from '../metrics';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const filters = { ...createDefaultFilters(), years: [2020] };
const exportHour = Date.parse('2021-01-01T07:00Z') / 3600000;
const captureTime = '2020-12-31T23:30:00-08:00';
let engine: DuckDbEngine;

beforeAll(async () => {
  const photos = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  encoder.append({
    ...photos[0], capture_time: captureTime, xmp_exposure_bias_ev: 0.1,
    activity_hours: [
      { epoch_hour: exportHour, export_events: 2, develop_actions: 2 },
      { epoch_hour: exportHour + 1, export_events: 3, develop_actions: 0 },
    ],
    develop_tool_hours: [{ epoch_hour: exportHour, tool: 'crop', actions: 2 }],
  });
  encoder.append({
    ...photos[1], capture_time: captureTime, xmp_exposure_bias_ev: 2 / 3,
    activity_hours: [{ epoch_hour: exportHour, export_events: 1, develop_actions: 0 }],
  });
  encoder.append({
    ...photos[8], capture_time: captureTime,
    activity_hours: [{ epoch_hour: exportHour, export_events: 1, develop_actions: 0 }],
  });
  encoder.append({
    ...photos[9], capture_time: '2021-01-01T06:00:00',
    activity_hours: [{ epoch_hour: exportHour, export_events: 10, develop_actions: 0 }],
  });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it.each(ACTIVITY_TYPES)('queries every bar breakdown for %s and preserves totals for single-valued groups', async activity => {
  const groups = dimensionGroups(BREAKDOWN_GROUPS, ACTIVITIES[activity].metric, true);
  const total = { captures: 3, develop: 2, exports: 7 }[activity];
  const period = activity === 'captures' ? '2020-12' : '2021-01';
  for (const { value } of groups.flatMap(group => group.options)) {
    if (value === 'none') continue;
    const rows = await engine.queryActivityCalendarBreakdown(activity, filters, period, value);
    if (value !== 'nonzero_compensation_thirds' && !membershipUnit({ chartType: 'calendar', breakdownDim: value })) {
      expect(rows.reduce((sum, row) => sum + row.count, 0), value).toBe(total);
    }
  }
});

it.each([
  ['focal_length_bucket', [['35–49 mm', 1], ['50–69 mm', 1], ['Unknown', 1]]],
  ['focal_length_35mm_bucket', [['50–69 mm', 2], ['Unknown', 1]]],
] as const)('matches the bar chart for %s, including missing measurements', async (breakdownDim, buckets) => {
  const calendar = await engine.queryActivityCalendarBreakdown('captures', filters, '2020', breakdownDim);
  expect(calendar).toEqual(buckets.map(([label, count]) => ({ cell: '2020-12', label, count })));

  const bar = await engine.queryExplorer({
    ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'year_month', breakdownDim,
    topMode: 'all', showUnknownBreakdown: true,
  }, filters);
  expect(calendar).toEqual(bar.map(row => ({ cell: row.x_val, label: row.series_val, count: row.row_count })));
});

it('uses the UTC event clock for Year-Month and the camera clock for Capture Year', async () => {
  const day = '2021-01-01';
  expect(await engine.queryActivityCalendarBreakdown('exports', filters, day, 'year_month')).toEqual([
    { cell: '07:00', label: '2021-01', count: 4 },
    { cell: '08:00', label: '2021-01', count: 3 },
  ]);
  expect(await engine.queryActivityCalendarBreakdown('exports', filters, day, 'capture_year')).toEqual([
    { cell: '07:00', label: '2020', count: 4 },
    { cell: '08:00', label: '2020', count: 3 },
  ]);
});

it('counts every keyword membership per export and keeps untagged exports visible', async () => {
  const month = '2021-01';
  const day = '2021-01-01';
  expect(await engine.queryActivityCalendarBreakdown('exports', filters, month, 'keyword')).toEqual([
    { cell: day, label: 'Travel', count: 6 },
    { cell: day, label: 'Landscape', count: 5 },
    { cell: day, label: 'Unknown', count: 1 },
  ]);
  expect(await engine.queryActivityCalendar('exports', filters)).toContainEqual({
    date: day, hour: null, count: 7, catalog_count: 17,
  });
});

it('omits captures in the zero compensation bucket and keeps unknown compensation', async () => {
  expect(await engine.queryActivityCalendarBreakdown('captures', filters, '2020', 'nonzero_compensation_thirds')).toEqual([
    { cell: '2020-12', label: '+0.67', count: 1 },
    { cell: '2020-12', label: 'Unknown', count: 1 },
  ]);
});
