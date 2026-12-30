import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DevelopHistoryFields, DevelopHistoryToolCount } from '../../workers/photoSchema';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { developToolUseFromActivity, topDevelopToolUse } from '../developActivity';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const defaults = createDefaultFilters();

function history(
  counts: DevelopHistoryToolCount[], seconds60: number | null = null,
  seconds120: number | null = null, seconds300: number | null = null,
): Partial<DevelopHistoryFields> {
  return {
    develop_history_steps: counts.reduce((total, count) => total + count.individual_count + count.batch_count, 0),
    develop_history_tool_counts: counts,
    develop_history_seconds_60: seconds60,
    develop_history_seconds_120: seconds120,
    develop_history_seconds_300: seconds300,
  };
}

describe('recorded Develop activity', () => {
  let catalog: Awaited<ReturnType<typeof openAnalyticsCatalog>>;

  beforeAll(async () => {
    const encoder = createPhotoArrowAccumulator();
    const histories: Record<number, Partial<DevelopHistoryFields>> = {
      1: history([
        { tool: 'exposure', individual_count: 4, batch_count: 2 }, { tool: 'crop', individual_count: 1, batch_count: 0 },
      ], 8, 92, 92),
      2: history([{ tool: 'exposure', individual_count: 0, batch_count: 5 }], -8, Infinity, NaN),
      3: history([]),
      4: { develop_history_seconds_60: 30, develop_history_seconds_120: 30, develop_history_seconds_300: 30 },
      6: history([
        { tool: 'contrast', individual_count: 1, batch_count: 0 }, { tool: 'exposure', individual_count: 1, batch_count: 0 },
      ], null, 90, 310),
      12: history([{ tool: 'exposure', individual_count: 1, batch_count: 0 }], 10, 10, 10),
      // Only stills are eligible, even if a snapshot contains values on a video.
      14: history([{ tool: 'video', individual_count: 9, batch_count: 0 }], 30, 30, 30),
      17: history([{ tool: 'temperature', individual_count: 8, batch_count: 0 }], 6, 6, 6),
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
    expect(activity.timing).toEqual([
      { cutoff: 60, measured: 1, total: 8, median: 8 },
      { cutoff: 120, measured: 2, total: 182, median: 91 },
      { cutoff: 300, measured: 2, total: 402, median: 201 },
    ]);
    expect(await catalog.engine.queryEditTimeCutoffs(defaults)).toEqual({
      matching: activity.matching, covered: activity.covered, timing: activity.timing,
    });
    expect(activity.years).toMatchObject([
      { year: 2022, matching: 4, measured: 1, median: 92 },
      { year: 2023, matching: 2, measured: 1, median: 90 },
      { year: 2024, matching: 1, measured: 0, median: null },
    ]);
    const selected = await catalog.engine.queryDevelopActivity({ ...defaults, years: [2023], cameras: ['Nikon Z 6'] });
    expect(selected).toMatchObject({ matching: 1, covered: 1, timing: [
      { cutoff: 60, measured: 0, total: null, median: null },
      { cutoff: 120, measured: 1, total: 90, median: 90 },
      { cutoff: 300, measured: 1, total: 310, median: 310 },
    ] });
    expect(await catalog.engine.queryEditTimeCutoffs({ ...defaults, years: [2023], cameras: ['Nikon Z 6'], media: 'all' }))
      .toEqual({ matching: selected!.matching, covered: selected!.covered, timing: selected!.timing });
    expect(await catalog.engine.queryEditTimeCutoffs({ ...defaults, years: [2030] })).toMatchObject({ matching: 0, covered: 0 });
  });

  it('honours the virtual copy, media, and capture date filters across both views', async () => {
    const extended = await catalog.engine.queryDevelopActivity({ ...defaults,
      media: 'all', excludeInvalidDates: false, excludeVirtualCopies: false,
    });
    expect(extended).toMatchObject({ matching: 9, covered: 6, undated: 1 });
    expect(extended?.timing[1]).toMatchObject({ measured: 4, total: 198, median: 50 });
    expect(extended?.years).toMatchObject([
      { year: 2022, matching: 5, measured: 2, median: 51 },
      { year: 2023, matching: 2, measured: 1, median: 90 },
      { year: 2024, matching: 1, measured: 0, median: null },
    ]);
    expect(extended?.tools.some(tool => ['video', 'temperature'].includes(tool.tool))).toBe(false);
    expect(await catalog.engine.queryDevelopActivity({ ...defaults, media: 'videos' })).toMatchObject({
      matching: 0, covered: 0, years: [], tools: [],
    });
    expect(await catalog.engine.queryEditTimeCutoffs({ ...defaults, media: 'videos' })).toBeNull();
  });

  it('reproduces the annual median estimate and coverage in a Photos only data table', async () => {
    const { engine } = catalog;
    const config = {
      ...DEFAULT_EXPLORER_CONFIG, chartType: 'table', xDim: 'year', breakdownDim: 'none', metric: 'median_edit_seconds_120',
    } as const;
    const match = async (filters: typeof defaults) => {
      const years = (await engine.queryDevelopActivity(filters))?.years ?? [];
      const { rows } = await engine.queryExplorerPage(config, filters, 0);
      expect(rows.map(({ x_val, metric_val, eligible_count, row_count }) =>
        [x_val, metric_val, eligible_count, row_count])).toEqual(years.map(({ year, median, measured, matching }) =>
        [String(year), median, measured, matching]));
      return rows;
    };
    expect((await match(defaults)).at(-1)).toMatchObject({ x_val: '2024', metric_val: null, eligible_count: 0, row_count: 1 });
    const [fullyMeasured] = await match({ ...defaults, dateFrom: '2023-01-01', dateTo: '2023-12-31', cameras: ['Nikon Z 6'] });
    expect(fullyMeasured).toMatchObject({ x_val: '2023', metric_val: 90, eligible_count: 1, row_count: 1 });
  });

  it('recognizes history availability after replacing the raw table', async () => {
    const encoder = createPhotoArrowAccumulator();
    encoder.append({ ...createAnalyticsCatalog()[0], ...history([]) });
    const withHistory = encoder.finish();
    const current = tableFromIPC(withHistory);
    const names = current.schema.fields.map(field => field.name);
    const legacy = tableToIPC(current.select(names.filter(name => !name.startsWith('develop_history_'))));
    const incomplete = tableToIPC(current.select(names.filter(name => name !== 'develop_history_seconds_300')));
    const withoutTools = tableToIPC(current.select(names.filter(name => name !== 'develop_history_tool_counts')));
    const { engine, close } = await openAnalyticsCatalog(withHistory);
    try {
      expect(await engine.queryDevelopActivity(defaults)).toMatchObject({ matching: 1, covered: 1 });
      expect(await engine.queryEditTimeCutoffs(defaults)).toMatchObject({ matching: 1, covered: 1 });
      for (const bytes of [incomplete, legacy]) {
        await engine.loadFromArrowIPC(bytes, createDefaultCleanupRules());
        expect(await engine.queryDevelopActivity(defaults)).toBeNull();
        expect(await engine.queryEditTimeCutoffs(defaults)).toBeNull();
      }
      await engine.loadFromArrowIPC(withoutTools, createDefaultCleanupRules());
      expect(await engine.queryDevelopActivity(defaults)).toBeNull();
      expect(await engine.queryEditTimeCutoffs(defaults)).toMatchObject({ matching: 1, covered: 1 });
      await engine.loadFromArrowIPC(withHistory, createDefaultCleanupRules());
      expect(await engine.queryDevelopActivity(defaults)).toMatchObject({ matching: 1, covered: 1 });
      expect(await engine.queryEditTimeCutoffs(defaults)).toMatchObject({ matching: 1, covered: 1 });
    } finally {
      close();
    }
  });
});
