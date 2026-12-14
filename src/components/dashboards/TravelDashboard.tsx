import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { ECharts, EChartsOption } from '../../lib/echartsCore';
import { Camera, Compass, Filter, Minus, Plus } from 'lucide-react';
import {
  duckdbEngine,
  gridStepForZoom,
  type ExplorerRow,
  type GpsPointRow,
  type GpsViewportBounds,
  type LocationStats,
} from '../../lib/duckdbEngine';
import {
  buildSeriesOption,
  ensureWorldMapRegistered,
  getThemeColors,
} from '../../lib/chartOptions';
import {
  boundsContained,
  boundsNearlyEqual,
  computeEChartsGeoViewFromBounds,
  DEFAULT_ECHARTS_WORLD_ZOOM,
  DEFAULT_OPENFREEMAP_ZOOM,
  ECHARTS_MERCATOR_WORLD_BOUNDS,
  ECHARTS_MERCATOR_WORLD_CENTER,
  estimateMercatorZoomFromBounds,
  getOpenFreeMapStyleUrl,
  gridStepForMercatorZoom,
  isSubGlobalBounds,
  padBounds,
  probeOpenFreeMapStyle,
  projectMercatorY,
  unprojectMercatorY,
} from '../../lib/gpsMapUtils';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { EChartCard, type GeoRoamInfo } from '../EChart';
import { FullscreenButton, PanelHeader, usePanelFullscreen } from '../PanelCard';
import { ResetArrowIcon } from '../SearchableFilterDropdown';
import type { OpenFreeMapHandle } from '../OpenFreeMapGpsView';
import type { DashboardProps } from './types';

const OpenFreeMapGpsView = lazy(() => import('../OpenFreeMapGpsView'));

type WorldMapMode = 'choropleth' | 'gps';
type MapLayerKind = 'choropleth' | 'openfreemap' | 'echarts_gps';
type GpsProviderStatus = 'idle' | 'probing' | 'openfreemap' | 'fallback';
type GpsFallbackReason = 'offline' | 'network' | 'webgl' | null;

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

const EMPTY_LOCATION_STATS: LocationStats = {
  total: 0,
  withGps: 0,
  withoutGps: 0,
  lightroomLocations: 0,
  offlineGpsFilled: 0,
  noLocationName: 0,
  countriesCount: 0,
  citiesCount: 0,
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
}: DashboardProps) {
  const [mapMode, setMapMode] = useState<WorldMapMode>('choropleth');
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [gpsProvider, setGpsProvider] = useState<GpsProviderStatus>('idle');
  const [fallbackReason, setFallbackReason] = useState<GpsFallbackReason>(null);
  const fallbackReasonRef = useRef<GpsFallbackReason>(null);
  fallbackReasonRef.current = fallbackReason;
  const [probeNonce, setProbeNonce] = useState(0);
  const openFreeMapRef = useRef<OpenFreeMapHandle | null>(null);
  const worldCardFullscreen = usePanelFullscreen();
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const [worldRows, setWorldRows] = useState<ExplorerRow[]>([]);
  const [gpsPoints, setGpsPoints] = useState<GpsPointRow[]>([]);
  const [gpsTotalPadded, setGpsTotalPadded] = useState(0);
  const [loadedTruncated, setLoadedTruncated] = useState(false);
  const [gpsZoom, setGpsZoom] = useState(1);
  const [gpsStepDeg, setGpsStepDeg] = useState(1.5);
  const [gpsVisibleBounds, setGpsVisibleBounds] = useState<GpsViewportBounds | undefined>(
    undefined
  );
  const [choroplethBounds, setChoroplethBounds] = useState<GpsViewportBounds | undefined>(
    undefined
  );
  const [initialGpsBounds, setInitialGpsBounds] = useState<GpsViewportBounds | undefined>(
    undefined
  );
  const [visibleLayer, setVisibleLayer] = useState<MapLayerKind>('choropleth');
  const [outgoingLayer, setOutgoingLayer] = useState<MapLayerKind | null>(null);
  const [incomingVisualReady, setIncomingVisualReady] = useState(true);
  const [incomingDataReady, setIncomingDataReady] = useState(true);
  const [choroplethViewRev, setChoroplethViewRev] = useState(0);
  const [gpsViewRev, setGpsViewRev] = useState(0);
  const [shouldResetMerge, setShouldResetMerge] = useState(true);

  const [countryRows, setCountryRows] = useState<ExplorerRow[]>([]);
  const [cityRows, setCityRows] = useState<ExplorerRow[]>([]);
  const [yearCountryRows, setYearCountryRows] = useState<ExplorerRow[]>([]);
  const [shootRows, setShootRows] = useState<ExplorerRow[]>([]);
  const [locStats, setLocStats] = useState<LocationStats>(EMPTY_LOCATION_STATS);
  const [gpsYearMode, setGpsYearMode] = useState<'stacked_bar' | 'stacked_bar_100'>(
    'stacked_bar_100'
  );
  const [gpsYearRows, setGpsYearRows] = useState<ExplorerRow[]>([]);
  const [breakdownMode, setBreakdownMode] = useState<'gps' | 'source'>('gps');
  const [gpsBreakdownRows, setGpsBreakdownRows] = useState<ExplorerRow[]>([]);
  const [locSourceRows, setLocSourceRows] = useState<ExplorerRow[]>([]);
  const [mapLoading, setMapLoading] = useState(true);
  const [chartsLoading, setChartsLoading] = useState(true);

  const mapStageRef = useRef<HTMLDivElement | null>(null);
  const choroplethChartRef = useRef<ECharts | null>(null);
  const gpsEChartsRef = useRef<ECharts | null>(null);
  const openFreeMapReachableRef = useRef(false);
  const roamTimerRef = useRef<number | null>(null);
  const latestGeoViewRef = useRef<{ zoom: number; bounds?: GpsViewportBounds }>({
    zoom: 1,
    bounds: undefined,
  });
  const initialGpsBoundsRef = useRef<GpsViewportBounds | undefined>(undefined);
  const choroplethViewRef = useRef<{
    zoom: number;
    center?: [number, number];
    bounds?: GpsViewportBounds;
  } | null>(null);
  const loadedChoroplethFiltersRef = useRef<GlobalFilters | null>(null);
  const pendingEChartsGeoViewRef = useRef<{
    zoom: number;
    center?: [number, number];
    bounds?: GpsViewportBounds;
  } | null>(null);
  const loadedQueryRef = useRef<CachedGpsQuery | null>(null);
  const gpsRequestIdRef = useRef(0);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const targetLayer: MapLayerKind =
    mapMode === 'choropleth'
      ? 'choropleth'
      : gpsProvider === 'openfreemap'
        ? 'openfreemap'
        : gpsProvider === 'fallback'
          ? 'echarts_gps'
          : visibleLayer;

  const targetLayerRef = useRef(targetLayer);
  targetLayerRef.current = targetLayer;

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => {
      openFreeMapReachableRef.current = false;
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (mapMode !== 'gps') {
      setGpsProvider('idle');
      return;
    }

    if (fallbackReasonRef.current === 'webgl') {
      setGpsProvider('fallback');
      return;
    }

    if (!isOnline) {
      fallbackReasonRef.current = 'offline';
      setFallbackReason('offline');
      setGpsProvider('fallback');
      const pending = pendingEChartsGeoViewRef.current;
      if (pending?.bounds && isSubGlobalBounds(pending.bounds)) {
        latestGeoViewRef.current = { zoom: pending.zoom, bounds: pending.bounds };
        setGpsZoom(pending.zoom);
        setGpsVisibleBounds(pending.bounds);
      } else {
        latestGeoViewRef.current = { zoom: 1, bounds: undefined };
        setGpsZoom(1);
        setGpsVisibleBounds(undefined);
      }
      setShouldResetMerge(true);
      return;
    }

    if (openFreeMapReachableRef.current && probeNonce === 0) {
      const carried = initialGpsBoundsRef.current;
      if (isSubGlobalBounds(carried)) {
        const estZoom = estimateMercatorZoomFromBounds(carried);
        latestGeoViewRef.current = { zoom: estZoom, bounds: carried };
        setGpsZoom(estZoom);
        setGpsVisibleBounds(carried);
      } else {
        latestGeoViewRef.current = { zoom: DEFAULT_OPENFREEMAP_ZOOM, bounds: undefined };
        setGpsZoom(DEFAULT_OPENFREEMAP_ZOOM);
        setGpsVisibleBounds(undefined);
      }
      setGpsProvider('openfreemap');
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setGpsProvider('probing');
    fallbackReasonRef.current = null;
    setFallbackReason(null);

    void (async () => {
      const result = await probeOpenFreeMapStyle(getOpenFreeMapStyleUrl(themeRef.current), {
        signal: controller.signal,
        timeoutMs: 6000,
      });
      if (cancelled || controller.signal.aborted) return;

      if (result.ok) {
        openFreeMapReachableRef.current = true;
        const carried = initialGpsBoundsRef.current;
        if (isSubGlobalBounds(carried)) {
          const estZoom = estimateMercatorZoomFromBounds(carried);
          latestGeoViewRef.current = { zoom: estZoom, bounds: carried };
          setGpsZoom(estZoom);
          setGpsVisibleBounds(carried);
        } else {
          latestGeoViewRef.current = { zoom: DEFAULT_OPENFREEMAP_ZOOM, bounds: undefined };
          setGpsZoom(DEFAULT_OPENFREEMAP_ZOOM);
          setGpsVisibleBounds(undefined);
        }
        setGpsProvider('openfreemap');
      } else {
        openFreeMapReachableRef.current = false;
        const pending = pendingEChartsGeoViewRef.current;
        if (pending?.bounds && isSubGlobalBounds(pending.bounds)) {
          latestGeoViewRef.current = { zoom: pending.zoom, bounds: pending.bounds };
          setGpsZoom(pending.zoom);
          setGpsVisibleBounds(pending.bounds);
        } else {
          latestGeoViewRef.current = { zoom: 1, bounds: undefined };
          setGpsZoom(1);
          setGpsVisibleBounds(undefined);
        }
        setShouldResetMerge(true);
        fallbackReasonRef.current = result.reason;
        setFallbackReason(result.reason);
        setGpsProvider('fallback');
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [mapMode, isOnline, probeNonce]);

  const handleOpenFreeMapFallback = useCallback((reason: 'webgl' | 'network') => {
    if (roamTimerRef.current !== null) {
      window.clearTimeout(roamTimerRef.current);
      roamTimerRef.current = null;
    }
    openFreeMapReachableRef.current = false;
    fallbackReasonRef.current = reason;
    setFallbackReason(reason);
    setIncomingVisualReady(false);
    setGpsProvider('fallback');
    const pending = pendingEChartsGeoViewRef.current;
    if (pending?.bounds && isSubGlobalBounds(pending.bounds)) {
      latestGeoViewRef.current = { zoom: pending.zoom, bounds: pending.bounds };
      setGpsZoom(pending.zoom);
      setGpsVisibleBounds(pending.bounds);
    } else {
      latestGeoViewRef.current = { zoom: 1, bounds: undefined };
      setGpsZoom(1);
      setGpsVisibleBounds(undefined);
    }
    setShouldResetMerge(true);
  }, []);

  const fetchGps = useCallback(
    async (
      zoom: number,
      bounds?: GpsViewportBounds,
      force = false,
      engine: 'openfreemap' | 'echarts' = 'echarts'
    ) => {
      const step =
        engine === 'openfreemap' ? gridStepForMercatorZoom(zoom) : gridStepForZoom(zoom);
      const activeFilters = filtersRef.current;
      const cached = loadedQueryRef.current;
      if (
        !force &&
        cached &&
        cached.filters === activeFilters &&
        cached.gridStepDeg === step &&
        ((!cached.truncated && boundsContained(bounds, cached.paddedBounds)) ||
          boundsNearlyEqual(bounds, cached.requestedBounds, 0.05) ||
          (!isSubGlobalBounds(cached.requestedBounds) && !isSubGlobalBounds(bounds)))
      ) {
        return;
      }

      const paddedBounds = bounds ? padBounds(bounds, 0.5) : undefined;
      const reqId = ++gpsRequestIdRef.current;
      const res = await duckdbEngine.queryGpsPoints(activeFilters, {
        bounds: paddedBounds,
        gridStepDeg: step,
        limit: 3500,
      });
      if (reqId !== gpsRequestIdRef.current) return;

      loadedQueryRef.current = {
        filters: activeFilters,
        gridStepDeg: res.gridStepDeg,
        paddedBounds,
        requestedBounds: bounds,
        truncated: res.truncated,
      };
      setGpsPoints(res.points);
      setGpsTotalPadded(res.totalPhotosInView);
      setLoadedTruncated(res.truncated);
      setGpsStepDeg(res.gridStepDeg);
    },
    []
  );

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
        ? (() => {
            const latA = unprojectMercatorY(tl[1]);
            const latB = unprojectMercatorY(br[1]);
            return {
              minLat: Math.max(-90, Math.min(latA, latB)),
              maxLat: Math.min(90, Math.max(latA, latB)),
              minLon: Math.max(-180, Math.min(tl[0], br[0])),
              maxLon: Math.min(180, Math.max(tl[0], br[0])),
            };
          })()
        : undefined;
    return { zoom, center, bounds };
  };

  // Switch between modes, carrying sub-global viewport in both directions
  const handleSwitchMode = (next: WorldMapMode) => {
    if (next === mapMode) return;
    if (roamTimerRef.current !== null) {
      window.clearTimeout(roamTimerRef.current);
      roamTimerRef.current = null;
    }
    loadedQueryRef.current = null;
    setShouldResetMerge(true);
    setIncomingVisualReady(false);

    if (next === 'gps') {
      const live = readEChartsMapView(choroplethChartRef.current, { seriesIndex: 0 });
      const carriedBounds =
        live?.bounds && isSubGlobalBounds(live.bounds)
          ? live.bounds
          : isSubGlobalBounds(choroplethBounds)
            ? choroplethBounds
            : undefined;

      choroplethViewRef.current = null;
      setChoroplethBounds(undefined);

      const stageW = mapStageRef.current?.clientWidth || 900;
      const stageH = mapStageRef.current?.clientHeight || 450;
      const estZoom = estimateMercatorZoomFromBounds(carriedBounds, stageW, stageH);

      if (carriedBounds) {
        initialGpsBoundsRef.current = carriedBounds;
        setInitialGpsBounds(carriedBounds);
        pendingEChartsGeoViewRef.current = {
          zoom: live?.zoom ?? 1,
          center: live?.center,
          bounds: carriedBounds,
        };
        latestGeoViewRef.current = { zoom: estZoom, bounds: carriedBounds };
        setGpsZoom(estZoom);
        setGpsVisibleBounds(carriedBounds);
      } else {
        initialGpsBoundsRef.current = undefined;
        setInitialGpsBounds(undefined);
        pendingEChartsGeoViewRef.current = null;
        latestGeoViewRef.current = { zoom: estZoom, bounds: undefined };
        setGpsZoom(estZoom);
        setGpsVisibleBounds(undefined);
      }
      setGpsStepDeg(1.5);
      setGpsViewRev((v) => v + 1);
      setIncomingDataReady(false);
    } else {
      let nextChoroplethView: {
        zoom: number;
        center?: [number, number];
        bounds?: GpsViewportBounds;
      } | null = null;
      let nextChoroplethBounds: GpsViewportBounds | undefined;

      if (gpsProvider === 'openfreemap' || visibleLayer === 'openfreemap') {
        const carriedBounds = latestGeoViewRef.current.bounds ?? gpsVisibleBounds;
        if (isSubGlobalBounds(carriedBounds) && carriedBounds) {
          const stageW = mapStageRef.current?.clientWidth || 900;
          const stageH = mapStageRef.current?.clientHeight || 450;
          const computed = computeEChartsGeoViewFromBounds(carriedBounds, stageW, stageH);
          if (computed) {
            nextChoroplethView = {
              zoom: computed.zoom,
              center: computed.center,
              bounds: carriedBounds,
            };
            nextChoroplethBounds = carriedBounds;
          }
        }
      } else {
        const liveGps = readEChartsMapView(gpsEChartsRef.current, { geoIndex: 0 });
        if (liveGps?.bounds && isSubGlobalBounds(liveGps.bounds)) {
          nextChoroplethView = {
            zoom: liveGps.zoom,
            center: liveGps.center,
            bounds: liveGps.bounds,
          };
          nextChoroplethBounds = liveGps.bounds;
        }
      }

      choroplethViewRef.current = nextChoroplethView;
      setChoroplethBounds(nextChoroplethBounds);

      initialGpsBoundsRef.current = undefined;
      setInitialGpsBounds(undefined);
      pendingEChartsGeoViewRef.current = null;
      latestGeoViewRef.current = { zoom: 1, bounds: undefined };
      setGpsZoom(1);
      setGpsStepDeg(1.5);
      setGpsVisibleBounds(undefined);
      setChoroplethViewRev((v) => v + 1);
      setIncomingDataReady(loadedChoroplethFiltersRef.current === filters);
    }

    if (fallbackReasonRef.current !== 'webgl') {
      fallbackReasonRef.current = null;
      setFallbackReason(null);
    }
    setMapMode(next);
  };

  useEffect(() => {
    loadedQueryRef.current = null;
  }, [filters]);

  useEffect(() => {
    if (targetLayer === visibleLayer) return;
    if (incomingVisualReady && incomingDataReady) {
      setOutgoingLayer(visibleLayer);
      setVisibleLayer(targetLayer);
      return;
    }
    const timerId = window.setTimeout(() => {
      setOutgoingLayer(visibleLayer);
      setVisibleLayer(targetLayer);
    }, 1400);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [targetLayer, visibleLayer, incomingVisualReady, incomingDataReady]);

  useEffect(() => {
    if (!outgoingLayer) return;
    const timerId = window.setTimeout(() => {
      setOutgoingLayer(null);
    }, 210);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [outgoingLayer]);

  useEffect(() => {
    if (mapMode === 'gps' && gpsProvider === 'idle') {
      setMapLoading(true);
      return;
    }

    let cancelled = false;
    setMapLoading(true);

    const loadMap = async () => {
      try {
        if (mapMode === 'choropleth') {
          const [, rows] = await Promise.all([
            ensureWorldMapRegistered(),
            duckdbEngine.queryExplorer(WORLD_CHOROPLETH_CONFIG, filters),
          ]);
          if (!cancelled) {
            loadedChoroplethFiltersRef.current = filters;
            setWorldRows(rows);
            setIncomingDataReady(true);
          }
        } else {
          const view = latestGeoViewRef.current;
          const step =
            gpsProvider === 'openfreemap'
              ? gridStepForMercatorZoom(view.zoom)
              : gridStepForZoom(view.zoom);
          const paddedBounds = view.bounds ? padBounds(view.bounds, 0.5) : undefined;
          const cached = loadedQueryRef.current;
          const isCacheHit =
            cached !== null &&
            cached.filters === filters &&
            !cached.truncated &&
            cached.gridStepDeg === step &&
            boundsContained(view.bounds, cached.paddedBounds);

          const worldMapPromise =
            gpsProvider === 'fallback' ? ensureWorldMapRegistered() : Promise.resolve();

          if (isCacheHit) {
            await worldMapPromise;
            if (!cancelled && gpsProvider === 'fallback') {
              setShouldResetMerge(false);
            }
            if (!cancelled) {
              setIncomingDataReady(true);
            }
            return;
          }

          const reqId = ++gpsRequestIdRef.current;
          const [, res] = await Promise.all([
            worldMapPromise,
            duckdbEngine.queryGpsPoints(filters, {
              bounds: paddedBounds,
              gridStepDeg: step,
              limit: 3500,
            }),
          ]);
          if (!cancelled && reqId === gpsRequestIdRef.current) {
            loadedQueryRef.current = {
              filters,
              gridStepDeg: res.gridStepDeg,
              paddedBounds,
              requestedBounds: view.bounds,
              truncated: res.truncated,
            };
            setGpsPoints(res.points);
            setGpsTotalPadded(res.totalPhotosInView);
            setLoadedTruncated(res.truncated);
            setGpsStepDeg(res.gridStepDeg);
            if (gpsProvider === 'fallback') {
              setShouldResetMerge(false);
            }
            setIncomingDataReady(true);
          }
        }
      } finally {
        if (!cancelled) setMapLoading(false);
      }
    };

    void loadMap();
    return () => {
      cancelled = true;
    };
  }, [filters, mapMode, gpsProvider]);

  useEffect(() => {
    return () => {
      if (roamTimerRef.current !== null) {
        window.clearTimeout(roamTimerRef.current);
      }
    };
  }, []);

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

  const handleChoroplethGeoRoam = useCallback((info: GeoRoamInfo) => {
    choroplethViewRef.current = !isSubGlobalBounds(info.bounds)
      ? null
      : { zoom: info.zoom, center: info.center, bounds: info.bounds };
    setChoroplethBounds(info.bounds);
  }, []);

  const handleGpsEChartsGeoRoam = useCallback(
    (info: GeoRoamInfo) => {
      latestGeoViewRef.current = { zoom: info.zoom, bounds: info.bounds };
      pendingEChartsGeoViewRef.current = null;
      if (roamTimerRef.current !== null) {
        window.clearTimeout(roamTimerRef.current);
      }
      roamTimerRef.current = window.setTimeout(() => {
        roamTimerRef.current = null;
        const view = latestGeoViewRef.current;
        setGpsZoom(view.zoom);
        setGpsVisibleBounds(view.bounds);
        void fetchGps(view.zoom, view.bounds, false, 'echarts');
      }, 260);
    },
    [fetchGps]
  );

  const handleOpenFreeMapViewportChange = useCallback(
    (info: { zoom: number; bounds: GpsViewportBounds }) => {
      if (mapMode !== 'gps' || gpsProvider !== 'openfreemap') return;
      pendingEChartsGeoViewRef.current = null;
      latestGeoViewRef.current = { zoom: info.zoom, bounds: info.bounds };
      if (roamTimerRef.current !== null) {
        window.clearTimeout(roamTimerRef.current);
      }
      roamTimerRef.current = window.setTimeout(() => {
        roamTimerRef.current = null;
        const view = latestGeoViewRef.current;
        setGpsZoom(view.zoom);
        setGpsVisibleBounds(view.bounds);
        void fetchGps(view.zoom, view.bounds, false, 'openfreemap');
      }, 180);
    },
    [fetchGps, gpsProvider, mapMode]
  );

  const handleOpenFreeMapCountryClick = useCallback(
    (country: string) => {
      if (country && country !== 'Unknown') {
        onCrossFilter({ countries: [country] });
      }
    },
    [onCrossFilter]
  );

  const handleOpenFreeMapReady = useCallback((handle: OpenFreeMapHandle | null) => {
    openFreeMapRef.current = handle;
  }, []);

  const handleDownloadMapPng = async () => {
    let url: string | null = null;
    if (visibleLayer === 'openfreemap') {
      url = (await openFreeMapRef.current?.exportPng()) ?? null;
    } else {
      const chart =
        visibleLayer === 'echarts_gps' ? gpsEChartsRef.current : choroplethChartRef.current;
      if (chart) {
        url = chart.getDataURL({
          type: 'png',
          pixelRatio: 2,
          backgroundColor: getThemeColors(theme).mapOcean,
        });
      }
    }
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = 'world-photo-coverage.png';
    a.click();
  };

  const adjustMapZoom = (factor: number | 'reset') => {
    if (roamTimerRef.current !== null) {
      window.clearTimeout(roamTimerRef.current);
      roamTimerRef.current = null;
    }

    if (mapMode === 'gps' && gpsProvider === 'openfreemap') {
      const handle = openFreeMapRef.current;
      if (!handle) return;
      if (factor === 'reset') {
        const targetZoom = handle.resetView() ?? DEFAULT_OPENFREEMAP_ZOOM;
        loadedQueryRef.current = null;
        initialGpsBoundsRef.current = undefined;
        setInitialGpsBounds(undefined);
        pendingEChartsGeoViewRef.current = null;
        latestGeoViewRef.current = { zoom: targetZoom, bounds: undefined };
        setGpsZoom(targetZoom);
        setGpsVisibleBounds(undefined);
        void fetchGps(targetZoom, undefined, true, 'openfreemap');
      } else if (factor > 1) {
        handle.zoomIn();
      } else {
        handle.zoomOut();
      }
      return;
    }

    const chart = mapMode === 'gps' ? gpsEChartsRef.current : choroplethChartRef.current;
    if (!chart) return;

    if (factor === 'reset') {
      loadedQueryRef.current = null;
      initialGpsBoundsRef.current = undefined;
      setInitialGpsBounds(undefined);
      pendingEChartsGeoViewRef.current = null;
      choroplethViewRef.current = null;
      setGpsVisibleBounds(undefined);
      setChoroplethBounds(undefined);
      if (mapMode === 'gps') {
        latestGeoViewRef.current = { zoom: DEFAULT_ECHARTS_WORLD_ZOOM, bounds: undefined };
        setGpsZoom(DEFAULT_ECHARTS_WORLD_ZOOM);
        chart.setOption(gpsEChartsOption, { notMerge: true });
        void fetchGps(DEFAULT_ECHARTS_WORLD_ZOOM, undefined, true, 'echarts');
      } else {
        latestGeoViewRef.current = { zoom: 1, bounds: undefined };
        setGpsZoom(1);
        chart.setOption(
          {
            series: [
              {
                zoom: DEFAULT_ECHARTS_WORLD_ZOOM,
                center: ECHARTS_MERCATOR_WORLD_CENTER,
              },
            ],
          },
          { notMerge: false }
        );
      }
      return;
    }

    const opt = chart.getOption() as {
      geo?: Array<{ zoom?: number }>;
      series?: Array<{ zoom?: number }>;
    };
    const currZoom =
      mapMode === 'gps'
        ? Number(opt?.geo?.[0]?.zoom ?? 1)
        : Number(opt?.series?.[0]?.zoom ?? 1);
    const nextZoom = Math.max(1, Math.min(180, Math.round(currZoom * factor * 100) / 100));

    if (mapMode === 'gps') {
      pendingEChartsGeoViewRef.current = null;
      chart.setOption({ geo: { zoom: nextZoom } }, { notMerge: false });
      const live = readEChartsMapView(chart, { geoIndex: 0 });
      const bounds = live?.bounds;
      latestGeoViewRef.current = { zoom: nextZoom, bounds };
      setGpsZoom(nextZoom);
      setGpsVisibleBounds(bounds);
      void fetchGps(nextZoom, bounds, false, 'echarts');
    } else {
      chart.setOption({ series: [{ zoom: nextZoom }] }, { notMerge: false });
      const live = readEChartsMapView(chart, { seriesIndex: 0 });
      choroplethViewRef.current = !isSubGlobalBounds(live?.bounds)
        ? null
        : { zoom: nextZoom, center: live?.center, bounds: live?.bounds };
      setChoroplethBounds(!isSubGlobalBounds(live?.bounds) ? undefined : live?.bounds);
    }
  };

  const visibleGpsStats = useMemo(() => {
    const b = gpsVisibleBounds;
    if (!b) {
      const sum = gpsPoints.reduce((acc, p) => acc + p.cnt, 0);
      return {
        clusters: gpsPoints.length,
        photos: loadedTruncated ? Math.max(gpsTotalPadded, sum) : sum,
      };
    }
    let clusters = 0;
    let photos = 0;
    for (const p of gpsPoints) {
      if (p.lat >= b.minLat && p.lat <= b.maxLat && p.lon >= b.minLon && p.lon <= b.maxLon) {
        clusters += 1;
        photos += p.cnt;
      }
    }
    return { clusters, photos };
  }, [gpsPoints, gpsVisibleBounds, gpsTotalPadded, loadedTruncated]);

  const choroplethOption = useMemo<EChartsOption>(() => {
    const base = buildSeriesOption(WORLD_CHOROPLETH_CONFIG, worldRows, theme);
    const saved = choroplethViewRef.current;
    if (!saved || !Array.isArray(base.series) || base.series.length === 0) {
      return base;
    }
    const first = base.series[0] as Record<string, unknown>;
    return {
      ...base,
      series: [
        {
          ...first,
          zoom: saved.zoom,
          ...(saved.center ? { center: saved.center } : {}),
        },
        ...base.series.slice(1),
      ] as EChartsOption['series'],
    };
  }, [worldRows, theme, choroplethViewRev]);

  const gpsEChartsOption = useMemo<EChartsOption>(() => {
    const tc = getThemeColors(theme);

    return {
      backgroundColor: tc.mapOcean,
      animation: false,
      tooltip: {
        trigger: 'item',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        extraCssText: tc.tooltipShadow,
        formatter: (params: unknown) => {
          const p = params as {
            name?: string;
            data?: { city?: string; lat?: number; lon?: number };
            value?: unknown;
          };
          const country = escapeHtml(p.name || 'Unknown');
          const city = p.data?.city ? ` · ${escapeHtml(p.data.city)}` : '';
          const coords = Array.isArray(p.value) ? p.value : [];
          const cnt = Number(coords[2] ?? 0);
          return `${country}${city}<br/>Photos: <b>${cnt.toLocaleString()}</b>`;
        },
      },
      geo: {
        map: 'world',
        roam: true,
        aspectScale: 1,
        boundingCoords: ECHARTS_MERCATOR_WORLD_BOUNDS,
        scaleLimit: { min: 1, max: 200 },
        center: pendingEChartsGeoViewRef.current?.center ?? ECHARTS_MERCATOR_WORLD_CENTER,
        zoom: pendingEChartsGeoViewRef.current?.zoom ?? DEFAULT_ECHARTS_WORLD_ZOOM,
        tooltip: { show: false },
        itemStyle: {
          areaColor: tc.mapArea,
          borderColor: tc.mapBorder,
        },
        emphasis: {
          label: { show: false },
          itemStyle: {
            areaColor: tc.mapArea,
          },
        },
      },
      series: [
        {
          type: 'scatter',
          coordinateSystem: 'geo',
          animation: false,
          progressive: 0,
          data: gpsPoints.map((pt) => ({
            name: pt.country,
            city: pt.city,
            value: [pt.lon, projectMercatorY(pt.lat), pt.cnt],
          })),
          symbolSize: (val: unknown) => {
            const coords = Array.isArray(val) ? val : [];
            const cnt = Math.max(0, Number(coords[2] ?? 0));
            return Math.max(4, Math.min(20, Math.round(4 + Math.log10(cnt + 1) * 5.2)));
          },
          itemStyle: {
            color: tc.gpsPoint,
            borderColor: tc.gpsPointBorder,
            borderWidth: 0.75,
            opacity: 0.85,
          },
          emphasis: {
            scale: 1.35,
            itemStyle: {
              color: tc.gpsPointEmphasis,
              borderColor: tc.gpsPointBorder,
              borderWidth: 1,
              opacity: 1,
            },
          },
        },
      ],
    };
  }, [gpsPoints, theme, gpsViewRev]);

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

  const breakdownOption = useMemo(
    () =>
      buildSeriesOption(
        activeBreakdownConfig,
        breakdownMode === 'gps' ? gpsBreakdownRows : locSourceRows,
        theme
      ),
    [activeBreakdownConfig, breakdownMode, gpsBreakdownRows, locSourceRows, theme]
  );

  const pctOfTotal = (n: number) =>
    locStats.total > 0 ? ((n / locStats.total) * 100).toFixed(1) : '0.0';

  const activeMapBounds = mapMode === 'gps' ? gpsVisibleBounds : choroplethBounds;
  const isSubGlobalView = isSubGlobalBounds(activeMapBounds);
  const isCurrentViewportFiltered = boundsNearlyEqual(activeMapBounds, filters.locationBounds);
  const showViewportFilterBtn = isSubGlobalView || isCurrentViewportFiltered;

  const handleToggleViewportFilter = () => {
    if (isCurrentViewportFiltered) {
      onCrossFilter({ locationBounds: null });
      return;
    }
    if (activeMapBounds && isSubGlobalBounds(activeMapBounds)) {
      onCrossFilter({ locationBounds: activeMapBounds });
    }
  };

  const worldSubtitle: ReactNode =
    mapMode === 'choropleth' ? (
      `${worldRows.length.toLocaleString()} countries · click a country to filter`
    ) : gpsProvider === 'openfreemap' ? (
      `${visibleGpsStats.clusters.toLocaleString()} clusters · ${visibleGpsStats.photos.toLocaleString()} photos in view · z${gpsZoom.toFixed(1)} (${gpsStepDeg}° grid)`
    ) : gpsProvider === 'probing' ? (
      `${visibleGpsStats.clusters.toLocaleString()} clusters · ${visibleGpsStats.photos.toLocaleString()} photos in view · Loading map…`
    ) : (
      <>
        {`${visibleGpsStats.clusters.toLocaleString()} clusters · ${visibleGpsStats.photos.toLocaleString()} photos in view · ${gpsZoom.toFixed(1)}× (${gpsStepDeg}° grid) · Offline vector map`}
        {isOnline && fallbackReason === 'network' && (
          <>
            {' · '}
            <button
              type="button"
              className="gps-map-retry-btn"
              onClick={() => setProbeNonce((n) => n + 1)}
            >
              Retry map
            </button>
          </>
        )}
      </>
    );

  const worldHeaderRight = (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {showViewportFilterBtn && (
        <div className="segmented" role="group" aria-label="Map viewport filter">
          <button
            type="button"
            className={`map-viewport-filter-btn${isCurrentViewportFiltered ? ' is-active' : ''}`}
            aria-pressed={isCurrentViewportFiltered}
            title={
              isCurrentViewportFiltered
                ? 'Clear map viewport location filter'
                : 'Filter catalog to photos taken within this map view'
            }
            aria-label={
              isCurrentViewportFiltered
                ? 'Clear map viewport location filter'
                : 'Filter catalog to photos in current map view'
            }
            onClick={handleToggleViewportFilter}
          >
            <Filter size={13} aria-hidden="true" />
            <span>{isCurrentViewportFiltered ? 'Filtered' : 'Filter view'}</span>
          </button>
        </div>
      )}
      <div className="segmented" role="group" aria-label="Map zoom controls">
        <button
          type="button"
          aria-label="Zoom in map"
          title="Zoom in"
          onClick={() => adjustMapZoom(2)}
        >
          <Plus size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Zoom out map"
          title="Zoom out"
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
          onClick={() => handleSwitchMode('choropleth')}
        >
          Countries
        </button>
        <button
          type="button"
          aria-pressed={mapMode === 'gps'}
          onClick={() => handleSwitchMode('gps')}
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
          <span className="kpi-sub">{pctOfTotal(locStats.withGps)}% of items · click to filter</span>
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
            {pctOfTotal(locStats.withoutGps)}% of items · click to filter
          </span>
        </button>

        <article className="kpi-card">
          <span className="kpi-label">Lightroom Locations</span>
          <span className="kpi-value">{locStats.lightroomLocations.toLocaleString()}</span>
          <span className="kpi-sub">
            {pctOfTotal(locStats.lightroomLocations)}% included in catalog
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">LRStat Filled</span>
          <span className="kpi-value">{locStats.offlineGpsFilled.toLocaleString()}</span>
          <span className="kpi-sub">
            {pctOfTotal(locStats.offlineGpsFilled)}% inferred from GPS
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Countries</span>
          <span className="kpi-value">{locStats.countriesCount.toLocaleString()}</span>
          <span className="kpi-sub">{locStats.citiesCount.toLocaleString()} cities</span>
        </article>
      </section>

      <div className="dashboard-grid">
      <section
        className={`card col-12 ${worldCardFullscreen.isFullscreen ? 'is-fullscreen' : ''}`.trim()}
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
                onClick={() => void handleDownloadMapPng()}
                disabled={mapMode === 'gps' && gpsProvider === 'probing'}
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
          className="gps-map-stage"
          style={{ blockSize: worldCardFullscreen.isFullscreen ? undefined : 450 }}
        >
          {(() => {
            const mapOceanColor = getThemeColors(theme).mapOcean;
            const mountedLayers = new Set<MapLayerKind>([visibleLayer, targetLayer]);
            if (outgoingLayer) {
              mountedLayers.add(outgoingLayer);
            }
            const layerClassName = (layer: MapLayerKind) =>
              `gps-map-stage-layer${layer === 'choropleth' || layer === 'echarts_gps' ? ' is-echarts-map' : ''}${
                layer === visibleLayer
                  ? ' is-visible'
                  : layer === outgoingLayer
                    ? ' is-outgoing'
                    : ''
              }`;
            const isLayerDimmed = (layer: MapLayerKind) =>
              mapLoading && layer === visibleLayer && visibleLayer === targetLayer;

            return (
              <>
                {mountedLayers.has('choropleth') && (
                  <div
                    className={layerClassName('choropleth')}
                    style={{ backgroundColor: mapOceanColor }}
                  >
                    <EChartCard
                      bare
                      title="World Photo Coverage"
                      height={0}
                      loading={isLayerDimmed('choropleth')}
                      option={choroplethOption}
                      fullscreen={worldCardFullscreen}
                      onChartReady={(c) => {
                        choroplethChartRef.current = c;
                      }}
                      onRendered={() => {
                        if (targetLayerRef.current === 'choropleth') {
                          setIncomingVisualReady(true);
                        }
                      }}
                      onGeoRoam={handleChoroplethGeoRoam}
                      onPointClick={(p) => {
                        if (p.name) {
                          onCrossFilter({ countries: [p.name] });
                        }
                      }}
                    />
                  </div>
                )}

                {mountedLayers.has('openfreemap') && (
                  <div className={layerClassName('openfreemap')}>
                    <Suspense
                      fallback={
                        <div className="gps-map-host gps-map-loading" style={{ blockSize: '100%' }}>
                          Loading map…
                        </div>
                      }
                    >
                      <OpenFreeMapGpsView
                        points={gpsPoints}
                        pointsReady={targetLayer !== 'openfreemap' || incomingDataReady}
                        theme={theme}
                        height={0}
                        isFullscreen={worldCardFullscreen.isFullscreen}
                        loading={isLayerDimmed('openfreemap')}
                        initialBounds={initialGpsBounds}
                        onViewportChange={handleOpenFreeMapViewportChange}
                        onCountryClick={handleOpenFreeMapCountryClick}
                        onFallback={handleOpenFreeMapFallback}
                        onVisualReady={() => {
                          if (targetLayerRef.current === 'openfreemap') {
                            setIncomingVisualReady(true);
                          }
                        }}
                        onReady={handleOpenFreeMapReady}
                      />
                    </Suspense>
                  </div>
                )}

                {mountedLayers.has('echarts_gps') && (
                  <div
                    className={layerClassName('echarts_gps')}
                    style={{ backgroundColor: mapOceanColor }}
                  >
                    <EChartCard
                      bare
                      title="World Photo Coverage"
                      height={0}
                      loading={isLayerDimmed('echarts_gps')}
                      option={gpsEChartsOption}
                      mergeOption={!shouldResetMerge}
                      fullscreen={worldCardFullscreen}
                      onChartReady={(c) => {
                        gpsEChartsRef.current = c;
                      }}
                      onRendered={() => {
                        if (targetLayerRef.current === 'echarts_gps') {
                          setIncomingVisualReady(true);
                        }
                      }}
                      onGeoRoam={handleGpsEChartsGeoRoam}
                      onPointClick={(p) => {
                        if (p.name && p.name !== 'Unknown') {
                          onCrossFilter({ countries: [p.name] });
                        }
                      }}
                    />
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </section>

      <EChartCard
        className="col-8"
        title="GPS Coverage by Year"
        subtitle="Items with and without GPS coordinates each year; click a bar to filter year"
        loading={chartsLoading}
        option={gpsYearOption}
        headerRight={
          <div className="segmented" role="group" aria-label="GPS year scale">
            <button
              type="button"
              aria-pressed={gpsYearMode === 'stacked_bar'}
              onClick={() => setGpsYearMode('stacked_bar')}
            >
              Count
            </button>
            <button
              type="button"
              aria-pressed={gpsYearMode === 'stacked_bar_100'}
              onClick={() => setGpsYearMode('stacked_bar_100')}
            >
              100%
            </button>
          </div>
        }
        onPointClick={(p) => {
          const yr = Number(p.name);
          if (!Number.isFinite(yr) || yr <= 0) return;
          const isSameYear = filters.yearFrom === yr && filters.yearTo === yr;
          onCrossFilter(isSameYear ? { yearFrom: null, yearTo: null } : { yearFrom: yr, yearTo: yr });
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
        option={breakdownOption}
        headerRight={
          <div className="segmented" role="group" aria-label="Breakdown mode">
            <button
              type="button"
              aria-pressed={breakdownMode === 'gps'}
              onClick={() => setBreakdownMode('gps')}
            >
              GPS Data
            </button>
            <button
              type="button"
              aria-pressed={breakdownMode === 'source'}
              onClick={() => setBreakdownMode('source')}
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
        subtitle="Click a bar to filter by country"
        loading={chartsLoading}
        option={countriesOption}
        onPointClick={(p) => {
          if (p.name) onCrossFilter({ countries: [p.name] });
        }}
        onOpenInExplorer={() => onOpenInExplorer(TOP_COUNTRIES_CONFIG)}
      />

      <EChartCard
        className="col-6"
        title="Top Cities"
        loading={chartsLoading}
        option={citiesOption}
        onOpenInExplorer={() => onOpenInExplorer(TOP_CITIES_CONFIG)}
      />

      <EChartCard
        className="col-8"
        title="Countries Visited by Year"
        loading={chartsLoading}
        option={yearCountryOption}
        onOpenInExplorer={() => onOpenInExplorer(COUNTRIES_BY_YEAR_CONFIG)}
      />

      <EChartCard
        className="col-4"
        title="Top Shoots / Trips"
        subtitle="Click a bar to filter by shoot"
        loading={chartsLoading}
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
