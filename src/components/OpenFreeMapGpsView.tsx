import { useEffect, useRef } from 'react';
import {
  Map as MapLibreMap,
  Popup,
  setWorkerUrl,
  type GeoJSONSource,
  type MapLayerMouseEvent,
  type MapSourceDataEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { getThemeColors } from '../lib/chartOptions';
import type { GpsPointRow, GpsViewportBounds } from '../lib/duckdbEngine';
import {
  applyBasemapPaintOverrides,
  DARK_MAP_PAINT_OVERRIDES,
  DEFAULT_OPENFREEMAP_BOUNDS,
  DEFAULT_OPENFREEMAP_FIT_PADDING,
  getOpenFreeMapStyleUrl,
  gpsPointsToGeoJson,
  normalizeMapLibreBounds,
} from '../lib/gpsMapUtils';
import type { ResolvedTheme } from '../types/photo';

setWorkerUrl(maplibreWorkerUrl);

const GPS_SOURCE_ID = 'lrstat-gps-points';
const GPS_LAYER_ID = 'lrstat-gps-circles';

export interface OpenFreeMapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => number | undefined;
  exportPng: () => Promise<string | null>;
}

export interface OpenFreeMapGpsViewProps {
  points: GpsPointRow[];
  theme: ResolvedTheme;
  height: number;
  isFullscreen: boolean;
  loading: boolean;
  onViewportChange: (info: { zoom: number; bounds: GpsViewportBounds }) => void;
  onCountryClick: (country: string) => void;
  onFallback: (reason: 'webgl' | 'network') => void;
  onReady?: (handle: OpenFreeMapHandle | null) => void;
}

export function OpenFreeMapGpsView({
  points,
  theme,
  height,
  isFullscreen,
  loading,
  onViewportChange,
  onCountryClick,
  onFallback,
  onReady,
}: OpenFreeMapGpsViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const hoveredIdRef = useRef<string | number | null>(null);
  const loadedStyleUrlRef = useRef<string | null>(null);
  const hasLoadedStyleRef = useRef(false);
  const hasBasemapTileRef = useRef(false);
  const fallbackFiredRef = useRef(false);
  const disposedRef = useRef(false);

  const pointsRef = useRef(points);
  pointsRef.current = points;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  const onCountryClickRef = useRef(onCountryClick);
  onCountryClickRef.current = onCountryClick;
  const onFallbackRef = useRef(onFallback);
  onFallbackRef.current = onFallback;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    disposedRef.current = false;
    fallbackFiredRef.current = false;
    hasLoadedStyleRef.current = false;
    hasBasemapTileRef.current = false;
    hoveredIdRef.current = null;

    const el = hostRef.current;
    if (!el) return;

    const fireFallback = (reason: 'webgl' | 'network') => {
      if (disposedRef.current || fallbackFiredRef.current) return;
      fallbackFiredRef.current = true;
      onFallbackRef.current(reason);
    };

    const initialStyleUrl = getOpenFreeMapStyleUrl(themeRef.current);
    loadedStyleUrlRef.current = initialStyleUrl;

    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container: el,
        style: initialStyleUrl,
        bounds: DEFAULT_OPENFREEMAP_BOUNDS,
        fitBoundsOptions: { padding: DEFAULT_OPENFREEMAP_FIT_PADDING },
        minZoom: 0,
        maxZoom: 18,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        attributionControl: { compact: true },
      });
    } catch {
      fireFallback('webgl');
      return;
    }

    mapRef.current = map;

    const attribEl = el.querySelector<HTMLDetailsElement>('.maplibregl-ctrl-attrib');
    if (attribEl) {
      attribEl.classList.add('maplibregl-compact');
      attribEl.classList.remove('maplibregl-compact-show');
      attribEl.removeAttribute('open');
    }

    const popup = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      className: 'gps-map-popup',
    });
    popupRef.current = popup;

    const emitViewport = (m: MapLibreMap) => {
      if (disposedRef.current) return;
      const bounds = m.getBounds();
      const sw = bounds.getSouthWest();
      const ne = bounds.getNorthEast();
      onViewportChangeRef.current({
        zoom: m.getZoom(),
        bounds: normalizeMapLibreBounds(sw.lng, sw.lat, ne.lng, ne.lat),
      });
    };

    const clearHover = () => {
      if (hoveredIdRef.current !== null && map.getSource(GPS_SOURCE_ID)) {
        map.setFeatureState(
          { source: GPS_SOURCE_ID, id: hoveredIdRef.current },
          { hover: false }
        );
      }
      hoveredIdRef.current = null;
    };

    map.on('style.load', () => {
      if (disposedRef.current) return;
      hasLoadedStyleRef.current = true;
      hoveredIdRef.current = null;
      popup.remove();

      if (themeRef.current === 'dark') {
        applyBasemapPaintOverrides(
          {
            getLayer: (id) => map.getLayer(id),
            setPaintProperty: (layerId, prop, value) =>
              map.setPaintProperty(layerId, prop, value as never),
          },
          DARK_MAP_PAINT_OVERRIDES
        );
      }

      const tc = getThemeColors(themeRef.current);
      const geoJson = gpsPointsToGeoJson(pointsRef.current);
      const existingSource = map.getSource(GPS_SOURCE_ID);

      if (!existingSource) {
        map.addSource(GPS_SOURCE_ID, {
          type: 'geojson',
          data: geoJson,
        });
      } else {
        (existingSource as GeoJSONSource).setData(geoJson);
      }

      if (!map.getLayer(GPS_LAYER_ID)) {
        map.addLayer({
          id: GPS_LAYER_ID,
          type: 'circle',
          source: GPS_SOURCE_ID,
          layout: {
            'circle-sort-key': ['-', ['get', 'cnt']],
          },
          paint: {
            'circle-radius': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              ['*', ['get', 'radius'], 1.3],
              ['get', 'radius'],
            ],
            'circle-color': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              tc.gpsPointEmphasis,
              tc.gpsPoint,
            ],
            'circle-stroke-color': tc.gpsPointBorder,
            'circle-stroke-width': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              1.5,
              1,
            ],
            'circle-opacity': [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              1,
              0.85,
            ],
          },
        });
      }

      emitViewport(map);
    });

    map.on('sourcedata', (ev: MapSourceDataEvent) => {
      if (ev.sourceId !== GPS_SOURCE_ID && ev.isSourceLoaded) {
        hasBasemapTileRef.current = true;
      }
    });

    map.on('error', (ev) => {
      if (disposedRef.current) return;
      const err = (ev as { error?: unknown } | undefined)?.error;
      const msg =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message ?? '')
          : typeof err === 'string'
            ? err
            : '';
      const status =
        err && typeof err === 'object' && 'status' in err
          ? (err as { status?: unknown }).status
          : undefined;

      if (!hasLoadedStyleRef.current) {
        fireFallback('network');
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        fireFallback('network');
        return;
      }
      if (
        !hasBasemapTileRef.current &&
        (err instanceof TypeError ||
          /failed to fetch|networkerror|load failed/i.test(msg) ||
          status === 0 ||
          (typeof status === 'number' && status >= 500))
      ) {
        fireFallback('network');
      }
    });

    map.on('mousemove', GPS_LAYER_ID, (ev: MapLayerMouseEvent) => {
      if (disposedRef.current) return;
      const f = ev.features?.[0];
      if (!f) return;

      map.getCanvas().style.cursor = 'pointer';

      const nextId = f.id !== undefined ? f.id : null;
      if (
        hoveredIdRef.current !== null &&
        hoveredIdRef.current !== nextId &&
        map.getSource(GPS_SOURCE_ID)
      ) {
        map.setFeatureState(
          { source: GPS_SOURCE_ID, id: hoveredIdRef.current },
          { hover: false }
        );
      }
      if (nextId !== null && map.getSource(GPS_SOURCE_ID)) {
        hoveredIdRef.current = nextId;
        map.setFeatureState(
          { source: GPS_SOURCE_ID, id: nextId },
          { hover: true }
        );
      } else {
        hoveredIdRef.current = null;
      }

      const props = (f.properties ?? {}) as Record<string, unknown>;
      const country = String(props.country ?? 'Unknown');
      const city = String(props.city ?? '');
      const cnt = Number(props.cnt ?? 0);

      const coords: [number, number] =
        f.geometry.type === 'Point'
          ? [Number(f.geometry.coordinates[0]), Number(f.geometry.coordinates[1])]
          : [ev.lngLat.lng, ev.lngLat.lat];

      const content = document.createElement('div');
      const titleLine = document.createElement('div');
      titleLine.textContent = `${country}${city ? ` · ${city}` : ''}`;
      const countLine = document.createElement('div');
      countLine.textContent = 'Photos: ';
      const countStrong = document.createElement('strong');
      countStrong.textContent = (Number.isFinite(cnt) ? cnt : 0).toLocaleString();
      countLine.appendChild(countStrong);
      content.appendChild(titleLine);
      content.appendChild(countLine);

      popup.setLngLat(coords).setDOMContent(content).addTo(map);
    });

    map.on('mouseleave', GPS_LAYER_ID, () => {
      if (disposedRef.current) return;
      map.getCanvas().style.cursor = '';
      clearHover();
      popup.remove();
    });

    map.on('click', GPS_LAYER_ID, (ev: MapLayerMouseEvent) => {
      if (disposedRef.current) return;
      const f = ev.features?.[0];
      if (!f) return;
      const country = String(f.properties?.country ?? '');
      if (country && country !== 'Unknown') {
        onCountryClickRef.current(country);
      }
    });

    map.on('moveend', () => emitViewport(map));

    const handle: OpenFreeMapHandle = {
      zoomIn: () => {
        if (!disposedRef.current) {
          map.zoomIn({ duration: 220 });
        }
      },
      zoomOut: () => {
        if (!disposedRef.current) {
          map.zoomOut({ duration: 220 });
        }
      },
      resetView: () => {
        if (disposedRef.current) return undefined;
        const cam = map.cameraForBounds(DEFAULT_OPENFREEMAP_BOUNDS, {
          padding: DEFAULT_OPENFREEMAP_FIT_PADDING,
        });
        map.fitBounds(DEFAULT_OPENFREEMAP_BOUNDS, {
          padding: DEFAULT_OPENFREEMAP_FIT_PADDING,
          linear: true,
          duration: 260,
          bearing: 0,
          pitch: 0,
        });
        return cam?.zoom !== undefined ? Math.max(0, cam.zoom) : undefined;
      },
      exportPng: () =>
        new Promise<string | null>((resolve) => {
          if (disposedRef.current) {
            resolve(null);
            return;
          }
          let settled = false;
          const finish = (dataUrl: string | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            map.off('render', onRender);
            resolve(dataUrl);
          };
          const onRender = () => {
            if (disposedRef.current) {
              finish(null);
              return;
            }
            try {
              finish(map.getCanvas().toDataURL('image/png'));
            } catch {
              finish(null);
            }
          };
          const timer = setTimeout(() => {
            finish(null);
          }, 2000);
          map.once('render', onRender);
          map.triggerRepaint();
        }),
    };

    onReadyRef.current?.(handle);

    let resizeRafId: number | null = null;
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (resizeRafId !== null) {
              cancelAnimationFrame(resizeRafId);
            }
            resizeRafId = requestAnimationFrame(() => {
              resizeRafId = null;
              if (!disposedRef.current) {
                map.resize();
              }
            });
          })
        : null;
    ro?.observe(el);

    return () => {
      disposedRef.current = true;
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
        resizeRafId = null;
      }
      ro?.disconnect();
      popup.remove();
      popupRef.current = null;
      hoveredIdRef.current = null;
      onReadyRef.current?.(null);
      mapRef.current = null;
      loadedStyleUrlRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || disposedRef.current) return;
    const src = map.getSource(GPS_SOURCE_ID);
    if (!src) return;
    if (hoveredIdRef.current !== null) {
      map.setFeatureState(
        { source: GPS_SOURCE_ID, id: hoveredIdRef.current },
        { hover: false }
      );
      hoveredIdRef.current = null;
    }
    popupRef.current?.remove();
    (src as GeoJSONSource).setData(gpsPointsToGeoJson(points));
  }, [points]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || disposedRef.current) return;
    const nextStyle = getOpenFreeMapStyleUrl(theme);
    if (nextStyle === loadedStyleUrlRef.current) return;
    loadedStyleUrlRef.current = nextStyle;
    hasLoadedStyleRef.current = false;
    hoveredIdRef.current = null;
    popupRef.current?.remove();
    map.setStyle(nextStyle);
  }, [theme]);

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      if (!disposedRef.current) {
        mapRef.current?.resize();
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [isFullscreen]);

  return (
    <div
      ref={hostRef}
      className="gps-map-host"
      style={{
        blockSize: isFullscreen ? undefined : height,
        opacity: loading ? 0.55 : 1,
      }}
      role="region"
      aria-label="Interactive OpenFreeMap GPS density map"
    />
  );
}

export default OpenFreeMapGpsView;
