import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Camera, Minus, Plus } from 'lucide-react';
import type { ECharts, EChartsOption } from '../lib/echartsCore';
import {
  duckdbEngine,
  gridStepForZoom,
  type ExplorerRow,
  type GpsPointRow,
  type GpsViewportBounds,
} from '../lib/duckdbEngine';
import {
  buildCountryMapData,
  buildCountryMapOption,
  buildGpsClusterOption,
  getThemeColors,
} from '../lib/chartOptions';
import {
  boundsContained,
  boundsNearlyEqual,
  clipEChartsViewportBounds,
  computeEChartsGeoViewFromBounds,
  DEFAULT_ECHARTS_WORLD_ZOOM,
  DEFAULT_MAPLIBRE_ZOOM,
  ECHARTS_MERCATOR_WORLD_CENTER,
  formatGpsDateRange,
  gridStepForMercatorZoom,
  isMixedCountryCluster,
  isSubGlobalBounds,
  MAX_ECHARTS_WORLD_ZOOM,
  padBounds,
  pointInGpsBounds,
  unprojectMercatorY,
} from '../lib/gpsMapUtils';
import { WORLD_PHOTO_MAP } from '../lib/mapConfig';
import { atlasCountry, mapCountrySelection } from '../lib/atlasCountry';
import { captureMeasurementUnavailable, EDIT_TIME_UNAVAILABLE, editTimeNote, metricLabel } from '../lib/metricPresentation';
import type { ExplorerChartConfig, GlobalFilters, ResolvedTheme } from '../types/photo';
import { EChartCard } from './EChart';
import { FullscreenButton, usePanelFullscreen } from './PanelCard';
import { ChartCardHeader } from './ChartCardHeader';
import { chartNavigationActions, type ChartAction } from './ChartActions';
import { ResetArrowIcon } from './SearchableFilterDropdown';
import { LazyWorldMapView } from './LazyWorldMapView';
import { MapViewportFilter } from './MapViewportFilter';
import { useClusterBasemap } from './useClusterBasemap';
import type { WorldMapHandle } from './WorldMapView';
import './WorldPhotoCoverageCard.css';

export type WorldPhotoCoverageMode = 'choropleth' | 'gps';
type CameraBounds = GpsViewportBounds | null;

interface WorldPhotoCoverageCardProps {
  mode: WorldPhotoCoverageMode;
  filters: GlobalFilters;
  theme: ResolvedTheme;
  onCrossFilter?: (patch: Partial<GlobalFilters>) => void;
  countryConfig?: ExplorerChartConfig;
  countryRows?: ExplorerRow[];
  countryLoading?: boolean;
  countryIssue?: string;
  title?: string;
  headerRight?: ReactNode;
  viewControl?: ReactNode;
  optionReserve?: readonly ReactNode[];
  scope?: ReactNode;
  actions?: readonly ChartAction[];
  fullscreen?: ReturnType<typeof usePanelFullscreen>;
  className?: string;
  height?: number;
  /** Seed Explorer once, or supply a camera from Travel or the board. */
  camera?: CameraBounds;
  onCameraChange?: (bounds: CameraBounds) => void;
  onModeChange?: (mode: WorldPhotoCoverageMode) => void;
  onOpenInExplorer?: (mode: WorldPhotoCoverageMode, bounds: CameraBounds) => void;
  onAddToDashboard?: (title: string, trigger: HTMLButtonElement) => void;
  renderDataTable?: (inline: boolean) => ReactNode;
}

const EMPTY_ROWS: ExplorerRow[] = [];
const EMPTY_POINTS: GpsPointRow[] = [];

function sameCamera(a: CameraBounds | undefined, b: CameraBounds) {
  return a === b || boundsNearlyEqual(a, b, 0);
}

interface MapView {
  zoom: number;
  minZoom?: number;
  bounds?: GpsViewportBounds;
  center?: [number, number]; // ECharts options need a projected centre.
}

function visibleDateLine({ minLon, maxLon }: GpsViewportBounds) {
  if (maxLon === 180 && minLon > -180) return 180;
  if (minLon === -180 && maxLon < 180) return -180;
  return undefined;
}

interface CachedGpsQuery {
  filters: GlobalFilters;
  gridStepDeg: number;
  paddedBounds?: GpsViewportBounds;
  requestedBounds?: GpsViewportBounds;
  truncated: boolean;
}

export function WorldPhotoCoverageCard({
  mode: mapMode,
  filters,
  theme,
  onCrossFilter,
  countryConfig = WORLD_PHOTO_MAP,
  countryRows = EMPTY_ROWS,
  countryLoading = false,
  countryIssue,
  title = 'World Photo Coverage',
  headerRight,
  viewControl,
  optionReserve,
  scope,
  actions = [],
  fullscreen,
  className = 'col-12',
  height = 450,
  camera = null,
  onCameraChange,
  onModeChange,
  onOpenInExplorer,
  onAddToDashboard,
  renderDataTable,
}: WorldPhotoCoverageCardProps) {
  const [localCamera, setLocalCamera] = useState(camera);
  // Only Travel owns the map mode and camera in browser history. Board
  // cameras live above the grid so moving a card can safely remount it.
  const hasCameraHistory = Boolean(onModeChange);
  const target = onCameraChange ? camera : localCamera;
  const changeCamera = onCameraChange ?? setLocalCamera;
  const [useCanvas, setUseCanvas] = useState(false);
  const [view, setView] = useState<MapView>({ zoom: DEFAULT_MAPLIBRE_ZOOM });
  const { bounds: activeMapBounds, zoom: gpsZoom } = view;
  // ECharts moves its own camera on roam. Reapplying options on every
  // pointer event would rebuild the atlas and reset its interactive legend.
  const fallbackView = useRef(view);
  fallbackView.current = view;
  const mapRef = useRef<WorldMapHandle | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [renderedOption, setRenderedOption] = useState<EChartsOption>();
  const chartRef = useRef<ECharts | null>(null);
  const mapStageRef = useRef<HTMLDivElement | null>(null);
  const localFullscreen = usePanelFullscreen();
  const worldCardFullscreen = fullscreen ?? localFullscreen;
  const [primaryTouch, setPrimaryTouch] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches);
  const cooperativeTouch = primaryTouch && !worldCardFullscreen.isFullscreen;
  useEffect(() => {
    const pointer = window.matchMedia('(pointer: coarse)');
    const update = () => setPrimaryTouch(pointer.matches);
    pointer.addEventListener('change', update);
    return () => pointer.removeEventListener('change', update);
  }, []);
  const basemap = useClusterBasemap(mapMode === 'gps' && !useCanvas, theme);
  const [gpsPoints, setGpsPoints] = useState<GpsPointRow[]>([]);
  const [gpsCount, setGpsCount] = useState<{
    filters: GlobalFilters;
    bounds: GpsViewportBounds;
    items: number;
    minDate: string | null;
    maxDate: string | null;
  } | null>(null);
  const loadedQueryRef = useRef<CachedGpsQuery | null>(null);
  const previousMode = useRef(mapMode);

  const [gpsLoading, setGpsLoading] = useState(true);
  const [gpsError, setGpsError] = useState<{ filters: GlobalFilters; bounds: GpsViewportBounds } | null>(null);

  // The last committed camera can differ from both the measured viewport
  // (resize, renderer limits) and the independently applied location filter.
  const committed = useRef<CameraBounds | undefined>(null);
  const [restoreRevision, setRestoreRevision] = useState(0);
  const pending = useRef<{ timer?: number; commit: () => void } | null>(null);
  const dragging = useRef(false);
  const discardPending = () => {
    window.clearTimeout(pending.current?.timer);
    pending.current = null;
  };
  const recordCamera = (bounds: GpsViewportBounds) => {
    discardPending();
    const next = isSubGlobalBounds(bounds) ? bounds : null;
    if (sameCamera(committed.current, next)) return;
    committed.current = next;
    changeCamera(next);
  };
  const switchMode = (mode: WorldPhotoCoverageMode) => {
    if (mapMode === mode) return;
    // Finish the last wheel gesture before applying the next view.
    pending.current?.commit();
    onModeChange?.(mode);
  };

  useEffect(() => {
    const release = () => {
      if (dragging.current) pending.current?.commit();
      dragging.current = false;
    };
    const traverse = () => {
      dragging.current = false;
      if (!mapRef.current?.cancelMotion() && !pending.current) return;
      discardPending();
      // Even if only a chart setting changed, undo the uncommitted pan.
      committed.current = undefined;
      setRestoreRevision(n => n + 1);
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    if (hasCameraHistory) {
      window.addEventListener('popstate', traverse);
      window.addEventListener('hashchange', traverse);
    }
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('popstate', traverse);
      window.removeEventListener('hashchange', traverse);
      discardPending();
    };
  }, [hasCameraHistory]);

  const handleMapFallback = (reason: 'webgl' | 'network') => {
    if (reason === 'network') {
      basemap.onNetworkError();
      return;
    }
    // Only a renderer failure requires a camera conversion. The local
    // MapLibre style uses exactly the same wrapped viewport as the street map.
    const stage = mapStageRef.current;
    const fit = computeEChartsGeoViewFromBounds(
      activeMapBounds ?? target, stage?.clientWidth || 900, stage?.clientHeight || 450
    );
    committed.current = target;
    // A fitted camera can expose more than the old rectangle. Only the
    // mounted fallback can report the bounds to count or apply.
    setView(fit ?? { zoom: DEFAULT_ECHARTS_WORLD_ZOOM });
    loadedQueryRef.current = null;
    setUseCanvas(true);
  };

  const handleViewport = (next: MapView, userAction = false) => {
    if (userAction && next.bounds) recordCamera(next.bounds);
    setView(previous => {
      // Panning inside the blank margins of a wide ECharts map changes
      // the centre even when both longitude edges are still clipped.
      if (previous.zoom !== next.zoom || !boundsNearlyEqual(previous.bounds, next.bounds, 1e-8)) {
        return next;
      }
      if (previous.minZoom === next.minZoom && previous.center?.[0] === next.center?.[0] &&
          previous.center?.[1] === next.center?.[1]) return previous;
      // A centre or zoom-limit change alone should not restart the GPS query.
      return { ...next, bounds: previous.bounds };
    });
  };

  const readEChartsMapView = (
    chart: ECharts | null,
    finder: { geoIndex: number } | { seriesIndex: number }
  ): { zoom: number; center?: [number, number]; bounds?: GpsViewportBounds } | null => {
    if (!chart) return null;
    const opt = chart.getOption() as {
      geo?: Array<{ zoom?: number; center?: [number, number] }>;
      series?: Array<{ type?: string; zoom?: number; center?: [number, number] }>;
    };
    const entry =
      'geoIndex' in finder ? opt?.geo?.[0] : opt?.series?.find((s) => s?.type === 'map');
    if (!entry) return null;
    const zoom = Number(entry.zoom ?? 1);
    const center =
      Array.isArray(entry.center) && entry.center.length === 2
        ? ([Number(entry.center[0]), Number(entry.center[1])] as [number, number])
        : undefined;
    const w = chart.getWidth();
    const h = chart.getHeight();
    const tl = chart.convertFromPixel(finder, [0, 0]);
    const br = chart.convertFromPixel(finder, [w, h]);
    const bounds =
      Array.isArray(tl) &&
      Array.isArray(br) &&
      Number.isFinite(tl[0]) &&
      Number.isFinite(tl[1]) &&
      Number.isFinite(br[0]) &&
      Number.isFinite(br[1])
        ? clipEChartsViewportBounds(tl[0], unprojectMercatorY(tl[1]), br[0], unprojectMercatorY(br[1]))
        : undefined;
    return { zoom, center, bounds };
  };

  useEffect(() => {
    const enteringClusters = previousMode.current !== mapMode;
    previousMode.current = mapMode;
    if (mapMode !== 'gps' || !activeMapBounds) return;
    let cancelled = false;
    const bounds = activeMapBounds;
    const step = useCanvas ? gridStepForZoom(gpsZoom) : gridStepForMercatorZoom(gpsZoom);
    const cached = loadedQueryRef.current;
    const reusePoints = cached && cached.filters === filters && cached.gridStepDeg === step &&
      ((!cached.truncated && boundsContained(bounds, cached.paddedBounds)) ||
        boundsNearlyEqual(bounds, cached.requestedBounds, 0));
    const paddedBounds = padBounds(bounds, 0.5, !useCanvas);

    const loadGps = async () => {
      try {
        const result = reusePoints
          ? await duckdbEngine.queryGpsViewSummary(filters, bounds)
          : await duckdbEngine.queryGpsPoints(filters, {
              bounds: paddedBounds, countBounds: bounds, gridStepDeg: step, limit: 3500,
            });
        if (cancelled) return;
        setGpsError(null);
        const isFullResult = 'points' in result;
        setGpsCount({
          filters,
          bounds,
          items: isFullResult ? result.totalPhotosInView : result.total,
          minDate: result.minDate,
          maxDate: result.maxDate,
        });
        if (isFullResult) {
          loadedQueryRef.current = {
            filters, gridStepDeg: result.gridStepDeg, paddedBounds,
            requestedBounds: bounds, truncated: result.truncated,
          };
          setGpsPoints(result.points);
        }
      } catch {
        if (!cancelled) setGpsError({ filters, bounds });
      } finally {
        if (!cancelled) setGpsLoading(false);
      }
    };
    // Debounce pans only. On re-entry the cached grid may belong to a
    // different zoom level or area that was last visible in Clusters.
    // A basemap swap alone must never restart or invalidate a cluster query.
    const delay = !enteringClusters && cached?.filters === filters ? (useCanvas ? 260 : 180) : 0;
    if (!delay && !reusePoints) setGpsLoading(true);
    const timer = window.setTimeout(() => void loadGps(), delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filters, mapMode, useCanvas, activeMapBounds, gpsZoom]);

  const soleCountry = filters.countries.length === 1 ? filters.countries[0] : null;
  const oneRegion = new Set(filters.countries.map(atlasCountry)).size === 1;
  const handleCountryClick = (country: string) => {
    if (!country || country === 'Unknown') return;
    const countries = mapMode === 'choropleth'
      ? mapCountrySelection(country, filters.countries, duckdbEngine.catalogCountries)
      : country === soleCountry ? [] : [country];
    onCrossFilter?.({ countries });
  };

  const handleDownloadMapPng = async () => {
    const url = useCanvas
      ? chartRef.current?.getDataURL({
          type: 'png', pixelRatio: 2, backgroundColor: getThemeColors(theme).mapOcean,
        })
      : await mapRef.current?.exportPng();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    a.click();
  };

  const canvasMinZoom = mapMode === 'choropleth' ? DEFAULT_ECHARTS_WORLD_ZOOM : 1;
  const minZoom = useCanvas ? canvasMinZoom : view.minZoom;
  const adjustMapZoom = (factor: number | 'reset', center?: [number, number]) => {
    if (!useCanvas) {
      const handle = mapRef.current;
      if (factor === 'reset') handle?.resetView();
      else if (factor > 1) handle?.zoomIn();
      else handle?.zoomOut();
      return;
    }
    const chart = chartRef.current;
    if (!chart) return;
    const reset = factor === 'reset';
    const zoom = reset ? DEFAULT_ECHARTS_WORLD_ZOOM :
      Math.max(canvasMinZoom, Math.min(MAX_ECHARTS_WORLD_ZOOM, Math.round(view.zoom * factor * 100) / 100));
    const patch = reset ? { zoom, center: ECHARTS_MERCATOR_WORLD_CENTER } : center ? { zoom, center } : { zoom };
    chart.setOption(mapMode === 'gps' ? { geo: patch } : { series: [patch] });
    const live = readFallbackView();
    if (live?.bounds) recordCamera(live.bounds);
  };

  const readFallbackView = (source?: 'roam' | 'resize' | 'render') => {
    if (source === 'render' && !sameCamera(committed.current, target)) {
      const chart = chartRef.current;
      // The atlas loads asynchronously. Retry when ECharts applies its option.
      if (!chart?.getOption()?.series) return;
      const patch = computeEChartsGeoViewFromBounds(target, chart.getWidth(), chart.getHeight())
        ?? { zoom: DEFAULT_ECHARTS_WORLD_ZOOM, center: ECHARTS_MERCATOR_WORLD_CENTER };
      chart.setOption(mapMode === 'gps' ? { geo: patch } : { series: [patch] });
      committed.current = target;
    }
    const live = readEChartsMapView(chartRef.current,
      mapMode === 'gps' ? { geoIndex: 0 } : { seriesIndex: 0 });
    if (live?.bounds) handleViewport(live);
    if (source === 'roam' && live?.bounds) {
      // Dragging emits many georoam events. Wait for release, or the end
      // of a wheel burst. A passive resize must never replace this sample.
      discardPending();
      const bounds = live.bounds;
      const commit = () => recordCamera(bounds);
      pending.current = { commit, timer: dragging.current ? undefined : window.setTimeout(commit, 200) };
    }
    return live;
  };

  const restoreCamera = () => {
    if (sameCamera(committed.current, target)) return;
    discardPending();
    if (useCanvas) {
      readFallbackView('render');
    } else if (mapRef.current) {
      mapRef.current.restoreView(target);
      committed.current = target;
    }
  };
  useEffect(restoreCamera, [target, useCanvas, mapMode, restoreRevision]);

  const returnToArea = () => {
    const bounds = filters.locationBounds;
    if (!bounds) return;
    discardPending();
    mapRef.current?.cancelMotion();
    // A passive resize can move the visible edges without changing the
    // bookmark. Refit even in that case, without adding duplicate history.
    committed.current = undefined;
    if (!sameCamera(target, bounds)) changeCamera(bounds);
    setRestoreRevision(n => n + 1);
  };

  const readCurrentBounds = () => {
    // Measure at the click, even if layout changed in this same frame.
    if (useCanvas) {
      const chart = chartRef.current;
      if (chart) {
        const host = chart.getDom();
        if (chart.getWidth() !== host.clientWidth || chart.getHeight() !== host.clientHeight) chart.resize();
      }
      return readFallbackView()?.bounds;
    }
    const live = mapRef.current?.readViewport();
    if (live) handleViewport(live);
    return live?.bounds;
  };

  const applyViewport = (requested: GpsViewportBounds | null) => {
    // Back should remove the filter before undoing the preceding wheel gesture.
    pending.current?.commit();
    if (requested === null) {
      onCrossFilter?.({ locationBounds: null });
      return;
    }
    const bounds = readCurrentBounds();
    if (bounds && isSubGlobalBounds(bounds)) onCrossFilter?.({ locationBounds: bounds });
  };

  const visibleGpsStats = useMemo(() => {
    // A padded grid can be reused. Its item count belongs to exactly one
    // viewport and filter selection, including during the pan debounce.
    if (!gpsCount || gpsCount.filters !== filters || gpsCount.bounds !== activeMapBounds) return null;
    return {
      clusters: gpsPoints.filter(p => pointInGpsBounds(p.lat, p.lon, gpsCount.bounds)).length,
      items: gpsCount.items,
      dateRange: formatGpsDateRange(gpsCount.minDate, gpsCount.maxDate),
    };
  }, [gpsPoints, activeMapBounds, gpsCount, filters]);

  const visiblePoints = loadedQueryRef.current?.filters === filters ? gpsPoints : EMPTY_POINTS;
  const countryData = useMemo(
    () => buildCountryMapData({ ...countryConfig, media: filters.media }, countryRows, theme),
    [countryConfig, countryRows, filters.media, theme]
  );

  // ECharts draws only one world. If a pan clips one date-line edge,
  // move both spellings to the other edge even when the grid is cached.
  const dateLine = useCanvas && mapMode === 'gps' && activeMapBounds
    ? visibleDateLine(activeMapBounds)
    : undefined;
  const fallbackOption = useMemo<EChartsOption>(() => {
    if (!useCanvas) return {};
    const { zoom, center = ECHARTS_MERCATOR_WORLD_CENTER } = fallbackView.current;
    if (mapMode === 'choropleth') {
      const base = buildCountryMapOption(countryData, theme);
      if (Array.isArray(base.series)) {
        Object.assign(base.series[0], { center, zoom: Math.max(DEFAULT_ECHARTS_WORLD_ZOOM, zoom) });
      }
      return base;
    }
    return buildGpsClusterOption(visiblePoints, theme, { map: 'world', center, zoom, dateLine });
  }, [visiblePoints, theme, useCanvas, mapMode, countryData, dateLine]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!useCanvas || !chart || renderedOption !== fallbackOption) return;
    // Keep zoom available on touch. Leave single-finger dragging to the
    // page until fullscreen while preserving the current camera and legend.
    const roam = cooperativeTouch ? 'scale' : true;
    chart.setOption(mapMode === 'gps' ? { geo: { roam } } : { series: [{ type: 'map', roam }] });
  }, [cooperativeTouch, fallbackOption, mapMode, renderedOption, useCanvas]);

  const gpsFailed = gpsError?.filters === filters && gpsError.bounds === activeMapBounds;
  const mapLoading = mapMode === 'choropleth' ? countryLoading : gpsLoading;
  const ready = useCanvas ? renderedOption === fallbackOption : mapReady;
  const mapPngDisabled = !ready || mapLoading || (mapMode === 'choropleth'
    ? Boolean(countryIssue) || countryRows.length === 0
    : gpsFailed || !visibleGpsStats?.items);
  const countryMetric = countryConfig.metric === 'count' ? ''
    : `${metricLabel(countryConfig, filters.media, true)} · `;
  const timeNote = editTimeNote(countryConfig);
  const regionCount = countryData.labelByCountry.size;
  const unavailable = countryData.entries.length ? undefined
    : captureMeasurementUnavailable(countryConfig.metric) ?? (timeNote ? EDIT_TIME_UNAVAILABLE : undefined);
  const countrySubtitle = countryIssue ?? (countryLoading ? 'Loading countries…'
    : countryRows.length === 0 ? 'No matching items with country names'
    : unavailable ?? `${countryMetric}${regionCount.toLocaleString()} ${regionCount === 1 ? 'country' : 'countries'}` +
      (onCrossFilter ? (oneRegion ? ' · click again to clear' : ' · click a country to filter') : '') +
      (timeNote ? ` · ${timeNote}` : ''));
  const worldSubtitle: ReactNode =
    mapMode === 'choropleth' ? (
      countrySubtitle
    ) : (
      <>
        {gpsFailed ? 'Unable to load GPS clusters in this view'
          : visibleGpsStats?.items === 0 ? 'No matching items with GPS in this view' : visibleGpsStats ? (
          <>
            {visibleGpsStats.clusters.toLocaleString()} {visibleGpsStats.clusters === 1 ? 'cluster' : 'clusters'}
            {' · '}{visibleGpsStats.items.toLocaleString()} {visibleGpsStats.items === 1 ? 'item' : 'items'} in view
            {visibleGpsStats.dateRange ? ` · ${visibleGpsStats.dateRange}` : ''}
          </>
        ) : 'Counting items in view…'}
        {!basemap.style && (basemap.loading ? ' · Loading streets…' : ' · Offline vector map')}
        {basemap.canRetry && (
          <>
            {' · '}
            <button type="button" className="gps-map-retry-btn" onClick={basemap.retry}>
              Retry map
            </button>
          </>
        )}
      </>
    );

  const worldHeaderRight = (
    <div className="map-controls">
      <MapViewportFilter
        bounds={activeMapBounds}
        applied={filters.locationBounds}
        onChange={onCrossFilter ? applyViewport : undefined}
        onReturn={returnToArea}
      />
      <div className="segmented map-zoom-controls" role="group" aria-label="Map zoom controls">
        <button
          type="button"
          aria-label="Zoom in map"
          title="Zoom in"
          disabled={useCanvas && view.zoom >= MAX_ECHARTS_WORLD_ZOOM}
          onClick={() => adjustMapZoom(2)}
        >
          <Plus size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Zoom out map"
          title="Zoom out"
          disabled={mapMode === 'choropleth' && (minZoom === undefined || view.zoom <= minZoom + 1e-8)}
          onClick={() => adjustMapZoom(0.5)}
        >
          <Minus size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Reset map zoom"
          title="Reset zoom"
          onClick={() => adjustMapZoom('reset')}
        >
          <ResetArrowIcon size={13} strokeWidth={2.2} />
        </button>
      </div>
      {onModeChange && <div className="segmented" role="group" aria-label="World map view mode">
        <button
          type="button"
          aria-pressed={mapMode === 'choropleth'}
          onClick={() => switchMode('choropleth')}
        >
          Countries
        </button>
        <button
          type="button"
          aria-pressed={mapMode === 'gps'}
          onClick={() => switchMode('gps')}
        >
          Clusters
        </button>
      </div>}
      {headerRight && <div className="map-card-actions">{headerRight}</div>}
    </div>
  );

  const openInExplorer = () => {
    pending.current?.commit();
    const bounds = readCurrentBounds() ?? activeMapBounds;
    onOpenInExplorer?.(mapMode, bounds && isSubGlobalBounds(bounds) ? bounds : null);
  };

  const panel = (
    <section
      ref={worldCardFullscreen.panelRef}
      className={`card world-map-card ${className} ${worldCardFullscreen.isFullscreen ? 'is-fullscreen' : ''}`.trim()}
      role={worldCardFullscreen.isFullscreen ? 'dialog' : undefined}
      aria-modal={worldCardFullscreen.isFullscreen || undefined}
      aria-label={worldCardFullscreen.isFullscreen ? title : undefined}
    >
      <ChartCardHeader
        title={title}
        subtitle={worldSubtitle}
        scope={scope}
        toolbar={worldHeaderRight}
        viewControl={viewControl}
        optionReserve={optionReserve}
        actions={[
          ...chartNavigationActions(title, onOpenInExplorer && openInExplorer, onAddToDashboard),
          ...actions,
          {
            id: 'png', icon: Camera, label: 'Save map as PNG',
            ariaLabel: `Save ${title} screenshot as PNG`, tooltip: 'Save map screenshot (PNG)',
            disabled: mapPngDisabled, run: () => void handleDownloadMapPng(),
          },
        ]}
        fullscreen={
          <FullscreenButton
            isFullscreen={worldCardFullscreen.isFullscreen}
            onToggle={worldCardFullscreen.toggleFullscreen}
            title={title}
          />
        }
      />
      <div
        ref={mapStageRef}
        onPointerDownCapture={() => { dragging.current = useCanvas; }}
        className="gps-map-stage"
        data-cooperative-touch={cooperativeTouch || undefined}
        data-zoom={gpsZoom.toFixed(2)}
        style={{ blockSize: worldCardFullscreen.isFullscreen ? undefined : height }}
      >
        {useCanvas ? (
          <EChartCard
            optionResetKey={mapMode}
            bare
            title={title}
            height={0}
            loading={mapLoading}
            option={fallbackOption}
            mergeOption={mapMode === 'gps'}
            fullscreen={worldCardFullscreen}
            onChartReady={chart => { chartRef.current = chart; }}
            onMapViewChange={source => {
              if (source === 'render') setRenderedOption(fallbackOption);
              readFallbackView(source);
            }}
            onPointClick={({ name, value, dataIndex }) => {
              if (mapMode === 'choropleth') return handleCountryClick(name);
              // Ignore clicks on the underlying atlas in Clusters mode.
              if (dataIndex === undefined || !Array.isArray(value)) return;
              const point = visiblePoints[dataIndex];
              if (!point) return;
              if (isMixedCountryCluster(point)) adjustMapZoom(2, [value[0], value[1]]);
              else handleCountryClick(point.country);
            }}
          />
        ) : (
          <Suspense fallback={<div className="gps-map-host gps-map-loading">Loading map…</div>}>
            <LazyWorldMapView
              countries={mapMode === 'choropleth' ? countryData : undefined}
              points={mapMode === 'gps' ? visiblePoints : undefined}
              clusterStyle={basemap.style}
              theme={theme}
              height={0}
              isFullscreen={worldCardFullscreen.isFullscreen}
              cooperativeTouch={cooperativeTouch}
              loading={mapLoading}
              onViewportChange={handleViewport}
              onCountryClick={onCrossFilter ? handleCountryClick : undefined}
              onFallback={handleMapFallback}
              onReady={handle => {
                mapRef.current = handle;
                setMapReady(Boolean(handle));
                if (handle) {
                  committed.current = null;
                  restoreCamera();
                }
              }}
            />
          </Suspense>
        )}
        {cooperativeTouch && <span className="map-touch-hint">
          {useCanvas ? 'Open full screen to pan' : 'Use two fingers to move the map'}
        </span>}
      </div>
      {worldCardFullscreen.isFullscreen && renderDataTable?.(true)}
    </section>
  );
  return <>{panel}{!worldCardFullscreen.isFullscreen && renderDataTable?.(false)}</>;
}
