import { describe, expect, it, vi } from 'vitest';
import {
  applyBasemapPaintOverrides,
  boundsContained,
  computeGpsPointRadius,
  DARK_MAP_PAINT_OVERRIDES,
  DEFAULT_OPENFREEMAP_BOUNDS,
  DEFAULT_OPENFREEMAP_ZOOM,
  getOpenFreeMapStyleUrl,
  gpsPointsToGeoJson,
  gridStepForMercatorZoom,
  normalizeMapLibreBounds,
  OPENFREEMAP_STYLES,
  padBounds,
  probeOpenFreeMapStyle,
} from '../gpsMapUtils';

describe('gpsMapUtils', () => {
  it('resolves OpenFreeMap styles for dark and light themes', () => {
    expect(getOpenFreeMapStyleUrl('dark')).toBe(OPENFREEMAP_STYLES.dark);
    expect(getOpenFreeMapStyleUrl('light')).toBe(OPENFREEMAP_STYLES.light);
    expect(OPENFREEMAP_STYLES.dark).toMatch(/^https:\/\/tiles\.openfreemap\.org\/styles\//);
    expect(OPENFREEMAP_STYLES.light).toMatch(/^https:\/\/tiles\.openfreemap\.org\/styles\//);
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
    expect(DEFAULT_OPENFREEMAP_BOUNDS).toEqual([
      [-179, -56],
      [179, 78],
    ]);
    expect(gridStepForMercatorZoom(DEFAULT_OPENFREEMAP_ZOOM)).toBe(1.5);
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

    // Zoomed-out globe spanning >359 deg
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
      minLon: -180,
      maxLon: 180,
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

  it('probes OpenFreeMap style reachability and offline/network failure modes', async () => {
    const mockFetch = vi.fn();
    const offlineRes = await probeOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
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
      await probeOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
        isOnline: true,
        fetchImpl: validFetch as unknown as typeof fetch,
      })
    ).toEqual({ ok: true });

    const status503Fetch = vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }));
    expect(
      await probeOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
        isOnline: true,
        fetchImpl: status503Fetch as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: 'network' });

    const rejectFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(
      await probeOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
        isOnline: true,
        fetchImpl: rejectFetch as unknown as typeof fetch,
      })
    ).toEqual({ ok: false, reason: 'network' });

    const invalidPayloadFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ hello: 'world' }), { status: 200 })
    );
    expect(
      await probeOpenFreeMapStyle(OPENFREEMAP_STYLES.dark, {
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
});
