import { describe, it, expect } from 'vitest';
import { loadWorldGeoJson, lookupCountryByCoords, preloadCountryLookup } from '../geoLookup';

describe('geoLookup', () => {
  it('builds normalized world GeoJSON features with zero antimeridian jumps', async () => {
    const geo = await loadWorldGeoJson();
    expect(geo.type).toBe('FeatureCollection');
    expect(geo.features.length).toBeGreaterThan(200);
    const names = new Set(geo.features.map((f) => f.properties.name));
    expect(names.has('United States')).toBe(true);
    expect(names.has('United Kingdom')).toBe(true);
    expect(names.has('Sri Lanka')).toBe(true);
    expect(names.has('Faroe Islands')).toBe(true);

    for (const f of geo.features) {
      const polys =
        f.geometry.type === 'Polygon'
          ? [f.geometry.coordinates as number[][][]]
          : (f.geometry.coordinates as number[][][][]);
      for (const poly of polys) {
        for (const ring of poly) {
          for (let i = 1; i < ring.length; i++) {
            expect(Math.abs(ring[i][0] - ring[i - 1][0])).toBeLessThanOrEqual(180);
          }
        }
      }
    }
  });

  it('reverse-geocodes GPS coordinates offline (including antimeridian countries)', async () => {
    await preloadCountryLookup();
    // Central Sri Lanka (from ss.lrcat GPS-only sample: 6.84, 80.51)
    expect(lookupCountryByCoords(6.8404, 80.5168)).toBe('Sri Lanka');
    // London, UK
    expect(lookupCountryByCoords(51.5074, -0.1278)).toBe('United Kingdom');
    // Tokyo, Japan
    expect(lookupCountryByCoords(35.6762, 139.6503)).toBe('Japan');
    // Eastern Chukotka, Russia (across antimeridian) & Fiji
    expect(lookupCountryByCoords(66.0, -175.0)).toBe('Russia');
    expect(lookupCountryByCoords(-17.8, 178.0)).toBe('Fiji');
    // Mid-Atlantic Ocean -> null (repeat calls hit negative cache cleanly)
    expect(lookupCountryByCoords(25.0, -40.0)).toBeNull();
    expect(lookupCountryByCoords(25.0001, -40.0001)).toBeNull();
    // Repeated nearby coordinate lookup hits grid cache & last-country fast path
    expect(lookupCountryByCoords(6.8405, 80.5169)).toBe('Sri Lanka');
    expect(lookupCountryByCoords(6.8404, 80.5168)).toBe('Sri Lanka');
  });
});
