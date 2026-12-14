import type {
  CircleLayerSpecification, GeoJSONSource, Map as MapLibreMap, StyleSpecification,
} from 'maplibre-gl';
import { getThemeColors, type CountryMapData } from './chartOptions';
import type { GpsPointRow } from './duckdbEngine';
import { gpsPointsToGeoJson } from './gpsMapUtils';
import { COUNTRY_TILE_LAYER, WORLD_TILE_MAX_ZOOM, WORLD_TILE_URL } from './worldMapProtocol';
import type { ResolvedTheme } from '../types/photo';

export const COUNTRY_SOURCE = 'lrstat-countries';
export const COUNTRY_LAYER = 'lrstat-country-fill';
export const GPS_SOURCE = 'lrstat-gps-points';
export const GPS_LAYER = 'lrstat-gps-circles';

// Match the ECharts cursor gap and flip each axis independently near an edge.
export function tooltipOffset(pointer: number, size: number, available: number): number {
  const gap = 20;
  const offset = pointer + size + gap > available ? pointer - size - gap : pointer + gap;
  return Math.max(0, Math.round(offset));
}

export function localMapStyle(theme: ResolvedTheme): StyleSpecification {
  const tc = getThemeColors(theme);
  return {
    version: 8,
    sources: {
      [COUNTRY_SOURCE]: {
        type: 'vector',
        tiles: [WORLD_TILE_URL],
        maxzoom: WORLD_TILE_MAX_ZOOM,
      },
    },
    layers: [
      { id: 'ocean', type: 'background', paint: { 'background-color': tc.mapOcean } },
      {
        id: COUNTRY_LAYER,
        type: 'fill',
        source: COUNTRY_SOURCE,
        'source-layer': COUNTRY_TILE_LAYER,
        paint: {
          'fill-color': [
            'case',
            ['boolean', ['feature-state', 'hover'], false],
            tc.mapEmphasisArea,
            ['to-color', ['feature-state', 'color'], tc.mapArea],
          ],
          'fill-outline-color': tc.mapBorder,
        },
      },
    ],
  };
}

// Keep visible tiles in place while the user changes the legend or filters.
export function countryColors(
  names: readonly string[],
  data: CountryMapData | undefined,
  [min, max]: [number, number],
  highlight?: { range: [number, number]; color: string }
): Map<number, string> {
  const colors = new Map<number, string>();
  if (!data) return colors;
  const byName = new Map(data.entries.map(entry => [entry.name, entry]));
  names.forEach((name, id) => {
    const entry = byName.get(name);
    if (!entry || entry.value < min || entry.value > max) return;
    // Change the fill only. Direct country hover still takes precedence in the style.
    const active = highlight && entry.value >= highlight.range[0] && entry.value <= highlight.range[1];
    colors.set(id, active ? highlight.color : entry.color);
  });
  return colors;
}

function gpsCircleLayer(theme: ResolvedTheme): CircleLayerSpecification {
  const tc = getThemeColors(theme);
  return {
    id: GPS_LAYER,
    type: 'circle',
    source: GPS_SOURCE,
    layout: { 'circle-sort-key': ['-', ['get', 'cnt']] },
    paint: {
      'circle-radius': [
        'case', ['boolean', ['feature-state', 'hover'], false],
        ['*', ['get', 'radius'], 1.3], ['get', 'radius'],
      ],
      'circle-color': [
        'case', ['boolean', ['feature-state', 'hover'], false], tc.gpsPointEmphasis, tc.gpsPoint,
      ],
      'circle-stroke-color': tc.gpsPointBorder,
      'circle-stroke-width': ['case', ['boolean', ['feature-state', 'hover'], false], 1.5, 1],
      'circle-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 1, 0.85],
    },
  };
}

// Each loaded style has its own sources and feature state. Discard this
// cache on style replacement, while keeping it for filter and legend changes.
export function createOverlayUpdater(map: MapLibreMap, theme: ResolvedTheme, names?: readonly string[]) {
  const { mapEmphasisArea } = getThemeColors(theme);
  const country = (id: number) => ({ source: COUNTRY_SOURCE, sourceLayer: COUNTRY_TILE_LAYER, id });
  let colors = new Map<number, string>();
  let lastPoints: GpsPointRow[] | undefined;
  return (
    { countries, points }: { countries?: CountryMapData; points?: GpsPointRow[] },
    range: [number, number],
    legendHover: [number, number] | null = null
  ) => {
    if (names) {
      const highlight = legendHover ? { range: legendHover, color: mapEmphasisArea } : undefined;
      const next = countryColors(names, countries, range, highlight);
      for (const id of colors.keys()) {
        if (!next.has(id)) map.removeFeatureState(country(id), 'color');
      }
      for (const [id, color] of next) {
        if (color !== colors.get(id)) map.setFeatureState(country(id), { color });
      }
      colors = next;
    }
    if (lastPoints === points) return;
    lastPoints = points;
    const source = map.getSource<GeoJSONSource>(GPS_SOURCE);
    if (!points) {
      if (source) {
        map.removeLayer(GPS_LAYER);
        map.removeSource(GPS_SOURCE);
      }
    } else if (source) {
      source.setData(gpsPointsToGeoJson(points));
    } else {
      map.addSource(GPS_SOURCE, { type: 'geojson', data: gpsPointsToGeoJson(points) });
      map.addLayer(gpsCircleLayer(theme));
    }
  };
}
