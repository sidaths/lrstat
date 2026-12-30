import { tableFromIPC, tableToIPC } from 'apache-arrow';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DimensionKey } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DevelopHistoryToolCount, NormalizedPhotoRow } from '../../workers/photoSchema';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { developToolUseFromActivity, topDevelopToolUse } from '../developActivity';
import { isDevelopToolUseDimension } from '../developToolUseDimensions';
import { DIMENSIONS, DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog, openSnapshot } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const filters = createDefaultFilters();
const tool = (key: string, individual_count = 1, batch_count = 0): DevelopHistoryToolCount =>
  ({ tool: key, individual_count, batch_count });
const history = (counts: DevelopHistoryToolCount[]): Partial<NormalizedPhotoRow> => ({
  develop_history_steps: counts.reduce((sum, row) => sum + row.individual_count + row.batch_count, 0),
  develop_history_tool_counts: counts,
});

function toolUseFixture() {
  const encoder = createPhotoArrowAccumulator();
  const overrides: Record<number, Partial<NormalizedPhotoRow>> = {
    1: { shoot_name: 'Coast', xmp_exposure_bias_ev: 2 / 3, keywords: ['Many', 'Many', 'Other', 'Third'], ...history([
      tool('exposure', 50), tool('exposure', 15), tool('contrast'), tool('crop'), tool('shadows'), tool('texture'),
      tool('vibrance'), tool('white_balance'),
    ]) },
    2: { shoot_name: 'Coast', xmp_exposure_bias_ev: 0, keywords: ['Many'], ...history([tool('clarity'), tool('denoise', 0, 4)]) },
    3: { shoot_name: 'Coast', ...history([]) },
    4: { shoot_name: 'Coast', develop_history_tool_counts: [tool('highlights', 20)] },
    6: { shoot_name: 'Hills', keywords: ['Many'], ...history([tool('clarity'), tool('denoise', 0, 2)]) },
    7: { shoot_name: 'Hills' },
    9: { shoot_name: 'Hills' },
    10: { shoot_name: 'Forest' },
    12: { shoot_name: 'Coast', ...history([tool('crop')]) },
    14: { shoot_name: 'Coast', ...history([tool('video_history')]) },
    17: { shoot_name: '', ...history([tool('a_undated')]) },
  };
  for (const row of createAnalyticsCatalog().filter(row => row.id in overrides)) {
    encoder.append({ ...row, ...overrides[row.id] });
  }
  return encoder.finish();
}

describe('recorded Develop tool use by capture group', () => {
  let catalog: Awaited<ReturnType<typeof openAnalyticsCatalog>>;
  beforeAll(async () => { catalog = await openAnalyticsCatalog(toolUseFixture()); });
  afterAll(() => catalog?.close());

  it('keeps counts per photo, ranks six tools across years and reranks ties when batches count', async () => {
    const { engine } = catalog;
    const data = (await engine.queryDevelopToolUse(filters, 'year', true))!;
    expect(data).toMatchObject({ matching: 8, covered: 4, undated: 0, groups: [
      { group: '2022', matching: 4, covered: 3 },
      { group: '2023', matching: 3, covered: 1 },
      { group: '2024', matching: 1, covered: 0 },
    ] });
    const outside = topDevelopToolUse(data, false);
    expect(outside.map(({ key }) => key)).toEqual(['clarity', 'contrast', 'crop', 'exposure', 'shadows', 'texture']);
    expect(outside.find(row => row.key === 'exposure')?.counts).toEqual([1, 0, null]);
    const including = topDevelopToolUse(data, true);
    expect(including.map(({ key }) => key)).toEqual(['clarity', 'denoise', 'contrast', 'crop', 'exposure', 'shadows']);
    expect(including.find(row => row.key === 'denoise')?.counts).toEqual([1, 1, null]);
  });

  it('reuses clean Explorer group labels for camera, lens, shoot and ISO with shared filters', async () => {
    const { engine } = catalog;
    for (const xDim of ['camera', 'lens', 'shoot_name', 'iso_bucket'] as const) {
      const actual = (await engine.queryDevelopToolUse(filters, xDim, true))!;
      const rows = await engine.queryExplorer({ ...DEFAULT_EXPLORER_CONFIG, xDim, breakdownDim: 'none',
        chartType: 'table', topMode: 'all' }, filters);
      expect(actual.groups.map(({ group, matching }) => [group, matching])).toEqual(rows.map(row => [row.x_val, row.row_count]));
    }
    expect(await engine.queryDevelopToolUse({ ...filters, cameras: ['Canon EOS R5'], years: [2022],
      shootNames: ['Coast'] }, 'lens', true)).toMatchObject({ matching: 2, covered: 2, groups: [
      { matching: 2, covered: 2 },
    ] });
    const iso = (await engine.queryDevelopToolUse(filters, 'iso_bucket', false))!;
    expect(iso.groups.at(-1)).toEqual({ group: 'Unknown', matching: 1, covered: 0 });
  });

  it('deduplicates overlapping labels for ranking and counts each photo once per group', async () => {
    const { engine } = catalog;
    const data = (await engine.queryDevelopToolUse(filters, 'keyword', false))!;
    expect(data.groups).toEqual([
      { group: 'Many', matching: 3, covered: 3 },
      { group: 'Other', matching: 1, covered: 1 },
      { group: 'Third', matching: 1, covered: 1 },
      { group: 'Unknown', matching: 5, covered: 1 },
    ]);
    expect(topDevelopToolUse(data, false)[0]).toMatchObject({ key: 'clarity', counts: [2, 0, 0, 0] });
    expect(topDevelopToolUse(data, false).find(row => row.key === 'exposure')?.counts).toEqual([1, 1, 1, 0]);
    const selected = (await engine.queryDevelopToolUse({ ...filters, keywords: ['Many'] }, 'keyword', true))!;
    expect(selected).toMatchObject({ matching: 3, covered: 3, groups: data.groups.slice(0, 3) });
  });

  it('uses the selected media, virtual-copy and invalid-date filters before grouping', async () => {
    const { engine } = catalog;
    const expanded = { ...filters, media: 'all', excludeVirtualCopies: false, excludeInvalidDates: false } as const;
    const known = (await engine.queryDevelopToolUse(expanded, 'capture_year', true))!;
    expect(known).toMatchObject({ matching: 10, covered: 6, undated: 1 });
    expect(known.groups[0]).toEqual({ group: '2022', matching: 5, covered: 4 });
    expect(topDevelopToolUse(known, true).some(row => row.key === 'a_undated')).toBe(false);
    const all = (await engine.queryDevelopToolUse(expanded, 'capture_year', false))!;
    expect(all.groups.at(-1)).toEqual({ group: 'Unknown', matching: 1, covered: 1 });
    expect(topDevelopToolUse(all, true).some(row => row.key === 'a_undated')).toBe(true);
    expect(all.totals.some(row => row.tool === 'video_history')).toBe(false);
    expect(await engine.queryDevelopToolUse({ ...expanded, media: 'videos' }, 'year', false)).toMatchObject({
      matching: 0, covered: 0, groups: [], tools: [], totals: [],
    });
  });

  it('excludes the zero compensation group and shows missing compensation only when requested', async () => {
    const { engine } = catalog;
    const known = (await engine.queryDevelopToolUse(filters, 'nonzero_compensation_thirds', true))!;
    expect(known).toMatchObject({ matching: 8, covered: 4, groups: [
      { group: '+0.67', matching: 1, covered: 1 },
    ] });
    expect(topDevelopToolUse(known, false).some(row => row.key === 'clarity')).toBe(false);
    const all = (await engine.queryDevelopToolUse(filters, 'nonzero_compensation_thirds', false))!;
    expect(all.groups).toEqual([...known.groups, { group: 'Unknown', matching: 6, covered: 2 }]);
    expect(topDevelopToolUse(all, false).find(row => row.key === 'clarity')?.counts).toEqual([0, 1]);
  });

  it('runs all offered dimension queries and rejects an event dimension', async () => {
    for (const dimension of DIMENSIONS.filter(isDevelopToolUseDimension)) {
      expect(await catalog.engine.queryDevelopToolUse(filters, dimension, false)).toMatchObject({ matching: 8 });
    }
    await expect(catalog.engine.queryDevelopToolUse(filters, 'develop_tool', true)).rejects.toThrow(/grouping/i);
    await expect(catalog.engine.queryDevelopToolUse(filters, 'typo' as DimensionKey, true)).rejects.toThrow(/grouping/i);
  });
});

it('reproduces the bundled dashboard table in Explorer for both batch settings', async () => {
  const { engine, close } = await openSnapshot();
  try {
    for (const active of [filters, { ...filters, cameras: ['Sony α7R III'] }]) {
      const activity = (await engine.queryDevelopActivity(active))!;
      expect(activity.covered).toBeGreaterThan(0);
      const expected = developToolUseFromActivity(activity);
      const actual = (await engine.queryDevelopToolUse(active, 'year', true))!;
      expect(actual).toMatchObject({ matching: expected.matching, covered: expected.covered,
        undated: expected.undated, groups: expected.groups });
      for (const includeBatches of [false, true]) {
        expect(topDevelopToolUse(actual, includeBatches)).toEqual(topDevelopToolUse(expected, includeBatches));
      }
    }
  } finally {
    close();
  }
});

it('recognizes snapshots that contain tool summaries without timing fields and returns null without tool history', async () => {
  const bytes = toolUseFixture();
  const raw = tableFromIPC(bytes);
  const names = raw.schema.fields.map(field => field.name);
  const toolsOnly = tableToIPC(raw.select(names.filter(name => !name.startsWith('develop_history_seconds_'))));
  const legacy = tableToIPC(raw.select(names.filter(name => !name.startsWith('develop_history_'))));
  const { engine, close } = await openAnalyticsCatalog(toolsOnly);
  try {
    expect(await engine.queryDevelopToolUse(filters, 'year', true)).toMatchObject({ matching: 8, covered: 4 });
    await engine.loadFromArrowIPC(legacy, createDefaultCleanupRules());
    expect(await engine.queryDevelopToolUse(filters, 'year', true)).toBeNull();
  } finally {
    close();
  }
});
