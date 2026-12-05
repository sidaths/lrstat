import { describe, it, expect } from 'vitest';
import { getWorldGeoJson, lookupCountryByCoords } from '../geoLookup';

describe('geoLookup', () => {
  it('builds normalized world GeoJSON features', () => {
    const geo = getWorldGeoJson();
    expect(geo.type).toBe('FeatureCollection');
    expect(geo.features.length).toBeGreaterThan(150);
    const names = new Set(geo.features.map((f) => f.properties.name));
    expect(names.has('United States')).toBe(true);
    expect(names.has('United Kingdom')).toBe(true);
    expect(names.has('Sri Lanka')).toBe(true);
  });

  it('reverse-geocodes GPS coordinates offline', () => {
    // Central Sri Lanka (from ss.lrcat GPS-only sample: 6.84, 80.51)
    expect(lookupCountryByCoords(6.8404, 80.5168)).toBe('Sri Lanka');
    // London, UK
    expect(lookupCountryByCoords(51.5074, -0.1278)).toBe('United Kingdom');
    // Tokyo, Japan
    expect(lookupCountryByCoords(35.6762, 139.6503)).toBe('Japan');
    // Mid-Atlantic Ocean -> null
    expect(lookupCountryByCoords(25.0, -40.0)).toBeNull();
  });
});
