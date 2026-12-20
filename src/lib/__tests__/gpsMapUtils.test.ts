import { describe, expect, it, vi } from 'vitest';
import { SVGRenderer } from 'echarts/renderers';
import { echarts } from '../echartsCore';
import { buildCountryMapData, buildCountryMapOption, buildGpsClusterOption } from '../chartOptions';
import { clearZRenderHoverTarget } from '../../components/EChart';

echarts.use([SVGRenderer]);
import {
  applyBasemapPaintOverrides,
  applyWorldMapZoomLimit,
  boundsContained,
  boundsNearlyEqual,
  computeEChartsGeoViewFromBounds,
  computeGpsPointRadius,
  DARK_MAP_PAINT_OVERRIDES,
  DEFAULT_ECHARTS_WORLD_ZOOM,
  DEFAULT_MAPLIBRE_BOUNDS,
  DEFAULT_MAPLIBRE_FIT_PADDING,
  DEFAULT_MAPLIBRE_ZOOM,
  ECHARTS_MERCATOR_WORLD_BOUNDS,
  ECHARTS_MERCATOR_WORLD_CENTER,
  formatBoundsShort,
  formatGpsDateRange,
  getMapPaintOverrides,
  getOpenFreeMapStyleUrl,
  gpsClusterLabel,
  gpsPointsToGeoJson,
  gridStepForMercatorZoom,
  isMixedCountryCluster,
  isSubGlobalBounds,
  LIGHT_MAP_PAINT_OVERRIDES,
  normalizeMapLibreBounds,
  OPENFREEMAP_STYLES,
  padBounds,
  pointInGpsBounds,
  fetchOpenFreeMapStyle,
  projectMercatorY,
  projectWorldGeoJsonToMercator,
  unprojectMercatorY,
  WORLD_MAP_HEIGHT_RATIO,
  worldMapInset,
  worldMapVerticalPadding,
  worldMapZoomHeight,
} from '../gpsMapUtils';
import type { WorldGeoJson } from '../geoLookup';

describe('gpsMapUtils', () => {
  it('shares cell labels and country eligibility between both map renderers', () => {
    const base = { lat: 40, lon: 0, cnt: 6, country: 'Unknown', city: '' };
    const points = [
      { ...base, country: 'UK', city: '<London>' },
      { ...base, country: 'UK', cityCount: 3 },
      { ...base, countryCount: 2, cityCount: 4 },
      { ...base, hasUnknownCountry: true as const },
      base,
    ];
    const expected = ['UK · <London>', 'UK · 3 cities', '2 countries · 4 cities', '1 country + unknown', 'Unknown'];
    const rendered = gpsPointsToGeoJson(points).features.map(f => f.properties);
    expect(rendered.map(gpsClusterLabel)).toEqual(expected);
    expect(rendered.map(isMixedCountryCluster)).toEqual([false, false, true, true, false]);
    const { tooltip, series } = buildGpsClusterOption(points, 'light', {
      map: 'world', center: [0, 0], zoom: 1,
    }) as {
      tooltip: { formatter: (p: unknown) => string };
      series: [{ data: { name: string; value: number[] }[] }];
    };
    expect(series[0].data.map(data => tooltip.formatter({ ...data, data }))).toEqual(
      expected.map(label => label.replace('<London>', '&lt;London&gt;') + '<br/>Items: <b>6</b>')
    );
  });

  it('resolves OpenFreeMap styles for dark and light themes', () => {
    expect(getOpenFreeMapStyleUrl('dark')).toBe(OPENFREEMAP_STYLES.dark);
    expect(getOpenFreeMapStyleUrl('light')).toBe(OPENFREEMAP_STYLES.light);
    expect(OPENFREEMAP_STYLES.dark).toMatch(/^https:\/\/tiles\.openfreemap\.org\/styles\//);
    expect(OPENFREEMAP_STYLES.light).toMatch(/^https:\/\/tiles\.openfreemap\.org\/styles\//);
  });

  it('shows just one world at overview scale and removes the margins when zoomed in', () => {
    expect(worldMapInset(1200, 0)).toBe(344);
    expect(worldMapInset(1200, 1)).toBe(88);
    expect(worldMapInset(1200, 2)).toBe(0);
    expect(worldMapInset(480, 0)).toBe(0);
    expect(1200 - 2 * worldMapInset(1200, 0.5)).toBeCloseTo(512 * Math.SQRT2);
  });

  it('tracks the live reset zoom on country maps and releases it for clusters', () => {
    const map = {
      cameraForBounds: vi.fn(),
      getMinZoom: vi.fn(() => -2),
      setMinZoom: vi.fn(),
    };
    map.cameraForBounds.mockReturnValue({ zoom: 1.25 });
    applyWorldMapZoomLimit(map, true);
    expect(map.cameraForBounds).toHaveBeenCalledWith(DEFAULT_MAPLIBRE_BOUNDS, {
      padding: DEFAULT_MAPLIBRE_FIT_PADDING,
    });
    expect(map.setMinZoom).toHaveBeenLastCalledWith(1.25);

    // Leaving fullscreen can shrink the fitted world below the old limit.
    map.getMinZoom.mockReturnValue(1.25);
    map.cameraForBounds.mockReturnValue({ zoom: 0.35 });
    applyWorldMapZoomLimit(map, true);
    expect(map.setMinZoom).toHaveBeenLastCalledWith(0.35);
    map.getMinZoom.mockReturnValue(0.35);
    applyWorldMapZoomLimit(map, true);
    map.cameraForBounds.mockReturnValue(undefined);
    applyWorldMapZoomLimit(map, true);
    expect(map.setMinZoom).toHaveBeenCalledTimes(2);
    applyWorldMapZoomLimit(map, false);
    expect(map.setMinZoom).toHaveBeenLastCalledWith(-2);
  });

  it('fits the projected land extent and recognizes both limits on the world overview', () => {
    const [[west, south], [east, north]] = DEFAULT_MAPLIBRE_BOUNDS;
    expect(WORLD_MAP_HEIGHT_RATIO).toBeCloseTo(
      (projectMercatorY(north) - projectMercatorY(south)) / (east - west)
    );
    // A wide card is limited by height. A portrait map can hit the
    // minimum zoom of a square canvas before the overview is refitted.
    expect(worldMapZoomHeight(1136, 450, 0.35)).toBeNull();
    expect(worldMapZoomHeight(742, 1054, Math.log2(742 / 512))).toBeNull();
  });

  it('keeps the same reset fit throughout a zoom on a tall canvas', () => {
    const width = 742;
    const padding = 2 * DEFAULT_MAPLIBRE_FIT_PADDING;
    const overviewHeight = Math.round((width - padding) * WORLD_MAP_HEIGHT_RATIO + padding);
    const [[west], [east]] = DEFAULT_MAPLIBRE_BOUNDS;
    const world = (width - padding) * 360 / (east - west);
    expect(worldMapVerticalPadding(1136, 450)).toBe(0);
    expect(worldMapVerticalPadding(width, overviewHeight)).toBe(0);
    for (const height of [540, 612, width]) {
      const edge = worldMapVerticalPadding(width, height);
      expect(height - 2 * edge).toBe(overviewHeight);
      // Greenland stays below the Mercator limit throughout zoom-out.
      const projectedTop = ECHARTS_MERCATOR_WORLD_CENTER[1] + (height / 2 - edge) * 360 / world;
      expect(projectedTop).toBeLessThan(180);
    }
  });

  it('preserves a fractional zoom in a tall panel without forcing the equator to the centre', () => {
    const world = 372;
    const zoom = Math.log2(world / 512);
    const limit = worldMapZoomHeight(320, 700, zoom);
    expect(limit).not.toBeNull();
    const poleDistance = world * (180 - ECHARTS_MERCATOR_WORLD_CENTER[1]) / 360;
    expect(limit).toBe(Math.floor(2 * poleDistance));
    expect(worldMapZoomHeight(320, 700, zoom + 1)).toBeGreaterThan(320);
    // A 450px card moving to 900px fullscreen must leave space above
    // and below the canvas at this intermediate zoom.
    expect(worldMapZoomHeight(1200, 450, 1)).toBe(741);
  });

  it('maps Web Mercator zoom levels to decreasing grid steps', () => {
    expect(gridStepForMercatorZoom(-1)).toBe(1.5);
    expect(gridStepForMercatorZoom(0)).toBe(1.5);
    expect(gridStepForMercatorZoom(1.5)).toBe(1.5);
    expect(gridStepForMercatorZoom(3.2)).toBe(0.4);
    expect(gridStepForMercatorZoom(5.1)).toBe(0.1);
    expect(gridStepForMercatorZoom(7.4)).toBe(0.02);
    expect(gridStepForMercatorZoom(9.8)).toBe(0.004);
    expect(gridStepForMercatorZoom(12.2)).toBe(0.0005);
    expect(gridStepForMercatorZoom(16)).toBe(0.0001);
    expect(DEFAULT_MAPLIBRE_BOUNDS).toEqual([
      [-179, -56],
      [179, 83.8],
    ]);
    expect(gridStepForMercatorZoom(DEFAULT_MAPLIBRE_ZOOM)).toBe(1.5);
  });

  it('computes monotonic, clamped circle radii from photo counts', () => {
    const r0 = computeGpsPointRadius(0);
    const r1 = computeGpsPointRadius(1);
    const r100 = computeGpsPointRadius(100);
    const rHuge = computeGpsPointRadius(1_000_000);

    expect(r0).toBe(2.5);
    expect(r1).toBeGreaterThan(r0);
    expect(r100).toBeGreaterThan(r1);
    expect(rHuge).toBe(10.5);
    expect(computeGpsPointRadius(-5)).toBe(2.5);
  });

  it('converts GPS point rows into GeoJSON FeatureCollection with [lon, lat] order', () => {
    expect(gpsPointsToGeoJson([])).toEqual({
      type: 'FeatureCollection',
      features: [],
    });

    const fc = gpsPointsToGeoJson([
      { lat: 35.6762, lon: 139.6503, cnt: 42, country: 'Japan', city: 'Tokyo' },
      { lat: 48.8566, lon: 2.3522, cnt: 7, country: 'France', city: 'Paris' },
    ]);

    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0]).toEqual({
      type: 'Feature',
      id: 0,
      geometry: { type: 'Point', coordinates: [139.6503, 35.6762] },
      properties: {
        cnt: 42,
        country: 'Japan',
        city: 'Tokyo',
        radius: computeGpsPointRadius(42),
      },
    });
    expect(fc.features[1].id).toBe(1);
    expect(fc.features[1].geometry.coordinates).toEqual([2.3522, 48.8566]);
  });

  it('normalizes MapLibre bounds including clamping, wide views, and antimeridian crossing', () => {
    expect(normalizeMapLibreBounds(-10, 35, 25, 60)).toEqual({
      minLat: 35,
      maxLat: 60,
      minLon: -10,
      maxLon: 25,
    });

    expect(normalizeMapLibreBounds(-120, -95, 100, 96)).toEqual({
      minLat: -90,
      maxLat: 90,
      minLon: -120,
      maxLon: 100,
    });

    // Zoomed-out globe spanning more than one world.
    expect(normalizeMapLibreBounds(-240, -70, 240, 80)).toEqual({
      minLat: -70,
      maxLat: 80,
      minLon: -180,
      maxLon: 180,
    });

    // Antimeridian crossing (160E to 210E = 150W)
    expect(normalizeMapLibreBounds(160, -20, 210, 40)).toEqual({
      minLat: -20,
      maxLat: 40,
      minLon: 160,
      maxLon: -150,
    });
    expect(normalizeMapLibreBounds(-200, -20, -150, 40)).toEqual(
      normalizeMapLibreBounds(160, -20, -150, 40)
    );
    expect(normalizeMapLibreBounds(-179.75, -20, 179.75, 40)).toMatchObject({
      minLon: -179.75,
      maxLon: 179.75,
    });
  });

  it('pads bounds within world limits and checks containment', () => {
    const padded = padBounds({ minLat: 10, maxLat: 20, minLon: -10, maxLon: 10 }, 0.5);
    expect(padded).toEqual({ minLat: 5, maxLat: 25, minLon: -20, maxLon: 20 });

    const clamped = padBounds({ minLat: -85, maxLat: 85, minLon: -175, maxLon: 175 }, 0.5);
    expect(clamped).toEqual({ minLat: -90, maxLat: 90, minLon: -180, maxLon: 180 });

    expect(boundsContained({ minLat: 10, maxLat: 20, minLon: -10, maxLon: 10 }, undefined)).toBe(true);
    expect(boundsContained(undefined, padded)).toBe(false);
    expect(boundsContained({ minLat: 10, maxLat: 20, minLon: -10, maxLon: 10 }, padded)).toBe(true);
    expect(boundsContained({ minLat: 0, maxLat: 20, minLon: -10, maxLon: 10 }, padded)).toBe(false);
  });

  it('pads, contains and fits the short longitude arc through the antimeridian', () => {
    const bounds = { minLat: -10, maxLat: 10, minLon: 170, maxLon: -170 };
    const padded = padBounds(bounds, 0.5);
    expect(padded).toEqual({ minLat: -20, maxLat: 20, minLon: 160, maxLon: -160 });
    expect(padBounds({ ...bounds, minLon: 150, maxLon: 175 })).toMatchObject({
      minLon: 137.5,
      maxLon: -172.5,
    });
    expect(padBounds({ ...bounds, minLon: 150, maxLon: 175 }, 0.5, false)).toMatchObject({
      minLon: 137.5,
      maxLon: 180,
    });
    expect(boundsContained(bounds, padded)).toBe(true);
    expect(boundsContained({ ...bounds, minLon: -179, maxLon: -165 }, padded)).toBe(true);
    expect(boundsContained({ ...bounds, minLon: -170, maxLon: 170 }, padded)).toBe(false);
    expect(isSubGlobalBounds(bounds)).toBe(true);
    // The ECharts fallback has one world copy. Carry the wider visible side (west on ties).
    expect(computeEChartsGeoViewFromBounds(bounds, 900, 450)?.center[0]).toBe(175);
    expect(computeEChartsGeoViewFromBounds({ ...bounds, maxLon: -160 }, 900, 450)?.center[0]).toBe(-170);
  });

  it('uses the same inclusive edges for visible cluster centres and viewport filters', () => {
    const b = { minLat: -20, maxLat: 20, minLon: 170, maxLon: -170 };
    expect(pointInGpsBounds(-20, 170, b)).toBe(true);
    expect(pointInGpsBounds(20, -170, b)).toBe(true);
    expect(pointInGpsBounds(0, 0, b)).toBe(false);
    expect(pointInGpsBounds(21, 179, b)).toBe(false);
    expect(pointInGpsBounds(0, -180, { ...b, maxLon: 180 })).toBe(true);
    expect(pointInGpsBounds(0, 180, { ...b, minLon: -180 })).toBe(true);
    expect(pointInGpsBounds(0, 180, { ...b, minLon: 180, maxLon: 180 })).toBe(false);
    expect(boundsNearlyEqual(b, { ...b, minLon: -170, maxLon: 170 })).toBe(false);
  });

  it('returns the fetched OpenFreeMap style and offline/network failure modes', async () => {
    const mockFetch = vi.fn();
    const offlineRes = await fetchOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
      isOnline: false,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(offlineRes).toEqual({ ok: false, reason: 'offline' });
    expect(mockFetch).not.toHaveBeenCalled();

    const validFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ version: 8, sources: { openmaptiles: {} }, layers: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    expect(
      await fetchOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
        isOnline: true,
        fetchImpl: validFetch as unknown as typeof fetch,
      })
    ).toEqual({ ok: true, style: { version: 8, sources: { openmaptiles: {} }, layers: [] } });

    const status503Fetch = vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }));
    expect(
      await fetchOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
        isOnline: true,
        fetchImpl: status503Fetch as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: 'network' });

    const rejectFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(
      await fetchOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
        isOnline: true,
        fetchImpl: rejectFetch as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: 'network' });

    const invalidPayloadFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ hello: 'world' }), { status: 200 })
    );
    expect(
      await fetchOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
        isOnline: true,
        fetchImpl: invalidPayloadFetch as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: 'network' });
  });

  it('defines cool slate-blue dark basemap overrides and skips missing layers safely', () => {
    const parseHex = (hex: unknown) => {
      expect(typeof hex).toBe('string');
      const m = /^#([0-9a-f]{6})$/i.exec(String(hex));
      expect(m).not.toBeNull();
      const n = parseInt(m![1], 16);
      return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
    };

    for (const [layerId, prop] of [
      ['water', 'fill-color'],
      ['background', 'background-color'],
      ['boundary_country_z0-4', 'line-color'],
    ] as const) {
      const rgb = parseHex(DARK_MAP_PAINT_OVERRIDES[layerId]?.[prop]);
      expect(rgb.b).toBeGreaterThan(rgb.r);
    }

    expect(DARK_MAP_PAINT_OVERRIDES.water['fill-color']).toBe('#151922');
    expect(DARK_MAP_PAINT_OVERRIDES.background['background-color']).toBe('#1e2433');
    expect(LIGHT_MAP_PAINT_OVERRIDES.water['fill-color']).toBe('#ffffff');
    expect(LIGHT_MAP_PAINT_OVERRIDES.background['background-color']).toBe('#e8edf3');
    expect(getMapPaintOverrides('dark')).toBe(DARK_MAP_PAINT_OVERRIDES);
    expect(getMapPaintOverrides('light')).toBe(LIGHT_MAP_PAINT_OVERRIDES);

    const applied: Array<[string, string, unknown]> = [];
    applyBasemapPaintOverrides(
      {
        getLayer: (id) => (id === 'water' || id === 'background' ? { id } : undefined),
        setPaintProperty: (layerId, name, value) => {
          applied.push([layerId, name, value]);
        },
      },
      DARK_MAP_PAINT_OVERRIDES
    );

    expect(applied).toEqual([
      ['background', 'background-color', DARK_MAP_PAINT_OVERRIDES.background['background-color']],
      ['water', 'fill-color', DARK_MAP_PAINT_OVERRIDES.water['fill-color']],
    ]);
  });

  it('detects sub-global viewport bounds, compares bounds, and formats coordinates concisely', () => {
    expect(isSubGlobalBounds(undefined)).toBe(false);
    expect(isSubGlobalBounds({ minLat: -70, maxLat: 80, minLon: -180, maxLon: 180 })).toBe(false);
    expect(isSubGlobalBounds({ minLat: 35, maxLat: 35, minLon: 139, maxLon: 140 })).toBe(false);
    expect(isSubGlobalBounds({ minLat: 35.4, maxLat: 36.0, minLon: 139.4, maxLon: 140.1 })).toBe(true);

    const a = { minLat: 35.4, maxLat: 36.0, minLon: 139.4, maxLon: 140.1 };
    const b = { minLat: 35.405, maxLat: 35.995, minLon: 139.402, maxLon: 140.098 };
    const c = { minLat: 34.0, maxLat: 36.0, minLon: 139.4, maxLon: 140.1 };
    expect(boundsNearlyEqual(a, b)).toBe(true);
    expect(boundsNearlyEqual(a, c)).toBe(false);
    expect(boundsNearlyEqual(a, null)).toBe(false);

    expect(formatBoundsShort(a)).toBe('35.40°N–36.00°N, 139.40°E–140.10°E');
    expect(formatBoundsShort({ minLat: -34.5, maxLat: -12.2, minLon: -71.8, maxLon: 15.3 })).toBe(
      '34.5°S–12.2°S, 71.8°W–15.3°E'
    );

    // Web Mercator round-trip & clamping
    expect(projectMercatorY(0)).toBeCloseTo(0, 6);
    expect(unprojectMercatorY(0)).toBeCloseTo(0, 6);
    for (const lat of [-50, -23.5, 35.68, 64.1]) {
      expect(unprojectMercatorY(projectMercatorY(lat))).toBeCloseTo(lat, 6);
    }
    expect(projectMercatorY(89)).toBeCloseTo(projectMercatorY(85), 6);
    expect(projectMercatorY(-89)).toBeCloseTo(projectMercatorY(-85), 6);

    // Non-mutating GeoJSON polygon/multipolygon Mercator projection
    const sampleGeo: WorldGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'A' },
          geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 45], [0, 45], [0, 0]]] },
        },
        {
          type: 'Feature',
          properties: { name: 'B' },
          geometry: { type: 'MultiPolygon', coordinates: [[[[20, -30], [25, -30], [25, -25], [20, -30]]]] },
        },
      ],
    };
    const projectedGeo = projectWorldGeoJsonToMercator(sampleGeo);
    expect((sampleGeo.features[0].geometry.coordinates as number[][][])[0][1][1]).toBe(45);
    expect((projectedGeo.features[0].geometry.coordinates as number[][][])[0][1][1]).toBeCloseTo(
      projectMercatorY(45),
      6
    );
    expect((projectedGeo.features[1].geometry.coordinates as number[][][][])[0][0][0][1]).toBeCloseTo(
      projectMercatorY(-30),
      6
    );
    expect(ECHARTS_MERCATOR_WORLD_BOUNDS[0][1]).toBeLessThan(ECHARTS_MERCATOR_WORLD_BOUNDS[1][1]);

    // ECharts Mercator view estimation from bounds
    expect(computeEChartsGeoViewFromBounds(undefined, 900, 450)).toBeNull();
    expect(
      computeEChartsGeoViewFromBounds({ minLat: -70, maxLat: 80, minLon: -180, maxLon: 180 }, 900, 450)
    ).toBeNull();
    expect(
      computeEChartsGeoViewFromBounds({ minLat: 35, maxLat: 42, minLon: 135, maxLon: 145 }, 0, 450)
    ).toBeNull();

    const wideView = computeEChartsGeoViewFromBounds(
      { minLat: 35, maxLat: 42, minLon: 135, maxLon: 145 },
      900,
      450
    );
    expect(wideView).not.toBeNull();
    expect(wideView!.center[0]).toBeCloseTo(140, 4);
    expect(wideView!.center[1]).toBeCloseTo((projectMercatorY(35) + projectMercatorY(42)) / 2, 4);
    // Width-excess container constrains on Mercator height span with ECharts 0.8 default box fit (~32.79x)
    expect(wideView!.zoom).toBeCloseTo(32.79, 1);

    const tallView = computeEChartsGeoViewFromBounds(
      { minLat: 35, maxLat: 42, minLon: 135, maxLon: 145 },
      300,
      500
    );
    expect(tallView).not.toBeNull();
    // Narrow/tall container constrains on longitude span with ECharts 0.8 default box fit (~44.75x)
    expect(tallView!.zoom).toBeCloseTo(44.75, 1);

    // Fitting a selection on a narrower screen must include the exact edge.
    const west = 168.4835;
    const edge = computeEChartsGeoViewFromBounds(
      { minLat: 39, maxLat: 43, minLon: west, maxLon: 180 }, 272, 494
    )!;
    const halfWidth = 358 / (2 * 0.8 * edge.zoom);
    expect(edge.center[0] + halfWidth).toBeGreaterThanOrEqual(180);
    expect(edge.center[0] - halfWidth).toBeLessThanOrEqual(west);

    const tinyView = computeEChartsGeoViewFromBounds(
      { minLat: 35.0, maxLat: 35.001, minLon: 139.0, maxLon: 139.001 },
      900,
      450
    );
    expect(tinyView?.zoom).toBe(200);
  });

  it('frames Greenland and southern tip cleanly on default view and holds zero zoom drift across round-trips', () => {
    const testGeo = projectWorldGeoJsonToMercator({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'GreenlandSouthSample' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-50, 60],
                [-20, 60],
                [-20, 83.6],
                [-50, 83.6],
                [-50, 60],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { name: 'CapeHornSample' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-72, -55.9],
                [-64, -55.9],
                [-64, -50],
                [-72, -50],
                [-72, -55.9],
              ],
            ],
          },
        },
      ],
    });
    echarts.registerMap('test_mercator_roundtrip', testGeo as never);

    const data = buildCountryMapData({ chartType: 'world_map', metric: 'count' }, [], 'light');
    const { series } = buildCountryMapOption(data, 'light');
    if (!Array.isArray(series)) throw new Error('Expected a country map series');
    const world = { ...series[0], map: 'test_mercator_roundtrip' };

    const desktopChart = echarts.init(null, null, {
      renderer: 'svg',
      ssr: true,
      width: 900,
      height: 450,
    });
    try {
      desktopChart.setOption({ series: [world] });
      desktopChart.dispatchAction({
        type: 'geoRoam', seriesIndex: 0, zoom: 0.5, originX: 450, originY: 225,
      });
      expect(desktopChart.getOption().series).toMatchObject([{ zoom: DEFAULT_ECHARTS_WORLD_ZOOM }]);

      const greenlandTopPx = desktopChart.convertToPixel(
        { seriesIndex: 0 },
        [-35, projectMercatorY(83.6)]
      );
      const capeHornPx = desktopChart.convertToPixel(
        { seriesIndex: 0 },
        [-68, projectMercatorY(-55.9)]
      );
      expect(greenlandTopPx[1]).toBeGreaterThan(0);
      expect(greenlandTopPx[1]).toBeLessThan(30);
      expect(capeHornPx[1]).toBeLessThan(450);
      expect(450 - capeHornPx[1]).toBeLessThan(30);

      const tlDefault = desktopChart.convertFromPixel({ seriesIndex: 0 }, [0, 0]);
      const brDefault = desktopChart.convertFromPixel({ seriesIndex: 0 }, [900, 450]);
      const defaultBounds = {
        minLat: Math.max(-90, unprojectMercatorY(brDefault[1])),
        maxLat: Math.min(90, unprojectMercatorY(tlDefault[1])),
        minLon: Math.max(-180, tlDefault[0]),
        maxLon: Math.min(180, brDefault[0]),
      };
      expect(isSubGlobalBounds(defaultBounds)).toBe(false);
    } finally {
      desktopChart.dispose();
    }

    for (const [width, height] of [
      [900, 450],
      [360, 500],
    ] as const) {
      const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height });
      try {
        chart.setOption({ series: [world] });

        let currentBounds = { minLat: 35, maxLat: 42, minLon: 135, maxLon: 145 };
        // Fit once to initialize container aspect bounds
        const initialView = computeEChartsGeoViewFromBounds(currentBounds, width, height)!;
        chart.setOption(
          { series: [{ zoom: initialView.zoom, center: initialView.center }] },
          { notMerge: false }
        );
        const tlInit = chart.convertFromPixel({ seriesIndex: 0 }, [0, 0]);
        const brInit = chart.convertFromPixel({ seriesIndex: 0 }, [width, height]);
        currentBounds = {
          minLat: unprojectMercatorY(brInit[1]),
          maxLat: unprojectMercatorY(tlInit[1]),
          minLon: tlInit[0],
          maxLon: brInit[0],
        };
        const firstZoom = initialView.zoom;

        for (let i = 0; i < 8; i++) {
          const nextView = computeEChartsGeoViewFromBounds(currentBounds, width, height)!;
          expect(nextView).not.toBeNull();
          chart.setOption(
            { series: [{ zoom: nextView.zoom, center: nextView.center }] },
            { notMerge: false }
          );
          const tl = chart.convertFromPixel({ seriesIndex: 0 }, [0, 0]);
          const br = chart.convertFromPixel({ seriesIndex: 0 }, [width, height]);
          const nextBounds = {
            minLat: unprojectMercatorY(br[1]),
            maxLat: unprojectMercatorY(tl[1]),
            minLon: tl[0],
            maxLon: br[0],
          };
          expect(Math.abs(nextBounds.minLat - currentBounds.minLat)).toBeLessThan(0.02);
          expect(Math.abs(nextBounds.maxLat - currentBounds.maxLat)).toBeLessThan(0.02);
          expect(Math.abs(nextBounds.minLon - currentBounds.minLon)).toBeLessThan(0.02);
          expect(Math.abs(nextBounds.maxLon - currentBounds.maxLon)).toBeLessThan(0.02);
          currentBounds = nextBounds;
        }

        const finalView = computeEChartsGeoViewFromBounds(currentBounds, width, height)!;
        expect(Math.abs(finalView.zoom - firstZoom) / firstZoom).toBeLessThan(0.005);
      } finally {
        chart.dispose();
      }
    }
  });

  it('re-highlights a no-data map country after pointer leaves canvas and re-enters the same country', () => {
    const hoverGeo = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'WithPhotos' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-100, 0],
                [-20, 0],
                [-20, 60],
                [-100, 60],
                [-100, 0],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { name: 'NoPhotos' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [20, 0],
                [100, 0],
                [100, 60],
                [20, 60],
                [20, 0],
              ],
            ],
          },
        },
      ],
    };
    echarts.registerMap('test_hover_reentry', hoverGeo as never);
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 900, height: 450 });
    try {
      chart.on('globalout', () => {
        clearZRenderHoverTarget(chart);
      });
      chart.setOption({
        tooltip: { trigger: 'item' },
        visualMap: {
          min: 0,
          max: 1,
          inRange: { color: ['#2244aa', '#66aaff'] },
          outOfRange: { color: ['#333'] },
        },
        series: [
          {
            type: 'map',
            map: 'test_hover_reentry',
            roam: true,
            aspectScale: 1,
            boundingCoords: ECHARTS_MERCATOR_WORLD_BOUNDS,
            emphasis: { itemStyle: { areaColor: '#ffaa00' }, label: { show: true } },
            itemStyle: { areaColor: '#333', borderColor: '#555' },
            data: [{ name: 'WithPhotos', value: 0.8 }],
          },
        ],
      });

      const data = (
        chart as unknown as {
          getModel: () => {
            getSeriesByIndex: (i: number) => {
              getData: () => {
                indexOfName: (n: string) => number;
                getItemGraphicEl: (i: number) => { childAt: (i: number) => { hoverState: number } };
              };
            };
          };
        }
      )
        .getModel()
        .getSeriesByIndex(0)
        .getData();
      const noDataIdx = data.indexOfName('NoPhotos');
      const noDataPath = data.getItemGraphicEl(noDataIdx).childAt(0);
      const ptNo = chart.convertToPixel({ seriesIndex: 0 }, [60, 30]);
      const handler = (
        chart.getZr() as unknown as {
          handler: {
            mousemove: (e: { zrX: number; zrY: number }) => void;
            mouseout: (e: { zrX: number; zrY: number }) => void;
          };
        }
      ).handler;

      handler.mousemove({ zrX: ptNo[0], zrY: ptNo[1] });
      expect(noDataPath.hoverState).toBe(2);

      handler.mouseout({ zrX: -10, zrY: -10 });
      expect(noDataPath.hoverState).toBe(0);

      handler.mousemove({ zrX: ptNo[0], zrY: ptNo[1] });
      expect(noDataPath.hoverState).toBe(2);
    } finally {
      chart.dispose();
    }
  });

  it('formats GPS date ranges in UTC without shifting across local timezones', () => {
    expect(formatGpsDateRange('2024-07-14', '2024-07-14')).toBe('14 Jul 2024');
    expect(formatGpsDateRange('2024-07-14', '2024-07-22')).toBe('14–22 Jul 2024');
    expect(formatGpsDateRange('2024-03-14', '2024-08-22')).toBe('14 Mar – 22 Aug 2024');
    expect(formatGpsDateRange('2019-07-01', '2025-10-31')).toBe('Jul 2019 – Oct 2025');
    expect(formatGpsDateRange('2022-01-05', '2022-01-05')).toBe('5 Jan 2022');
    expect(formatGpsDateRange('2024-07-22', '2024-07-14')).toBe('14–22 Jul 2024');

    expect(formatGpsDateRange(null, null)).toBeNull();
    expect(formatGpsDateRange('2024-02-30', '2024-13-01')).toBeNull();
    expect(formatGpsDateRange('not-a-date', '2024-07-14T10:00:00')).toBeNull();

    expect(formatGpsDateRange('2024-07-14', null)).toBe('14 Jul 2024');
    expect(formatGpsDateRange(null, '2024-07-22')).toBe('22 Jul 2024');
    expect(formatGpsDateRange('invalid', '2024-07-22')).toBe('22 Jul 2024');
    expect(formatGpsDateRange('2024-02-29', '2024-02-29')).toBe('29 Feb 2024');
    expect(formatGpsDateRange('0004-02-29', '0099-12-31')).toBe('Feb 4 – Dec 99');
    expect(formatGpsDateRange('2023-02-29', null)).toBeNull();
  });
});
