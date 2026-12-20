import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import type { GpsPointRow, GpsViewportBounds } from './duckdbEngine';
import type { CountryFeature, WorldGeoJson } from './geoLookup';
import type { ResolvedTheme } from '../types/photo';

export const OPENFREEMAP_STYLES: Record<ResolvedTheme, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
};

export const DEFAULT_MAPLIBRE_ZOOM = 0.6;
export const DEFAULT_MAPLIBRE_BOUNDS: [[number, number], [number, number]] = [
  [-179, -56],
  [179, 83.8],
];
export const DEFAULT_MAPLIBRE_FIT_PADDING = 12;
export const MAPLIBRE_MIN_ZOOM = -2;
export const MAPLIBRE_TILE_SIZE = 512;
export const MERCATOR_MAX_LAT = 85;
export const ECHARTS_DEFAULT_BOX_FIT = 0.8;
export const DEFAULT_ECHARTS_WORLD_ZOOM = 1.18;
export const MAX_ECHARTS_WORLD_ZOOM = 200;

// Reset fits both axes, so on a short card the height decides the zoom.
// Ask the camera for that fit even when an earlier, larger panel set a
// higher minimum. Only Countries needs the limit on the shared camera.
export function applyWorldMapZoomLimit(
  map: Pick<MapLibreMap, 'cameraForBounds' | 'getMinZoom' | 'setMinZoom'>,
  countryMode: boolean
): void {
  const zoom = countryMode
    ? map.cameraForBounds(DEFAULT_MAPLIBRE_BOUNDS, { padding: DEFAULT_MAPLIBRE_FIT_PADDING })?.zoom
    : MAPLIBRE_MIN_ZOOM;
  if (zoom === undefined || !Number.isFinite(zoom)) return;
  const min = Math.max(MAPLIBRE_MIN_ZOOM, zoom);
  if (Math.abs(map.getMinZoom() - min) > 1e-8) map.setMinZoom(min);
}

// Keep the centre longitude free to pan across the date line, even at
// world scale. Disabling world copies would also constrain the camera.
export function worldMapInset(width: number, zoom: number): number {
  return Math.max(0, (width - MAPLIBRE_TILE_SIZE * 2 ** zoom) / 2);
}

/**
 * Projects a WGS84 latitude (degrees) into Web Mercator spherical degrees
 * matching MapLibre's vertical scale (clamped to ±85°).
 */
export function projectMercatorY(lat: number): number {
  const clamped = Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  return (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + rad / 2));
}

/**
 * Unprojects a Web Mercator Y degree coordinate back into WGS84 latitude.
 */
export function unprojectMercatorY(y: number): number {
  const rad = 2 * Math.atan(Math.exp((y * Math.PI) / 180)) - Math.PI / 2;
  return Math.max(-90, Math.min(90, (rad * 180) / Math.PI));
}

const [[west, south], [east, north]] = DEFAULT_MAPLIBRE_BOUNDS;
const southY = projectMercatorY(south);
const northY = projectMercatorY(north);
const centerY = (northY + southY) / 2;
export const ECHARTS_MERCATOR_WORLD_BOUNDS: [[number, number], [number, number]] = [
  [west, southY],
  [east, northY],
];
export const ECHARTS_MERCATOR_WORLD_CENTER: [number, number] = [0, centerY];

// The display atlas omits Antarctica. A square Mercator canvas forces its
// centre to the equator, pushing the land into the top half of tall panels.
const projectedHeight = northY - southY;
export const WORLD_MAP_HEIGHT_RATIO = projectedHeight / (east - west);

// Return null for the responsive world overview. Measure against the outer
// panel because using the changing canvas height can undo a fractional zoom.
export function worldMapZoomHeight(width: number, height: number, zoom: number): number | null {
  const world = MAPLIBRE_TILE_SIZE * 2 ** zoom;
  const fitted = (height - 2 * DEFAULT_MAPLIBRE_FIT_PADDING) * 360 / projectedHeight;
  // MapLibre limits the minimum zoom to the canvas height. On a tall
  // screen a zoomed-in canvas can be as high as the panel is wide. Allow
  // one pixel for rounding between CSS and the camera's dimensions.
  if (world <= Math.min(width, fitted) + 1) return null;

  // Leave room to centre the atlas without crossing a Mercator pole.
  return Math.floor(world * (1 - Math.abs(centerY) / 180));
}

// During zoom-out the canvas can still be taller than the overview.
// Reserve equal space at the top and bottom so MapLibre can keep the
// projected land centred throughout the animation.
export function worldMapVerticalPadding(width: number, height: number): number {
  const fitPadding = 2 * DEFAULT_MAPLIBRE_FIT_PADDING;
  // Match the whole CSS pixels MapLibre reads from the fitted container.
  const landHeight = Math.round((width - fitPadding) * WORLD_MAP_HEIGHT_RATIO);
  return Math.max(0, (height - landHeight - fitPadding) / 2);
}

function projectRingToMercator(ring: readonly number[][]): number[][] {
  return ring.map(([lon, lat]) => [lon, projectMercatorY(lat)]);
}

function projectFeatureToMercator(feature: CountryFeature): CountryFeature {
  if (feature.geometry.type === 'Polygon') {
    const poly = feature.geometry.coordinates as number[][][];
    return {
      ...feature,
      geometry: {
        type: 'Polygon',
        coordinates: poly.map(projectRingToMercator),
      },
    };
  }
  const multi = feature.geometry.coordinates as number[][][][];
  return {
    ...feature,
    geometry: {
      type: 'MultiPolygon',
      coordinates: multi.map((poly) => poly.map(projectRingToMercator)),
    },
  };
}

/**
 * One-time translation of WGS84 GeoJSON world polygons into pre-projected Web
 * Mercator coordinates for ECharts registration (avoids per-render projection overhead).
 */
export function projectWorldGeoJsonToMercator(geo: WorldGeoJson): WorldGeoJson {
  return {
    type: 'FeatureCollection',
    features: geo.features.map(projectFeatureToMercator),
  };
}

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
 * so ocean matches `--bg-surface` (`#151922`) and land/borders match `Countries`.
 */
export const DARK_MAP_PAINT_OVERRIDES: Readonly<
  Record<string, Readonly<Partial<Record<BasemapPaintProperty, unknown>>>>
> = {
  background: { 'background-color': '#1e2433' },
  water: { 'fill-color': '#151922' },
  water_intermittent: { 'fill-color': '#151922' },
  waterway: { 'line-color': '#151922' },
  water_name: {
    'text-color': 'rgba(124, 141, 166, 0.55)',
    'text-halo-color': '#151922',
  },
  landcover_ice_shelf: { 'fill-color': '#232b3e' },
  landcover_glacier: { 'fill-color': '#263046' },
  landuse_residential: { 'fill-color': '#242c40' },
  landcover_wood: { 'fill-pattern': null, 'fill-color': '#1c2838' },
  landuse_park: { 'fill-color': '#1c2838' },
  park: { 'fill-color': '#1c2838' },
  building: { 'fill-color': '#262f45', 'fill-outline-color': '#303c56' },
  'aeroway-area': { 'fill-color': '#1a202e' },
  'aeroway-runway': { 'fill-color': '#28334a' },
  'aeroway-runway-casing': { 'line-color': '#34415e' },
  'aeroway-taxiway': { 'line-color': '#252e44' },
  road_area_pier: { 'fill-color': '#1e2433' },
  road_pier: { 'line-color': '#1e2433' },
  highway_path: { 'line-color': '#2a344c' },
  highway_minor: { 'line-color': '#283249' },
  highway_major_subtle: { 'line-color': '#2e3953' },
  highway_major_inner: { 'line-color': '#252e44' },
  highway_major_casing: { 'line-color': '#384664' },
  highway_motorway_subtle: { 'line-color': '#323f5b' },
  highway_motorway_inner: {
    'line-color': ['interpolate', ['linear'], ['zoom'], 5.8, 'rgba(124, 141, 166, 0.35)', 6, '#29344d'],
  },
  highway_motorway_casing: { 'line-color': '#405073' },
  railway_transit: { 'line-color': '#313d58' },
  railway_minor: { 'line-color': '#313d58' },
  railway: { 'line-color': '#313d58' },
  railway_transit_dashline: { 'line-color': '#1e2433' },
  railway_minor_dashline: { 'line-color': '#1e2433' },
  railway_dashline: { 'line-color': '#1e2433' },
  boundary_state: { 'line-color': '#2a344c' },
  'boundary_country_z0-4': { 'line-color': '#343f5a' },
  'boundary_country_z5-': { 'line-color': '#343f5a' },
  highway_name_other: { 'text-color': '#6b7d99', 'text-halo-color': '#1e2433' },
  highway_name_motorway: { 'text-color': '#6b7d99', 'text-halo-color': '#1e2433' },
  place_other: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_suburb: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_village: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_town: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_city: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_city_large: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_state: { 'text-color': '#7c8da6', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_country_other: { 'text-color': '#8fa1ba', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_country_minor: { 'text-color': '#8fa1ba', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
  place_country_major: { 'text-color': '#8fa1ba', 'text-halo-color': 'rgba(30, 36, 51, 0.85)' },
};

/**
 * Paint overrides applied to OpenFreeMap's `styles/positron` layers on `style.load`
 * so ocean matches `--bg-surface` (`#ffffff`) and land/borders match `Countries` (`#e8edf3` / `#a3b1c2`).
 */
export const LIGHT_MAP_PAINT_OVERRIDES: Readonly<
  Record<string, Readonly<Partial<Record<BasemapPaintProperty, unknown>>>>
> = {
  background: { 'background-color': '#e8edf3' },
  water: { 'fill-color': '#ffffff' },
  water_intermittent: { 'fill-color': '#ffffff' },
  waterway: { 'line-color': '#ffffff' },
  water_name: {
    'text-color': 'rgba(91, 107, 130, 0.65)',
    'text-halo-color': '#ffffff',
  },
  landcover_ice_shelf: { 'fill-color': '#edf1f6' },
  landcover_glacier: { 'fill-color': '#f0f4f8' },
  landuse_residential: { 'fill-color': '#e2e8f0' },
  landcover_wood: { 'fill-pattern': null, 'fill-color': '#dce6e1' },
  landuse_park: { 'fill-color': '#dde7e2' },
  park: { 'fill-color': '#dde7e2' },
  building: { 'fill-color': '#dbe2ec', 'fill-outline-color': '#cbd5e1' },
  'aeroway-area': { 'fill-color': '#dfe6ef' },
  'aeroway-runway': { 'fill-color': '#cbd5e1' },
  'aeroway-runway-casing': { 'line-color': '#b6c3d4' },
  'aeroway-taxiway': { 'line-color': '#d2dbe6' },
  road_area_pier: { 'fill-color': '#e8edf3' },
  road_pier: { 'line-color': '#e8edf3' },
  highway_path: { 'line-color': '#d4dce7' },
  highway_minor: { 'line-color': '#f6f8fb' },
  highway_major_subtle: { 'line-color': '#f8fafc' },
  highway_major_inner: { 'line-color': '#ffffff' },
  highway_major_casing: { 'line-color': '#cbd5e1' },
  highway_motorway_subtle: { 'line-color': '#f1f5f9' },
  highway_motorway_inner: { 'line-color': '#ffffff' },
  highway_motorway_casing: { 'line-color': '#b6c3d4' },
  railway_transit: { 'line-color': '#c4cfde' },
  railway_minor: { 'line-color': '#c4cfde' },
  railway: { 'line-color': '#c4cfde' },
  railway_transit_dashline: { 'line-color': '#e8edf3' },
  railway_minor_dashline: { 'line-color': '#e8edf3' },
  railway_dashline: { 'line-color': '#e8edf3' },
  boundary_state: { 'line-color': '#c3cddb' },
  'boundary_country_z0-4': { 'line-color': '#a3b1c2' },
  'boundary_country_z5-': { 'line-color': '#a3b1c2' },
  highway_name_other: { 'text-color': '#64748b', 'text-halo-color': 'rgba(255, 255, 255, 0.85)' },
  highway_name_motorway: { 'text-color': '#64748b', 'text-halo-color': 'rgba(255, 255, 255, 0.85)' },
  place_other: { 'text-color': '#475569', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_suburb: { 'text-color': '#475569', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_village: { 'text-color': '#475569', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_town: { 'text-color': '#475569', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_city: { 'text-color': '#475569', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_city_large: { 'text-color': '#475569', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_state: { 'text-color': '#475569', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_country_other: { 'text-color': '#334155', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_country_minor: { 'text-color': '#334155', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
  place_country_major: { 'text-color': '#334155', 'text-halo-color': 'rgba(232, 237, 243, 0.9)' },
};

export function getMapPaintOverrides(
  theme: ResolvedTheme
): Readonly<Record<string, Readonly<Partial<Record<BasemapPaintProperty, unknown>>>>> {
  return theme === 'dark' ? DARK_MAP_PAINT_OVERRIDES : LIGHT_MAP_PAINT_OVERRIDES;
}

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

type ClusterLocation = Omit<GpsPointRow, 'lat' | 'lon' | 'cnt'>;

export function isMixedCountryCluster(point: ClusterLocation): boolean {
  return !!(point.countryCount || point.hasUnknownCountry);
}

export function gpsClusterLabel(point: ClusterLocation): string {
  const countries = point.countryCount
    ? `${point.countryCount.toLocaleString()} countries`
    : point.hasUnknownCountry ? '1 country' : point.country;
  const cities = point.cityCount ? `${point.cityCount.toLocaleString()} cities` : point.city;
  return [countries + (point.hasUnknownCountry ? ' + unknown' : ''), cities]
    .filter(Boolean).join(' · ');
}

export interface GpsPointFeatureProperties extends Omit<GpsPointRow, 'lat' | 'lon'> {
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
    features: points.map(({ lat, lon, ...point }, idx) => ({
      type: 'Feature',
      id: idx,
      geometry: {
        type: 'Point',
        coordinates: [lon, lat],
      },
      properties: {
        ...point,
        radius: computeGpsPointRadius(point.cnt),
      },
    })),
  };
}

function wrapLongitude(lon: number): number {
  const remainder = lon % 360;
  if (remainder < -180) return remainder + 360;
  if (remainder > 180) return remainder - 360;
  return remainder;
}

function longitudeSpan(bounds: GpsViewportBounds): number {
  const span = bounds.maxLon - bounds.minLon;
  return span < 0 ? span + 360 : span;
}

// MapLibre may return an unwrapped viewport or a west/east pair across ±180°.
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

  if (!Number.isFinite(swLon) || !Number.isFinite(neLon) || Math.abs(neLon - swLon) >= 360) {
    return { minLat, maxLat, minLon: -180, maxLon: 180 };
  }

  const wrappedWest = wrapLongitude(swLon);
  const wrappedEast = wrapLongitude(neLon);
  const minLon = wrappedWest === 180 ? -180 : wrappedWest;
  const maxLon = swLon === neLon ? minLon : wrappedEast === -180 ? 180 : wrappedEast;
  return { minLat, maxLat, minLon, maxLon };
}

export function padBounds(
  bounds: GpsViewportBounds, marginFactor = 0.5, wrap = true
): GpsViewportBounds {
  const latSpan = bounds.maxLat - bounds.minLat;
  const lonSpan = longitudeSpan(bounds);
  if (latSpan <= 0 || lonSpan <= 0 || marginFactor <= 0) return bounds;
  const latMargin = Math.max(0.5, latSpan) * marginFactor;
  const lonMargin = Math.max(0.5, lonSpan) * marginFactor;
  const expand = wrap ? normalizeMapLibreBounds : clipEChartsViewportBounds;
  return expand(
    bounds.minLon - lonMargin,
    bounds.minLat - latMargin,
    bounds.minLon + lonSpan + lonMargin,
    bounds.maxLat + latMargin
  );
}

export function boundsContained(
  inner: GpsViewportBounds | undefined,
  outer: GpsViewportBounds | undefined
): boolean {
  if (!outer) return true;
  if (!inner) return false;
  const outerSpan = longitudeSpan(outer);
  const innerSpan = longitudeSpan(inner);
  const westOffset = inner.minLon - outer.minLon;
  const eastwardOffset = westOffset < 0 ? westOffset + 360 : westOffset;
  return (
    inner.minLat >= outer.minLat &&
    inner.maxLat <= outer.maxLat &&
    (outerSpan === 360 || eastwardOffset + innerSpan <= outerSpan)
  );
}

/**
 * Returns true when `bounds` represents a valid sub-global region rather than
 * the full-world default view.
 */
export function isSubGlobalBounds(bounds: GpsViewportBounds | null | undefined): boolean {
  if (!bounds) return false;
  const { minLat, maxLat, minLon, maxLon } = bounds;
  if (
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLat) ||
    !Number.isFinite(minLon) ||
    !Number.isFinite(maxLon)
  ) {
    return false;
  }
  const lonSpan = longitudeSpan(bounds);
  if (minLat >= maxLat || lonSpan <= 0) return false;
  return lonSpan < 300 || maxLat - minLat < 115;
}

/**
 * Compares two GPS viewport bounding boxes within `eps` degrees on all edges.
 */
export function boundsNearlyEqual(
  a: GpsViewportBounds | null | undefined,
  b: GpsViewportBounds | null | undefined,
  eps = 0.01
): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.minLat - b.minLat) <= eps &&
    Math.abs(a.maxLat - b.maxLat) <= eps &&
    Math.abs(wrapLongitude(a.minLon - b.minLon)) <= eps &&
    Math.abs(wrapLongitude(a.maxLon - b.maxLon)) <= eps &&
    Math.abs(longitudeSpan(a) - longitudeSpan(b)) <= 2 * eps
  );
}

export function pointInGpsBounds(lat: number, lon: number, bounds: GpsViewportBounds): boolean {
  if (
    lat < bounds.minLat || lat > bounds.maxLat ||
    longitudeSpan(bounds) <= 0 || bounds.minLat >= bounds.maxLat
  ) {
    return false;
  }
  const inLongitudeRange = (value: number) => bounds.minLon > bounds.maxLon
    ? value >= bounds.minLon || value <= bounds.maxLon
    : value >= bounds.minLon && value <= bounds.maxLon;
  return inLongitudeRange(lon) || (Math.abs(lon) === 180 && inLongitudeRange(-lon));
}

// ECharts draws one copy of the world, so blank space past its edge has no locations.
export function clipEChartsViewportBounds(
  west: number, south: number, east: number, north: number
): GpsViewportBounds {
  return {
    minLat: Math.max(-90, Math.min(90, Math.min(south, north))),
    maxLat: Math.max(-90, Math.min(90, Math.max(south, north))),
    minLon: Math.max(-180, Math.min(180, Math.min(west, east))),
    maxLon: Math.max(-180, Math.min(180, Math.max(west, east))),
  };
}

// When carrying a wrapped MapLibre view to ECharts, fit its wider side.
export function toEChartsGpsBounds(bounds: GpsViewportBounds): GpsViewportBounds {
  if (bounds.minLon <= bounds.maxLon) return bounds;
  return 180 - bounds.minLon >= bounds.maxLon + 180
    ? { ...bounds, maxLon: 180 }
    : { ...bounds, minLon: -180 };
}

function formatLatEdge(lat: number, decimals: number): string {
  const dir = lat >= 0 ? 'N' : 'S';
  return `${Math.abs(lat).toFixed(decimals)}°${dir}`;
}

function formatLonEdge(lon: number, decimals: number): string {
  const dir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lon).toFixed(decimals)}°${dir}`;
}

/**
 * Formats a GPS viewport bounding box concisely for display inside the Locations
 * filter dropdown (e.g., `35.40°N–36.00°N, 139.40°E–140.10°E`).
 */
export function formatBoundsShort(bounds: GpsViewportBounds): string {
  const latSpan = Math.abs(bounds.maxLat - bounds.minLat);
  const lonSpan = longitudeSpan(bounds);
  const decimals = Math.min(latSpan, lonSpan) < 2 ? 2 : 1;
  return `${formatLatEdge(bounds.minLat, decimals)}–${formatLatEdge(bounds.maxLat, decimals)}, ${formatLonEdge(bounds.minLon, decimals)}–${formatLonEdge(bounds.maxLon, decimals)}`;
}

const GPS_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const GPS_DATE_DAY_MONTH_YEAR_FMT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const GPS_DATE_DAY_MONTH_FMT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const GPS_DATE_MONTH_YEAR_FMT = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

function parseGpsDate(
  value: string | null | undefined
): { y: number; m: number; d: number; ms: number } | null {
  if (!value) return null;
  const match = GPS_DATE_RE.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return { y, m, d, ms };
}

/**
 * Formats a `YYYY-MM-DD` date span concisely for the Clusters map subtitle.
 */
export function formatGpsDateRange(
  minDate: string | null,
  maxDate: string | null
): string | null {
  const a = parseGpsDate(minDate);
  const b = parseGpsDate(maxDate);
  if (!a && !b) return null;
  if (!a || !b) {
    const only = (a ?? b)!;
    return GPS_DATE_DAY_MONTH_YEAR_FMT.format(only.ms);
  }
  const [from, to] = a.ms <= b.ms ? [a, b] : [b, a];
  if (from.ms === to.ms) {
    return GPS_DATE_DAY_MONTH_YEAR_FMT.format(from.ms);
  }
  if (from.y === to.y && from.m === to.m) {
    return `${from.d}–${GPS_DATE_DAY_MONTH_YEAR_FMT.format(to.ms)}`;
  }
  if (from.y === to.y) {
    return `${GPS_DATE_DAY_MONTH_FMT.format(from.ms)} – ${GPS_DATE_DAY_MONTH_YEAR_FMT.format(to.ms)}`;
  }
  return `${GPS_DATE_MONTH_YEAR_FMT.format(from.ms)} – ${GPS_DATE_MONTH_YEAR_FMT.format(to.ms)}`;
}

/**
 * Computes ECharts `{ zoom, center }` for a pre-projected Web Mercator `'world'`
 * map matching `ECHARTS_MERCATOR_WORLD_BOUNDS` (`aspectScale: 1`) from WGS84 bounds.
 */
export function computeEChartsGeoViewFromBounds(
  bounds: GpsViewportBounds | null | undefined,
  viewWidth: number,
  viewHeight: number
): { zoom: number; center: [number, number] } | null {
  if (!isSubGlobalBounds(bounds) || !bounds || viewWidth <= 0 || viewHeight <= 0) {
    return null;
  }
  const [[minWorldX, minWorldY], [maxWorldX, maxWorldY]] = ECHARTS_MERCATOR_WORLD_BOUNDS;
  const worldWidth = maxWorldX - minWorldX;
  const worldHeight = maxWorldY - minWorldY;
  const geoAspect = worldWidth / worldHeight;
  const viewAspect = viewWidth / viewHeight;

  const lonSpanAtZoom1 =
    (viewAspect >= geoAspect ? worldWidth * (viewAspect / geoAspect) : worldWidth) /
    ECHARTS_DEFAULT_BOX_FIT;
  const mercYSpanAtZoom1 =
    (viewAspect >= geoAspect ? worldHeight : worldHeight * (geoAspect / viewAspect)) /
    ECHARTS_DEFAULT_BOX_FIT;

  const fit = toEChartsGpsBounds(bounds);
  const minY = projectMercatorY(fit.minLat);
  const maxY = projectMercatorY(fit.maxLat);
  const center: [number, number] = [
    (fit.minLon + fit.maxLon) / 2,
    (minY + maxY) / 2,
  ];

  const zoomX = lonSpanAtZoom1 / Math.max(0.05, fit.maxLon - fit.minLon);
  const zoomY = mercYSpanAtZoom1 / Math.max(0.05, maxY - minY);
  // Rounding a fit up can clip an item right on the selected edge (notably
  // ±180°). Allow for floating-point error in the inverse pixel transform.
  const zoom = Math.max(1, Math.min(MAX_ECHARTS_WORLD_ZOOM, Math.min(zoomX, zoomY) * (1 - 1e-10)));
  return { zoom, center };
}

export type OpenFreeMapResult =
  | { ok: true; style: StyleSpecification }
  | { ok: false; reason: 'offline' | 'network' };

/**
 * Fetch the style once so the local map stays usable until the online style
 * is available. Reject incomplete style responses before switching basemaps.
 */
export async function fetchOpenFreeMapStyle(
  styleUrl: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    isOnline?: boolean;
  }
): Promise<OpenFreeMapResult> {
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
    return { ok: true, style: data as StyleSpecification };
  } catch {
    return { ok: false, reason: onlineNow() ? 'network' : 'offline' };
  } finally {
    clearTimeout(timerId);
    options?.signal?.removeEventListener('abort', onParentAbort);
  }
}
