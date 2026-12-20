import { expect, it } from 'vitest';
import { LENS_SPEED_CLASSES_CONFIG, LENS_TYPES_CONFIG } from '../../components/dashboards/gearStats';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { classifyLensSpeed } from '../lensSpecsParser';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, parseUrlState } from '../urlState';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

it('keeps known lens types and speeds in Gear and Explorer when the other field is missing', async () => {
  const [base] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  encoder.append({ ...base, id: 1, lens_raw: 'Manual field zoom', focal_length: 24, aperture: null });
  encoder.append({ ...base, id: 2, lens_raw: 'Manual field zoom', focal_length: 85, aperture: null });
  encoder.append({ ...base, id: 3, lens_raw: 'Adapted optic f/2.8', focal_length: null });
  encoder.append({ ...base, id: 4, lens_raw: 'Unknown', focal_length: null, aperture: null });
  const filters = createDefaultFilters();
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const speed = classifyLensSpeed(2.8);
    const cases: [ExplorerChartConfig, string, number, Partial<GlobalFilters>][] = [
      [LENS_TYPES_CONFIG, 'Zoom', 2, { lensTypes: ['Zoom'] }],
      [LENS_SPEED_CLASSES_CONFIG, speed, 1, { lensSpeedClasses: [speed] }],
    ];
    for (const [config, label, count, clickFilter] of cases) {
      const rows = await engine.queryExplorer(config, filters);
      expect(rows).toEqual([{ x_val: label, series_val: 'Unknown', row_count: count, metric_val: count }]);
      const clicked = await engine.queryFilterCount({ ...filters, ...clickFilter });
      expect(clicked).toBe(count);
      const hash = formatHash({ ...createNavigation(), tab: 'explorer', explorer: config });
      const { state, warning } = parseUrlState(hash);
      expect(warning).toBe(false);
      expect(await engine.queryExplorer(state.explorer, filters)).toEqual(rows);
    }
  } finally {
    close();
  }
});
