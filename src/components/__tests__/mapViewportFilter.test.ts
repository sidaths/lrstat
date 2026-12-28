import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { GpsViewportBounds } from '../../lib/duckdbEngine';
import { MapViewportFilter } from '../MapViewportFilter';

const world = { minLat: -60, maxLat: 85, minLon: -180, maxLon: 180 };
const pacific = { minLat: -21, maxLat: -10, minLon: 164, maxLon: -168 };
const clear = 'aria-label="Clear map viewport location filter"';
const returnToArea = 'aria-label="Return to selected area"';

function render(bounds?: GpsViewportBounds, applied: GpsViewportBounds | null = null) {
  return renderToStaticMarkup(createElement(MapViewportFilter, {
    bounds, applied, onChange: () => {}, onReturn: () => {},
  }));
}

it('disables applying a new filter while loading and at the world overview', () => {
  for (const html of [render(), render(world)]) {
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('Filter view');
    expect(html).not.toContain(clear);
    expect(html).not.toContain(returnToArea);
  }
});

it('enables applying a wrapped region and clearing a matching filter', () => {
  const available = render(pacific);
  expect(available).not.toContain('disabled');
  expect(available).toContain('aria-pressed="false"');
  expect(available).toContain('aria-label="Filter catalog to items in current map view"');
  const active = render(pacific, { ...pacific, minLat: pacific.minLat + 1e-7 });
  expect(active).not.toContain('disabled');
  expect(active).toContain('aria-pressed="true"');
  expect(active).toContain(clear);
  expect(active).toContain('Clear filter');
  expect(active).not.toContain(returnToArea);
  expect(active).not.toContain('aria-label="Update map area filter to current view"');
});

it('offers update, return and clear when the camera moves to another region', () => {
  const moved = render({ ...pacific, maxLat: 0 }, pacific);
  expect(moved).not.toContain('disabled');
  expect(moved).toContain('aria-label="Update map area filter to current view"');
  expect(moved).toContain('Update area</button>');
  expect(moved).toContain(returnToArea);
  expect(moved).toContain(clear);
});

it('disables only update after a reset with an area still applied', () => {
  const reset = render(world, pacific);
  const disabled = reset.match(/<button[^>]*disabled[^>]*>/g);
  expect(disabled).toHaveLength(1);
  expect(disabled?.[0]).toContain('aria-label="Update map area filter to current view"');
  expect(reset).toContain(returnToArea);
  expect(reset).toContain(clear);
});
