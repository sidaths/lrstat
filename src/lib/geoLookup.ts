import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';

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
  'Faeroe Is.': 'Faroe Islands',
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
let geoJsonPromise: Promise<WorldGeoJson> | null = null;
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

function clipPolygonXRange(
  pts: number[][],
  minX: number,
  maxX: number
): number[][] {
  // Clip against left edge x >= minX, then right edge x <= maxX
  const clipEdge = (
    input: number[][],
    inside: (p: number[]) => boolean,
    intersect: (a: number[], b: number[]) => number[]
  ): number[][] => {
    if (input.length === 0) return [];
    const out: number[][] = [];
    let prev = input[input.length - 1];
    let prevIn = inside(prev);
    for (let i = 0; i < input.length; i++) {
      const curr = input[i];
      const currIn = inside(curr);
      if (currIn) {
        if (!prevIn) out.push(intersect(prev, curr));
        out.push(curr);
      } else if (prevIn) {
        out.push(intersect(prev, curr));
      }
      prev = curr;
      prevIn = currIn;
    }
    return out;
  };

  const intersectVertical = (xBound: number) => (a: number[], b: number[]) => {
    const dx = b[0] - a[0];
    if (Math.abs(dx) < 1e-12) return [xBound, a[1]];
    const t = (xBound - a[0]) / dx;
    return [xBound, a[1] + t * (b[1] - a[1])];
  };

  const afterMin = clipEdge(pts, (p) => p[0] >= minX, intersectVertical(minX));
  const afterMax = clipEdge(afterMin, (p) => p[0] <= maxX, intersectVertical(maxX));
  return afterMax;
}

/**
 * Splits a closed GeoJSON ring that crosses the +-180 antimeridian into
 * continuous sub-rings strictly inside [-180, 180] with zero >180 deg jumps.
 */
function splitAntimeridianRing(ring: number[][]): number[][][] {
  if (ring.length < 4) return [ring];
  let crosses = false;
  for (let i = 1; i < ring.length; i++) {
    if (Math.abs(ring[i][0] - ring[i - 1][0]) > 180) {
      crosses = true;
      break;
    }
  }
  if (!crosses) return [ring];

  // Unwrap longitudes into a continuous polyline (excluding duplicate closing point)
  const open = ring.slice(0, -1);
  const unwrapped: number[][] = [[open[0][0], open[0][1]]];
  let minLon = open[0][0];
  let maxLon = open[0][0];

  for (let i = 1; i < open.length; i++) {
    let lon = open[i][0];
    const prev = unwrapped[i - 1][0];
    while (lon - prev > 180) lon -= 360;
    while (lon - prev < -180) lon += 360;
    unwrapped.push([lon, open[i][1]]);
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }

  const kStart = Math.floor((minLon + 180) / 360);
  const kEnd = Math.floor((maxLon + 180) / 360);
  const pieces: number[][][] = [];

  for (let k = kStart; k <= kEnd; k++) {
    const bandMin = -180 + k * 360;
    const bandMax = 180 + k * 360;
    const clipped = clipPolygonXRange(unwrapped, bandMin, bandMax);
    if (clipped.length < 3) continue;

    const shifted = clipped.map(([lon, lat]) => [
      Math.max(-180, Math.min(180, lon - k * 360)),
      lat,
    ]);
    // Close ring
    const first = shifted[0];
    const last = shifted[shifted.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      shifted.push([first[0], first[1]]);
    }
    if (shifted.length >= 4) {
      pieces.push(shifted);
    }
  }

  return pieces.length > 0 ? pieces : [ring];
}

function normalizeAntimeridianGeometry(
  geom: CountryFeature['geometry']
): CountryFeature['geometry'] {
  const polys =
    geom.type === 'Polygon'
      ? [geom.coordinates as number[][][]]
      : (geom.coordinates as number[][][][]);

  const outPolys: number[][][][] = [];
  for (const poly of polys) {
    if (poly.length === 0) continue;
    const outerPieces = splitAntimeridianRing(poly[0]);
    if (outerPieces.length === 1) {
      outPolys.push([outerPieces[0], ...poly.slice(1)]);
    } else {
      // Attach each split outer piece as its own polygon; filter holes to matching lon bounds if any
      for (const outerPiece of outerPieces) {
        outPolys.push([outerPiece]);
      }
    }
  }

  if (outPolys.length === 1) {
    return { type: 'Polygon', coordinates: outPolys[0] };
  }
  return { type: 'MultiPolygon', coordinates: outPolys };
}

function buildWorldGeoJson(
  topology: Topology<{ countries: GeometryCollection<{ name?: string }> }>
): WorldGeoJson {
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
      geometry: normalizeAntimeridianGeometry(f.geometry),
    });
  }

  return { type: 'FeatureCollection', features };
}

export async function loadWorldGeoJson(): Promise<WorldGeoJson> {
  if (cachedGeoJson) return cachedGeoJson;
  if (!geoJsonPromise) {
    geoJsonPromise = import('world-atlas/countries-50m.json')
      .then((mod) => {
        const topology = (mod.default ?? mod) as unknown as Topology<{
          countries: GeometryCollection<{ name?: string }>;
        }>;
        cachedGeoJson = buildWorldGeoJson(topology);
        return cachedGeoJson;
      })
      .catch((err) => {
        geoJsonPromise = null;
        throw err;
      });
  }
  return geoJsonPromise;
}

export function getWorldGeoJsonSync(): WorldGeoJson | null {
  return cachedGeoJson;
}

function getCountryIndex(): CountryPolyIndex[] {
  if (cachedIndex) return cachedIndex;
  const fc = cachedGeoJson;
  if (!fc) return [];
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

export async function preloadCountryLookup(): Promise<void> {
  await loadWorldGeoJson();
  getCountryIndex();
}

const COORD_CACHE_LIMIT = 20_000;
const coordCache = new Map<number, string | null>();
let lastMatchedCountry: CountryPolyIndex | null = null;

function pointInCountry(lon: number, lat: number, country: CountryPolyIndex): boolean {
  if (
    lon < country.minLon ||
    lon > country.maxLon ||
    lat < country.minLat ||
    lat > country.maxLat
  ) {
    return false;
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
    if (!inHole) return true;
  }
  return false;
}

/**
 * Offline point-in-polygon country lookup using Natural Earth 50m boundaries.
 * Call `preloadCountryLookup()` first; returns null for ocean/unmatched coords.
 */
export function lookupCountryByCoords(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  const latKey = Math.round((lat + 90) * 500);
  const lonKey = Math.round((lon + 180) * 500);
  const cacheKey = latKey * 180001 + lonKey;
  const cached = coordCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let matched: string | null = null;
  if (lastMatchedCountry && pointInCountry(lon, lat, lastMatchedCountry)) {
    matched = lastMatchedCountry.name;
  } else {
    const index = getCountryIndex();
    for (let i = 0; i < index.length; i++) {
      const country = index[i];
      if (pointInCountry(lon, lat, country)) {
        lastMatchedCountry = country;
        matched = country.name;
        break;
      }
    }
  }

  if (coordCache.size >= COORD_CACHE_LIMIT) {
    coordCache.clear();
  }
  coordCache.set(cacheKey, matched);
  return matched;
}
