import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { buildCountryMapData } from '../../lib/chartOptions';
import { CountryMapLegend, countryLegendHoverRange } from '../CountryMapLegend';

it('previews six pixels on both sides of the pointer at the actual ramp width', () => {
  expect(countryLegendHoverRange(75, 150)).toEqual([0.46, 0.54]);
  expect(countryLegendHoverRange(30, 60)).toEqual([0.4, 0.6]);
});

it('clamps the preview at either thumb and ignores a hidden ramp', () => {
  expect(countryLegendHoverRange(-8, 150)).toEqual([0, 0.04]);
  expect(countryLegendHoverRange(158, 150)).toEqual([0.96, 1]);
  expect(countryLegendHoverRange(3, 8)).toEqual([0, 1]);
  expect(countryLegendHoverRange(0, 0)).toBeNull();
});

it('only names whole counts inside the highlighted band, including exact boundaries', () => {
  for (const colorScale of ['linear', 'adaptive'] as const) {
    const data = buildCountryMapData(
      { chartType: 'world_map', metric: 'count', colorScale },
      [1, 5].map(n => ({ x_val: String(n), series_val: 'Total', metric_val: n, row_count: n })),
      'light'
    );
    const one = data.entries[0].value;
    expect(data.formatBand([one, one])).toBe('1');
    expect(data.formatBand([one + 0.001, one + 0.01])).toBe('No matches');
    expect(data.formatBand([one + 0.001, 1])).toBe('2 – 5');
    expect(data.formatBand([0, one - 0.001])).toBe('0');
  }
});

it('labels both keyboard controls with the original metric at the chosen limits', () => {
  const data = buildCountryMapData(
    { chartType: 'world_map', metric: 'keeper_rate', colorScale: 'linear' },
    [{ x_val: 'France', series_val: 'Total', metric_val: 80, row_count: 10 }],
    'light'
  );
  const html = renderToStaticMarkup(createElement(CountryMapLegend, {
    data, range: [0.25, 0.75], theme: 'light', onChange: () => {},
  }));
  expect(data.formatBand([0.125, 0.26])).toBe('10% – 20.8%');
  const sliders = html.match(/<input[^>]+type="range"[^>]+>/g);
  expect(sliders).toHaveLength(2);
  expect(sliders?.[0]).toContain('aria-label="Minimum highlighted value"');
  expect(sliders?.[0]).toContain('aria-valuetext="20%"');
  expect(sliders?.[1]).toContain('aria-label="Maximum highlighted value"');
  expect(sliders?.[1]).toContain('aria-valuetext="60%"');
});
