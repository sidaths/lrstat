import { expect, it } from 'vitest';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import type { ExplorerRow } from '../duckdbEngine';
import { explorerPointFilters } from '../explorerPointFilters';
import { indexGearBrands } from '../gearBrands';
import { createDefaultFilters } from '../sqlQueryBuilder';

const config: ExplorerChartConfig = {
  chartType: 'bar', xDim: 'camera', yDim: 'month', breakdownDim: 'none',
  metric: 'count', topN: 5, sortOrder: 'metric_desc', hideUnknown: false,
};
const row = (x_val: string, metric_val: number | null = 1): ExplorerRow => ({
  x_val, metric_val, series_val: 'Total', row_count: 1,
});
const brands = indexGearBrands([
  { kind: 'cameras', model: 'Shared name', brand: 'A' },
  { kind: 'cameras', model: 'Shared name', brand: 'B' },
  { kind: 'cameras', model: 'Single brand', brand: 'A' },
]);
function points(
  rows: ExplorerRow[], filters: Partial<GlobalFilters> = {}, chart: Partial<ExplorerChartConfig> = {},
) {
  return explorerPointFilters({ ...config, ...chart }, rows, { ...createDefaultFilters(), ...filters }, brands);
}

it('treats literal Other as a category and skips missing, synthetic and invisible bars', () => {
  const filters = points([
    row('Other'), row('Unknown'), row(''), row('  '), row('Null\0label'), row('No reading', null),
    row('Zero', 0), row('Infinite', Infinity), { ...row('Remaining series'), series_is_remainder: true },
  ], {}, { topMode: 'percentile' });
  expect([...filters!]).toEqual([['Other', { cameras: ['Other'] }]]);
});

it.each<Partial<ExplorerChartConfig>>([
  { breakdownDim: 'year' }, { breakdownDim: 'lens' }, { chartType: 'stacked_bar' },
  { chartType: 'line' }, { xDim: 'country' }, { xDim: 'year', metric: 'cumulative' },
  { xDim: 'year', metric: 'export_events' }, { xDim: 'year', metric: 'develop_actions' },
])('avoids filtering charts whose bars do not describe a single supported category (%j)', chart => {
  expect(points([row('Other')], {}, chart)).toBeUndefined();
});

it('narrows gear selections only when the replacement model was already entirely eligible', () => {
  const rows = [row('Shared name'), row('Single brand')];
  expect([...points(rows, { cameraBrands: ['A'] })!])
    .toEqual([['Single brand', { cameras: ['Single brand'] }]]);
  expect(points(rows, { cameraBrands: ['A', 'B'] })?.get('Shared name'))
    .toEqual({ cameras: ['Shared name'] });
  expect(points(rows, { cameraBrands: ['A'], cameras: ['Shared name'] })?.get('Shared name'))
    .toEqual({ cameras: ['Shared name'] });
  expect(points([row('Other')], { lenses: ['Other'] }, { xDim: 'lens' })?.size).toBe(0);
});

it('intersects exact dates and preserves the full precision of either bound', () => {
  const chart = { xDim: 'year' } as const;
  const years = [row('2023'), row('2024'), row('10000'), row('2024.5')];
  const filters = { dateFrom: '2023-10-01', dateTo: '2024-04-19' };
  expect([...points(years, filters, chart)!]).toMatchObject([
    ['2023', { dateFrom: '2023-10-01', dateTo: '2023-12-31' }],
    ['2024', { dateFrom: '2024-01-01', dateTo: '2024-04-19' }],
  ]);
  expect(points(years, { dateFrom: '2024-03-12', dateTo: '2024-03-19' }, chart)?.size).toBe(0);
  expect(points([row('2024')], { years: [2022, 2024] }, chart)?.get('2024'))
    .toMatchObject({ yearFrom: 2024, yearTo: 2024, years: [] });
});

it('offers capture date filtering only on the capture-year edit time bars', () => {
  const rows = [row('2024', 80)];
  expect(points(rows, {}, { xDim: 'edit_year', metric: 'total_edit_seconds' })).toBeUndefined();
  expect(points(rows, {}, { xDim: 'year', metric: 'total_edit_seconds' })?.get('2024'))
    .toMatchObject({ yearFrom: 2024, yearTo: 2024 });
});

it('narrows a capture date only when it belongs to the current date selection', () => {
  const chart = { xDim: 'capture_date' } as const;
  const dates = [row('2024-02-29'), row('2024-02-28'), row('2024-03-07'), row('2023-02-29')];
  expect([...points(dates, { dateFrom: '2024-02-29', dateTo: '2024-03-06' }, chart)!]).toMatchObject([
    ['2024-02-29', { dateFrom: '2024-02-29', dateTo: '2024-02-29', yearFrom: null, yearTo: null, years: [] }],
  ]);
  expect(points(dates, { dateFrom: '2024-02-29', dateTo: '2024-02-29' }, chart)?.size).toBe(0);
  expect(points(dates, { years: [2022, 2025] }, chart)?.size).toBe(0);
});

it('narrows saved Develop tools without broadening an existing edit filter', () => {
  const chart = { xDim: 'saved_develop_tool', chartType: 'table' } as const;
  const rows = [row('Global Exposure'), row('Local Texture'), row('Unknown')];
  expect([...points(rows, {}, chart)!].map(([name]) => name)).toEqual(['Global Exposure', 'Local Texture']);
  expect([...points(rows, { editFeatures: ['global_exposure', 'cropped'] }, chart)!]).toEqual([
    ['Global Exposure', { editFeatures: ['global_exposure'], editFeaturesMatchNone: false }],
  ]);
  expect(points(rows, { editStatus: 'edited' }, chart)).toBeUndefined();
});
