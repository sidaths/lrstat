import { selectChartView } from '../../lib/chartViews';
import { WORLD_PHOTO_COVERAGE } from '../../lib/mapConfig';
import { useExplorerData } from '../useExplorerData';
import { TOP_COUNTRIES_CONFIG } from './dashboardChartViews';
import { TravelCountriesCard, TravelGpsCoverageCard, TravelLocationBreakdownCard } from './TravelChartCards';
import { countLabel, filteredShare } from './kpiText';
import { useEffect, useMemo, useState } from 'react';
import {
  duckdbEngine,
  EMPTY_LOCATION_STATS,
  type ExplorerRow,
} from '../../lib/duckdbEngine';
import { buildSeriesOption } from '../../lib/chartOptions';
import type { ExplorerChartConfig } from '../../types/photo';
import { DEFAULT_TRAVEL, type TravelState } from '../../lib/urlState';
import { EChartCard } from '../EChart';
import { WorldPhotoCoverageCard } from '../WorldPhotoCoverageCard';
import type { DashboardProps } from './types';

interface TravelDashboardProps extends DashboardProps {
  travel?: TravelState;
  onTravelChange?: (patch: Partial<TravelState>) => void;
}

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

export function TravelDashboard({
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer, onAddToDashboard,
  viewSelections,
  onSelectView,
  travel,
  onTravelChange,
}: TravelDashboardProps) {
  const [localTravel, setLocalTravel] = useState(DEFAULT_TRAVEL);
  const { mode: mapMode, bounds: target, gpsYearMode, breakdownMode } = travel ?? localTravel;
  const changeTravel = onTravelChange ?? ((patch: Partial<TravelState>) => {
    setLocalTravel(prev => ({ ...prev, ...patch }));
  });
  const cards = { filters, theme, onOpenInExplorer, onAddToDashboard, onCrossFilter, viewSelections, onSelectView };
  const mapConfig = useMemo(() => selectChartView(WORLD_PHOTO_COVERAGE, mapMode === 'gps' ? 1 : 0), [mapMode]);
  const world = useExplorerData(mapConfig, filters);
  const [countryRows, setCountryRows] = useState<ExplorerRow[]>([]);
  const [cityRows, setCityRows] = useState<ExplorerRow[]>([]);
  const [yearCountryRows, setYearCountryRows] = useState<ExplorerRow[]>([]);
  const [shootRows, setShootRows] = useState<ExplorerRow[]>([]);
  const [locStats, setLocStats] = useState(EMPTY_LOCATION_STATS);
  const [chartsLoading, setChartsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setChartsLoading(true);

    const loadCharts = async () => {
      try {
        const [countries, cities, byYear, shoots, stats] =
          await Promise.all([
            duckdbEngine.queryExplorer(TOP_COUNTRIES_CONFIG, filters),
            duckdbEngine.queryExplorer(TOP_CITIES_CONFIG, filters),
            duckdbEngine.queryExplorer(COUNTRIES_BY_YEAR_CONFIG, filters),
            duckdbEngine.queryExplorer(TOP_SHOOTS_CONFIG, filters),
            duckdbEngine.queryLocationStats(filters),
          ]);
        if (cancelled) return;
        setCountryRows(countries);
        setCityRows(cities);
        setYearCountryRows(byYear);
        setShootRows(shoots);
        setLocStats(stats);
      } finally {
        if (!cancelled) setChartsLoading(false);
      }
    };

    void loadCharts();
    return () => {
      cancelled = true;
    };
  }, [filters]);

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

  const pctOfTotal = (n: number) =>
    locStats.total > 0 ? `${((n / locStats.total) * 100).toFixed(1)}%` : '—';
  const topCountry = countryRows[0];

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
      <WorldPhotoCoverageCard
        filters={filters}
        theme={theme}
        mode={mapMode}
        countryRows={world.rows}
        countryLoading={world.loading}
        countryIssue={world.issue}
        onCrossFilter={onCrossFilter}
        camera={target}
        onCameraChange={bounds => changeTravel({ bounds })}
        onModeChange={mode => changeTravel({ mode })}
        onOpenInExplorer={(_, bounds) => onOpenInExplorer(mapConfig, bounds)}
        onAddToDashboard={onAddToDashboard?.(mapConfig)}
      />

      <TravelGpsCoverageCard {...cards} gpsYearMode={gpsYearMode}
        onChangeGpsYearMode={gpsYearMode => changeTravel({ gpsYearMode })} />
      <TravelLocationBreakdownCard {...cards} breakdownMode={breakdownMode}
        onChangeBreakdownMode={breakdownMode => changeTravel({ breakdownMode })} />
      <TravelCountriesCard {...cards} photoRows={countryRows} photoLoading={chartsLoading} />

      <EChartCard
        className="col-6"
        title="Top Cities"
        loading={chartsLoading}
        emptyMessage={!chartsLoading && cityRows.length === 0 ? 'No matching items with city names' : undefined}
        option={citiesOption}
        onOpenInExplorer={() => onOpenInExplorer(TOP_CITIES_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(TOP_CITIES_CONFIG)}
      />

      <EChartCard
        className="col-8"
        title="Countries Visited by Year"
        loading={chartsLoading}
        emptyMessage={!chartsLoading && yearCountryRows.length === 0 ? 'No matching items with capture years and country names' : undefined}
        option={yearCountryOption}
        onOpenInExplorer={() => onOpenInExplorer(COUNTRIES_BY_YEAR_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(COUNTRIES_BY_YEAR_CONFIG)}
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
        onAddToDashboard={onAddToDashboard?.(TOP_SHOOTS_CONFIG)}
      />
      </div>
    </>
  );
}
