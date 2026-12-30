import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { explorerCsv } from '../../lib/explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../../lib/explorerOptions';
import type { ExplorerViewConfig } from '../../types/photo';
import { ExplorerTable } from '../ExplorerTable';

const config = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'table' as const, breakdownDim: 'none' as const };

const firstPage = { label: 'Underlying data' };

const headers = (html: string) => Array.from(html.matchAll(/<th [^>]*aria-label="([^"]+)"/g), match => match[1]);

it.each([
  ['photos', 'Photo Count'],
  ['videos', 'Video Count'],
  ['all', 'Item Count'],
] as const)('renders one count for %s and omits the single-series Total column', (media, countLabel) => {
  const html = renderToStaticMarkup(createElement(ExplorerTable, {
    ...firstPage,
    config: { ...config, xDim: 'year', metric: 'count' }, media,
    rows: [{ x_val: '2026', series_val: 'Total', metric_val: 18, row_count: 18 }],
  }));
  expect(headers(html)).toEqual(['Year', countLabel]);
  expect(html).toContain('<td>2026</td><td class="num">18</td></tr>');
});

it('renders a measurement and its media count using the shared headings', () => {
  const html = renderToStaticMarkup(createElement(ExplorerTable, {
    ...firstPage,
    config: { ...config, xDim: 'month', breakdownDim: 'camera_brand', metric: 'avg_focal_length' },
    media: 'all',
    rows: [{ x_val: 'January', series_val: 'Sony', metric_val: null, row_count: 4, eligible_count: 0 }],
  }));
  expect(headers(html)).toEqual(['Month of Year', 'Camera Brand', 'Average Focal Length (Actual)', 'Items measured']);
  expect(html).toContain('aria-label="Sort by Avg Focal Length (Actual)" title="Sort Average Focal Length (Actual) ascending"');
  expect(html).toContain('aria-label="Sort by Items measured"');
  const sortId = html.match(/<label class="chart-table-label" for="([^"]+)">Avg Focal Length \(Actual\)<\/label>/)?.[1];
  expect(sortId).toBeTruthy();
  expect(html).toContain(`<button id="${sortId}" type="button" aria-label="Sort by Avg Focal Length (Actual)"`);
  expect(html).toMatch(/<label class="chart-table-label" for="[^"]+">Measured<\/label>/);
  expect(html).toContain('<td class="num">—</td><td class="num">0 of 4</td>');
});

it('uses the heatmap Y dimension for the mapped series values', () => {
  const html = renderToStaticMarkup(createElement(ExplorerTable, {
    ...firstPage,
    config: { ...config, chartType: 'heatmap', xDim: 'month', yDim: 'hour', breakdownDim: 'camera', metric: 'count' },
    media: 'photos',
    rows: [{ x_val: 'January', series_val: '12:00', metric_val: 6, row_count: 6 }],
  }));
  expect(headers(html)).toEqual(['Month of Year', 'Hour of Day', 'Photo Count']);
  expect(html).toContain('<td>January</td><td>12:00</td><td class="num">6</td>');
});

it.each([
  ['keyword', 'none', 'Keyword assignments'],
  ['year', 'collection', 'Collection memberships'],
  ['keyword', 'collection', 'Keyword–collection pairs'],
  ['camera', 'lens_focal_coverage', 'Focal band memberships'],
  ['lens_trait', 'none', 'Lens trait assignments'],
  ['lens_trait', 'lens_focal_coverage', 'Focal band–lens trait pairs'],
  ['lens_focal_coverage', 'keyword', 'Keyword–focal band pairs'],
] as const)('labels %s by %s counts using the actual unit', (xDim, breakdownDim, label) => {
  const html = renderToStaticMarkup(createElement(ExplorerTable, {
    ...firstPage, config: { ...config, xDim, breakdownDim, metric: 'count' }, media: 'photos',
    rows: [{ x_val: 'A', series_val: 'Other', metric_val: 3, row_count: 3 }],
  }));
  expect(headers(html).at(-1)).toBe(label);
});

it('uses the whole grid for heatmap shares, ignoring a stale breakdown', () => {
  const html = renderToStaticMarkup(createElement(ExplorerTable, {
    ...firstPage, media: 'videos',
    config: { ...config, chartType: 'heatmap', xDim: 'year', yDim: 'hour', breakdownDim: 'keyword', metric: 'pct' },
    rows: [{ x_val: '2025', series_val: '1', metric_val: 25, row_count: 2, denominator_count: 8 }],
  }));
  expect(headers(html)).toEqual(['Year', 'Hour of Day', '% of videos', 'Video Count']);
  expect(html).toContain('2 of 8');
});

it('shows elapsed durations in the table and exports raw seconds with the metric key', () => {
  const editTime = { ...config, metric: 'total_edit_seconds', xDim: 'shoot_name' } as const;
  const rows = [
    { x_val: 'Night market', series_val: 'Total', metric_val: 7384.612, row_count: 9, eligible_count: 7 },
    { x_val: 'Waterfront', series_val: 'Total', metric_val: null, row_count: 2, eligible_count: 0 },
  ];
  const html = renderToStaticMarkup(createElement(ExplorerTable, {
    ...firstPage, config: editTime, media: 'photos', rows,
  }));
  expect(headers(html).slice(1)).toEqual(['Total Edit Time', 'Photos with an estimate']);
  expect(html).toContain('<td class="num">2h 3m 4.6s</td><td class="num">7 of 9</td>');
  expect(html).toContain('<td class="num">—</td><td class="num">0 of 2</td>');
  expect(explorerCsv(editTime, rows, 'photos').split('\n')).toEqual([
    'x_value,series,metric_value,row_count,count_unit,eligible_count,denominator_count,denominator_scope,metric',
    '"Night market","Total",7384.612,9,photos,7,,,total_edit_seconds',
    '"Waterfront","Total",,2,photos,0,,,total_edit_seconds',
  ]);
});

it('renders edit coverage as measured of matching and exports both numbers', () => {
  const coverage: ExplorerViewConfig = {
    ...config, xDim: 'year', metric: 'median_edit_seconds_120',
    tableColumns: ['median_edit_seconds_120', 'total_edit_seconds', 'edit_estimate_count'],
  };
  const rows = [{
    x_val: '2024', series_val: 'Total', metric_val: 60, row_count: 5, edit_estimate_population: 4,
    tableValues: { median_edit_seconds_120: 60, total_edit_seconds: 120, edit_estimate_count: 2 },
  }, {
    x_val: '2025', series_val: 'Total', metric_val: null, row_count: 1, edit_estimate_population: 1,
    tableValues: { median_edit_seconds_120: null, total_edit_seconds: null, edit_estimate_count: 0 },
  }];
  const html = renderToStaticMarkup(createElement(ExplorerTable, { ...firstPage, config: coverage, media: 'all', rows }));
  expect(headers(html)).toHaveLength(4);
  expect(html).toContain('<td class="num">2 of 4</td>');
  expect(html).toContain('<td class="num">0 of 1</td>');
  expect(explorerCsv(coverage, rows, 'all').split('\n')).toEqual([
    'year,median_edit_seconds_120,total_edit_seconds,edit_estimate_count,matching_photos',
    '"2024",60,120,2,4',
    '"2025",,,0,1',
  ]);
});

it('shows and exports all three focal sources in the selected table column', () => {
  const custom: ExplorerViewConfig = {
    ...config, xDim: 'year', metric: 'count',
    tableColumns: ['count', 'avg_aperture', 'avg_iso', 'avg_focal_length_35mm', 'focal_length_35mm_sources'],
    roundExposureAverages: true,
  };
  const rows = [{
    x_val: '2024', series_val: 'Total', metric_val: 20, row_count: 20,
    tableValues: { count: 20, avg_aperture: 1.7, avg_iso: 100, avg_focal_length_35mm: 35, focal_length_35mm_sources: 18 },
    focal35Native: 10, focal35Database: 8, focal35Override: 0,
  }];
  const html = renderToStaticMarkup(createElement(ExplorerTable, { ...firstPage, config: custom, media: 'photos', rows }));
  expect(headers(html)).toHaveLength(6);
  expect(html).toContain('<td class="num">f/1.7</td><td class="num">100</td><td class="num">35.0 mm</td>');
  expect(html).toContain('<td class="num">10 / 8 / 0</td>');
  const [header, value] = explorerCsv(custom, rows, 'photos').split('\n');
  expect(header).toBe('year,count,avg_aperture,avg_iso,avg_focal_length_35mm,focal_length_35mm_sources_exif_database_override');
  expect(value).toBe('"2024",20,1.7,100,35,10 / 8 / 0');

  const sourceOnly: ExplorerViewConfig = { ...config, xDim: 'year', metric: 'focal_length_35mm_sources' };
  const sourceRows = [{ ...rows[0], metric_val: 18 }];
  const sourceHtml = renderToStaticMarkup(createElement(ExplorerTable, {
    ...firstPage, config: sourceOnly, media: 'photos', rows: sourceRows,
  }));
  expect(headers(sourceHtml)).toEqual(['Year', '35mm sources (EXIF / Database / Override)']);
  expect(sourceHtml).toContain('<td class="num">10 / 8 / 0</td>');
  const [sourceHeader, sourceValue] = explorerCsv(sourceOnly, sourceRows, 'photos').split('\n');
  expect(sourceHeader).toMatch(/^x_value,series,metric_value,row_count,.*focal_length_35mm_sources_exif_database_override$/);
  expect(sourceValue).toMatch(/^"2024","Total",18,20,.*10 \/ 8 \/ 0$/);
});
