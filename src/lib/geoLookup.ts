import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countriesAtlas from 'world-atlas/countries-110m.json';

export interface CountryFeature {
  type: 'Feature';
  id?: string | number;
  properties: {
    name: string;
  };
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][] | number[][][][];
  };
}

export interface WorldGeoJson {
  type: 'FeatureCollection';
  features: CountryFeature[];
}

const ATLAS_NAME_NORMALIZATION: Record<string, string> = {
  'United States of America': 'United States',
  'Bosnia and Herz.': 'Bosnia and Herzegovina',
  'Dominican Rep.': 'Dominican Republic',
  'Central African Rep.': 'Central African Republic',
  'Dem. Rep. Congo': 'Democratic Republic of the Congo',
  'S. Sudan': 'South Sudan',
  'Eq. Guinea': 'Equatorial Guinea',
  Czechia: 'Czech Republic',
  'eSwatini': 'Eswatini',
  'Macedonia': 'North Macedonia',
  'Turkey': 'Turkey',
  'Türkiye': 'Turkey',
};

interface RingBBox {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  ring: number[][];
}

interface CountryPolyIndex {
  name: string;
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  polygons: { outer: RingBBox; holes: RingBBox[] }[];
}

let cachedGeoJson: WorldGeoJson | null = null;
let cachedIndex: CountryPolyIndex[] | null = null;

function computeRingBBox(ring: number[][]): RingBBox {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const lon = ring[i][0];
    const lat = ring[i][1];
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLon, maxLon, minLat, maxLat, ring };
}

function pointInRing(lon: number, lat: number, rb: RingBBox): boolean {
  if (lon < rb.minLon || lon > rb.maxLon || lat < rb.minLat || lat > rb.maxLat) {
    return false;
  }
  const ring = rb.ring;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getWorldGeoJson(): WorldGeoJson {
  if (cachedGeoJson) return cachedGeoJson;
  const topology = countriesAtlas as unknown as Topology<{
    countries: GeometryCollection<{ name?: string }>;
  }>;
  const fc = feature(topology, topology.objects.countries) as unknown as {
    type: 'FeatureCollection';
    features: Array<{
      id?: string | number;
      properties?: { name?: string };
      geometry: CountryFeature['geometry'] | null;
    }>;
  };

  const features: CountryFeature[] = [];
  for (const f of fc.features) {
    if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) {
      continue;
    }
    const rawName = f.properties?.name ?? 'Unknown';
    const name = ATLAS_NAME_NORMALIZATION[rawName] ?? rawName;
    if (name === 'Antarctica') continue;
    features.push({
      type: 'Feature',
      id: f.id,
      properties: { name },
      geometry: f.geometry,
    });
  }

  cachedGeoJson = { type: 'FeatureCollection', features };
  return cachedGeoJson;
}

function getCountryIndex(): CountryPolyIndex[] {
  if (cachedIndex) return cachedIndex;
  const fc = getWorldGeoJson();
  const list: CountryPolyIndex[] = [];

  for (const f of fc.features) {
    const polygonsCoords =
      f.geometry.type === 'Polygon'
        ? [f.geometry.coordinates as number[][][]]
        : (f.geometry.coordinates as number[][][][]);

    const polygons: { outer: RingBBox; holes: RingBBox[] }[] = [];
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;

    for (const poly of polygonsCoords) {
      if (!poly.length) continue;
      const outer = computeRingBBox(poly[0]);
      const holes = poly.slice(1).map(computeRingBBox);
      polygons.push({ outer, holes });
      if (outer.minLon < minLon) minLon = outer.minLon;
      if (outer.maxLon > maxLon) maxLon = outer.maxLon;
      if (outer.minLat < minLat) minLat = outer.minLat;
      if (outer.maxLat > maxLat) maxLat = outer.maxLat;
    }

    if (polygons.length > 0) {
      list.push({
        name: f.properties.name,
        minLon,
        maxLon,
        minLat,
        maxLat,
        polygons,
      });
    }
  }

  cachedIndex = list;
  return list;
}

/**
 * Offline point-in-polygon country lookup using Natural Earth 110m boundaries.
 * Returns null for ocean/unmatched coordinates.
 */
export function lookupCountryByCoords(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  const index = getCountryIndex();
  for (let i = 0; i < index.length; i++) {
    const country = index[i];
    if (
      lon < country.minLon ||
      lon > country.maxLon ||
      lat < country.minLat ||
      lat > country.maxLat
    ) {
      continue;
    }
    for (let p = 0; p < country.polygons.length; p++) {
      const poly = country.polygons[p];
      if (!pointInRing(lon, lat, poly.outer)) continue;
      let inHole = false;
      for (let h = 0; h < poly.holes.length; h++) {
        if (pointInRing(lon, lat, poly.holes[h])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return country.name;
    }
  }
  return null;
}
