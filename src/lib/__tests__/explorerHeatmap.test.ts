import { beforeAll, expect, it } from 'vitest';
import type { DuckDbEngine } from '../duckdbEngine';
import { DEFAULT_EXPLORER_CONFIG } from '../explorerOptions';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';
import { openAnalyticsCatalog } from './analyticsHarness';
import { heatmapDisplayAxes } from '../chartOptions';
import { explorerCsv } from '../explorerCsv';

const filters = createDefaultFilters();
const config = {
  ...DEFAULT_EXPLORER_CONFIG, chartType: 'heatmap', xDim: 'camera', yDim: 'month',
} as const;
let engine: DuckDbEngine;

beforeAll(async () => {
  const template = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  const groups = [
    ['A', 1, 1, 900, 1],
    ['A', 2, 8, 100, 0],
    ['B', 1, 1, 500, 1],
    ['B', 1, 1, 500, 0],
    ['B', 3, 4, 600, 1],
    ['C', 3, 1, null, 0],
    ['D', 12, 1, 300, 0],
  ] as const;
  let id = 0;
  for (const [camera_raw, month, count, iso, pick] of groups) {
    for (let i = 0; i < count; i++) {
      const date = `2024-${String(month).padStart(2, '0')}-01`;
      encoder.append({ ...template[0], id: ++id, camera_raw, month, year: 2024, capture_time: `${date}T10:00:00`,
        iso, pick });
    }
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('selects both margins before intersecting their sparse cells', async () => {
  const grid = await engine.queryExplorerHeatmap({
    ...config, heatmapXLimit: 1, heatmapXOrder: 'metric_desc', heatmapYLimit: 1, heatmapYOrder: 'dim_desc',
  }, filters);
  expect(grid).toEqual({ xs: ['A'], ys: ['Dec'], cells: [] });

  const view = { ...config, metric: 'pct', heatmapXLimit: 2, heatmapXOrder: 'metric_desc', heatmapYLimit: 2,
    heatmapYOrder: 'metric_desc' } as const;
  const shares = await engine.queryExplorerHeatmap(view, filters);
  expect(shares).toEqual({
    xs: ['A', 'B'], ys: ['Feb', 'Mar'],
    cells: [
      { x_val: 'A', y_val: 'Feb', row_count: 8, metric_val: 66.67, denominator_count: 12 },
      { x_val: 'B', y_val: 'Mar', row_count: 4, metric_val: 33.33, denominator_count: 12 },
    ],
  });
  const csv = explorerCsv(view, shares.cells.map(cell => ({ ...cell, series_val: cell.y_val })), filters.media);
  expect(csv).toContain('"A","Feb",66.67,8,photos,,12,all_cells');
});

it.each([['pick_rate', 50], ['median_iso', 500], ['avg_iso', 500]] as const)(
  'uses raw observations to rank %s and preserves the selected cell reading', async (metric, value) => {
    const grid = await engine.queryExplorerHeatmap({
      ...config, metric, heatmapXLimit: 1, heatmapXOrder: 'metric_desc', heatmapYLimit: 1,
    }, filters);
    expect(grid.xs).toEqual(['B']);
    expect(grid.ys).toEqual(['Jan']);
    expect(grid.cells).toMatchObject([{ x_val: 'B', y_val: 'Jan', metric_val: value, row_count: 2 }]);
  },
);

it('uses natural order to break frequency ties and keeps unmeasured cells', async () => {
  const grid = await engine.queryExplorerHeatmap({
    ...config, metric: 'median_iso', heatmapXOrder: 'frequency_asc', heatmapXLimit: 1,
  }, filters);
  expect(grid.xs).toEqual(['C']);
  expect(grid.cells).toEqual([{ x_val: 'C', y_val: 'Mar', metric_val: null, row_count: 1, eligible_count: 0 }]);
});

it('keeps an uncapped legacy axis complete and applies bucket order only when selected', async () => {
  const all = await engine.queryExplorerHeatmap({ ...config, topN: 1, sortOrder: 'metric_desc' }, filters);
  expect(all.xs).toEqual(['A', 'B', 'C', 'D']);
  expect(heatmapDisplayAxes(config, all).ys).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  const limit = { ...config, heatmapYLimit: 2, heatmapYOrder: 'dim_desc' } as const;
  const grid = await engine.queryExplorerHeatmap(limit, filters);
  expect(heatmapDisplayAxes(limit, grid).ys).toEqual(['Dec', 'Mar']);
});

it.each(['avg_iso', 'pct', 'pick_rate'] as const)(
  'orders uncapped %s axes independently and agrees with an inclusive limit', async metric => {
    const view = { ...config, metric, heatmapXOrder: 'dim_desc' } as const;
    const grid = await engine.queryExplorerHeatmap(view, filters);
    // December appears first in the cell stream but remains last on Y.
    expect(grid.cells[0]).toMatchObject({ x_val: 'D', y_val: 'Dec' });
    expect(grid.xs).toEqual(['D', 'C', 'B', 'A']);
    expect(grid.ys).toEqual(['Jan', 'Feb', 'Mar', 'Dec']);
    expect(grid).toEqual(await engine.queryExplorerHeatmap({ ...view, heatmapYLimit: 20 }, filters));
  },
);
