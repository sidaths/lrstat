import { afterEach, describe, it, expect, vi } from 'vitest';
import topology from 'world-atlas/countries-10m.json?raw';
import displayAtlasUrl from 'world-atlas/countries-10m.json?url';
import {
  getWorldGeoJsonSync,
  loadWorldGeoJson,
  lookupCountryByCoords,
} from '../geoLookup';
import { preloadTestCountryLookup } from './atlasFixture';

const overlapTopology = JSON.stringify({
  type: 'Topology',
  objects: {
    countries: {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Polygon', properties: { name: 'West' }, arcs: [[0]] },
        { type: 'Polygon', properties: { name: 'East' }, arcs: [[1]] },
      ],
    },
  },
  arcs: [
    [[0, 0], [2, 0], [2, 1], [0, 1], [0, 0]],
    [[1, 0], [3, 0], [3, 1], [1, 1], [1, 0]],
  ],
});

// Give each lookup sequence a fresh index and cache, like a new import worker.
async function freshCountryLookup(atlas: string) {
  vi.resetModules();
  const lookup = await import('../geoLookup');
  vi.stubGlobal('fetch', async () => new Response(atlas));
  await lookup.preloadCountryLookup();
  return lookup;
}

describe('geoLookup', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('keeps display geometry separate from the offline lookup index', async () => {
    expect(getWorldGeoJsonSync()).toBeNull();
    await preloadTestCountryLookup();
    expect(getWorldGeoJsonSync()).toBeNull();
  });

  it('builds normalized world GeoJSON features with zero antimeridian jumps', async () => {
    const fetchAtlas = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(topology));
    vi.stubGlobal('fetch', fetchAtlas);
    await expect(loadWorldGeoJson()).rejects.toThrow('503');
    const geo = await loadWorldGeoJson();
    expect(fetchAtlas).toHaveBeenCalledWith(displayAtlasUrl);
    expect(await loadWorldGeoJson()).toBe(geo);
    expect(fetchAtlas).toHaveBeenCalledTimes(2);
    expect(getWorldGeoJsonSync()).toBe(geo);
    expect(geo.type).toBe('FeatureCollection');
    expect(geo.features.length).toBeGreaterThan(200);
    const names = new Set(geo.features.map((f) => f.properties.name));
    expect(names.has('United States')).toBe(true);
    expect(names.has('United Kingdom')).toBe(true);
    expect(names.has('Sri Lanka')).toBe(true);
    expect(names.has('Faroe Islands')).toBe(true);
    // The 1:50 million atlas omits Tuvalu and has just two Maldives polygons.
    expect(names.has('Tuvalu')).toBe(true);
    const maldives = geo.features.find(f => f.properties.name === 'Maldives');
    expect(maldives?.geometry.type).toBe('MultiPolygon');
    expect(maldives?.geometry.coordinates.length).toBeGreaterThan(100);

    for (const f of geo.features) {
      const polys =
        f.geometry.type === 'Polygon'
          ? [f.geometry.coordinates as number[][][]]
          : (f.geometry.coordinates as number[][][][]);
      for (const poly of polys) {
        for (const ring of poly) {
          const continuous = ring.every(([lon], i) => i === 0 || Math.abs(lon - ring[i - 1][0]) <= 180);
          expect(continuous, f.properties.name).toBe(true);
        }
      }
    }
  });

  it('reverse-geocodes GPS coordinates offline (including antimeridian countries)', async () => {
    await preloadTestCountryLookup();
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
    expect(lookupCountryByCoords(25.0, -40.0)).toBeNull();
    // A nearby coordinate and an exact repeat still find the same country.
    expect(lookupCountryByCoords(6.8405, 80.5169)).toBe('Sri Lanka');
    expect(lookupCountryByCoords(6.8404, 80.5168)).toBe('Sri Lanka');
  });

  it.each([
    { firstLat: 48.9928, firstCountry: 'United States', secondLat: 48.9932, secondCountry: 'Canada' },
    { firstLat: 48.9932, firstCountry: 'Canada', secondLat: 48.9928, secondCountry: 'United States' },
  ])('resolves the US–Canada border looking up $firstLat°N first', async ({
    firstLat, firstCountry, secondLat, secondCountry,
  }) => {
    const { lookupCountryByCoords: lookup } = await freshCountryLookup(topology);
    expect(lookup(firstLat, -110)).toBe(firstCountry);
    expect(lookup(secondLat, -110)).toBe(secondCountry);
  });

  it.each([
    { firstLat: 1.1996, firstCountry: 'West', secondLat: 1.1998, secondCountry: null },
    { firstLat: 1.1998, firstCountry: null, secondLat: 1.1996, secondCountry: 'West' },
  ])('resolves each side of the coastal snap limit looking up $firstLat°N first', async ({
    firstLat, firstCountry, secondLat, secondCountry,
  }) => {
    const { lookupCountryByCoords: lookup } = await freshCountryLookup(overlapTopology);
    expect(lookup(firstLat, 0.5)).toBe(firstCountry);
    expect(lookup(secondLat, 0.5)).toBe(secondCountry);
  });

  it.each([2.5, 3.05])('uses the same polygon in an overlap after looking up %f°E', async (priorLon) => {
    const { lookupCountryByCoords: lookup } = await freshCountryLookup(overlapTopology);
    // The earlier match selects East by containment at 2.5°E or coastal snap at 3.05°E.
    expect(lookup(0.5, priorLon)).toBe('East');
    // The overlap at 1.5°E selects West in atlas order in a fresh lookup.
    expect(lookup(0.5, 1.5)).toBe('West');
  });

  it('keeps crossings between long runs, hole edges and coastal sources distinct', async () => {
    // Each vertical edge joins two runs of 64 horizontal vertices. Missing
    // the previous endpoint of a run would lose the only crossing on a side.
    const square = (lo: number, hi: number) => [
      ...Array.from({ length: 64 }, (_, i) => [lo + (hi - lo) * i / 63, lo]),
      ...Array.from({ length: 64 }, (_, i) => [hi - (hi - lo) * i / 63, hi]),
      [lo, lo],
    ];
    const { lookupCountryMatch: match } = await freshCountryLookup(JSON.stringify({
      type: 'Topology',
      objects: {
        countries: {
          type: 'GeometryCollection',
          geometries: [{ type: 'Polygon', properties: { name: 'Island' }, arcs: [[0], [1]] }],
        },
      },
      arcs: [square(0, 4), square(1, 3)],
    }));
    const land = { country: 'Island', source: 'polygon' };
    const coast = { country: 'Island', source: 'coastal' };
    expect(match(2, 0.5)).toEqual(land);
    expect(match(2, 2)).toBeNull();
    expect(match(2, 2.9)).toEqual(coast);
    expect(match(0, 2)).toEqual(land);
    expect(match(4, 2)).toEqual(coast);
    expect(match(1, 2)).toEqual(coast);
    expect(match(3, 2)).toEqual(land);
  });

  it('recovers coastal, lagoon, and territorial-sea shots via 10m boundaries and 12 NM snap while keeping international waters null', async () => {
    await preloadTestCountryLookup();

    // Recovered by 10m strict containment (previously missed by 50m)
    expect(lookupCountryByCoords(37.8415, -122.5521)).toBe('United States'); // Marin Headlands, CA
    expect(lookupCountryByCoords(45.4339, 12.3387)).toBe('Italy'); // Central Venice
    expect(lookupCountryByCoords(36.7484, -3.7834)).toBe('Spain'); // Andalucia coast
    expect(lookupCountryByCoords(52.9633, 1.0199)).toBe('United Kingdom'); // North Norfolk coast

    // Recovered by 12 NM (22.224 km) territorial-sea coastal snap fallback
    expect(lookupCountryByCoords(5.941727, 80.462205)).toBe('Sri Lanka'); // Mirissa Beach (~0.21 km)
    expect(lookupCountryByCoords(32.647543, -16.974265)).toBe('Portugal'); // Madeira Cabo Girao (~0.02 km)
    expect(lookupCountryByCoords(32.748615, -16.693433)).toBe('Portugal'); // Madeira Sao Lourenco (~0.59 km)
    expect(lookupCountryByCoords(4.195352, 72.817057)).toBe('Maldives'); // North Ari Atoll (~16.3 km from nearest 10m poly)
    expect(lookupCountryByCoords(28.0108, -16.8722)).toBe('Spain'); // Coastal approach off Tenerife (~8.7 km offshore)

    // International waters beyond 12 NM stay null
    expect(lookupCountryByCoords(-12.832529, -77.078855)).toBeNull(); // Pacific off Peru (> 30 km)
    expect(lookupCountryByCoords(60.41213, 1.797675)).toBeNull(); // North Sea en route to Faroes (~140 km)
    expect(lookupCountryByCoords(25.0, -40.0)).toBeNull(); // Mid-Atlantic Ocean
  });
});
