import type { GpsPointRow, GpsViewportBounds } from './duckdbEngine';
import type { ResolvedTheme } from '../types/photo';

export const OPENFREEMAP_STYLES: Record<ResolvedTheme, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
};

export const DEFAULT_OPENFREEMAP_CENTER: [number, number] = [10, 20];
export const DEFAULT_OPENFREEMAP_ZOOM = 0.6;
export const DEFAULT_OPENFREEMAP_BOUNDS: [[number, number], [number, number]] = [
  [-179, -56],
  [179, 78],
];
export const DEFAULT_OPENFREEMAP_FIT_PADDING = 12;

export function getOpenFreeMapStyleUrl(theme: ResolvedTheme): string {
  return OPENFREEMAP_STYLES[theme];
}

export type BasemapPaintProperty =
  | 'background-color'
  | 'fill-color'
  | 'fill-outline-color'
  | 'fill-pattern'
  | 'line-color'
  | 'text-color'
  | 'text-halo-color';

/**
 * Paint overrides applied to OpenFreeMap's `styles/dark` layers on `style.load`
 * so land, water, roads, and borders match LRStat's cool dark slate-blue theme.
 */
export const DARK_MAP_PAINT_OVERRIDES: Readonly<
  Record<string, Readonly<Partial<Record<BasemapPaintProperty, unknown>>>>
> = {
  background: { 'background-color': '#1c2231' },
  water: { 'fill-color': '#111621' },
  waterway: { 'line-color': '#111621' },
  water_name: {
    'text-color': 'rgba(124, 141, 166, 0.55)',
    'text-halo-color': '#111621',
  },
  landcover_ice_shelf: { 'fill-color': '#20283a' },
  landcover_glacier: { 'fill-color': '#242d42' },
  landuse_residential: { 'fill-color': '#222a3d' },
  landcover_wood: { 'fill-pattern': null, 'fill-color': '#1a2533' },
  landuse_park: { 'fill-color': '#1a2634' },
  building: { 'fill-color': '#242d42', 'fill-outline-color': '#2e3a54' },
  'aeroway-area': { 'fill-color': '#171d2b' },
  'aeroway-runway': { 'fill-color': '#263046' },
  'aeroway-runway-casing': { 'line-color': '#34415e' },
  'aeroway-taxiway': { 'line-color': '#242d42' },
  road_area_pier: { 'fill-color': '#1c2231' },
  road_pier: { 'line-color': '#1c2231' },
  highway_path: { 'line-color': '#283249' },
  highway_minor: { 'line-color': '#263046' },
  highway_major_subtle: { 'line-color': '#2c3750' },
  highway_major_inner: { 'line-color': '#232c40' },
  highway_major_casing: { 'line-color': '#364361' },
  highway_motorway_subtle: { 'line-color': '#303c57' },
  highway_motorway_inner: {
    'line-color': ['interpolate', ['linear'], ['zoom'], 5.8, 'rgba(124, 141, 166, 0.35)', 6, '#273147'],
  },
  highway_motorway_casing: { 'line-color': '#3d4c6e' },
  railway_transit: { 'line-color': '#2f3a54' },
  railway_minor: { 'line-color': '#2f3a54' },
  railway: { 'line-color': '#2f3a54' },
  railway_transit_dashline: { 'line-color': '#1c2231' },
  railway_minor_dashline: { 'line-color': '#1c2231' },
  railway_dashline: { 'line-color': '#1c2231' },
  boundary_state: { 'line-color': '#2a344c' },
  'boundary_country_z0-4': { 'line-color': '#343f5a' },
  'boundary_country_z5-': { 'line-color': '#343f5a' },
  highway_name_other: { 'text-color': '#6b7d99', 'text-halo-color': '#111621' },
  highway_name_motorway: { 'text-color': '#6b7d99', 'text-halo-color': '#111621' },
  place_other: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_suburb: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_village: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_town: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_city: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_city_large: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_state: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_country_other: { 'text-color': '#8fa1ba', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_country_minor: { 'text-color': '#8fa1ba', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
  place_country_major: { 'text-color': '#8fa1ba', 'text-halo-color': 'rgba(13, 15, 20, 0.85)' },
};

export interface BasemapPaintTarget {
  getLayer(id: string): unknown;
  setPaintProperty(layerId: string, name: BasemapPaintProperty, value: unknown): unknown;
}

/**
 * Safely applies layer paint overrides to a loaded MapLibre style, skipping
 * missing layers or properties that upstream styles may rename or remove.
 */
export function applyBasemapPaintOverrides(
  target: BasemapPaintTarget,
  overrides: Readonly<Record<string, Readonly<Partial<Record<BasemapPaintProperty, unknown>>>>>
): void {
  for (const [layerId, props] of Object.entries(overrides)) {
    if (!target.getLayer(layerId)) continue;
    for (const [prop, value] of Object.entries(props) as Array<[BasemapPaintProperty, unknown]>) {
      try {
        target.setPaintProperty(layerId, prop, value);
      } catch {
        // Ignore individual style layer mismatches from upstream style updates.
      }
    }
  }
}

/**
 * Maps a Web Mercator zoom level (`map.getZoom()`) to a DuckDB GPS clustering
 * grid size in degrees, refining down to ~11m (`0.0001°`) at street zoom.
 */
export function gridStepForMercatorZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom < 2.2) return 1.5;
  if (zoom < 4.0) return 0.4;
  if (zoom < 6.0) return 0.1;
  if (zoom < 8.5) return 0.02;
  if (zoom < 11.0) return 0.004;
  if (zoom < 13.5) return 0.0005;
  return 0.0001;
}

/**
 * Computes a circle radius (in px) for a clustered GPS point count, matching
 * the ECharts fallback's 4–20 px diameter range.
 */
export function computeGpsPointRadius(cnt: number): number {
  const safeCnt = Math.max(0, Number.isFinite(cnt) ? cnt : 0);
  const raw = 2 + Math.log10(safeCnt + 1) * 2.6;
  return Math.max(2.5, Math.min(10.5, Number(raw.toFixed(2))));
}

export interface GpsPointFeatureProperties {
  cnt: number;
  country: string;
  city: string;
  radius: number;
}

export interface GpsPointFeature {
  type: 'Feature';
  id: number;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: GpsPointFeatureProperties;
}

export interface GpsPointFeatureCollection {
  type: 'FeatureCollection';
  features: GpsPointFeature[];
}

export function gpsPointsToGeoJson(points: readonly GpsPointRow[]): GpsPointFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: points.map((pt, idx) => ({
      type: 'Feature',
      id: idx,
      geometry: {
        type: 'Point',
        coordinates: [pt.lon, pt.lat],
      },
      properties: {
        cnt: pt.cnt,
        country: pt.country,
        city: pt.city,
        radius: computeGpsPointRadius(pt.cnt),
      },
    })),
  };
}

function wrapLongitude(lon: number): number {
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  if (wrapped === -180 && lon > 0) return 180;
  return wrapped;
}

/**
 * Normalizes a MapLibre viewport bounding box into `[-90, 90]` latitude and
 * `[-180, 180]` longitude bounds suitable for DuckDB SQL `BETWEEN` filtering.
 * When the viewport spans the full globe or crosses the antimeridian, falls
 * back to `[-180, 180]` longitude so neither hemisphere is dropped.
 */
export function normalizeMapLibreBounds(
  swLon: number,
  swLat: number,
  neLon: number,
  neLat: number
): GpsViewportBounds {
  const safeSwLat = Number.isFinite(swLat) ? Math.max(-90, Math.min(90, swLat)) : -90;
  const safeNeLat = Number.isFinite(neLat) ? Math.max(-90, Math.min(90, neLat)) : 90;
  const minLat = Math.min(safeSwLat, safeNeLat);
  const maxLat = Math.max(safeSwLat, safeNeLat);

  if (!Number.isFinite(swLon) || !Number.isFinite(neLon) || neLon - swLon >= 359) {
    return { minLat, maxLat, minLon: -180, maxLon: 180 };
  }

  const wrappedWest = wrapLongitude(swLon);
  const wrappedEast = wrapLongitude(neLon);
  if (wrappedWest <= wrappedEast) {
    return { minLat, maxLat, minLon: wrappedWest, maxLon: wrappedEast };
  }

  return { minLat, maxLat, minLon: -180, maxLon: 180 };
}

export function padBounds(bounds: GpsViewportBounds, marginFactor = 0.5): GpsViewportBounds {
  const latSpan = Math.max(0.5, bounds.maxLat - bounds.minLat);
  const lonSpan = Math.max(0.5, bounds.maxLon - bounds.minLon);
  return {
    minLat: Math.max(-90, bounds.minLat - latSpan * marginFactor),
    maxLat: Math.min(90, bounds.maxLat + latSpan * marginFactor),
    minLon: Math.max(-180, bounds.minLon - lonSpan * marginFactor),
    maxLon: Math.min(180, bounds.maxLon + lonSpan * marginFactor),
  };
}

export function boundsContained(
  inner: GpsViewportBounds | undefined,
  outer: GpsViewportBounds | undefined
): boolean {
  if (!outer) return true;
  if (!inner) return false;
  return (
    inner.minLat >= outer.minLat &&
    inner.maxLat <= outer.maxLat &&
    inner.minLon >= outer.minLon &&
    inner.maxLon <= outer.maxLon
  );
}

export type OpenFreeMapProbeResult =
  | { ok: true }
  | { ok: false; reason: 'offline' | 'network' };

/**
 * Checks whether the browser is online and can fetch and parse a valid MapLibre
 * v8 style JSON from OpenFreeMap within the timeout window.
 */
export async function probeOpenFreeMapStyle(
  styleUrl: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    isOnline?: boolean;
  }
): Promise<OpenFreeMapProbeResult> {
  const onlineNow = () =>
    options?.isOnline ?? (typeof navigator === 'undefined' ? true : navigator.onLine);

  if (!onlineNow()) {
    return { ok: false, reason: 'offline' };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 6000;
  const controller = new AbortController();

  const onParentAbort = () => {
    controller.abort(options?.signal?.reason);
  };
  if (options?.signal) {
    if (options.signal.aborted) {
      controller.abort(options.signal.reason);
    } else {
      options.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timerId = setTimeout(() => {
    controller.abort(new Error('OpenFreeMap style probe timed out'));
  }, timeoutMs);

  try {
    const res = await fetchImpl(styleUrl, {
      signal: controller.signal,
      cache: 'default',
    });
    if (!res.ok) {
      return { ok: false, reason: onlineNow() ? 'network' : 'offline' };
    }
    const data: unknown = await res.json();
    const validStyle =
      data !== null &&
      typeof data === 'object' &&
      (data as { version?: unknown }).version === 8 &&
      typeof (data as { sources?: unknown }).sources === 'object' &&
      (data as { sources?: unknown }).sources !== null &&
      Array.isArray((data as { layers?: unknown }).layers);
    if (!validStyle) {
      return { ok: false, reason: onlineNow() ? 'network' : 'offline' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: onlineNow() ? 'network' : 'offline' };
  } finally {
    clearTimeout(timerId);
    options?.signal?.removeEventListener('abort', onParentAbort);
  }
}
