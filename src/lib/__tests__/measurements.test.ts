import { beforeAll, describe, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { buildSeriesOption } from '../chartOptions';
import { createDefaultCleanupRules } from '../defaultCleanupRules';
import type { DuckDbEngine } from '../duckdbEngine';
import { formatMetricCell } from '../metrics';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const monthly: ExplorerChartConfig = {
  chartType: 'line', xDim: 'year_month', yDim: 'month', breakdownDim: 'none',
  metric: 'avg_iso', topN: 10, sortOrder: 'dim_asc', hideUnknown: true,
};

describe('photographic measurements', () => {
  const filters = createDefaultFilters();
  let engine: DuckDbEngine;

  beforeAll(async () => {
    const encoder = createPhotoArrowAccumulator();
    const rows = createAnalyticsCatalog();
    encoder.append(rows[0]); // 50 mm, Canon crop factor from the database
    encoder.append(rows[1]); // 35 mm, native equivalent of 55 mm
    encoder.append(rows[3]); // 35 mm, Nikon crop override of 2
    encoder.append({ ...rows[8], megapixels: null }); // Missing numeric EXIF
    encoder.append({ ...rows[9], camera_raw: 'Unidentified body' }); // 50 mm, no crop factor
    const catalog = await openAnalyticsCatalog(encoder.finish());
    engine = catalog.engine;
    const rules = createDefaultCleanupRules();
    rules.cropFactor.aliases.push({ id: 'test', from: 'NIKON Z 6', to: '2', enabled: true });
    await engine.applyCleanupRules(rules);
    return catalog.close;
  });

  it.each(['avg_iso', 'median_iso', 'avg_focal_length', 'avg_aperture', 'total_megapixels'] as const)(
    'keeps missing %s distinct from zero', async (metric) => {
      const rows = await engine.queryExplorer({ ...monthly, metric }, filters);
      expect(rows.find(r => r.x_val === '2023-11')).toMatchObject({ row_count: 1, metric_val: null });
    }
  );

  it('retains missing EXIF as a gap in a chart, while count gaps are zero', async () => {
    const rows = await engine.queryExplorer(monthly, filters);
    const chart = buildSeriesOption(monthly, rows, 'light') as { series: { data: unknown[] }[] };
    expect(chart.series[0].data).toEqual([200, 800, '-', 400]);
    const sparse = [
      { x_val: '2022', series_val: 'A', metric_val: 0, row_count: 1 },
      { x_val: '2023', series_val: 'B', metric_val: 1, row_count: 1 },
    ];
    for (const metric of ['pick_rate', 'rated_3_plus_rate', 'count'] as const) {
      const config = { ...monthly, metric };
      const option = buildSeriesOption(config, sparse, 'light') as { series: { data: unknown[] }[] };
      expect(option.series[0].data).toEqual([0, metric === 'count' ? 0 : '-']);
    }
  });

  it.each([
    ['avg_focal_length', 42.5], ['avg_focal_length_35mm', 55],
    ['avg_aperture', 3], ['avg_aperture_35mm', 8], ['avg_crop_factor', 1.5],
  ] as const)('uses the same source column as %s for a horizontal median', async (metric, expected) => {
    const rows = await engine.queryExplorer({ ...monthly, metric, median: 'y' }, filters);
    expect(new Set(rows.map(row => row.y_median))).toEqual(new Set([expected]));
  });

  it('accounts separately for native, database and override equivalents', async () => {
    const years = await engine.queryParameterAverages(filters);
    expect(years[0]).toMatchObject({
      year: 2022, photos: 3, avg_focal_length_35mm: 58.3,
      focal35Native: 1, focal35Database: 1, focal35Override: 1,
    });
    expect(years[2]).toMatchObject({
      year: 2024, avg_focal_length: 50, avg_focal_length_35mm: null,
      focal35Native: 0, focal35Database: 0, focal35Override: 0,
    });
    const rows = await engine.queryExplorer({ ...monthly, metric: 'avg_focal_length_35mm' }, filters);
    expect(rows.at(-1)).toMatchObject({ metric_val: null, row_count: 1 });
  });
});

it('rounds yearly aperture and ISO from the source to dashboard and Explorer precision', async () => {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  for (let i = 0; i < 20; i += 1) {
    encoder.append({ ...photo, id: i + 1, aperture: 1.746, iso: i < 9 ? 101 : 100 });
  }
  const { engine, close } = await openAnalyticsCatalog(encoder.finish());
  try {
    const filters = createDefaultFilters();
    const [year] = await engine.queryParameterAverages(filters);
    expect(year).toMatchObject({ year: 2022, photos: 20, avg_aperture: 1.7, avg_iso: 100 });

    const annual = { ...monthly, xDim: 'year' } as const;
    const [aperture] = await engine.queryExplorer({ ...annual, metric: 'avg_aperture' }, filters);
    const [iso] = await engine.queryExplorer(annual, filters);
    expect(formatMetricCell(aperture.metric_val, 'csv')).toBe('1.75');
    expect(formatMetricCell(iso.metric_val, 'csv')).toBe('100.5');
  } finally {
    await close();
  }
});
