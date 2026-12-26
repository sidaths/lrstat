import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DEFAULT_EXPLORER_CONFIG } from '../../lib/explorerOptions';
import { ExplorerTable } from '../ExplorerTable';

const config = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'table' as const, breakdownDim: 'none' as const };

const firstPage = { label: 'Underlying data' };

const headers = (html: string) => Array.from(html.matchAll(/<th [^>]*aria-label="([^"]+)"/g), match => match[1]);

it.each([
  ['photos', 'Photo Count'],
  ['videos', 'Video Count'],
  ['all', 'Item Count'],
] as const)('renders a single count column for %s', (media, countLabel) => {
  const html = renderToStaticMarkup(createElement(ExplorerTable, {
    ...firstPage,
    config: { ...config, xDim: 'year', metric: 'count' }, media,
    rows: [{ x_val: '2026', series_val: 'Total', metric_val: 18, row_count: 18 }],
  }));
  expect(headers(html)).toEqual(['Year', 'Series', countLabel]);
  expect(html).toContain('<td>2026</td><td>Total</td><td class="num">18</td></tr>');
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
  expect(html).toContain('>Avg Focal Length (Actual)<svg');
  expect(html).toContain('>Measured<svg');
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
