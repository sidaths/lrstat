import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { SAVED_DEVELOP_TOOLS_CONFIG } from '../explorerPresets';
import { SAVED_DEVELOP_TOOLS } from '../savedDevelopTools';
import { selectChartView } from '../chartViews';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, parseUrlState } from '../urlState';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const defaults = createDefaultFilters();
const exposure = SAVED_DEVELOP_TOOLS.find(tool => tool.id === 'global_exposure')!;
const hue = SAVED_DEVELOP_TOOLS.find(tool => tool.id === 'global_hue_red')!;
const texture = SAVED_DEVELOP_TOOLS.find(tool => tool.id === 'local_texture')!;
let engine: DuckDbEngine;

beforeAll(async () => {
  const [seed] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const settings = [
    [exposure.bit, hue.bit, texture.bit, false, false],
    [0, 0, 0, false, false],
    [null, null, null, false, false],
    [exposure.bit, 0, null, false, false],
    [0, 0, texture.bit, false, true],
    [exposure.bit, 0, texture.bit, true, false],
  ] as const;
  settings.forEach(([global1, global2, local, is_video, is_virtual_copy], i) => encoder.append({
    ...seed, id: i + 1, is_video, is_virtual_copy,
    [exposure.column]: global1, [hue.column]: global2, [texture.column]: local,
    activity_hours: [{ epoch_hour: 0, develop_actions: 2, export_events: 1 }],
  }));
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('filters saved tool memberships without changing edit status and excludes video bits', async () => {
  const filters = { ...defaults, media: 'all' as const };
  const { editCounts } = await engine.queryFilterOptions(filters);
  expect(editCounts.features).toMatchObject({ global_exposure: 2, global_hue_red: 1, local_texture: 1 });
  expect(await engine.queryFilterCount({ ...filters, editFeatures: ['global_exposure', 'local_texture'] })).toBe(2);
  expect(await engine.queryFilterCount({
    ...filters, excludeVirtualCopies: false, editFeatures: ['global_exposure', 'local_texture'],
  })).toBe(3);
  expect((await engine.queryDevelopStats(filters)).savedDevelopCoverage).toEqual({
    stills: 4, complete: 2, partial: 1,
  });
});

it('omits neutral-only settings and includes incomplete readings alongside known tools', async () => {
  const config = selectChartView(SAVED_DEVELOP_TOOLS_CONFIG, 1);
  const { rows, totalRows } = await engine.queryExplorerPage(config, defaults, 0);
  expect(totalRows).toBe(4);
  expect(new Map(rows.map(row => [row.x_val, row.row_count]))).toEqual(new Map([
    ['Global Exposure', 2], ['Global Red Hue', 1], ['Local Texture', 1], ['Unknown', 2],
  ]));
  const events = await engine.queryHeatmap('year', 'saved_develop_tool', 'develop_actions',
    { ...defaults, editFeatures: ['local_texture'] });
  expect(events.map(({ x_val, y_val, metric_val }) => [x_val, y_val, metric_val])).toEqual([
    ['1970', 'Global Exposure', 2], ['1970', 'Global Red Hue', 2], ['1970', 'Local Texture', 2],
  ]);
  expect(await engine.queryHeatmap('year', 'saved_develop_tool', 'count', { ...defaults, media: 'videos' }, false))
    .toEqual([]);
});

it('keeps the saved Develop tool view and every tool key in links', () => {
  const state = createNavigation();
  state.tab = 'explorer';
  state.explorer = selectChartView(SAVED_DEVELOP_TOOLS_CONFIG, 1);
  state.filters.editFeatures = SAVED_DEVELOP_TOOLS.map(tool => tool.id).sort();
  const { state: reopened, warning } = parseUrlState(formatHash(state));
  expect(warning).toBe(false);
  expect(reopened.filters.editFeatures).toEqual(state.filters.editFeatures);
  expect(reopened.explorer.xDim).toBe('saved_develop_tool');
  expect(reopened.explorer.viewSwitch?.active).toBe(1);
});
