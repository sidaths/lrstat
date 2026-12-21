import { toggleYearFilter } from '../../lib/dateFilters';
import { countLabel, filteredShare } from './kpiText';
import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { ECharts, EChartsOption } from '../../lib/echartsCore';
import { Camera, Compass, Minus, Plus } from 'lucide-react';
import {
  duckdbEngine,
  EMPTY_LOCATION_STATS,
  gridStepForZoom,
  type ExplorerRow,
  type GpsPointRow,
  type GpsViewportBounds,
} from '../../lib/duckdbEngine';
import {
  buildCountryMapData,
  buildCountryMapOption,
  buildGpsClusterOption,
  buildSeriesOption,
  getThemeColors,
} from '../../lib/chartOptions';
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
} from '../../lib/gpsMapUtils';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { DEFAULT_TRAVEL, type TravelState } from '../../lib/urlState';
import { EChartCard } from '../EChart';
import { FullscreenButton, PanelHeader, usePanelFullscreen } from '../PanelCard';
import { ResetArrowIcon } from '../SearchableFilterDropdown';
import { LazyWorldMapView } from '../LazyWorldMapView';
import { MapViewportFilter } from '../MapViewportFilter';
import { useClusterBasemap } from '../useClusterBasemap';
import type { WorldMapHandle } from '../WorldMapView';
import type { DashboardProps } from './types';

interface TravelDashboardProps extends DashboardProps {
  travel?: TravelState;
  onTravelChange?: (patch: Partial<TravelState>) => void;
}

function sameCamera(a: TravelState['bounds'] | undefined, b: TravelState['bounds']) {
  return a === b || boundsNearlyEqual(a, b, 0);
}

interface MapView {
  zoom: number;
  minZoom?: number;
  bounds?: GpsViewportBounds;
  center?: [number, number]; // Only ECharts needs a projected centre for remounts.
}

const WORLD_CHOROPLETH_CONFIG: ExplorerChartConfig = {
  chartType: 'world_map',
  xDim: 'country',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 200,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const CLUSTER_EXPLORER_DISABLED_REASON =
  'Chart Explorer customizations are not available for cluster view';

const TOP_COUNTRIES_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'country',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 18,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const TOP_CITIES_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'city',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 18,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const COUNTRIES_BY_YEAR_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_bar',
  xDim: 'year',
  yDim: 'month',
  breakdownDim: 'country',
  metric: 'count',
  topN: 10,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const TOP_SHOOTS_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'shoot_name',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 15,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const GPS_BY_YEAR_BASE: Omit<ExplorerChartConfig, 'chartType'> = {
  xDim: 'year',
  yDim: 'month',
  breakdownDim: 'gps_status',
  metric: 'count',
  topN: 5,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const GPS_BREAKDOWN_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'gps_status',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 5,
  sortOrder: 'dim_asc',
  hideUnknown: false,
};

const LOCATION_SOURCE_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'location_source',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 5,
  sortOrder: 'dim_asc',
  hideUnknown: false,
};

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

export function TravelDashboard({
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer,
  travel,
  onTravelChange,
}: TravelDashboardProps) {
  const [localTravel, setLocalTravel] = useState(DEFAULT_TRAVEL);
  const { mode: mapMode, bounds: target, gpsYearMode, breakdownMode } = travel ?? localTravel;
  const changeTravel = onTravelChange ?? ((patch: Partial<TravelState>) => {
    setLocalTravel(prev => ({ ...prev, ...patch }));
  });
  const [useCanvas, setUseCanvas] = useState(false);
  const [view, setView] = useState<MapView>({ zoom: DEFAULT_MAPLIBRE_ZOOM });
  const { bounds: activeMapBounds, zoom: gpsZoom } = view;
  // ECharts moves its own camera on roam. Reapplying options on every
  // pointer event would rebuild the atlas and reset its interactive legend.
  const fallbackView = useRef(view);
  fallbackView.current = view;
  const mapRef = useRef<WorldMapHandle | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const mapStageRef = useRef<HTMLDivElement | null>(null);
  const worldCardFullscreen = usePanelFullscreen();
  const basemap = useClusterBasemap(mapMode === 'gps' && !useCanvas, theme);
  const [worldRows, setWorldRows] = useState<ExplorerRow[]>([]);
  const [worldQueryFilters, setWorldQueryFilters] = useState<GlobalFilters | null>(null);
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

  const [countryRows, setCountryRows] = useState<ExplorerRow[]>([]);
  const [cityRows, setCityRows] = useState<ExplorerRow[]>([]);
  const [yearCountryRows, setYearCountryRows] = useState<ExplorerRow[]>([]);
  const [shootRows, setShootRows] = useState<ExplorerRow[]>([]);
  const [locStats, setLocStats] = useState(EMPTY_LOCATION_STATS);
  const [gpsYearRows, setGpsYearRows] = useState<ExplorerRow[]>([]);
  const [gpsBreakdownRows, setGpsBreakdownRows] = useState<ExplorerRow[]>([]);
  const [locSourceRows, setLocSourceRows] = useState<ExplorerRow[]>([]);
  const [mapLoading, setMapLoading] = useState(true);
  const [chartsLoading, setChartsLoading] = useState(true);

  // The last committed camera can differ from both the measured viewport
  // (resize, renderer limits) and the independently applied location filter.
  const committed = useRef<TravelState['bounds'] | undefined>(null);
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
    changeTravel({ bounds: next });
  };
  const switchMode = (mode: TravelState['mode']) => {
    if (mapMode === mode) return;
    // Finish the last wheel gesture before replacing the fallback chart.
    pending.current?.commit();
    changeTravel({ mode });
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
    window.addEventListener('popstate', traverse);
    window.addEventListener('hashchange', traverse);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('popstate', traverse);
      window.removeEventListener('hashchange', traverse);
      discardPending();
    };
  }, []);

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
    if (mapMode !== 'choropleth') return;
    let cancelled = false;
    setMapLoading(true);
    void duckdbEngine.queryExplorer(WORLD_CHOROPLETH_CONFIG, filters).then(rows => {
      if (cancelled) return;
      setWorldRows(rows);
      setWorldQueryFilters(filters);
    }).finally(() => {
      if (!cancelled) setMapLoading(false);
    });
    return () => { cancelled = true; };
  }, [filters, mapMode]);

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
      } finally {
        if (!cancelled) setMapLoading(false);
      }
    };
    // Debounce pans only. On re-entry the cached grid may belong to a
    // different zoom level or area that was last visible in Clusters.
    // A basemap swap alone must never restart or invalidate a cluster query.
    const delay = !enteringClusters && cached?.filters === filters ? (useCanvas ? 260 : 180) : 0;
    if (!delay && !reusePoints) setMapLoading(true);
    const timer = window.setTimeout(() => void loadGps(), delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filters, mapMode, useCanvas, activeMapBounds, gpsZoom]);

  useEffect(() => {
    let cancelled = false;
    setChartsLoading(true);

    const loadCharts = async () => {
      try {
        const [countries, cities, byYear, shoots, stats, gpsYear, gpsPie, sourcePie] =
          await Promise.all([
            duckdbEngine.queryExplorer(TOP_COUNTRIES_CONFIG, filters),
            duckdbEngine.queryExplorer(TOP_CITIES_CONFIG, filters),
            duckdbEngine.queryExplorer(COUNTRIES_BY_YEAR_CONFIG, filters),
            duckdbEngine.queryExplorer(TOP_SHOOTS_CONFIG, filters),
            duckdbEngine.queryLocationStats(filters),
            duckdbEngine.queryExplorer({ ...GPS_BY_YEAR_BASE, chartType: 'stacked_bar' }, filters),
            duckdbEngine.queryExplorer(GPS_BREAKDOWN_CONFIG, filters),
            duckdbEngine.queryExplorer(LOCATION_SOURCE_CONFIG, filters),
          ]);
        if (cancelled) return;
        setCountryRows(countries);
        setCityRows(cities);
        setYearCountryRows(byYear);
        setShootRows(shoots);
        setLocStats(stats);
        setGpsYearRows(gpsYear);
        setGpsBreakdownRows(gpsPie);
        setLocSourceRows(sourcePie);
      } finally {
        if (!cancelled) setChartsLoading(false);
      }
    };

    void loadCharts();
    return () => {
      cancelled = true;
    };
  }, [filters]);

  const soleCountry = filters.countries.length === 1 ? filters.countries[0] : null;
  const handleCountryClick = (country: string) => {
    if (!country || country === 'Unknown') return;
    onCrossFilter({ countries: country === soleCountry ? [] : [country] });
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
    a.download = 'world-photo-coverage.png';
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
    if (!sameCamera(target, bounds)) changeTravel({ bounds });
    setRestoreRevision(n => n + 1);
  };

  const applyViewport = (requested: GpsViewportBounds | null) => {
    // Back should remove the filter before undoing the preceding wheel gesture.
    pending.current?.commit();
    if (requested === null) {
      onCrossFilter({ locationBounds: null });
      return;
    }
    // Measure at the click, even if layout changed in this same frame.
    const chart = chartRef.current;
    if (useCanvas && chart) {
      const host = chart.getDom();
      if (chart.getWidth() !== host.clientWidth || chart.getHeight() !== host.clientHeight) chart.resize();
    }
    const live = useCanvas ? readFallbackView() : mapRef.current?.readViewport();
    if (!useCanvas && live) handleViewport(live);
    if (live?.bounds && isSubGlobalBounds(live.bounds)) {
      onCrossFilter({ locationBounds: live.bounds });
    }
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

  const countryData = useMemo(
    () => buildCountryMapData(WORLD_CHOROPLETH_CONFIG, worldRows, theme),
    [worldRows, theme]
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
    return buildGpsClusterOption(gpsPoints, theme, { map: 'world', center, zoom, dateLine });
  }, [gpsPoints, theme, useCanvas, mapMode, countryData, dateLine]);

  const countriesOption = useMemo(
    () => buildSeriesOption(TOP_COUNTRIES_CONFIG, countryRows, theme),
    [countryRows, theme]
  );

  const citiesOption = useMemo(
    () => buildSeriesOption(TOP_CITIES_CONFIG, cityRows, theme),
    [cityRows, theme]
  );

  const yearCountryOption = useMemo(
    () => buildSeriesOption(COUNTRIES_BY_YEAR_CONFIG, yearCountryRows, theme),
    [yearCountryRows, theme]
  );

  const shootsOption = useMemo(
    () => buildSeriesOption(TOP_SHOOTS_CONFIG, shootRows, theme),
    [shootRows, theme]
  );

  const gpsYearConfig = useMemo<ExplorerChartConfig>(
    () => ({ ...GPS_BY_YEAR_BASE, chartType: gpsYearMode }),
    [gpsYearMode]
  );

  const gpsYearOption = useMemo(
    () => buildSeriesOption(gpsYearConfig, gpsYearRows, theme),
    [gpsYearConfig, gpsYearRows, theme]
  );

  const activeBreakdownConfig =
    breakdownMode === 'gps' ? GPS_BREAKDOWN_CONFIG : LOCATION_SOURCE_CONFIG;
  const breakdownRows = breakdownMode === 'gps' ? gpsBreakdownRows : locSourceRows;

  const breakdownOption = useMemo(
    () => buildSeriesOption(activeBreakdownConfig, breakdownRows, theme),
    [activeBreakdownConfig, breakdownRows, theme]
  );

  const pctOfTotal = (n: number) =>
    locStats.total > 0 ? `${((n / locStats.total) * 100).toFixed(1)}%` : '—';
  const topCountry = countryRows[0];

  const countryMapLoading = mapLoading || worldQueryFilters !== filters;
  const mapPngDisabled = mapMode === 'choropleth'
    ? countryMapLoading || worldRows.length === 0
    : mapLoading || !visibleGpsStats?.items;
  const countrySubtitle = countryMapLoading ? 'Loading countries…'
    : worldRows.length === 0 ? 'No matching items with country names'
    : `${worldRows.length.toLocaleString()} ${worldRows.length === 1 ? 'country' : 'countries'} · ` +
      (soleCountry ? 'click again to clear' : 'click a country to filter');
  const worldSubtitle: ReactNode =
    mapMode === 'choropleth' ? (
      countrySubtitle
    ) : (
      <>
        {visibleGpsStats?.items === 0 ? 'No matching items with GPS in this view' : visibleGpsStats ? (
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
        onChange={applyViewport}
        onReturn={returnToArea}
      />
      <div className="segmented" role="group" aria-label="Map zoom controls">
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
      <div className="segmented" role="group" aria-label="World map view mode">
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
      </div>
    </div>
  );

  return (
    <>
      <section className="kpi-grid" aria-label="GPS & Location Summary">
        <button
          type="button"
          className={`kpi-card kpi-card-btn ${filters.gps === 'with_gps' ? 'is-active' : ''}`}
          aria-pressed={filters.gps === 'with_gps'}
          onClick={() =>
            onCrossFilter({ gps: filters.gps === 'with_gps' ? 'all' : 'with_gps' })
          }
        >
          <span className="kpi-label">With GPS</span>
          <span className="kpi-value">{locStats.withGps.toLocaleString()}</span>
          <span className="kpi-sub">
            {pctOfTotal(locStats.withGps)} · {filters.gps === 'with_gps' ? 'Clear' : 'Filter'}
          </span>
        </button>

        <button
          type="button"
          className={`kpi-card kpi-card-btn ${filters.gps === 'without_gps' ? 'is-active' : ''}`}
          aria-pressed={filters.gps === 'without_gps'}
          onClick={() =>
            onCrossFilter({ gps: filters.gps === 'without_gps' ? 'all' : 'without_gps' })
          }
        >
          <span className="kpi-label">Without GPS</span>
          <span className="kpi-value">{locStats.withoutGps.toLocaleString()}</span>
          <span className="kpi-sub">
            {pctOfTotal(locStats.withoutGps)} · {filters.gps === 'without_gps' ? 'Clear' : 'Filter'}
          </span>
        </button>

        <article className="kpi-card">
          <span className="kpi-label">Catalog Locations</span>
          <span className="kpi-value">{locStats.lightroomLocations.toLocaleString()}</span>
          <span className="kpi-sub">
            {locStats.total ? `${pctOfTotal(locStats.lightroomLocations)} in Lightroom` : 'No matches'}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">LRStat Filled</span>
          <span className="kpi-value">{locStats.offlineGpsFilled.toLocaleString()}</span>
          <span className="kpi-sub">
            {locStats.total ? `${pctOfTotal(locStats.offlineGpsFilled)} from GPS` : 'No matches'}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Countries</span>
          <span className="kpi-value">{locStats.countriesCount.toLocaleString()}</span>
          <span className="kpi-sub">{countLabel(locStats.citiesCount, 'city name')}</span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Top Country</span>
          <span className="kpi-value">{topCountry?.row_count.toLocaleString() ?? '—'}</span>
          <span className="kpi-sub">
            {topCountry?.x_val ?? (locStats.total ? 'No known country' : 'No matches')}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">With City Tag</span>
          <span className="kpi-value">{locStats.withCity.toLocaleString()}</span>
          <span className="kpi-sub">{filteredShare(locStats.withCity, locStats.total)}</span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Days with GPS</span>
          <span className="kpi-value">{locStats.gpsDays.toLocaleString()}</span>
          <span className="kpi-sub" title="Capture days with at least one geotagged entry">
            {locStats.total && !locStats.shootingDays
              ? 'No dated entries'
              : filteredShare(locStats.gpsDays, locStats.shootingDays)}
          </span>
        </article>
      </section>

      <div className="dashboard-grid">
      <section
        ref={worldCardFullscreen.panelRef}
        className={`card col-12 world-map-card ${worldCardFullscreen.isFullscreen ? 'is-fullscreen' : ''}`.trim()}
      >
        <PanelHeader
          title="World Photo Coverage"
          subtitle={worldSubtitle}
          toolbar={worldHeaderRight}
          cornerActions={
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={mapMode !== 'choropleth'}
                onClick={
                  mapMode === 'choropleth'
                    ? () => onOpenInExplorer(WORLD_CHOROPLETH_CONFIG)
                    : undefined
                }
                title={
                  mapMode === 'gps'
                    ? CLUSTER_EXPLORER_DISABLED_REASON
                    : 'Open in Chart Explorer'
                }
                aria-label={
                  mapMode === 'gps'
                    ? `Open World Photo Coverage in Chart Explorer (${CLUSTER_EXPLORER_DISABLED_REASON})`
                    : 'Open World Photo Coverage in Chart Explorer'
                }
              >
                <Compass size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={mapPngDisabled}
                onClick={() => void handleDownloadMapPng()}
                title="Save map screenshot (PNG)"
                aria-label="Save World Photo Coverage screenshot as PNG"
              >
                <Camera size={14} aria-hidden="true" />
              </button>
              <FullscreenButton
                isFullscreen={worldCardFullscreen.isFullscreen}
                onToggle={worldCardFullscreen.toggleFullscreen}
                title="World Photo Coverage"
              />
            </>
          }
        />
        <div
          ref={mapStageRef}
          onPointerDownCapture={() => { dragging.current = useCanvas; }}
          className="gps-map-stage"
          data-zoom={gpsZoom.toFixed(2)}
          style={{ blockSize: worldCardFullscreen.isFullscreen ? undefined : 450 }}
        >
          {useCanvas ? (
            <EChartCard
              key={mapMode}
              bare
              title="World Photo Coverage"
              height={0}
              loading={mapLoading}
              option={fallbackOption}
              mergeOption={mapMode === 'gps'}
              fullscreen={worldCardFullscreen}
              onChartReady={chart => { chartRef.current = chart; }}
              onMapViewChange={readFallbackView}
              onPointClick={({ name, value, dataIndex }) => {
                if (mapMode === 'choropleth') return handleCountryClick(name);
                // Ignore clicks on the underlying atlas in Clusters mode.
                if (dataIndex === undefined || !Array.isArray(value)) return;
                const point = gpsPoints[dataIndex];
                if (!point) return;
                if (isMixedCountryCluster(point)) adjustMapZoom(2, [value[0], value[1]]);
                else handleCountryClick(point.country);
              }}
            />
          ) : (
            <Suspense fallback={<div className="gps-map-host gps-map-loading">Loading map…</div>}>
              <LazyWorldMapView
                countries={mapMode === 'choropleth' ? countryData : undefined}
                points={mapMode === 'gps' ? gpsPoints : undefined}
                clusterStyle={basemap.style}
                theme={theme}
                height={0}
                isFullscreen={worldCardFullscreen.isFullscreen}
                loading={mapLoading}
                onViewportChange={handleViewport}
                onCountryClick={handleCountryClick}
                onFallback={handleMapFallback}
                onReady={handle => {
                  mapRef.current = handle;
                  if (handle) {
                    committed.current = null;
                    restoreCamera();
                  }
                }}
              />
            </Suspense>
          )}
        </div>
      </section>

      <EChartCard
        className="col-8"
        title="GPS Coverage by Year"
        subtitle="Items with and without GPS coordinates each year; click a bar to filter year"
        loading={chartsLoading}
        emptyMessage={!chartsLoading && gpsYearRows.length === 0 ? 'No matching items with capture years' : undefined}
        option={gpsYearOption}
        headerRight={
          <div className="segmented" role="group" aria-label="GPS year scale">
            <button
              type="button"
              aria-pressed={gpsYearMode === 'stacked_bar'}
              onClick={() => changeTravel({ gpsYearMode: 'stacked_bar' })}
            >
              Count
            </button>
            <button
              type="button"
              aria-pressed={gpsYearMode === 'stacked_bar_100'}
              onClick={() => changeTravel({ gpsYearMode: 'stacked_bar_100' })}
            >
              100%
            </button>
          </div>
        }
        onPointClick={(p) => {
          const yr = Number(p.name);
          if (!Number.isFinite(yr) || yr <= 0) return;
          onCrossFilter(toggleYearFilter(filters, yr));
        }}
        onOpenInExplorer={() => onOpenInExplorer(gpsYearConfig)}
      />

      <EChartCard
        className="col-4"
        title="GPS & Location Breakdown"
        subtitle={
          breakdownMode === 'gps'
            ? 'Items with vs. without GPS; click slice to filter'
            : 'How place names were populated'
        }
        loading={chartsLoading}
        emptyMessage={!chartsLoading && breakdownRows.length === 0 ? 'No matching items' : undefined}
        option={breakdownOption}
        headerRight={
          <div className="segmented" role="group" aria-label="Breakdown mode">
            <button
              type="button"
              aria-pressed={breakdownMode === 'gps'}
              onClick={() => changeTravel({ breakdownMode: 'gps' })}
            >
              GPS Data
            </button>
            <button
              type="button"
              aria-pressed={breakdownMode === 'source'}
              onClick={() => changeTravel({ breakdownMode: 'source' })}
            >
              Location Names
            </button>
          </div>
        }
        onPointClick={(p) => {
          if (breakdownMode !== 'gps') return;
          if (p.name === 'With GPS') {
            onCrossFilter({ gps: filters.gps === 'with_gps' ? 'all' : 'with_gps' });
          } else if (p.name === 'Without GPS') {
            onCrossFilter({ gps: filters.gps === 'without_gps' ? 'all' : 'without_gps' });
          }
        }}
        onOpenInExplorer={() => onOpenInExplorer(activeBreakdownConfig)}
      />

      <EChartCard
        className="col-6"
        title="Top Countries"
        subtitle={soleCountry ? 'Click again to clear the country filter' : 'Click a bar to filter by country'}
        loading={chartsLoading}
        emptyMessage={!chartsLoading && countryRows.length === 0 ? 'No matching items with country names' : undefined}
        option={countriesOption}
        onPointClick={p => handleCountryClick(p.name)}
        onOpenInExplorer={() => onOpenInExplorer(TOP_COUNTRIES_CONFIG)}
      />

      <EChartCard
        className="col-6"
        title="Top Cities"
        loading={chartsLoading}
        emptyMessage={!chartsLoading && cityRows.length === 0 ? 'No matching items with city names' : undefined}
        option={citiesOption}
        onOpenInExplorer={() => onOpenInExplorer(TOP_CITIES_CONFIG)}
      />

      <EChartCard
        className="col-8"
        title="Countries Visited by Year"
        loading={chartsLoading}
        emptyMessage={!chartsLoading && yearCountryRows.length === 0 ? 'No matching items with capture years and country names' : undefined}
        option={yearCountryOption}
        onOpenInExplorer={() => onOpenInExplorer(COUNTRIES_BY_YEAR_CONFIG)}
      />

      <EChartCard
        className="col-4"
        title="Top Shoots / Trips"
        subtitle="Click a bar to filter by shoot"
        loading={chartsLoading}
        emptyMessage={!chartsLoading && shootRows.length === 0 ? 'No matching items with shoot names' : undefined}
        option={shootsOption}
        onPointClick={(p) => {
          if (p.name) onCrossFilter({ shootName: p.name });
        }}
        onOpenInExplorer={() => onOpenInExplorer(TOP_SHOOTS_CONFIG)}
      />
      </div>
    </>
  );
}
