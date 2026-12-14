import { expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

it('keeps lens model evidence and uses explicit user overrides in the cleanup table', async () => {
  const rawLenses = new Map([
    [1, 'E 28-75mm F2.8-2.8'],
    [2, '50.0 mm f/1.8'],
    [3, '100-400mm F5-6.3 DG DN OS | Contemporary 020'],
    [4, 'E 28-200mm F2.8-5.6 A071'],
    [5, 'FE 24-70mm F2.8 GM II'],
  ]);
  const encoder = createPhotoArrowAccumulator();
  for (const row of createAnalyticsCatalog()) {
    encoder.append({ ...row, lens_raw: rawLenses.get(row.id) ?? row.lens_raw });
  }
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const config: ExplorerChartConfig = {
      chartType: 'stacked_hbar', xDim: 'lens_brand', yDim: 'month', breakdownDim: 'lens',
      metric: 'count', topN: 10, sortOrder: 'dim_asc', hideUnknown: false,
    };
    const filters = { ...createDefaultFilters(), yearTo: 2022 };
    const rows = await engine.queryExplorer(config, filters);
    expect(rows.map(row => [row.x_val, row.series_val, row.row_count])).toEqual([
      ['Sigma', rawLenses.get(3), 1],
      ['Sony', rawLenses.get(5), 1],
      ['Tamron', rawLenses.get(4), 1],
      ['Unknown', rawLenses.get(2), 1],
      ['Unknown', rawLenses.get(1), 1],
    ]);

    const rules = createDefaultCleanupRules();
    rules.lens.aliases.push({ id: 'user-model', from: '50.0 mm f/1.8', to: 'My 50mm', enabled: true });
    rules.lensBrand.aliases.push({ id: 'user-brand', from: 'My 50mm', to: 'My Lens Brand', enabled: true });
    await engine.applyCleanupRules(rules);
    expect(await engine.queryExplorer(config, filters)).toContainEqual({
      x_val: 'My Lens Brand', series_val: 'My 50mm', metric_val: 1, row_count: 1,
    });
  } finally {
    close();
  }
});
