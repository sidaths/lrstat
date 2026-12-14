import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { buildCountryMapData } from '../../lib/chartOptions';
import { CountryMapLegend } from '../CountryMapLegend';

it('labels both keyboard controls with the original metric at the chosen limits', () => {
  const data = buildCountryMapData(
    { chartType: 'world_map', metric: 'keeper_rate', colorScale: 'linear' },
    [{ x_val: 'France', series_val: 'Total', metric_val: 80, row_count: 10 }],
    'light'
  );
  const html = renderToStaticMarkup(createElement(CountryMapLegend, {
    data, range: [0.25, 0.75], theme: 'light', onChange: () => {},
  }));
  const sliders = html.match(/<input[^>]+type="range"[^>]+>/g);
  expect(sliders).toHaveLength(2);
  expect(sliders?.[0]).toContain('aria-label="Minimum highlighted value"');
  expect(sliders?.[0]).toContain('aria-valuetext="20%"');
  expect(sliders?.[1]).toContain('aria-label="Maximum highlighted value"');
  expect(sliders?.[1]).toContain('aria-valuetext="60%"');
});
