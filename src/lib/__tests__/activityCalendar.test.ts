import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { beforeAll, describe, expect, it } from 'vitest';
import { calendarBreakdownFor, calendarChildren, calendarPeriodPath, indexCalendarDays, stepCalendarPeriod, validCalendarPeriod } from '../activityCalendar';
import { addChartView, selectChartView } from '../chartViews';
import type { DuckDbEngine } from '../duckdbEngine';
import { CHART_TYPES, DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { editExplorer } from '../explorerRules';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, parseUrlState } from '../urlState';
import { createDefaultWorkspace, parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

function epochHour(time: string) {
  return Date.parse(time) / 3600000;
}

function fixture(includeHistory: boolean, includeTools = false) {
  const seed = createAnalyticsCatalog()[0];
  const encoder = createPhotoArrowAccumulator();
  encoder.append({
    ...seed, id: 1, capture_time: '2020-02-29T23:30:00', rating: 5,
    country_raw: 'United Kingdom',
    develop_tool_hours: [
      { epoch_hour: epochHour('2024-02-29T23:00Z'), tool: 'crop', actions: 3 },
      { epoch_hour: epochHour('2024-02-29T23:00Z'), tool: 'tone_curve', actions: 1 },
    ],
    activity_hours: [
      { epoch_hour: epochHour('2024-02-29T23:00Z'), develop_actions: 4, export_events: 2 },
      { epoch_hour: epochHour('2024-03-01T00:00Z'), develop_actions: 0, export_events: 1 },
    ],
  });
  encoder.append({
    ...seed, id: 2, capture_time: '2020-02-29', country_raw: '', rating: 5, activity_hours: [], develop_tool_hours: [],
  });
  encoder.append({
    ...seed, id: 3, capture_time: '2024-02-29T22:00:00', rating: 3,
    country_raw: 'Iceland',
    develop_tool_hours: [{ epoch_hour: epochHour('2024-03-01T23:00Z'), tool: 'crop', actions: 3 }],
    activity_hours: [{ epoch_hour: epochHour('2024-03-01T23:00Z'), develop_actions: 3, export_events: 1 }],
  });
  encoder.append({ ...seed, id: 4, capture_time: null, rating: 5 });
  const snapshot = encoder.finish();
  if (includeTools) return snapshot;
  const table = tableFromIPC(snapshot);
  const omitted = includeHistory ? ['develop_tool_hours'] : ['develop_tool_hours', 'activity_hours'];
  return tableToIPC(table.select(table.schema.fields.map(field => field.name).filter(name => !omitted.includes(name))));
}

describe('Calendar photo selection and clocks', () => {
  let engine: DuckDbEngine;
  const selected = { ...createDefaultFilters(), yearFrom: 2020, yearTo: 2020 };

  beforeAll(async () => {
    const catalog = await openAnalyticsCatalog(fixture(true));
    engine = catalog.engine;
    return catalog.close;
  });

  it('preserves date-only captures and uses the camera hour for timed shots', async () => {
    expect(await engine.queryActivityCalendar('captures', selected)).toEqual([
      { date: '2020-02-29', hour: null, count: 2, catalog_count: 2 },
      { date: '2024-02-29', hour: null, count: 0, catalog_count: 1 },
      { date: null, hour: null, count: 0, catalog_count: 1 },
    ]);
    expect(await engine.queryActivityCalendar('captures', selected, '2020-02-29')).toEqual([
      { date: '2020-02-29', hour: 23, count: 1, catalog_count: 1 },
      { date: '2020-02-29', hour: null, count: 1, catalog_count: 1 },
    ]);
  });

  it('keeps capture filter semantics across UTC event days and retains repeated exports', async () => {
    expect(engine.activityCalendarCapabilities()).toEqual({
      captures: true, develop: true, exports: true,
    });
    expect(await engine.queryActivityCalendar('develop', selected)).toEqual([
      { date: '2024-02-29', hour: null, count: 4, catalog_count: 4 },
      { date: '2024-03-01', hour: null, count: 0, catalog_count: 3 },
      { date: null, hour: null, count: 0, catalog_count: 1 },
    ]);
    expect(await engine.queryActivityCalendar('exports', selected)).toEqual([
      { date: '2024-02-29', hour: null, count: 2, catalog_count: 2 },
      { date: '2024-03-01', hour: null, count: 1, catalog_count: 2 },
      { date: null, hour: null, count: 0, catalog_count: 1 },
    ]);
    expect(await engine.queryActivityCalendar('exports', selected, '2024-03-01')).toEqual([
      { date: '2024-03-01', hour: 0, count: 1, catalog_count: 1 },
      { date: '2024-03-01', hour: 23, count: 0, catalog_count: 1 },
    ]);
  });

  it('offers only captures when the hourly history column is absent', async () => {
    const original = await openAnalyticsCatalog(fixture(false));
    try {
      expect(original.engine.activityCalendarCapabilities()).toEqual({
        captures: true, develop: false, exports: false,
      });
      expect(await original.engine.queryActivityCalendar('captures', selected)).toHaveLength(3);
    } finally {
      original.close();
    }
  });

  it('groups selected captures by child period and preserves the unknown category and hour', async () => {
    for (const [period, cell] of [
      ['all', '2020s'], ['2020s', '2020'], ['2020', '2020-02'], ['2020-02', '2020-02-29'],
    ]) {
      expect(await engine.queryActivityCalendarBreakdown('captures', selected, period, 'country')).toEqual([
        { cell, label: 'United Kingdom', count: 1 }, { cell, label: 'Unknown', count: 1 },
      ]);
    }
    expect(await engine.queryActivityCalendarBreakdown('captures', selected, '2020-02-29', 'country')).toEqual([
      { cell: '23:00', label: 'United Kingdom', count: 1 }, { cell: 'Unknown hour', label: 'Unknown', count: 1 },
    ]);
  });

  it('counts every export on its own date even when the photo was exported again', async () => {
    expect(await engine.queryActivityCalendarBreakdown('exports', selected, '2024-02', 'country')).toEqual([
      { cell: '2024-02-29', label: 'United Kingdom', count: 2 },
    ]);
    expect(await engine.queryActivityCalendarBreakdown('exports', selected, '2024-03', 'country')).toEqual([
      { cell: '2024-03-01', label: 'United Kingdom', count: 1 },
    ]);
  });

  it('falls back to Country on snapshots with event timestamps and no tools by hour', async () => {
    expect(engine.hasCalendarDevelopTools()).toBe(false);
    expect(calendarBreakdownFor('develop', undefined, false)).toBe('country');
    expect(calendarBreakdownFor('develop', 'none', true)).toBe('none');
    expect(await engine.queryActivityCalendarBreakdown('develop', selected, '2024-02', 'develop_tool')).toEqual([]);
    expect(await engine.queryActivityCalendarBreakdown('develop', selected, '2024-02', 'country')).toEqual([
      { cell: '2024-02-29', label: 'United Kingdom', count: 4 },
    ]);
  });

  it('counts Develop tools on the action date and hour for the selected captures', async () => {
    const { engine, close } = await openAnalyticsCatalog(fixture(true, true));
    try {
      expect(engine.hasCalendarDevelopTools()).toBe(true);
      expect(calendarBreakdownFor('develop', undefined, true)).toBe('develop_tool');
      for (const [period, cell] of [['2024-02', '2024-02-29'], ['2024-02-29', '23:00']]) {
        expect(await engine.queryActivityCalendarBreakdown('develop', selected, period, 'develop_tool')).toEqual([
          { cell, label: 'crop', count: 3 }, { cell, label: 'tone_curve', count: 1 },
        ]);
      }
      expect(await engine.queryActivityCalendarBreakdown('develop', selected, '2024-03', 'develop_tool')).toEqual([]);
      expect(await engine.queryActivityCalendarBreakdown('develop', createDefaultFilters(), '2024-03', 'develop_tool')).toEqual([
        { cell: '2024-03-01', label: 'crop', count: 3 },
      ]);
    } finally {
      close();
    }
  });
});

it('omits suspect capture dates from both calendars and hourly counts with Media opt-in', async () => {
  const seed = createAnalyticsCatalog()[0];
  const encoder = createPhotoArrowAccumulator();
  encoder.append({ ...seed, id: 1, capture_time: '1948-02-29' });
  encoder.append({ ...seed, id: 2, is_video: true, capture_time: '1904-01-01T00:00' });
  encoder.append({ ...seed, id: 3, is_video: true, capture_time: '1970-01-01T00:00:00Z' });
  encoder.append({ ...seed, id: 4, is_video: true, capture_time: '1970-01-01' });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  const defaults = { ...createDefaultFilters(), media: 'all' as const };
  const included = { ...defaults, includeSuspectedClockResets: true };
  try {
    for (const filters of [defaults, included]) {
      const rows = await engine.queryActivityCalendar('captures', filters);
      expect(rows).toEqual([
        { date: '1948-02-29', hour: null, count: 1, catalog_count: 1 },
        { date: '1970-01-01', hour: null, count: 1, catalog_count: 1 },
      ]);
      expect(indexCalendarDays(rows).first).toBe('1948-02-29');
      expect(await engine.queryActivityCalendar('captures', filters, '1904-01-01')).toEqual([]);
      expect(await engine.queryActivityCalendar('captures', filters, '1970-01-01')).toEqual([
        { date: '1970-01-01', hour: null, count: 1, catalog_count: 1 },
      ]);
    }
  } finally {
    close();
  }
});

it('drills on civil dates and navigates across leap days and year boundaries', () => {
  expect(calendarPeriodPath('2024-02-29')).toEqual(['all', '2020s', '2024', '2024-02', '2024-02-29']);
  expect(calendarChildren('2024-02')).toHaveLength(29);
  expect(calendarChildren('2024')).toHaveLength(12);
  expect(calendarChildren('2020s')).toHaveLength(10);
  expect(calendarChildren('all', '1990-01-01', '2024-02-29')).toEqual(['1990s', '2000s', '2010s', '2020s']);
  expect(stepCalendarPeriod('2024-02-29', 1)).toBe('2024-03-01');
  expect(stepCalendarPeriod('2023-12', 1)).toBe('2024-01');
  expect(stepCalendarPeriod('0001-01-01', -1)).toBe(null);
  expect(validCalendarPeriod('2023-02-29')).toBe(false);
});

it('indexes catalog totals independently from activity inside the selection', () => {
  const calendar = indexCalendarDays([
    { date: '2024-03-01', hour: null, count: 12, catalog_count: 18 },
    { date: '2024-03-03', hour: null, count: 0, catalog_count: 2 },
    { date: null, hour: null, count: 3, catalog_count: 7 },
  ]);
  expect(calendar).toMatchObject({ first: '2024-03-01', last: '2024-03-03', latestSelected: '2024-03-01', missing: 3 });
  expect(calendar.totals.get('2024-03')).toEqual({ count: 12, catalogCount: 20, activeDays: 1 });
  expect(calendar.totals.get('2024-03-03')?.count).toBe(0);
});

it('round-trips the Calendar measure, period and breakdown in normal and alternate Explorer views', () => {
  expect(CHART_TYPES).toContain('calendar');
  const config = editExplorer(DEFAULT_EXPLORER_CONFIG, {
    chartType: 'calendar', calendarMetric: 'exports', calendarPeriod: '2024-02-29', calendarBreakdown: 'none',
  });
  const state = { ...createNavigation(), tab: 'explorer' as const, explorer: config };
  const hash = formatHash(state);
  expect(hash).toBe('#/explorer?e.type=calendar&e.activity=exports&e.period=2024-02-29&e.by=none');
  expect(parseUrlState(hash)).toMatchObject({ state, warning: false });
  expect(parseUrlState('#/explorer?e.type=calendar&e.period=2023-02-29').warning).toBe(true);
  expect(parseUrlState('#/explorer?e.type=calendar&e.by=keyword').warning).toBe(true);
  const otherView = editExplorer(addChartView(config), { chartType: 'bar' });
  const linked = parseUrlState(formatHash({ ...state, explorer: otherView })).state.explorer;
  expect(selectChartView(linked, 0)).toMatchObject(config);
});

it('keeps linear scaling per Calendar view and leaves adaptive scaling implicit', () => {
  const calendar = editExplorer(DEFAULT_EXPLORER_CONFIG, { chartType: 'calendar' });
  const linear = editExplorer(calendar, { colorScale: 'linear' });
  const state = { ...createNavigation(), tab: 'explorer' as const, explorer: linear };
  const hash = formatHash(state);
  expect(hash).toBe('#/explorer?e.type=calendar&e.scale=linear');
  expect(parseUrlState(hash)).toMatchObject({ state, warning: false });
  expect(parseUrlState('#/explorer?e.type=calendar&e.scale=bad').warning).toBe(true);
  const drilled = editExplorer(linear, { calendarMetric: 'exports', calendarPeriod: '2024-02' });
  const adaptive = editExplorer(addChartView(drilled), { colorScale: 'adaptive' });
  const link = formatHash({ ...state, explorer: adaptive });
  expect(link).not.toContain('e.scale=');
  expect(link).toContain('e.alt.scale=linear');
  const restored = parseUrlState(link).state.explorer;
  expect(restored.colorScale).toBeUndefined();
  expect(selectChartView(restored, 0)).toMatchObject(drilled);
});

it('restores a saved Calendar and rejects an invalid imported period', () => {
  const current = createDefaultWorkspace();
  const config = editExplorer(DEFAULT_EXPLORER_CONFIG, {
    chartType: 'calendar', calendarMetric: 'develop', calendarPeriod: '2024-02', calendarBreakdown: 'develop_tool',
    colorScale: 'linear',
  });
  const saved = { ...current.savedCharts[0], config };
  const workspace = { ...current, savedCharts: [saved] };
  expect(restoreWorkspace(workspace).savedCharts).toEqual([saved]);
  expect(parseWorkspaceImport(JSON.stringify(workspace), current).savedCharts).toEqual([saved]);
  const malformed = { savedCharts: [{ ...saved, config: { ...config, calendarPeriod: '2024-13' } }] };
  expect(() => parseWorkspaceImport(JSON.stringify(malformed), current)).toThrow('Invalid or duplicate saved chart');
});
