import { beforeAll, expect, it } from 'vitest';
import { buildSeriesOption, formatChartDataSummary } from '../chartOptions';
import type { DuckDbEngine } from '../duckdbEngine';
import { EXPLORER_PRESETS } from '../explorerPresets';
import { countUnit, denominatorScope, displayMetricConfig, stackShareRows } from '../metricPresentation';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const filters = createDefaultFilters();
const { config } = EXPLORER_PRESETS.find(p => p.label === 'Focal Coverage by Camera')!;
let engine: DuckDbEngine;

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  const [photo] = createAnalyticsCatalog();
  encoder.append({ ...photo, lens_raw: 'Test 24-85mm f/2.8 Macro IS' });
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it('uses focal band memberships for the 100% bar, table and download', async () => {
  const counts = await engine.queryExplorer(config, filters);
  const rows = stackShareRows(counts);
  const shares = displayMetricConfig(config);
  expect(shares.metric).toBe('pct');
  expect(rows).toEqual(await engine.queryExplorer(shares, filters));
  expect(rows).toHaveLength(3);
  expect(rows.every(r => r.row_count === 1 && r.denominator_count === 3 && r.metric_val === 33.33)).toBe(true);
  expect(countUnit(config, filters.media)).toBe('focal band memberships');
  expect(denominatorScope(shares)).toBe('within_camera');
  expect(formatChartDataSummary(config, rows)).toContain('share of focal band memberships');
  const option = buildSeriesOption(config, counts, 'dark');
  const tooltip = option.tooltip as { formatter: (params: unknown) => string };
  const html = tooltip.formatter(rows.map(r => ({
    seriesName: r.series_val, axisValue: r.x_val, value: r.metric_val,
  })));
  expect(html).not.toContain('1 of 3');
  expect(html).toContain('>100%<');
  expect(html).toContain('33.33%');
  expect(html).not.toContain('photos');
});

it('counts all six pairs for one lens spanning three bands with two traits', async () => {
  const paired = { ...config, xDim: 'lens_focal_coverage', breakdownDim: 'lens_trait', metric: 'count' } as const;
  const rows = await engine.queryExplorer(paired, filters);
  expect(rows).toHaveLength(6);
  expect(rows.every(row => row.row_count === 1 && row.metric_val === 1)).toBe(true);
  expect(countUnit(paired, 'all')).toBe('focal band–lens trait pairs');
  expect(countUnit({ ...paired, chartType: 'heatmap', yDim: 'lens_trait' }, 'photos'))
    .toBe('focal band–lens trait pairs');
});
