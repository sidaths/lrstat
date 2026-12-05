import { useEffect, useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import {
  duckdbEngine,
  type ExplorerRow,
  type GpsPointRow,
} from '../../lib/duckdbEngine';
import {
  buildSeriesOption,
  ensureWorldMapRegistered,
  getThemeColors,
} from '../../lib/chartOptions';
import type { ExplorerChartConfig } from '../../types/photo';
import { EChartCard } from '../EChart';
import type { DashboardProps } from './types';

type WorldMapMode = 'choropleth' | 'gps';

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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function TravelDashboard({
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer,
}: DashboardProps) {
  const [mapMode, setMapMode] = useState<WorldMapMode>('choropleth');
  const [worldRows, setWorldRows] = useState<ExplorerRow[]>([]);
  const [gpsPoints, setGpsPoints] = useState<GpsPointRow[]>([]);
  const [countryRows, setCountryRows] = useState<ExplorerRow[]>([]);
  const [cityRows, setCityRows] = useState<ExplorerRow[]>([]);
  const [yearCountryRows, setYearCountryRows] = useState<ExplorerRow[]>([]);
  const [shootRows, setShootRows] = useState<ExplorerRow[]>([]);
  const [mapLoading, setMapLoading] = useState(true);
  const [chartsLoading, setChartsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setMapLoading(true);

    const loadMap = async () => {
      try {
        if (mapMode === 'choropleth') {
          const rows = await duckdbEngine.queryExplorer(
            WORLD_CHOROPLETH_CONFIG,
            filters
          );
          if (!cancelled) setWorldRows(rows);
        } else {
          const pts = await duckdbEngine.queryGpsPoints(filters, 4000);
          if (!cancelled) setGpsPoints(pts);
        }
      } finally {
        if (!cancelled) setMapLoading(false);
      }
    };

    void loadMap();
    return () => {
      cancelled = true;
    };
  }, [filters, mapMode]);

  useEffect(() => {
    let cancelled = false;
    setChartsLoading(true);

    const loadCharts = async () => {
      try {
        const [countries, cities, byYear, shoots] = await Promise.all([
          duckdbEngine.queryExplorer(TOP_COUNTRIES_CONFIG, filters),
          duckdbEngine.queryExplorer(TOP_CITIES_CONFIG, filters),
          duckdbEngine.queryExplorer(COUNTRIES_BY_YEAR_CONFIG, filters),
          duckdbEngine.queryExplorer(TOP_SHOOTS_CONFIG, filters),
        ]);
        if (cancelled) return;
        setCountryRows(countries);
        setCityRows(cities);
        setYearCountryRows(byYear);
        setShootRows(shoots);
      } finally {
        if (!cancelled) setChartsLoading(false);
      }
    };

    void loadCharts();
    return () => {
      cancelled = true;
    };
  }, [filters]);

  const worldOption = useMemo<EChartsOption>(() => {
    if (mapMode === 'choropleth') {
      return buildSeriesOption(WORLD_CHOROPLETH_CONFIG, worldRows, theme);
    }

    ensureWorldMapRegistered();
    const tc = getThemeColors(theme);

    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        formatter: (params: unknown) => {
          const p = params as { name?: string; value?: unknown };
          const country = escapeHtml(p.name || 'Unknown');
          const coords = Array.isArray(p.value) ? p.value : [];
          const cnt = Number(coords[2] ?? 0);
          return `${country}<br/>Photos: <b>${cnt.toLocaleString()}</b>`;
        },
      },
      geo: {
        map: 'world',
        roam: true,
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
          data: gpsPoints.map((pt) => ({
            name: pt.country,
            value: [pt.lon, pt.lat, pt.cnt],
          })),
          symbolSize: (val: unknown) => {
            const coords = Array.isArray(val) ? val : [];
            const cnt = Number(coords[2] ?? 0);
            return Math.max(4, Math.min(20, Math.sqrt(cnt) * 1.4));
          },
          itemStyle: {
            color: '#f59e0b',
            opacity: 0.78,
          },
          emphasis: {
            scale: 1.4,
            itemStyle: {
              color: '#fbbf24',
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

  const worldSubtitle =
    mapMode === 'choropleth'
      ? `${worldRows.length.toLocaleString()} countries · click a country to filter`
      : `${gpsPoints.length.toLocaleString()} GPS clusters (top 4,000)`;

  return (
    <div className="dashboard-grid">
      <EChartCard
        className="col-12"
        title="World Photo Coverage"
        subtitle={worldSubtitle}
        height={430}
        loading={mapLoading}
        option={worldOption}
        headerRight={
          <div className="segmented" role="group" aria-label="World map view mode">
            <button
              type="button"
              aria-pressed={mapMode === 'choropleth'}
              onClick={() => setMapMode('choropleth')}
            >
              Country Choropleth
            </button>
            <button
              type="button"
              aria-pressed={mapMode === 'gps'}
              onClick={() => setMapMode('gps')}
            >
              GPS Density Points
            </button>
          </div>
        }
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
  );
}
