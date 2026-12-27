import { afterEach, describe, it, expect, vi } from 'vitest';
import topology from 'world-atlas/countries-10m.json?raw';
import displayAtlasUrl from 'world-atlas/countries-10m.json?url';
import {
  getWorldGeoJsonSync,
  loadWorldGeoJson,
  lookupCountryMatch,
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
    // Synthetic inland point, well away from the coastal fallback.
    expect(lookupCountryMatch(7.5, 80.5)?.country).toBe('Sri Lanka');
    // London, UK
    expect(lookupCountryMatch(51.5074, -0.1278)?.country).toBe('United Kingdom');
    // Tokyo, Japan
    expect(lookupCountryMatch(35.6762, 139.6503)?.country).toBe('Japan');
    // Eastern Chukotka, Russia (across antimeridian) & Fiji
    expect(lookupCountryMatch(66.0, -175.0)?.country).toBe('Russia');
    expect(lookupCountryMatch(-17.8, 178.0)?.country).toBe('Fiji');
    // Mid-Atlantic Ocean -> null (repeat calls hit negative cache cleanly)
    expect(lookupCountryMatch(25.0, -40.0)).toBeNull();
    expect(lookupCountryMatch(25.0, -40.0)).toBeNull();
    // A nearby coordinate and an exact repeat still find the same country.
    expect(lookupCountryMatch(7.5001, 80.5001)?.country).toBe('Sri Lanka');
    expect(lookupCountryMatch(7.5, 80.5)?.country).toBe('Sri Lanka');
  });

  it.each([
    { firstLat: 48.9928, firstCountry: 'United States', secondLat: 48.9932, secondCountry: 'Canada' },
    { firstLat: 48.9932, firstCountry: 'Canada', secondLat: 48.9928, secondCountry: 'United States' },
  ])('resolves the US–Canada border looking up $firstLat°N first', async ({
    firstLat, firstCountry, secondLat, secondCountry,
  }) => {
    const { lookupCountryMatch: lookup } = await freshCountryLookup(topology);
    expect(lookup(firstLat, -110)?.country).toBe(firstCountry);
    expect(lookup(secondLat, -110)?.country).toBe(secondCountry);
  });

  it.each([
    { firstLat: 1.1996, firstCountry: 'West', secondLat: 1.1998, secondCountry: null },
    { firstLat: 1.1998, firstCountry: null, secondLat: 1.1996, secondCountry: 'West' },
  ])('resolves each side of the coastal snap limit looking up $firstLat°N first', async ({
    firstLat, firstCountry, secondLat, secondCountry,
  }) => {
    const { lookupCountryMatch: lookup } = await freshCountryLookup(overlapTopology);
    expect(lookup(firstLat, 0.5)?.country ?? null).toBe(firstCountry);
    expect(lookup(secondLat, 0.5)?.country ?? null).toBe(secondCountry);
  });

  it.each([2.5, 3.05])('uses the same polygon in an overlap after looking up %f°E', async (priorLon) => {
    const { lookupCountryMatch: lookup } = await freshCountryLookup(overlapTopology);
    // The earlier match selects East by containment at 2.5°E or coastal snap at 3.05°E.
    expect(lookup(0.5, priorLon)?.country).toBe('East');
    // The overlap at 1.5°E selects West in atlas order in a fresh lookup.
    expect(lookup(0.5, 1.5)?.country).toBe('West');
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
    expect(lookupCountryMatch(37.8415, -122.5521)?.country).toBe('United States'); // Marin Headlands, CA
    expect(lookupCountryMatch(45.4339, 12.3387)?.country).toBe('Italy'); // Central Venice
    expect(lookupCountryMatch(36.7484, -3.7834)?.country).toBe('Spain'); // Andalucia coast
    expect(lookupCountryMatch(52.9633, 1.0199)?.country).toBe('United Kingdom'); // North Norfolk coast

    // Recovered by 12 NM (22.224 km) territorial-sea coastal snap fallback
    expect(lookupCountryMatch(5.941727, 80.462205)?.country).toBe('Sri Lanka'); // Mirissa Beach (~0.21 km)
    expect(lookupCountryMatch(32.647543, -16.974265)?.country).toBe('Portugal'); // Madeira Cabo Girao (~0.02 km)
    expect(lookupCountryMatch(32.748615, -16.693433)?.country).toBe('Portugal'); // Madeira Sao Lourenco (~0.59 km)
    expect(lookupCountryMatch(4.195352, 72.817057)?.country).toBe('Maldives'); // North Ari Atoll (~16.3 km from nearest 10m poly)
    expect(lookupCountryMatch(28.0108, -16.8722)?.country).toBe('Spain'); // Coastal approach off Tenerife (~8.7 km offshore)

    // International waters beyond 12 NM stay null
    expect(lookupCountryMatch(-12.832529, -77.078855)).toBeNull(); // Pacific off Peru (> 30 km)
    expect(lookupCountryMatch(60.41213, 1.797675)).toBeNull(); // North Sea en route to Faroes (~140 km)
    expect(lookupCountryMatch(25.0, -40.0)).toBeNull(); // Mid-Atlantic Ocean
  });
});
