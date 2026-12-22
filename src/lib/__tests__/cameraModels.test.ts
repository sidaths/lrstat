import { expect, it } from 'vitest';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

it('counts a model once across serial numbers and excludes Unknown from the model KPI', async () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  encoder.append({ ...photo, id: 1, camera_sn: 'A' });
  encoder.append({ ...photo, id: 2, camera_sn: 'B' });
  encoder.append({ ...photo, id: 3, camera_sn: 'C', camera_raw: 'Unknown', lens_raw: 'Unknown' });
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const filters = createDefaultFilters();
    expect(await engine.querySummaryKpis(filters)).toMatchObject({
      totalShots: 3, camerasCount: 1, cameraBrandsCount: 1, lensesCount: 1, lensBrandsCount: 1,
    });
    expect(await engine.querySummaryKpis({ ...filters, camerasMatchNone: true })).toMatchObject({
      totalShots: 0, cameraBrandsCount: 0, lensBrandsCount: 0, isoCount: 0, editedCount: 0,
    });
    const rows = await engine.queryExplorer({
      chartType: 'hbar', xDim: 'camera', yDim: 'lens', breakdownDim: 'none',
      metric: 'count', topN: 15, sortOrder: 'metric_desc', hideUnknown: true,
    }, filters);
    expect(rows.map(row => [row.x_val, row.row_count])).toEqual([['Canon EOS R5', 2]]);
  } finally {
    close();
  }
});
