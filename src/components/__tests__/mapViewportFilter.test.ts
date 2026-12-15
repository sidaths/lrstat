import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { GpsViewportBounds } from '../../lib/duckdbEngine';
import { MapViewportFilter } from '../MapViewportFilter';

const world = { minLat: -60, maxLat: 85, minLon: -180, maxLon: 180 };
const pacific = { minLat: -21, maxLat: -10, minLon: 164, maxLon: -168 };

function render(bounds?: GpsViewportBounds, applied: GpsViewportBounds | null = null) {
  return renderToStaticMarkup(createElement(MapViewportFilter, { bounds, applied, onChange: () => {} }));
}

it('keeps the button disabled while loading and at the world overview', () => {
  for (const html of [render(), render(world), render(world, pacific)]) {
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('Filter view');
  }
});

it('enables applying a wrapped region and clearing a matching filter', () => {
  const available = render(pacific);
  expect(available).not.toContain('disabled');
  expect(available).toContain('aria-pressed="false"');
  expect(available).toContain('aria-label="Filter catalog to items in current map view"');
  const active = render(pacific, { ...pacific });
  expect(active).not.toContain('disabled');
  expect(active).toContain('aria-pressed="true"');
  expect(active).toContain('aria-label="Clear map viewport location filter"');
});
