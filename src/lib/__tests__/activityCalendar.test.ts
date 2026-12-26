import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  calendarBreakdownFor, calendarChildren, calendarOpeningPeriod, calendarPeriodPath, indexCalendarDays,
  stepCalendarPeriod, validCalendarPeriod,
} from '../activityCalendar';
import { addChartView, refitExplorerCalendars, selectChartView } from '../chartViews';
import type { DuckDbEngine } from '../duckdbEngine';
import { CHART_TYPES, DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { editExplorer } from '../explorerRules';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, parseUrlState } from '../urlState';
import { parseWorkspaceImport, restoreWorkspace } from '../workspaceStore';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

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

it('defaults each measure and falls back only when dated tools are unavailable', () => {
  expect(calendarBreakdownFor('captures', undefined, true)).toEqual({ breakdown: 'camera', missingTools: false });
  expect(calendarBreakdownFor('develop', undefined, true)).toEqual({ breakdown: 'develop_tool', missingTools: false });
  expect(calendarBreakdownFor('exports', undefined, true)).toEqual({ breakdown: 'capture_year', missingTools: false });
  expect(calendarBreakdownFor('develop', 'camera', false)).toEqual({ breakdown: 'camera', missingTools: false });
  expect(calendarBreakdownFor('develop', 'develop_tool', false)).toEqual({ breakdown: 'country', missingTools: true });
});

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
    expect(engine.activityCapabilities()).toEqual({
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
      expect(original.engine.activityCapabilities()).toEqual({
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

  it('breaks down UTC exports by the source photo’s capture year, including undated photos', async () => {
    const seed = createAnalyticsCatalog()[0];
    const encoder = createPhotoArrowAccumulator();
    const hour = epochHour('2021-01-01T07:00Z');
    encoder.append({
      ...seed, id: 1, capture_time: '2020-12-31T23:30:00-08:00',
      activity_hours: [{ epoch_hour: hour, develop_actions: 0, export_events: 2 }],
    });
    encoder.append({
      ...seed, id: 2, capture_time: null,
      activity_hours: [{ epoch_hour: hour, develop_actions: 0, export_events: 1 }],
    });
    const { engine, close } = await openAnalyticsCatalog(encoder.finish());
    try {
      const filters = createDefaultFilters();
      for (const [period, cell] of [['2021-01', '2021-01-01'], ['2021-01-01', '07:00']]) {
        expect(await engine.queryActivityCalendarBreakdown('exports', filters, period, 'capture_year')).toEqual([
          { cell, label: '2020', count: 2 },
        ]);
        expect(await engine.queryActivityCalendarBreakdown(
          'exports', { ...filters, excludeInvalidDates: false }, period, 'capture_year',
        )).toEqual([
          { cell, label: '2020', count: 2 },
          { cell, label: 'Unknown', count: 1 },
        ]);
      }
    } finally {
      close();
    }
  });

  it('falls back to Country on snapshots with event timestamps and no tools by hour', async () => {
    expect(engine.hasDatedDevelopTools()).toBe(false);
    expect(calendarBreakdownFor('develop', undefined, false)).toEqual({ breakdown: 'country', missingTools: true });
    expect(calendarBreakdownFor('develop', 'none', false)).toEqual({ breakdown: 'none', missingTools: false });
    expect(await engine.queryActivityCalendarBreakdown('develop', selected, '2024-02', 'develop_tool')).toEqual([]);
    expect(await engine.queryActivityCalendarBreakdown('develop', selected, '2024-02', 'country')).toEqual([
      { cell: '2024-02-29', label: 'United Kingdom', count: 4 },
    ]);
  });

  it('counts Develop tools on the action date and hour for the selected captures', async () => {
    const { engine, close } = await openAnalyticsCatalog(fixture(true, true));
    try {
      expect(engine.hasDatedDevelopTools()).toBe(true);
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
  expect(calendar).toMatchObject({
    first: '2024-03-01', last: '2024-03-03', firstSelected: '2024-03-01', latestSelected: '2024-03-01', missing: 3,
  });
  expect(calendar.totals.get('2024-03')).toEqual({ count: 12, catalogCount: 20, activeDays: 1 });
  expect(calendar.totals.get('2024-03-03')?.count).toBe(0);
});

it.each([
  ['2024-02-29', '2024-02-29', '2024-02-29'],
  ['2024-02-01', '2024-02-29', '2024-02'],
  ['2024-01-31', '2024-02-01', '2024'],
  ['2023-12-31', '2024-01-01', '2020s'],
  ['2019-12-31', '2020-01-01', 'all'],
])('fits the selected dates %s to %s within %s', (first, last, period) => {
  expect(calendarOpeningPeriod(undefined, first, last)).toBe(period);
});

it('anchors the configured opening to the newest matching date and handles empty selections', () => {
  const calendar = indexCalendarDays([
    { date: '2010-01-02', hour: null, count: 0, catalog_count: 90 },
    { date: '2022-02-22', hour: null, count: 4, catalog_count: 7 },
    { date: '2024-02-29', hour: null, count: 3, catalog_count: 3 },
    { date: '2026-10-23', hour: null, count: 0, catalog_count: 30 },
    { date: null, hour: null, count: 3, catalog_count: 7 },
  ]);
  const { firstSelected, latestSelected } = calendar;
  const today = '2030-03-20';
  expect(calendarOpeningPeriod(undefined, firstSelected, latestSelected, today)).toBe('2020s');
  expect(calendarOpeningPeriod('month', firstSelected, latestSelected, today)).toBe('2024-02');
  expect(calendarOpeningPeriod('year', firstSelected, latestSelected, today)).toBe('2024');
  expect(calendarOpeningPeriod('day', firstSelected, latestSelected, today)).toBe('2024-02-29');
  expect(calendarOpeningPeriod('all', firstSelected, latestSelected, today)).toBe('all');
  expect(calendarOpeningPeriod(undefined, undefined, undefined, today)).toBe('all');
  expect(calendarOpeningPeriod('month', undefined, undefined, today)).toBe('2030-03');
});

it('round-trips Calendar openings per view and gives an exact period precedence', () => {
  const prefix = '#/explorer?e.type=calendar';
  const calendar = parseUrlState(`${prefix}&e.open=month`).state.explorer;
  const alternate = editExplorer(addChartView(calendar), { calendarOpen: 'day' });
  const link = formatHash({ ...createNavigation(), tab: 'explorer', explorer: alternate });
  expect(link).toContain('e.open=day');
  expect(link).toContain('e.alt.open=month');
  expect(parseUrlState(link)).toMatchObject({ state: { explorer: alternate }, warning: false });
  expect(parseUrlState(`${prefix}&e.open=week`).warning).toBe(true);
  const exact = parseUrlState(`${prefix}&e.open=month&e.period=2024-07`);
  expect(exact.state.explorer).toMatchObject({ calendarPeriod: '2024-07', calendarOpen: 'month' });
  expect(formatHash(exact.state)).toBe(`${prefix}&e.period=2024-07&e.open=month`);
});

it('refits each Calendar view while keeping its opening resolution', () => {
  const first = parseUrlState('#/explorer?e.type=calendar&e.period=2024-01&e.open=month').state.explorer;
  const second = editExplorer(addChartView(first), { calendarPeriod: '2024', calendarOpen: undefined });
  const refitted = refitExplorerCalendars(second);
  expect(refitted.calendarPeriod).toBeUndefined();
  expect(selectChartView(refitted, 0)).toMatchObject({ calendarPeriod: undefined, calendarOpen: 'month' });
  expect(selectChartView(second, 0).calendarPeriod).toBe('2024-01');
  expect(refitExplorerCalendars(second, true).calendarPeriod).toBe('2024');
  expect(refitExplorerCalendars(refitted)).toBe(refitted);
});

it('round-trips independent Calendar breakdowns in normal and alternate Explorer views', () => {
  expect(CHART_TYPES).toContain('calendar');
  const config = editExplorer(DEFAULT_EXPLORER_CONFIG, {
    chartType: 'calendar', calendarMetric: 'exports', calendarPeriod: '2024-02-29',
    calendarBreakdowns: { captures: 'lens', develop: 'country', exports: 'none' },
  });
  const state = { ...createNavigation(), tab: 'explorer' as const, explorer: config };
  const hash = formatHash(state);
  expect(hash).toBe('#/explorer?e.type=calendar&e.activity=exports&e.period=2024-02-29&e.by.captures=lens&e.by.develop=country&e.by.exports=none');
  expect(parseUrlState(hash)).toMatchObject({ state, warning: false });
  expect(parseUrlState('#/explorer?e.type=calendar&e.period=2023-02-29').warning).toBe(true);
  const alternate = editExplorer(addChartView(config), {
    calendarMetric: 'develop', calendarBreakdowns: { ...config.calendarBreakdowns, develop: 'camera' },
  });
  const link = formatHash({ ...state, explorer: alternate });
  expect(link).toContain('e.alt.by.develop=country');
  const linked = parseUrlState(link);
  expect(linked.warning).toBe(false);
  expect(linked.state.explorer).toEqual(alternate);
  expect(selectChartView(linked.state.explorer, 0)).toMatchObject(config);
});

it('migrates a legacy Calendar breakdown to the active activity and understands legacy Auto', () => {
  const prefix = '#/explorer?e.type=calendar';
  const captures = parseUrlState(`${prefix}&e.by=country`);
  expect(captures.warning).toBe(false);
  expect(captures.state.explorer.calendarBreakdowns).toEqual({ captures: 'country' });
  expect(formatHash(captures.state)).toBe(`${prefix}&e.by.captures=country`);
  const alternate = parseUrlState(`${prefix}&e.by=auto&e.view=1&e.alt.type=calendar&e.alt.activity=exports&e.alt.by=lens`);
  expect(alternate.warning).toBe(false);
  expect(alternate.state.explorer.calendarBreakdowns).toBeUndefined();
  expect(selectChartView(alternate.state.explorer, 1).calendarBreakdowns).toEqual({ exports: 'lens' });
  const captureYear = parseUrlState(`${prefix}&e.by.captures=capture_year`);
  expect(captureYear.warning).toBe(false);
  expect(captureYear.state.explorer.calendarBreakdowns).toEqual({ captures: 'year' });
  const mixed = parseUrlState(`${prefix}&e.by=country&e.by.captures=camera&e.by.exports=lens`);
  expect(mixed.warning).toBe(false);
  expect(mixed.state.explorer.calendarBreakdowns).toEqual({ exports: 'lens' });
});

it('warns about invalid breakdown link settings while keeping valid settings', () => {
  const prefix = '#/explorer?e.type=calendar';
  expect(parseUrlState(`${prefix}&e.by=lens_projection`).warning).toBe(true);
  const invalid = parseUrlState(`${prefix}&e.by.captures=develop_tool&e.by.develop=camera&e.by.exports=auto`);
  expect(invalid.warning).toBe(true);
  expect(invalid.state.explorer.calendarBreakdowns).toEqual({ develop: 'camera' });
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

it('omits Calendar defaults and retains custom choices across activities', () => {
  const chart = editExplorer(DEFAULT_EXPLORER_CONFIG, {
    chartType: 'calendar', calendarMetric: 'develop', calendarPeriod: '2024-03',
    calendarBreakdowns: { captures: 'camera', develop: 'develop_tool', exports: 'capture_year' },
  });
  expect(chart.calendarBreakdowns).toBeUndefined();
  const edited = editExplorer(chart, { calendarBreakdowns: { captures: 'country', develop: 'none', exports: 'lens' } });
  const exports = editExplorer(edited, { calendarMetric: 'exports' });
  const captures = editExplorer(exports, { calendarMetric: 'captures' });
  const develop = editExplorer(captures, { calendarMetric: 'develop' });
  expect(develop).toEqual(edited);
  expect(editExplorer(develop, { calendarBreakdowns: { ...develop.calendarBreakdowns, develop: 'develop_tool' } })
    .calendarBreakdowns).toEqual({ captures: 'country', exports: 'lens' });
  expect(editExplorer(chart, { calendarBreakdowns: { exports: 'develop_tool' } }).calendarBreakdowns).toBeUndefined();
});

it('restores saved Calendar openings and breakdowns from both views and rejects invalid imports', () => {
  const current = workspaceWithLegacyDashboard();
  const main = editExplorer(DEFAULT_EXPLORER_CONFIG, {
    chartType: 'calendar', calendarMetric: 'develop', calendarPeriod: '2024-02',
    calendarBreakdowns: { captures: 'focal_length_35mm_bucket', exports: 'keyword' },
    colorScale: 'linear',
  });
  const config = editExplorer(addChartView(main), {
    calendarPeriod: undefined, calendarOpen: 'year', calendarBreakdowns: { develop: 'camera' },
  });
  const saved = { ...current.dashboards[0].charts[0], config };
  const workspace = { ...current, dashboards: [{ ...current.dashboards[0], charts: [saved] }] };
  expect(restoreWorkspace(workspace).dashboards[0].charts).toEqual([saved]);
  expect(parseWorkspaceImport(JSON.stringify(workspace), current).dashboards[0].charts).toEqual([saved]);
  for (const patch of [
    { calendarPeriod: '2024-13' }, { calendarOpen: 'week' }, { calendarBreakdowns: null }, { calendarBreakdowns: ['camera'] },
    { calendarBreakdowns: { capture: 'country' } }, { calendarBreakdowns: { captures: 'develop_tool' } },
    { calendarBreakdowns: { develop: 'auto' } }, { calendarBreakdowns: { exports: 'lens_projection' } },
  ]) {
    const malformed = { savedCharts: [{ ...saved, config: { ...config, ...patch } }] };
    expect(() => parseWorkspaceImport(JSON.stringify(malformed), current)).toThrow('Invalid or duplicate saved chart');
  }
});

it('migrates a saved legacy breakdown in each view independently', () => {
  const current = workspaceWithLegacyDashboard();
  const card = current.dashboards[0].charts[0];
  const calendar = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'calendar' as const };
  const config = {
    ...calendar, calendarBreakdown: 'lens',
    viewSwitch: { active: 0, labels: ['Captures', 'Exports', 'Develop'], alternates: [
      { ...calendar, calendarMetric: 'exports' as const, calendarBreakdown: 'camera' },
      { ...calendar, calendarMetric: 'develop' as const, calendarBreakdown: 'auto' },
    ] },
  };
  const workspace = { ...current, dashboards: [{ ...current.dashboards[0], charts: [{ ...card, config }] }] };
  for (const loaded of [restoreWorkspace(workspace), parseWorkspaceImport(JSON.stringify(workspace), current)]) {
    const restored = loaded.dashboards[0].charts[0].config;
    expect(restored.calendarBreakdowns).toEqual({ captures: 'lens' });
    expect(restored).not.toHaveProperty('calendarBreakdown');
    expect(selectChartView(restored, 1).calendarBreakdowns).toEqual({ exports: 'camera' });
    expect(selectChartView(restored, 2).calendarBreakdowns).toBeUndefined();
  }
});
