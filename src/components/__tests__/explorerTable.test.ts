import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { explorerCsv } from '../../lib/explorerCsv';
import { DEFAULT_EXPLORER_CONFIG } from '../../lib/explorerOptions';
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
