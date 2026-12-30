import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tableFromIPC, tableToIPC } from 'apache-arrow';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DevelopHistoryFields, DevelopHistoryToolCount } from '../../workers/photoSchema';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { developToolUseFromActivity, topDevelopToolUse } from '../developActivity';
import { EDIT_YEAR_UNAVAILABLE } from '../editYearQuery';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const defaults = createDefaultFilters();
const captureYearChart: ExplorerChartConfig = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'year', breakdownDim: 'none', metric: 'total_edit_seconds',
};
const editYearChart: ExplorerChartConfig = { ...captureYearChart, xDim: 'edit_year' };

function history(
  counts: DevelopHistoryToolCount[], seconds60: number | null = null,
  seconds120: number | null = null, seconds300: number | null = null,
  editYears: DevelopHistoryFields['develop_history_edit_years'] = [],
): Partial<DevelopHistoryFields> {
  return {
    develop_history_steps: counts.reduce((total, count) => total + count.individual_count + count.batch_count, 0),
    develop_history_tool_counts: counts,
    develop_history_seconds_60: seconds60,
    develop_history_seconds_120: seconds120,
    develop_history_seconds_300: seconds300,
    develop_history_edit_years: editYears,
  };
}

describe('recorded Develop activity', () => {
  let catalog: Awaited<ReturnType<typeof openAnalyticsCatalog>>;

  beforeAll(async () => {
    const encoder = createPhotoArrowAccumulator();
    const histories: Record<number, Partial<DevelopHistoryFields>> = {
      1: history([
        { tool: 'exposure', individual_count: 4, batch_count: 2 }, { tool: 'crop', individual_count: 1, batch_count: 0 },
      ], 8, 92, 92, [{ edit_year: 2024, seconds: 8 }, { edit_year: 2025, seconds: 84 }]),
      2: history([{ tool: 'exposure', individual_count: 0, batch_count: 5 }], -8, Infinity, NaN,
        [{ edit_year: 2025, seconds: 8 }]),
      3: history([]),
      4: { develop_history_seconds_60: 30, develop_history_seconds_120: 30, develop_history_seconds_300: 30 },
      6: history([
        { tool: 'contrast', individual_count: 1, batch_count: 0 }, { tool: 'exposure', individual_count: 1, batch_count: 0 },
      ], null, 90, 310, [
        { edit_year: 2025, seconds: 40 }, { edit_year: 2025, seconds: 50 },
        { edit_year: 2000, seconds: 20 }, { edit_year: 2025, seconds: Infinity }, { edit_year: 2025, seconds: -1 },
      ]),
      12: history([{ tool: 'exposure', individual_count: 1, batch_count: 0 }], 10, 10, 10,
        [{ edit_year: 2026, seconds: 10 }]),
      // Only stills are eligible, even if a snapshot contains values on a video.
      14: history([{ tool: 'video', individual_count: 9, batch_count: 0 }], 30, 30, 30,
        [{ edit_year: 2024, seconds: 30 }]),
      17: history([{ tool: 'temperature', individual_count: 8, batch_count: 0 }], 6, 6, 6,
        [{ edit_year: 2026, seconds: 6 }]),
    };
    for (const row of createAnalyticsCatalog().filter(row => [1, 2, 3, 4, 6, 7, 10, 12, 14, 17].includes(row.id))) {
      encoder.append({ ...row, ...histories[row.id] });
    }
    catalog = await openAnalyticsCatalog(encoder.finish());
  });

  afterAll(() => catalog?.close());

  it('counts each still once per tool and keeps known zeroes distinct from unavailable summaries', async () => {
    const activity = (await catalog.engine.queryDevelopActivity(defaults))!;
    expect(activity).toMatchObject({ matching: 7, covered: 4, undated: 0 });
    expect(activity.years).toMatchObject([
      { year: 2022, matching: 4, covered: 3 },
      { year: 2023, matching: 2, covered: 1 },
      { year: 2024, matching: 1, covered: 0 },
    ]);
    const toolUse = developToolUseFromActivity(activity);
    expect(topDevelopToolUse(toolUse, false).map(({ key, counts }) => [key, counts])).toEqual([
      ['exposure', [1, 1, null]], ['contrast', [0, 1, null]], ['crop', [1, 0, null]],
    ]);
    expect(topDevelopToolUse(toolUse, true)[0]).toEqual({ key: 'exposure', name: 'Exposure', counts: [2, 1, null] });
  });

  it('measures each cutoff against its own contributors and keeps unavailable times null', async () => {
    const activity = (await catalog.engine.queryDevelopActivity(defaults))!;
    expect(activity.timing).toEqual({ cutoff: 120, measured: 2, total: 182, median: 91 });
    const timing = [
      { cutoff: 60, measured: 1, total: 8, median: 8 },
      activity.timing,
      { cutoff: 300, measured: 2, total: 402, median: 201 },
    ];
    expect(await catalog.engine.queryEditTimeCutoffs(defaults)).toEqual({
      matching: activity.matching, covered: activity.covered, timing,
    });
    expect(activity.years).toMatchObject([
      { year: 2022, matching: 4, measured: 1, total: 92, median: 92 },
      { year: 2023, matching: 2, measured: 1, total: 90, median: 90 },
      { year: 2024, matching: 1, measured: 0, total: null, median: null },
    ]);
    const selected = await catalog.engine.queryDevelopActivity({ ...defaults, years: [2023], cameras: ['Nikon Z 6'] });
    expect(selected).toMatchObject({ matching: 1, covered: 1,
      timing: { cutoff: 120, measured: 1, total: 90, median: 90 },
    });
    expect(await catalog.engine.queryEditTimeCutoffs({ ...defaults, years: [2023], cameras: ['Nikon Z 6'], media: 'all' }))
      .toEqual({ matching: selected!.matching, covered: selected!.covered, timing: [
        { cutoff: 60, measured: 0, total: null, median: null },
        selected!.timing,
        { cutoff: 300, measured: 1, total: 310, median: 310 },
      ] });
    expect(await catalog.engine.queryEditTimeCutoffs({ ...defaults, years: [2030] })).toMatchObject({ matching: 0, covered: 0 });
  });

  it('groups positive durations by UTC edit year and measures each matching photo once per year', async () => {
    const { engine } = catalog;
    const activity = await engine.queryDevelopActivity(defaults);
    expect(activity?.editYears).toEqual([
      { year: 2024, measured: 1, total: 8, median: 8 },
      { year: 2025, measured: 2, total: 174, median: 87 },
    ]);
    const selected = await engine.queryDevelopActivity({ ...defaults, years: [2022], keywords: ['Travel', 'Landscape'] });
    expect(selected?.editYears).toEqual([
      { year: 2024, measured: 1, total: 8, median: 8 },
      { year: 2025, measured: 1, total: 84, median: 84 },
    ]);
    expect((await engine.queryDevelopActivity({ ...defaults, years: [2024] }))?.editYears).toEqual([]);
  });

  it('honours the virtual copy, media, and capture date filters across both views', async () => {
    const extended = await catalog.engine.queryDevelopActivity({ ...defaults,
      media: 'all', excludeInvalidDates: false, excludeVirtualCopies: false,
    });
    expect(extended).toMatchObject({ matching: 9, covered: 6, undated: 1 });
    expect(extended?.timing).toMatchObject({ measured: 4, total: 198, median: 50 });
    expect(extended?.editYears?.at(-1)).toEqual({ year: 2026, measured: 2, total: 16, median: 8 });
    expect(extended?.years).toMatchObject([
      { year: 2022, matching: 5, measured: 2, median: 51 },
      { year: 2023, matching: 2, measured: 1, median: 90 },
      { year: 2024, matching: 1, measured: 0, median: null },
    ]);
    expect(extended?.tools.some(tool => ['video', 'temperature'].includes(tool.tool))).toBe(false);
    expect(await catalog.engine.queryDevelopActivity({ ...defaults, media: 'videos' })).toMatchObject({
      matching: 0, covered: 0, years: [], editYears: [], tools: [],
    });
    expect(await catalog.engine.queryEditTimeCutoffs({ ...defaults, media: 'videos' })).toBeNull();
  });

  it('opens the same duration bars in Explorer and filters stills by their capture dates', async () => {
    const { engine } = catalog;
    const activity = (await engine.queryDevelopActivity(defaults))!;
    const captureRows = await engine.queryExplorer(captureYearChart, defaults);
    expect(captureRows.map(row => [row.x_val, row.metric_val, row.eligible_count, row.row_count])).toEqual(
      activity.years.map(({ year, total, measured, matching }) => [String(year), total, measured, matching]),
    );
    const filtered = { ...defaults, media: 'all', dateFrom: '2022-01-01', dateTo: '2022-12-31' } as const;
    const editRows = await engine.queryExplorer(editYearChart, filtered);
    const matching = (await engine.queryDevelopActivity(filtered))!;
    expect(editRows.map(row => [row.x_val, row.metric_val, row.eligible_count, row.row_count])).toEqual(
      matching.editYears!.map(({ year, total, measured }) => [String(year), total, measured, measured]),
    );
    expect(editRows.map(row => row.x_val)).toEqual(['2024', '2025']);
    expect(await engine.queryExplorer(editYearChart, { ...defaults, media: 'videos' })).toEqual([]);
    expect(await engine.queryExplorer(editYearChart, { ...defaults, years: [2024] })).toEqual([]);
    const editTable = { ...editYearChart, chartType: 'table', sortOrder: 'metric_desc' } as const;
    const table = await engine.queryExplorerPage(editTable, filtered, 0, { filters: { metric: '> 8' } });
    expect(table).toEqual({ rows: [editRows[1]], totalRows: 1 });
    expect(await engine.queryExplorer({ ...editYearChart, sortOrder: 'dim_desc' }, filtered)).toEqual([...editRows].reverse());
  });

  it('reproduces the annual median, total and coverage in a Photos only Explorer table', async () => {
    const { engine } = catalog;
    const config: ExplorerChartConfig = {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'year', breakdownDim: 'none', metric: 'median_edit_seconds_120',
      tableColumns: ['median_edit_seconds_120', 'total_edit_seconds', 'edit_estimate_count'],
    };
    const match = async (filters: typeof defaults) => {
      const years = (await engine.queryDevelopActivity(filters))?.years ?? [];
      const { rows } = await engine.queryExplorerPage(config, filters, 0);
      expect(rows.map(({ x_val, edit_estimate_population, tableValues }) => [
        x_val, tableValues?.median_edit_seconds_120, tableValues?.total_edit_seconds,
        tableValues?.edit_estimate_count, edit_estimate_population,
      ])).toEqual(years.map(({ year, median, total, measured, matching }) => [String(year), median, total, measured, matching]));
      return rows;
    };
    expect((await match(defaults)).at(-1)).toMatchObject({ x_val: '2024', metric_val: null, eligible_count: 0, row_count: 1 });
    const [fullyMeasured] = await match({ ...defaults, dateFrom: '2023-01-01', dateTo: '2023-12-31', cameras: ['Nikon Z 6'] });
    expect(fullyMeasured).toMatchObject({ x_val: '2023', metric_val: 90, eligible_count: 1, row_count: 1 });
    const { rows } = await engine.queryExplorerPage(config, defaults, 0, {
      filters: { 'metric:edit_estimate_count': '> 0' },
      sort: { column: 'metric:total_edit_seconds', direction: 'ascending' },
    });
    expect(rows.map(row => row.x_val)).toEqual(['2023', '2022']);
  });

  it('preserves legacy capture history and recognizes year availability after raw table replacement', async () => {
    const encoder = createPhotoArrowAccumulator();
    const original = createAnalyticsCatalog()[0];
    const fields = history([{ tool: 'crop', individual_count: 2, batch_count: 0 }], 10, 10, 10,
      [{ edit_year: 2025, seconds: 10 }]);
    encoder.append({ ...original, ...fields });
    const withHistory = encoder.finish();
    const current = tableFromIPC(withHistory);
    const names = current.schema.fields.map(field => field.name);
    const legacy = tableToIPC(current.select(names.filter(name => !name.startsWith('develop_history_'))));
    const withoutEditYears = tableToIPC(current.select(names.filter(name => name !== 'develop_history_edit_years')));
    const incomplete = tableToIPC(current.select(names.filter(name => name !== 'develop_history_seconds_300')));
    const withoutTools = tableToIPC(current.select(names.filter(name => name !== 'develop_history_tool_counts')));
    const { engine, close } = await openAnalyticsCatalog(withHistory);
    try {
      expect(await engine.queryDevelopActivity(defaults)).toMatchObject({ matching: 1, covered: 1,
        editYears: [{ year: 2025, measured: 1, total: 10, median: 10 }],
      });
      expect(await engine.queryEditTimeCutoffs(defaults)).toMatchObject({ matching: 1, covered: 1 });
      await engine.loadFromArrowIPC(legacy, createDefaultCleanupRules());
      expect(await engine.queryDevelopActivity(defaults)).toBeNull();
      expect(await engine.queryEditTimeCutoffs(defaults)).toBeNull();
      expect((await engine.queryExplorerPage({
        ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'year', breakdownDim: 'none', metric: 'edit_estimate_count',
      }, defaults, 0)).rows).toMatchObject([{ x_val: '2022', metric_val: 0, edit_estimate_population: 1 }]);
      await engine.loadFromArrowIPC(withoutEditYears, createDefaultCleanupRules());
      expect(await engine.queryDevelopActivity(defaults)).toMatchObject({ matching: 1, covered: 1, editYears: null,
        years: [{ year: 2022, total: 10, median: 10 }], tools: [{ year: 2022, tool: 'crop', outsideBatches: 1 }],
      });
      await expect(engine.queryExplorer(editYearChart, defaults)).rejects.toThrow(EDIT_YEAR_UNAVAILABLE);
      expect(await engine.queryExplorer(captureYearChart, defaults)).toMatchObject([{ x_val: '2022', metric_val: 10 }]);
      expect(await engine.queryEditTimeCutoffs(defaults)).toMatchObject({ matching: 1, covered: 1 });
      await engine.loadFromArrowIPC(incomplete, createDefaultCleanupRules());
      expect(await engine.queryDevelopActivity(defaults)).toMatchObject({ matching: 1, covered: 1 });
      expect(await engine.queryEditTimeCutoffs(defaults)).toBeNull();
      await engine.loadFromArrowIPC(withoutTools, createDefaultCleanupRules());
      expect(await engine.queryDevelopActivity(defaults)).toBeNull();
      expect(await engine.queryEditTimeCutoffs(defaults)).toMatchObject({ matching: 1, covered: 1 });
      const missingYear = createPhotoArrowAccumulator();
      missingYear.append({ ...original, ...fields });
      missingYear.append({ ...createAnalyticsCatalog()[1], ...fields, develop_history_edit_years: null });
      await engine.loadFromArrowIPC(missingYear.finish(), createDefaultCleanupRules());
      expect(await engine.queryDevelopActivity(defaults)).toMatchObject({
        years: [{ year: 2022, total: 20 }], editYears: null,
      });
      await expect(engine.queryExplorer(editYearChart, defaults)).rejects.toThrow(EDIT_YEAR_UNAVAILABLE);
      await expect(engine.queryExplorerPage({ ...editYearChart, chartType: 'table' }, defaults, 0, {
        filters: { category: '2030' }, sort: { column: 'category', direction: 'descending' },
      })).rejects.toThrow(EDIT_YEAR_UNAVAILABLE);
      const entirelyUnallocated = createPhotoArrowAccumulator();
      entirelyUnallocated.append({ ...original, ...fields, develop_history_edit_years: null });
      await engine.loadFromArrowIPC(entirelyUnallocated.finish(), createDefaultCleanupRules());
      await expect(engine.queryExplorer(editYearChart, defaults)).rejects.toThrow(EDIT_YEAR_UNAVAILABLE);
      await engine.loadFromArrowIPC(withHistory, createDefaultCleanupRules());
      expect(await engine.queryDevelopActivity(defaults)).toMatchObject({ matching: 1, covered: 1,
        editYears: [{ year: 2025, measured: 1, total: 10, median: 10 }],
      });
      expect(await engine.queryEditTimeCutoffs(defaults)).toMatchObject({ matching: 1, covered: 1 });
    } finally {
      close();
    }
  });
});
