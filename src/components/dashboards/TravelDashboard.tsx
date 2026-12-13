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
import { Camera, Minus, Plus } from 'lucide-react';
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
  DEFAULT_OPENFREEMAP_ZOOM,
  getOpenFreeMapStyleUrl,
  gridStepForMercatorZoom,
  padBounds,
  probeOpenFreeMapStyle,
} from '../../lib/gpsMapUtils';
import type { ExplorerChartConfig, GlobalFilters } from '../../types/photo';
import { EChartCard, type GeoRoamInfo } from '../EChart';
import { FullscreenButton, PanelHeader, usePanelFullscreen } from '../PanelCard';
import { ResetArrowIcon } from '../SearchableFilterDropdown';
import type { OpenFreeMapHandle } from '../OpenFreeMapGpsView';
import type { DashboardProps } from './types';

const OpenFreeMapGpsView = lazy(() => import('../OpenFreeMapGpsView'));

type WorldMapMode = 'choropleth' | 'gps';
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

  const chartInstanceRef = useRef<ECharts | null>(null);
  const roamTimerRef = useRef<number | null>(null);
  const latestGeoViewRef = useRef<{ zoom: number; bounds?: GpsViewportBounds }>({
    zoom: 1,
    bounds: undefined,
  });
  const loadedQueryRef = useRef<CachedGpsQuery | null>(null);
  const gpsRequestIdRef = useRef(0);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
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
      latestGeoViewRef.current = { zoom: 1, bounds: undefined };
      setGpsZoom(1);
      setGpsVisibleBounds(undefined);
      setShouldResetMerge(true);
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
        latestGeoViewRef.current = { zoom: DEFAULT_OPENFREEMAP_ZOOM, bounds: undefined };
        setGpsZoom(DEFAULT_OPENFREEMAP_ZOOM);
        setGpsVisibleBounds(undefined);
        setGpsProvider('openfreemap');
      } else {
        latestGeoViewRef.current = { zoom: 1, bounds: undefined };
        setGpsZoom(1);
        setGpsVisibleBounds(undefined);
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
    fallbackReasonRef.current = reason;
    setFallbackReason(reason);
    setGpsProvider('fallback');
    latestGeoViewRef.current = { zoom: 1, bounds: undefined };
    setGpsZoom(1);
    setGpsVisibleBounds(undefined);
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
        !cached.truncated &&
        cached.gridStepDeg === step &&
        boundsContained(bounds, cached.paddedBounds)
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
        truncated: res.truncated,
      };
      setGpsPoints(res.points);
      setGpsTotalPadded(res.totalPhotosInView);
      setLoadedTruncated(res.truncated);
      setGpsStepDeg(res.gridStepDeg);
    },
    []
  );

  // Switch between modes cleanly (reset zoom/bounds & require notMerge:true on first switch)
  const handleSwitchMode = (next: WorldMapMode) => {
    if (next === mapMode) return;
    if (roamTimerRef.current !== null) {
      window.clearTimeout(roamTimerRef.current);
      roamTimerRef.current = null;
    }
    loadedQueryRef.current = null;
    latestGeoViewRef.current = { zoom: 1, bounds: undefined };
    setShouldResetMerge(true);
    setGpsZoom(1);
    setGpsStepDeg(1.5);
    setGpsVisibleBounds(undefined);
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
          if (!cancelled) setWorldRows(rows);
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
              truncated: res.truncated,
            };
            setGpsPoints(res.points);
            setGpsTotalPadded(res.totalPhotosInView);
            setLoadedTruncated(res.truncated);
            setGpsStepDeg(res.gridStepDeg);
            if (gpsProvider === 'fallback') {
              setShouldResetMerge(false);
            }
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

  const handleGeoRoam = useCallback(
    (info: GeoRoamInfo) => {
      if (mapMode !== 'gps') return;
      latestGeoViewRef.current = { zoom: info.zoom, bounds: info.bounds };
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
    [fetchGps, mapMode]
  );

  const handleOpenFreeMapViewportChange = useCallback(
    (info: { zoom: number; bounds: GpsViewportBounds }) => {
      if (mapMode !== 'gps' || gpsProvider !== 'openfreemap') return;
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

  const handleDownloadOpenFreeMapPng = async () => {
    const url = await openFreeMapRef.current?.exportPng();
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

    const chart = chartInstanceRef.current;
    if (!chart) return;

    if (factor === 'reset') {
      loadedQueryRef.current = null;
      latestGeoViewRef.current = { zoom: 1, bounds: undefined };
      setGpsZoom(1);
      setGpsVisibleBounds(undefined);
      if (mapMode === 'gps') {
        chart.setOption(worldOption, { notMerge: true });
        void fetchGps(1, undefined, true, 'echarts');
      } else {
        chart.setOption(
          { series: [{ zoom: 1, center: undefined }] },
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
      chart.setOption({ geo: { zoom: nextZoom } }, { notMerge: false });
      const w = chart.getWidth();
      const h = chart.getHeight();
      const tl = chart.convertFromPixel({ geoIndex: 0 }, [0, 0]);
      const br = chart.convertFromPixel({ geoIndex: 0 }, [w, h]);
      const bounds: GpsViewportBounds | undefined =
        Array.isArray(tl) &&
        Array.isArray(br) &&
        Number.isFinite(tl[0]) &&
        Number.isFinite(tl[1]) &&
        Number.isFinite(br[0]) &&
        Number.isFinite(br[1])
          ? {
              minLat: Math.max(-90, Math.min(tl[1], br[1])),
              maxLat: Math.min(90, Math.max(tl[1], br[1])),
              minLon: Math.max(-180, Math.min(tl[0], br[0])),
              maxLon: Math.min(180, Math.max(tl[0], br[0])),
            }
          : undefined;
      latestGeoViewRef.current = { zoom: nextZoom, bounds };
      setGpsZoom(nextZoom);
      setGpsVisibleBounds(bounds);
      void fetchGps(nextZoom, bounds, false, 'echarts');
    } else {
      chart.setOption({ series: [{ zoom: nextZoom }] }, { notMerge: false });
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

  const worldOption = useMemo<EChartsOption>(() => {
    if (mapMode === 'choropleth') {
      return buildSeriesOption(WORLD_CHOROPLETH_CONFIG, worldRows, theme);
    }

    const tc = getThemeColors(theme);

    return {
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
            data?: { city?: string };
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
        scaleLimit: { min: 1, max: 200 },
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
            value: [pt.lon, pt.lat, pt.cnt],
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
  }, [mapMode, worldRows, gpsPoints, theme]);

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

  const worldSubtitle: ReactNode =
    mapMode === 'choropleth' ? (
      `${worldRows.length.toLocaleString()} countries · click a country to filter`
    ) : gpsProvider === 'openfreemap' ? (
      `${visibleGpsStats.clusters.toLocaleString()} clusters · ${visibleGpsStats.photos.toLocaleString()} photos in view · z${gpsZoom.toFixed(1)} (${gpsStepDeg}° grid) · OpenFreeMap`
    ) : gpsProvider === 'probing' ? (
      `${visibleGpsStats.clusters.toLocaleString()} clusters · ${visibleGpsStats.photos.toLocaleString()} photos in view · Loading OpenFreeMap…`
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
              Retry OpenFreeMap
            </button>
          </>
        )}
      </>
    );

  const worldHeaderRight = (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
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
          Country Choropleth
        </button>
        <button
          type="button"
          aria-pressed={mapMode === 'gps'}
          onClick={() => handleSwitchMode('gps')}
        >
          GPS Density Points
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
      {mapMode === 'gps' && (gpsProvider === 'openfreemap' || gpsProvider === 'probing') ? (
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
                  onClick={() => void handleDownloadOpenFreeMapPng()}
                  disabled={gpsProvider !== 'openfreemap'}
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
          {gpsProvider === 'probing' ? (
            <div
              className="gps-map-host gps-map-loading"
              style={{ blockSize: worldCardFullscreen.isFullscreen ? undefined : 450 }}
            >
              Loading OpenFreeMap vector map…
            </div>
          ) : (
            <Suspense
              fallback={
                <div
                  className="gps-map-host gps-map-loading"
                  style={{ blockSize: worldCardFullscreen.isFullscreen ? undefined : 450 }}
                >
                  Loading map…
                </div>
              }
            >
              <OpenFreeMapGpsView
                points={gpsPoints}
                theme={theme}
                height={450}
                isFullscreen={worldCardFullscreen.isFullscreen}
                loading={mapLoading}
                onViewportChange={handleOpenFreeMapViewportChange}
                onCountryClick={handleOpenFreeMapCountryClick}
                onFallback={handleOpenFreeMapFallback}
                onReady={handleOpenFreeMapReady}
              />
            </Suspense>
          )}
        </section>
      ) : (
        <EChartCard
          className="col-12"
          title="World Photo Coverage"
          subtitle={worldSubtitle}
          height={450}
          loading={mapLoading}
          option={worldOption}
          mergeOption={mapMode === 'gps' && !shouldResetMerge}
          fullscreen={worldCardFullscreen}
          onChartReady={(c) => {
            chartInstanceRef.current = c;
          }}
          onGeoRoam={handleGeoRoam}
          headerRight={worldHeaderRight}
          onPointClick={(p) => {
            if (mapMode === 'choropleth' && p.name) {
              onCrossFilter({ countries: [p.name] });
            } else if (mapMode === 'gps' && p.name && p.name !== 'Unknown') {
              onCrossFilter({ countries: [p.name] });
            }
          }}
          onOpenInExplorer={
            mapMode === 'choropleth'
              ? () => onOpenInExplorer(WORLD_CHOROPLETH_CONFIG)
              : undefined
          }
        />
      )}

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
