import type { Map as MapLibreMap } from 'maplibre-gl';
import { describe, expect, it, vi } from 'vitest';
import { buildCountryMapData, getThemeColors } from '../chartOptions';
import { gpsPointsToGeoJson } from '../gpsMapUtils';
import { loadWorldGeoJson, type CountryFeature, type WorldGeoJson } from '../geoLookup';
import {
  COUNTRY_LAYER,
  COUNTRY_SOURCE,
  GPS_LAYER,
  GPS_SOURCE,
  createOverlayUpdater,
  countryColors,
  localMapStyle,
  tooltipOffset,
} from '../worldMapStyle';

it('keeps hover text clear of the cursor and inside narrow maps', () => {
  expect(tooltipOffset(50, 100, 300)).toBe(70);
  expect(tooltipOffset(270, 100, 300)).toBe(150);
  expect(tooltipOffset(80, 160, 180)).toBe(0);
});

describe('localMapStyle', () => {
  it.each(['light', 'dark'] as const)('uses only the bundled 10m atlas in %s mode', async (theme) => {
    const atlas = await loadWorldGeoJson();
    const style = localMapStyle(atlas, theme);
    const source = style.sources[COUNTRY_SOURCE];
    expect(Object.keys(style.sources)).toEqual([COUNTRY_SOURCE]);
    expect(source).toMatchObject({ type: 'geojson', generateId: true });
    expect(source.type === 'geojson' && source.data).toBe(atlas);
    expect(style.glyphs).toBeUndefined();
    expect(style.sprite).toBeUndefined();
    const colors = getThemeColors(theme);
    expect(style.layers.find(layer => layer.type === 'background')).toMatchObject({
      paint: { 'background-color': colors.mapOcean },
    });
    expect(style.layers.find(layer => layer.id === COUNTRY_LAYER)).toMatchObject({
      type: 'fill',
      source: COUNTRY_SOURCE,
      paint: { 'fill-outline-color': colors.mapBorder },
    });
  });
});

function country(name: string, id?: string): CountryFeature {
  return {
    type: 'Feature',
    id,
    properties: { name },
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 1], [0, 0]]] },
  };
}

describe('countryColors', () => {
  // MapLibre generates IDs from feature order. The atlas and query can
  // have different orders, repeated identifiers and unmatched names.
  const atlas: WorldGeoJson = {
    type: 'FeatureCollection',
    features: [
      country('Italy', '77'), country('Japan', '77'), country('France'),
      country('Spain'), country('Portugal'), country('Japan'),
    ],
  };
  const data = buildCountryMapData(
    { chartType: 'world_map', metric: 'keeper_rate', colorScale: 'linear' },
    [
      { x_val: 'France', series_val: 'Total', metric_val: 80, row_count: 5 },
      { x_val: 'Spain', series_val: 'Total', metric_val: null, row_count: 4 },
      { x_val: 'Japan', series_val: 'Total', metric_val: 20, row_count: 5 },
      { x_val: 'Italy', series_val: 'Total', metric_val: 0, row_count: 3 },
      { x_val: 'Unknown', series_val: 'Total', metric_val: 60, row_count: 5 },
    ],
    'dark'
  );
  const [france, japan, italy] = data.entries;

  it('colours every matching geometry, including measured zeroes, and skips missing data', () => {
    expect(countryColors(atlas, data, [0, 1])).toEqual(new Map([
      [0, italy.color], [1, japan.color], [2, france.color], [5, japan.color],
    ]));
  });

  it('includes both ends of the normalized legend range without recolouring the selection', () => {
    expect(countryColors(atlas, data, [0.25, 0.25])).toEqual(new Map([
      [1, japan.color], [5, japan.color],
    ]));
    expect(countryColors(atlas, data, [0.26, 0.99]).size).toBe(0);
  });

  it('leaves no country fills active when the same map switches to GPS clusters', () => {
    expect(countryColors(atlas, undefined, [0, 1]).size).toBe(0);
  });

  it('temporarily highlights only visible legend matches and restores their original colours', () => {
    const map = { setFeatureState: vi.fn(), removeFeatureState: vi.fn() };
    const update = createOverlayUpdater(map as unknown as MapLibreMap, 'dark', atlas);
    const highlighted = { color: getThemeColors('dark').mapEmphasisArea };
    const target = (id: number) => ({ source: COUNTRY_SOURCE, id });
    const rows = { countries: data };
    update(rows, [0, 0.25]);
    map.setFeatureState.mockClear();

    // Include measured zero and both Japanese geometries. France is outside
    // the selected range, and Spain and Portugal have no measurement.
    update(rows, [0, 0.25], [0, 1]);
    expect(map.setFeatureState.mock.calls).toEqual([
      [target(0), highlighted], [target(1), highlighted], [target(5), highlighted],
    ]);
    map.setFeatureState.mockClear();

    // Moving the pointer changes only the fills that leave the hover band.
    update(rows, [0, 0.25], [0.25, 0.25]);
    expect(map.setFeatureState.mock.calls).toEqual([[target(0), { color: italy.color }]]);
    map.setFeatureState.mockClear();
    update(rows, [0, 0.25], null);
    expect(map.setFeatureState.mock.calls).toEqual([
      [target(1), { color: japan.color }], [target(5), { color: japan.color }],
    ]);
    expect(map.removeFeatureState).not.toHaveBeenCalled();
  });

  it('switches local overlays in place and restores current points on a new style', () => {
    const setData = vi.fn();
    const map = {
      getSource: vi.fn().mockReturnValueOnce(undefined).mockReturnValue({ setData }),
      addSource: vi.fn(), addLayer: vi.fn(), removeLayer: vi.fn(), removeSource: vi.fn(),
      setFeatureState: vi.fn(), removeFeatureState: vi.fn(),
    };
    const update = createOverlayUpdater(map as unknown as MapLibreMap, 'light', atlas);
    const points = [
      { lat: -17.78, lon: 177.44, cnt: 4, country: 'Fiji', city: 'Nadi' },
      { lat: -13.83, lon: -171.75, cnt: 3, country: 'Samoa', city: 'Apia' },
    ];
    update({ countries: data }, [0, 1]);
    update({ countries: data }, [0.25, 1]);
    expect(map.setFeatureState).toHaveBeenCalledTimes(4);
    expect(map.removeFeatureState).toHaveBeenCalledWith({ source: COUNTRY_SOURCE, id: 0 }, 'color');
    update({ points }, [0, 1]);
    expect(map.removeFeatureState).toHaveBeenCalledTimes(4);
    expect(map.addSource).toHaveBeenCalledWith(GPS_SOURCE, {
      type: 'geojson', data: gpsPointsToGeoJson(points),
    });
    update({ points }, [0, 1]);
    expect(setData).not.toHaveBeenCalled();
    const filtered = points.slice(0, 1);
    update({ points: filtered }, [0, 1]);
    expect(setData.mock.calls[0][0].features).toHaveLength(1);
    update({ countries: data }, [0, 1]);
    expect(map.removeLayer).toHaveBeenCalledWith(GPS_LAYER);
    expect(map.removeSource).toHaveBeenCalledWith(GPS_SOURCE);
    expect(map.addSource).toHaveBeenCalledTimes(1);

    map.getSource.mockReturnValueOnce(undefined);
    const online = createOverlayUpdater(map as unknown as MapLibreMap, 'light');
    online({ points: filtered }, [0, 1]);
    expect(map.addSource.mock.calls[1][1].data.features).toHaveLength(1);
  });
});
