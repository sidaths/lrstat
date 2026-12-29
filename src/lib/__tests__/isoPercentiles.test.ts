import { beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const config: ExplorerChartConfig = {
  chartType: 'line', xDim: 'year', yDim: 'month', breakdownDim: 'none',
  metric: 'iso_p10', topN: 10, sortOrder: 'dim_asc', hideUnknown: true,
};
const filters = createDefaultFilters();
let engine: DuckDbEngine;

beforeAll(async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  let id = 1;
  for (const [year, readings] of [
    [2019, [100, 100, 200, 800, null, 0, -20]],
    [2020, [400]],
    [2021, [null, 0]],
    [2022, [200, 1000]],
    [2024, [320, 400]],
  ] as const) {
    for (const iso of readings) {
      encoder.append({
        ...photo, id: id++, iso, camera_raw: year === 2021 ? 'Camera without ISO' : 'Fixture camera',
        capture_time: `${year}-01-03T12:00:00`,
      });
    }
  }
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it.each([['iso_p10', 100, 280], ['iso_p90', 620, 920]] as const)(
  '%s interpolates positive raw readings and counts only measured items', async (metric, first, later) => {
    const rows = await engine.queryExplorer({ ...config, metric }, filters);
    expect(rows).toMatchObject([
      { x_val: '2019', metric_val: first, eligible_count: 4, row_count: 7 },
      { x_val: '2020', metric_val: 400, eligible_count: 1, row_count: 1 },
      { x_val: '2021', metric_val: null, eligible_count: 0, row_count: 2 },
      { x_val: '2022', metric_val: later, eligible_count: 2, row_count: 2 },
      { x_val: '2024', eligible_count: 2, row_count: 2 },
    ]);
  },
);

it('keeps an unmeasured breakdown and uses positive readings for its optional reference', async () => {
  const rows = await engine.queryExplorer({ ...config, breakdownDim: 'camera', median: 'y' }, filters);
  expect(rows.find(row => row.x_val === '2021')).toMatchObject({ metric_val: null, y_median: null });
  expect(rows.find(row => row.x_val === '2019')).toMatchObject({ metric_val: 100, y_median: 320 });
});
