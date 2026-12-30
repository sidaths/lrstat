import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  addProtocol,
  setWorkerUrl,
  type MapMouseEvent,
  type MapMovementEvent,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { getThemeColors, type CountryMapData } from '../lib/chartOptions';
import { applyChartTooltipStyle, tooltipOffset } from '../lib/chartTooltip';
import type { GpsPointRow, GpsViewportBounds } from '../lib/duckdbEngine';
import { loadCountryNames, loadCountryTile } from '../lib/worldMapClient';
import { WORLD_TILE_PROTOCOL } from '../lib/worldMapProtocol';
import {
  applyBasemapPaintOverrides,
  applyWorldMapZoomLimit,
  DEFAULT_MAPLIBRE_BOUNDS,
  DEFAULT_MAPLIBRE_FIT_PADDING,
  getMapPaintOverrides,
  gpsClusterLabel,
  type GpsPointFeatureProperties,
  isMixedCountryCluster,
  MAPLIBRE_MIN_ZOOM,
  normalizeMapLibreBounds,
  WORLD_MAP_HEIGHT_RATIO,
  worldMapInset,
  worldMapVerticalPadding,
  worldMapZoomHeight,
} from '../lib/gpsMapUtils';
import {
  COUNTRY_LAYER, GPS_LAYER, createOverlayUpdater, localMapStyle,
} from '../lib/worldMapStyle';
import type { ResolvedTheme } from '../types/photo';
import { CountryMapLegend, drawCountryLegend } from './CountryMapLegend';

setWorkerUrl(maplibreWorkerUrl);
addProtocol(WORLD_TILE_PROTOCOL, loadCountryTile);

interface WorldMapViewport {
  zoom: number;
  minZoom: number;
  bounds: GpsViewportBounds;
}

export interface WorldMapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
  restoreView: (bounds: GpsViewportBounds | null) => void;
  cancelMotion: () => boolean;
  readViewport: () => WorldMapViewport;
  exportPng: () => Promise<string | null>;
}

function readViewport(map: MapLibreMap): WorldMapViewport {
  const b = map.getBounds();
  return {
    zoom: map.getZoom(),
    minZoom: map.getMinZoom(),
    bounds: normalizeMapLibreBounds(b.getWest(), b.getSouth(), b.getEast(), b.getNorth()),
  };
}

const FULL_RANGE: [number, number] = [0, 1];
const fitPadding = 2 * DEFAULT_MAPLIBRE_FIT_PADDING;
const overviewHeight = `calc((100cqi - ${fitPadding}px) * ${WORLD_MAP_HEIGHT_RATIO} + ${fitPadding}px)`;

interface WorldMapViewProps {
  countries?: CountryMapData;
  points?: GpsPointRow[];
  clusterStyle?: StyleSpecification;
  theme: ResolvedTheme;
  height: number;
  isFullscreen: boolean;
  cooperativeTouch: boolean;
  loading: boolean;
  onViewportChange?: (info: WorldMapViewport, userAction: boolean) => void;
  onCountryClick?: (country: string) => void;
  onFallback: (reason: 'webgl' | 'network') => void;
  onReady?: (handle: WorldMapHandle | null) => void;
}

function exportMap(
  map: MapLibreMap,
  { countries, theme }: WorldMapViewProps,
  range: [number, number]
): Promise<string | null> {
  // Read the WebGL buffer during render, before the browser clears it.
  return new Promise(resolve => {
    const finish = (url: string | null) => {
      clearTimeout(timer);
      map.off('render', capture);
      resolve(url);
    };
    const capture = () => {
      try {
        const source = map.getCanvas();
        const inset = worldMapInset(source.clientWidth, map.getZoom());
        const canvas = document.createElement('canvas');
        const host = map.getContainer().parentElement!;
        const ratio = source.width / source.clientWidth;
        canvas.width = source.width;
        canvas.height = Math.round(host.clientHeight * ratio);
        const ctx = canvas.getContext('2d');
        if (!ctx) return finish(null);
        const margin = Math.round(inset * ratio);
        ctx.fillStyle = getThemeColors(theme).mapOcean;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const width = canvas.width - 2 * margin;
        const top = Math.round((canvas.height - source.height) / 2);
        ctx.drawImage(source, margin, 0, width, source.height, margin, top, width, source.height);
        ctx.scale(ratio, ratio);
        if (countries) drawCountryLegend(ctx, range, countries, theme);
        finish(canvas.toDataURL('image/png'));
      } catch {
        finish(null);
      }
    };
    const timer = setTimeout(() => finish(null), 2000);
    map.once('render', capture);
    map.triggerRepaint();
  });
}

// setStyle clears the old tiles before the replacement can draw. Keep one
// still frame over the gap, but never let it follow a pan.
function holdMapFrame(map: MapLibreMap, target: 'local' | 'streets') {
  if (map.isMoving() || !(map.getLayer(COUNTRY_LAYER) || map.getLayer(GPS_LAYER))) return;
  const source = map.getCanvas();
  const frame = document.createElement('canvas');
  frame.width = source.width;
  frame.height = source.height;
  frame.className = 'map-swap-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.clipPath = source.style.clipPath;
  // Read the WebGL buffer in the same task as the draw, as for PNG export.
  try {
    const ctx = frame.getContext('2d');
    if (!ctx) return;
    map.redraw();
    ctx.drawImage(source, 0, 0);
  } catch {
    return; // A failed preview must not trigger a renderer or network fallback.
  }
  source.after(frame);
  const onRender = () => {
    if (map.isStyleLoaded()) release();
  };
  const release = () => {
    window.clearTimeout(timer);
    map.off('render', onRender);
    map.off('movestart', release);
    frame.remove();
    frame.width = 0;
  };
  // A slow CPU can take over a second to draw the local map. Street tiles
  // depend on the network, so show partial progress there much sooner.
  const timer = window.setTimeout(release, target === 'local' ? 2000 : 500);
  map.on('render', onRender);
  map.once('movestart', release);
  return release;
}

export default function WorldMapView(props: WorldMapViewProps) {
  const { countries, theme, height, isFullscreen, loading, points } = props;
  const countryMode = !!countries;
  const remote = countries ? undefined : props.clusterStyle;
  // The same normalized range means different raw values after filtering
  // or switching metric. Start a fresh legend when the data changes.
  const [selection, setSelection] = useState<{
    data: CountryMapData;
    range: [number, number];
  }>();
  const range = selection && selection.data === countries ? selection.range : FULL_RANGE;
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const stopping = useRef(false);
  const syncRef = useRef<(() => void) | null>(null);
  const legendHover = useRef<[number, number] | null>(null);
  const handleLegendHover = useCallback((next: [number, number] | null) => {
    if (next === legendHover.current) return;
    legendHover.current = next;
    syncRef.current?.();
  }, []);
  const clearHoverRef = useRef<(() => void) | null>(null);
  const latest = useRef({ props, range });
  latest.current = { props, range };

  // Keep the same camera and WebGL context across all data and style changes.
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;
    const panel = container.parentElement!;
    let panelWidth = panel.clientWidth;
    let panelHeight = panel.clientHeight;
    let overview = true;
    container.style.setProperty('--map-height', overviewHeight);
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        bounds: DEFAULT_MAPLIBRE_BOUNDS,
        fitBoundsOptions: { padding: DEFAULT_MAPLIBRE_FIT_PADDING },
        minZoom: MAPLIBRE_MIN_ZOOM,
        maxZoom: 18,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        attributionControl: { compact: true },
        cooperativeGestures: latest.current.props.cooperativeTouch,
      });
    } catch {
      latest.current.props.onFallback('webgl');
      return;
    }
    mapRef.current = map;
    // MapLibre's tap-and-drag zoom can consume a single-finger move even
    // with cooperative panning enabled. Keep that move available to the
    // browser, while letting taps and two-finger gestures reach the map.
    const allowPageScroll = (event: TouchEvent) => {
      if (latest.current.props.cooperativeTouch && event.touches.length === 1) event.stopPropagation();
    };
    container.addEventListener('touchmove', allowPageScroll, { capture: true, passive: true });
    // MapLibre expands the first time it enters compact mode, which can
    // happen when street source metadata loads. Start compact and closed
    // so later style and layout changes leave the user's choice alone.
    const attribution = container.querySelector<HTMLDetailsElement>('details.maplibregl-ctrl-attrib');
    if (attribution) {
      attribution.classList.add('maplibregl-compact');
      attribution.classList.remove('maplibregl-compact-show');
      attribution.open = false;
    }
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    // Keep one visible copy, including on very wide cards. Panning moves
    // the cut through the world so the date line remains navigable.
    const clipWorld = () => {
      const inset = worldMapInset(container.clientWidth, map.getZoom());
      map.getCanvas().style.clipPath = inset ? `inset(0 ${inset}px)` : '';
    };
    map.on('zoom', clipWorld);
    map.on('zoomend', () => {
      const before = container.clientHeight;
      panelWidth = panel.clientWidth;
      panelHeight = panel.clientHeight;
      const limit = worldMapZoomHeight(panelWidth, panelHeight, map.getZoom());
      overview = limit === null;
      container.style.setProperty('--map-height', overview ? overviewHeight : `${limit}px`);
      // MapLibre's resize observer can run after the next paint.
      if (before !== container.clientHeight) map.resize();
    });
    map.on('resize', () => {
      if (container.clientWidth <= fitPadding || container.clientHeight <= fitPadding) return;
      // Only an outer panel resize should refit the world. Changing the
      // inner canvas at zoomend must preserve a user's vertical pan.
      const refit = overview && (panelWidth !== panel.clientWidth || panelHeight !== panel.clientHeight);
      panelWidth = panel.clientWidth;
      panelHeight = panel.clientHeight;
      const lng = map.getCenter().lng;
      const padding = worldMapVerticalPadding(container.clientWidth, container.clientHeight);
      if (map.getPadding().top !== padding) {
        map.setPadding({ top: padding, bottom: padding, left: 0, right: 0 });
      }
      applyWorldMapZoomLimit(map, !!latest.current.props.countries);
      if (refit) {
        const [[west, south], [east, north]] = DEFAULT_MAPLIBRE_BOUNDS;
        map.fitBounds([[lng + west, south], [lng + east, north]], {
          padding: DEFAULT_MAPLIBRE_FIT_PADDING, animate: false,
        });
      }
      clipWorld();
    });
    clipWorld();
    map.on('webglcontextlost', () => latest.current.props.onFallback('webgl'));

    // Position tooltips in screen pixels like ECharts. A geographic popup
    // anchors to a world copy and adds a pointer even for simple hover text.
    const tooltip = document.createElement('div');
    tooltip.className = 'map-tooltip';
    tooltip.hidden = true;
    container.appendChild(tooltip);
    let tooltipWidth = 0;
    let tooltipHeight = 0;
    let hovered: { source: string; sourceLayer?: string; id: string | number } | undefined;
    const clearHover = () => {
      if (hovered && map.getSource(hovered.source)) map.setFeatureState(hovered, { hover: false });
      hovered = undefined;
      tooltip.hidden = true;
      map.getCanvas().style.cursor = '';
    };
    clearHoverRef.current = clearHover;
    const hitTest = (ev: MapMouseEvent) => {
      const layer = latest.current.props.countries ? COUNTRY_LAYER : GPS_LAYER;
      if (!map.getLayer(layer)) return;
      return map.queryRenderedFeatures(ev.point, { layers: [layer] })[0];
    };
    map.on('mousemove', ev => {
      const feature = hitTest(ev);
      if (!feature || feature.id === undefined) {
        if (hovered) clearHover();
        return;
      }
      if (hovered?.id !== feature.id || hovered.source !== feature.source) {
        clearHover();
        hovered = { source: feature.source, sourceLayer: feature.sourceLayer, id: feature.id };
        map.setFeatureState(hovered, { hover: true });
        const { countries, onCountryClick, theme } = latest.current.props;
        const { name, cnt } = feature.properties;
        const point = feature.properties as GpsPointFeatureProperties;
        const entry = countries?.entries.find(d => d.name === name);
        const title = countries ? countries.labelByCountry.get(name) ?? name : gpsClusterLabel(point);
        const value = countries
          ? entry ? countries.formatValue(entry.rawValue) : 'No data'
          : Number(cnt).toLocaleString();
        applyChartTooltipStyle(tooltip, theme);
        tooltip.replaceChildren(title);
        if (countries) tooltip.append(': ');
        else tooltip.append(document.createElement('br'), 'Items: ');
        if (countries && !entry) {
          tooltip.append(value);
        } else {
          const strong = document.createElement('b');
          strong.textContent = value;
          tooltip.append(strong);
        }
        const detail = countries?.detailByCountry.get(name);
        if (detail) {
          const note = document.createElement('small');
          note.textContent = detail;
          tooltip.append(document.createElement('br'), note);
        }
        tooltip.hidden = false;
        tooltipWidth = tooltip.offsetWidth;
        tooltipHeight = tooltip.offsetHeight;
        if (onCountryClick && (countries || point.country !== 'Unknown' || isMixedCountryCluster(point))) {
          map.getCanvas().style.cursor = 'pointer';
        }
      }
      const left = tooltipOffset(ev.point.x, tooltipWidth, container.clientWidth);
      const top = tooltipOffset(ev.point.y, tooltipHeight, container.clientHeight);
      tooltip.style.transform = `translate(${left}px, ${top}px)`;
    });
    map.on('mouseout', clearHover);
    map.on('movestart', clearHover);
    const control = { travelControl: true };
    map.on('click', ev => {
      const feature = hitTest(ev);
      const { countries, onCountryClick } = latest.current.props;
      if (!feature || !onCountryClick) return;
      if (!countries && feature.geometry.type === 'Point' &&
          isMixedCountryCluster(feature.properties as GpsPointFeatureProperties)) {
        const [lon, lat] = feature.geometry.coordinates;
        map.easeTo({ center: [lon, lat], zoom: map.getZoom() + 1, duration: 220 }, control);
        return;
      }
      const name = feature.properties[countries ? 'name' : 'country'];
      if (name && name !== 'Unknown') onCountryClick(name);
    });

    const cancelMotion = () => {
      if (!map.isMoving()) return false;
      // stop() can deliver the interrupted animation's tagged moveend.
      stopping.current = true;
      try {
        map.stop();
      } finally {
        stopping.current = false;
      }
      return true;
    };
    latest.current.props.onReady?.({
      zoomIn: () => map.zoomIn({ duration: 220 }, control),
      zoomOut: () => map.zoomOut({ duration: 220 }, control),
      resetView: () => map.fitBounds(DEFAULT_MAPLIBRE_BOUNDS, {
        padding: DEFAULT_MAPLIBRE_FIT_PADDING, linear: true, duration: 260, bearing: 0, pitch: 0,
      }, control),
      cancelMotion,
      restoreView: bounds => {
        cancelMotion();
        if (!bounds) {
          map.fitBounds(DEFAULT_MAPLIBRE_BOUNDS, { padding: DEFAULT_MAPLIBRE_FIT_PADDING, animate: false });
          return;
        }
        // The saved edges describe the whole regional panel. The overview
        // may be shorter, so fit a scaled copy of the panel, ignoring its
        // world padding. One zoom level doubles both dimensions.
        if (!panel.clientHeight || !container.clientHeight) return;
        const scale = container.clientHeight / panel.clientHeight;
        const inset = container.clientWidth * (1 - scale) / 2;
        const fit = map.cameraForBounds(
          [[bounds.minLon, bounds.minLat], [bounds.maxLon, bounds.maxLat]],
          { absolutePadding: true, padding: { left: inset, right: inset, top: 0, bottom: 0 } }
        );
        if (fit?.zoom !== undefined) map.jumpTo({ center: fit.center, zoom: fit.zoom - Math.log2(scale) });
      },
      readViewport: () => {
        // Filter view can run before MapLibre's resize observer.
        const canvas = map.getCanvas();
        if (canvas.clientWidth !== container.clientWidth || canvas.clientHeight !== container.clientHeight) {
          map.resize();
        }
        return readViewport(map);
      },
      exportPng: () => exportMap(map, latest.current.props, latest.current.range),
    });
    return () => {
      container.removeEventListener('touchmove', allowPageScroll, true);
      tooltip.remove();
      clearHoverRef.current = null;
      latest.current.props.onReady?.(null);
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    const gestures = mapRef.current?.cooperativeGestures;
    if (!gestures || props.cooperativeTouch === gestures.isEnabled()) return;
    if (props.cooperativeTouch) gestures.enable();
    else gestures.disable();
  }, [props.cooperativeTouch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applyWorldMapZoomLimit(map, countryMode);
    const emitViewport = (event?: MapMovementEvent & { travelControl?: boolean }) => {
      const userAction = !stopping.current && !!(event?.originalEvent || event?.travelControl);
      latest.current.props.onViewportChange?.(readViewport(map), userAction);
    };
    map.on('moveend', emitViewport);
    emitViewport();
    return () => { map.off('moveend', emitViewport); };
  }, [countryMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let cancelled = false;
    clearHoverRef.current?.();
    let releaseFrame: (() => void) | undefined;
    let names: string[] | undefined;
    const onError = () => {
      // A failed tile or style should cost us only the street detail.
      if (!cancelled) latest.current.props.onFallback(remote ? 'network' : 'webgl');
    };
    const onLoad = () => {
      if (remote) {
        applyBasemapPaintOverrides({
          getLayer: id => map.getLayer(id),
          setPaintProperty: (id, prop, value) => map.setPaintProperty(id, prop, value as never),
        }, getMapPaintOverrides(theme));
      }
      const update = createOverlayUpdater(map, theme, names);
      syncRef.current = () => {
        clearHoverRef.current?.();
        update(latest.current.props, latest.current.range, legendHover.current);
      };
      syncRef.current();
    };
    const loadStyle = async () => {
      let style = remote;
      if (!style) {
        names = await loadCountryNames();
        if (cancelled) return;
        style = localMapStyle(theme);
      }
      releaseFrame = holdMapFrame(map, remote ? 'streets' : 'local');
      map.once('error', onError);
      map.once('style.load', onLoad);
      map.setStyle(style, { diff: false });
    };
    void loadStyle().catch(onError);
    return () => {
      cancelled = true;
      releaseFrame?.();
      syncRef.current = null;
      map.off('style.load', onLoad);
      map.off('error', onError);
    };
  }, [theme, remote]);

  useEffect(() => {
    syncRef.current?.();
  }, [countries, points, range]);

  return (
    <div
      className="gps-map-host"
      aria-busy={loading}
      style={{
        blockSize: isFullscreen || height === 0 ? '100%' : height,
        background: getThemeColors(theme).mapOcean,
      }}
    >
      <div
        ref={hostRef}
        className="world-map-canvas"
        role="region"
        aria-label={countries ? 'Interactive country map' : remote
          ? 'Interactive OpenFreeMap GPS density map' : 'Interactive offline GPS density map'}
      />
      {countries && (
        <CountryMapLegend
          data={countries}
          range={range}
          onChange={range => setSelection({ data: countries, range })}
          onHover={handleLegendHover}
          theme={theme}
        />
      )}
    </div>
  );
}
