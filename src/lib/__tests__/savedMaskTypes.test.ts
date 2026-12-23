import { beforeAll, expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { SAVED_MASK_TYPES } from '../savedMaskTypes';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, parseUrlState } from '../urlState';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const filters = createDefaultFilters();
let engine: DuckDbEngine;

beforeAll(async () => {
  const [seed] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  // A saved mask may be indicated by either the broad flags or the types.
  const statuses = [
    [3, false, false],            // Subject and Sky, general flags absent
    [1 << 7, true, false],        // Linear Gradient
    [null, true, false],          // legacy mask
    [0, false, true],             // AI evidence with no type
    [(1 << 12) | 16, true, true], // Objects and an unmapped bit
    [0, false, false],
    [null, false, false],
  ] as const;
  statuses.forEach(([mask_type_bits, has_masks, has_ai_masks], i) => encoder.append({
    ...seed, id: i + 1, mask_type_bits, has_masks, has_ai_masks,
    activity_hours: [{ epoch_hour: 0, develop_actions: 2, export_events: 1 }],
  }));
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('keeps raw and inferred mask evidence together and counts each matching item once', async () => {
  const { editCounts } = await engine.queryFilterOptions(filters);
  expect(editCounts.features).toMatchObject({
    masks: 5, ai_masks: 3, mask_unknown: 3,
    mask_sky: 1, mask_subject: 1, mask_linear_gradient: 1, mask_objects: 1, mask_people: 0,
  });
  expect(await engine.queryDevelopStats(filters)).toMatchObject({ masks: 5, aiMasks: 3 });
  expect(await engine.queryFilterCount({ ...filters, editFeatures: ['mask_subject', 'mask_sky'] })).toBe(1);
  expect(await engine.queryFilterCount({ ...filters, editFeatures: ['mask_unknown', 'mask_objects'] })).toBe(3);
});

it('expands once per saved type and limits Unknown to masked items, including mixed statuses', async () => {
  const counts = await engine.queryHeatmap('year', 'saved_mask_type', 'count', filters, false);
  expect(counts.map(row => [row.x_val, row.y_val, row.metric_val])).toEqual([
    ['2022', 'Linear Gradient', 1], ['2022', 'Objects', 1], ['2022', 'Sky', 1],
    ['2022', 'Subject', 1], ['2022', 'Unknown', 3],
  ]);
  const breakdown = await engine.queryExplorer({
    chartType: 'bar', xDim: 'year', yDim: 'month', breakdownDim: 'saved_mask_type', metric: 'count',
    topMode: 'all', topN: 10, sortOrder: 'dim_asc', hideUnknown: true, showUnknownBreakdown: true,
  }, filters);
  expect(breakdown).toContainEqual({ x_val: '2022', series_val: 'Unknown', row_count: 3, metric_val: 3 });
  const events = await engine.queryHeatmap('year', 'saved_mask_type', 'develop_actions',
    { ...filters, editFeatures: ['mask_sky'] });
  expect(events.map(row => [row.x_val, row.y_val, row.metric_val])).toEqual([
    ['1970', 'Sky', 2], ['1970', 'Subject', 2],
  ]);
});

it('identifies each known status position and retains the mask filters in links', async () => {
  const [seed] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  for (let i = 0; i < 14; i++) {
    encoder.append({ ...seed, id: i + 1, mask_type_bits: 1 << i, has_masks: false, has_ai_masks: false,
      camera_raw: String(i + 1).padStart(2, '0') });
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  try {
    const cells = await catalog.engine.queryHeatmap('camera', 'saved_mask_type', 'count', filters, false);
    expect(cells.map(cell => cell.y_val)).toEqual([
      'Subject', 'Sky', 'Background', 'Landscape', 'Unknown', 'People', 'Brush',
      'Linear Gradient', 'Radial Gradient', 'Color Range', 'Luminance Range', 'Unknown', 'Objects', 'Unknown',
    ]);
  } finally {
    catalog.close();
  }
  const state = createNavigation();
  state.filters.editFeatures = [...SAVED_MASK_TYPES.map(type => type.key), 'mask_unknown' as const].sort();
  const result = parseUrlState(formatHash(state));
  expect(result.warning).toBe(false);
  expect(result.state.filters.editFeatures).toEqual(state.filters.editFeatures);
});
