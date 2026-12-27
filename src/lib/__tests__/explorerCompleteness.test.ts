import { beforeAll, expect, it } from 'vitest';
import type { ExplorerChartConfig } from '../../types/photo';
import { createPhotoArrowAccumulator } from '../../workers/photoArrow';
import type { DuckDbEngine } from '../duckdbEngine';
import { createDefaultFilters } from '../sqlQueryBuilder';
import { openAnalyticsCatalog } from './analyticsHarness';
import { createAnalyticsCatalog } from './fixtures/analyticsCatalog';

const table: ExplorerChartConfig = {
  chartType: 'table', xDim: 'city', yDim: 'month', breakdownDim: 'none',
  metric: 'count', topN: 2, sortOrder: 'metric_desc', hideUnknown: true,
};
const filters = { ...createDefaultFilters(), minRating: 3 };
const cities = Array.from({ length: 201 }, (_, i) => `City ${String(i + 1).padStart(3, '0')}`);
let engine: DuckDbEngine;

beforeAll(async () => {
  const encoder = createPhotoArrowAccumulator();
  const photo = createAnalyticsCatalog()[0];
  let id = 1;
  function add(city: string, camera: string, rating: number) {
    encoder.append({
      ...photo, id: id++, city, camera_raw: camera, rating,
      capture_time: `2023-${['12', '03', '01'][id % 3]}-10T12:00:00`,
      country_raw: city.replace('City', 'Country'),
    });
  }
  // The five-star filter isolates exactly 51 cities. The last has two
  // additional cameras that must both count towards the same Other row.
  cities.forEach((city, index) => {
    add(city, 'Camera A', index < 51 ? 5 : 3);
    if (index < 51) add(city, 'Camera B', 5);
  });
  add(cities[50], 'Camera C', 5);
  add(cities[50], 'Camera D', 5);
  add('', 'Camera A', 5);
  add('Filtered', 'Camera A', 1);
  const catalog = await openAnalyticsCatalog(encoder.finish());
  engine = catalog.engine;
  return catalog.close;
});

it.each(['metric_asc', 'metric_desc'] as const)(
  'returns all 201 cities with stable ties under %s', async sortOrder => {
    const rows = await engine.queryExplorer({ ...table, sortOrder }, filters);
    const byCount = [cities.slice(51), cities.slice(0, 50), [cities[50]]];
    if (sortOrder === 'metric_desc') byCount.reverse();
    expect(rows.map(row => row.x_val)).toEqual(byCount.flat());
    expect(rows.reduce((total, row) => total + row.row_count, 0)).toBe(254);
  }
);

it('applies global filters and Hide Unknown independently of table size', async () => {
  const rows = await engine.queryExplorer({
    ...table, hideUnknown: false, sortOrder: 'dim_desc',
  }, filters);
  expect(rows.map(row => row.x_val)).toEqual(['Unknown', ...cities.slice().reverse()]);
});

it('ranks camera series without dropping any cities from the filtered table', async () => {
  const rows = await engine.queryExplorer({
    ...table, breakdownDim: 'camera', sortOrder: 'dim_asc',
  }, { ...filters, minRating: 5 });
  expect(rows.map(row => [row.x_val, row.series_val, row.row_count])).toEqual([
    ...cities.slice(0, 50).flatMap(city => [[city, 'Camera A', 1], [city, 'Camera B', 1]]),
    [cities[50], 'Other', 2], [cities[50], 'Camera A', 1], [cities[50], 'Camera B', 1],
  ]);
});

it('returns every known country when the world map has no category limit', async () => {
  const rows = await engine.queryExplorer({
    ...table, chartType: 'world_map', xDim: 'country', sortOrder: 'dim_asc',
  }, filters);
  expect(rows.map(row => row.x_val)).toEqual(cities.map(city => city.replace('City', 'Country')));
});

it('keeps an explicit Top 2 on ranked bars even when the table has more rows', async () => {
  const rows = await engine.queryExplorer({ ...table, chartType: 'hbar' }, filters);
  expect(rows.map(row => [row.x_val, row.metric_val])).toEqual([['City 051', 4], ['City 001', 2]]);
});

it.each(['none', 'camera'] as const)('pages sorted groups after computing shares by %s', async breakdownDim => {
  const query = { ...table, breakdownDim, metric: 'pct' } as const;
  const all = await engine.queryExplorer(query, filters);
  const first = await engine.queryExplorerPage(query, filters, 0);
  const second = await engine.queryExplorerPage(query, filters, 1);
  expect(first.totalRows).toBe(all.length);
  expect(second.totalRows).toBe(all.length);
  expect(first.rows).toHaveLength(200);
  expect([...first.rows, ...second.rows]).toEqual(all);
});

it('sorts all table groups before paging and uses chart order for ties', async () => {
  const query = { filters: {}, sort: { column: 'metric', direction: 'ascending' } } as const;
  const first = await engine.queryExplorerPage(table, filters, 0, query);
  const second = await engine.queryExplorerPage(table, filters, 1, query);
  expect(first.totalRows).toBe(201);
  expect(first.rows).toHaveLength(200);
  expect(first.rows[0]).toMatchObject({ x_val: 'City 052', metric_val: 1 });
  expect(first.rows[199]).toMatchObject({ x_val: 'City 050', metric_val: 2 });
  expect(second.rows).toMatchObject([{ x_val: 'City 051', metric_val: 4 }]);
});

it('combines column filters on grouped results after shares and remainder labels are set', async () => {
  const config = { ...table, metric: 'pct', breakdownDim: 'camera' } as const;
  const result = await engine.queryExplorerPage(config, filters, 0, {
    filters: { category: 'city 05', series: 'OTHER', metric: '>= 50%', population: '> 1' },
    sort: { column: 'series', direction: 'descending' },
  });
  expect(result).toEqual({
    rows: [{ x_val: 'City 051', series_val: 'Other', series_is_remainder: true, metric_val: 50, row_count: 2, denominator_count: 4 }],
    totalRows: 1,
  });
  const empty = await engine.queryExplorerPage(config, filters, 0, {
    filters: { category: "' OR TRUE --", metric: '> 0' },
  });
  expect(empty).toEqual({ rows: [], totalRows: 0 });
});

it('sorts formatted calendar dimensions chronologically', async () => {
  const config = { ...table, xDim: 'month' } as const;
  const page = await engine.queryExplorerPage(config, filters, 0, {
    filters: {}, sort: { column: 'category', direction: 'ascending' },
  });
  expect(page.rows.map(row => row.x_val)).toEqual(['Jan', 'Mar', 'Dec']);
  expect(page.totalRows).toBe(3);
});
