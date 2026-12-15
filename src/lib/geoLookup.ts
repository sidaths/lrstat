import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import atlas10mUrl from 'world-atlas/countries-10m.json?url';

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
  edgeBlocks?: ReturnType<typeof buildEdgeBlocks>;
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
let cachedLookupIndex: CountryPolyIndex[] | null = null;
let lookupIndexPromise: Promise<CountryPolyIndex[]> | null = null;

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

// Each edge ends at ring[i]. Include the previous endpoint so a crossing
// between two blocks (or across the ring closure) belongs to the latter.
function buildEdgeBlocks(ring: number[][]) {
  const size = 64;
  const blocks = [];
  for (let start = 0; start < ring.length; start += size) {
    const previous = start === 0 ? ring.length - 1 : start - 1;
    const end = Math.min(start + size, ring.length);
    let minLat = ring[previous][1];
    let maxLat = minLat;
    for (let i = start; i < end; i++) {
      const lat = ring[i][1];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    blocks.push({ start, previous, end, minLat, maxLat });
  }
  return blocks;
}

function pointInRing(lon: number, lat: number, rb: RingBBox): boolean {
  if (lon < rb.minLon || lon > rb.maxLon || lat < rb.minLat || lat > rb.maxLat) {
    return false;
  }
  const ring = rb.ring;
  const blocks = (rb.edgeBlocks ??= buildEdgeBlocks(ring));
  let inside = false;
  for (const { start, previous, end, minLat, maxLat } of blocks) {
    // A horizontal ray can cross only if some endpoint is strictly above
    // it and another is at or below it. Test every candidate edge as before.
    if (lat < minLat || lat >= maxLat) continue;
    for (let i = start, j = previous; i < end; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const intersect =
        yi > lat !== yj > lat &&
        lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
      if (intersect) inside = !inside;
    }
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

export function buildWorldGeoJson(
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

// Ingestion, the tile worker and ECharts share the same cacheable asset.
// Read JSON so each worker can discard the topology after building its index.
// Keep inference at 1:10 million if display resolution ever changes.
export async function readWorldGeoJson(): Promise<WorldGeoJson> {
  const response = await fetch(atlas10mUrl);
  if (!response.ok) throw new Error(`Cannot load the country atlas (${response.status})`);
  return buildWorldGeoJson(await response.json());
}

// ECharts needs the complete collection. The tile worker only reads it once.
export async function loadWorldGeoJson(): Promise<WorldGeoJson> {
  if (cachedGeoJson) return cachedGeoJson;
  if (!geoJsonPromise) {
    geoJsonPromise = readWorldGeoJson()
      .then((geo) => {
        cachedGeoJson = geo;
        return geo;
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

function buildCountryIndex(fc: WorldGeoJson): CountryPolyIndex[] {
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

  return list;
}

export async function preloadCountryLookup(): Promise<void> {
  if (cachedLookupIndex) return;
  if (!lookupIndexPromise) {
    lookupIndexPromise = readWorldGeoJson()
      .then((geo) => {
        cachedLookupIndex = buildCountryIndex(geo);
        return cachedLookupIndex;
      })
      .catch((err) => {
        lookupIndexPromise = null;
        throw err;
      });
  }
  await lookupIndexPromise;
}

const COORD_CACHE_LIMIT = 20_000;
/** 12 nautical miles (UNCLOS territorial sea limit). */
const COASTAL_SNAP_MAX_KM = 22.224;
const KM_PER_DEG_LAT = 111.32;

export interface CountryMatch {
  readonly country: string;
  readonly source: 'polygon' | 'coastal';
}

const coordCache = new Map<string, CountryMatch | null>();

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

function pointToRingDistSqKm(
  lon: number,
  lat: number,
  rb: RingBBox,
  latPad: number,
  lonPad: number,
  kmPerDegLon: number
): number {
  if (
    lon < rb.minLon - lonPad ||
    lon > rb.maxLon + lonPad ||
    lat < rb.minLat - latPad ||
    lat > rb.maxLat + latPad
  ) {
    return Infinity;
  }
  const ring = rb.ring;
  let bestDistSq = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = (ring[i][0] - lon) * kmPerDegLon;
    const y1 = (ring[i][1] - lat) * KM_PER_DEG_LAT;
    const x2 = (ring[i + 1][0] - lon) * kmPerDegLon;
    const y2 = (ring[i + 1][1] - lat) * KM_PER_DEG_LAT;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / len2)) : 0;
    const cx = x1 + t * dx;
    const cy = y1 + t * dy;
    const d2 = cx * cx + cy * cy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
    }
  }
  return bestDistSq;
}

function findNearestCountryWithinKm(
  lon: number,
  lat: number,
  index: CountryPolyIndex[],
  maxDistKm: number
): CountryPolyIndex | null {
  const latPad = maxDistKm / KM_PER_DEG_LAT;
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const kmPerDegLon = KM_PER_DEG_LAT * cosLat;
  const lonPad = maxDistKm / kmPerDegLon;
  let bestDistSq = maxDistKm * maxDistKm;
  let bestCountry: CountryPolyIndex | null = null;

  const candidateLons = [lon];
  if (lon + lonPad > 180) {
    candidateLons.push(lon - 360);
  } else if (lon - lonPad < -180) {
    candidateLons.push(lon + 360);
  }

  for (let i = 0; i < index.length; i++) {
    const country = index[i];
    if (lat < country.minLat - latPad || lat > country.maxLat + latPad) {
      continue;
    }
    for (let k = 0; k < candidateLons.length; k++) {
      const qLon = candidateLons[k];
      if (qLon < country.minLon - lonPad || qLon > country.maxLon + lonPad) {
        continue;
      }
      for (let p = 0; p < country.polygons.length; p++) {
        const poly = country.polygons[p];
        const outerDistSq = pointToRingDistSqKm(
          qLon,
          lat,
          poly.outer,
          latPad,
          lonPad,
          kmPerDegLon
        );
        if (outerDistSq < bestDistSq) {
          bestDistSq = outerDistSq;
          bestCountry = country;
        }
        for (let h = 0; h < poly.holes.length; h++) {
          const holeDistSq = pointToRingDistSqKm(
            qLon,
            lat,
            poly.holes[h],
            latPad,
            lonPad,
            kmPerDegLon
          );
          if (holeDistSq < bestDistSq) {
            bestDistSq = holeDistSq;
            bestCountry = country;
          }
        }
      }
    }
  }

  return bestCountry;
}

/**
 * Offline point-in-polygon country lookup using Natural Earth 10m boundaries
 * with a 12 NM (22.224 km) UNCLOS territorial-sea coastal snap fallback.
 * Call `preloadCountryLookup()` first. Ocean and unmatched coordinates return null.
 */
export function lookupCountryMatch(lat: number, lon: number): CountryMatch | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (!cachedLookupIndex || cachedLookupIndex.length === 0) return null;

  // Nearby coordinates can straddle a border, a coast, or the snap limit.
  const cacheKey = `${lat},${lon}`;
  const cached = coordCache.get(cacheKey);
  if (cached !== undefined) return cached;

  // Overlaps use the first containing feature in atlas order.
  const polygon = cachedLookupIndex.find((country) => pointInCountry(lon, lat, country));
  let matched: CountryMatch | null = null;
  if (polygon) {
    matched = { country: polygon.name, source: 'polygon' };
  } else {
    const snapped = findNearestCountryWithinKm(lon, lat, cachedLookupIndex, COASTAL_SNAP_MAX_KM);
    if (snapped) matched = { country: snapped.name, source: 'coastal' };
  }

  if (coordCache.size >= COORD_CACHE_LIMIT) {
    coordCache.clear();
  }
  coordCache.set(cacheKey, matched);
  return matched;
}

export function lookupCountryByCoords(lat: number, lon: number): string | null {
  return lookupCountryMatch(lat, lon)?.country ?? null;
}
