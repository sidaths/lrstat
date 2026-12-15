import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

describe('Explorer percentages before category limits', () => {
  let engine: DuckDbEngine;
  const filters = { ...createDefaultFilters(), minRating: 3 };
  const config: ExplorerChartConfig = {
    chartType: 'bar', xDim: 'camera', yDim: 'month', breakdownDim: 'none',
    metric: 'pct', topN: 3, sortOrder: 'metric_desc', hideUnknown: true,
  };

  beforeAll(async () => {
    const photo = createAnalyticsCatalog()[0];
    const encoder = createPhotoArrowAccumulator();
    const cameras = ['A', 'A', 'A', 'A', 'B', 'B', 'B', 'C', 'C', 'D', 'Unknown', 'A'];
    cameras.forEach((camera, i) => {
      encoder.append({
        ...photo, id: i + 1, camera_raw: camera, rating: i === cameras.length - 1 ? 1 : 4,
        keywords: ['Travel', camera],
      });
    });
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    return catalog.close;
  });

  it.each([
    { hideUnknown: true, topPercentile: 90, shares: [40, 30, 20] },
    { hideUnknown: false, topPercentile: 80, shares: [36.36, 27.27, 18.18] },
  ])('keeps the same shares under both limits with hideUnknown=$hideUnknown', async ({
    hideUnknown, topPercentile, shares,
  }) => {
    // The filter drops the last A. Hiding Unknown changes the denominator from 11 to 10.
    for (const topMode of ['count', 'percentile'] as const) {
      const rows = await engine.queryExplorer({ ...config, hideUnknown, topMode, topPercentile }, filters);
      expect(rows.map(r => [r.x_val, r.row_count, r.metric_val])).toEqual([
        ['A', 4, shares[0]], ['B', 3, shares[1]], ['C', 2, shares[2]],
      ]);
    }
  });

  it('retains all keyword memberships when the displayed category covers half of them', async () => {
    const rows = await engine.queryExplorer({
      ...config, xDim: 'keyword', topMode: 'percentile', topPercentile: 50, hideUnknown: false,
    }, filters);
    expect(rows).toEqual([{ x_val: 'Travel', series_val: 'Total', row_count: 11, metric_val: 50, denominator_count: 22 }]);
  });
});
