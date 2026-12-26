import { selectChartView } from '../../lib/chartViews';
import { WORLD_PHOTO_COVERAGE, WORLD_PHOTO_MAP } from '../../lib/mapConfig';
import { useExplorerData } from '../useExplorerData';
import { TOP_COUNTRIES_CONFIG } from './dashboardChartViews';
import { TravelCountriesCard, TravelGpsCoverageCard, TravelLocationBreakdownCard } from './TravelChartCards';
import { countLabel, filteredShare } from './kpiText';
import { useMemo, useState } from 'react';
import {
  duckdbEngine,
  EMPTY_LOCATION_STATS,
} from '../../lib/duckdbEngine';
import { KpiDetail, KpiValue } from './DashboardKpi';
import { useDashboardQuery } from './useDashboardQuery';
import { DASHBOARD_CHART_ERROR, useDashboardChart } from './useDashboardChart';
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

const loadLocations = (filters: DashboardProps['filters']) => duckdbEngine.queryLocationStats(filters);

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
  const { mode: mapMode, bounds: target, colorScale, gpsYearMode, breakdownMode } = travel ?? localTravel;
  const changeTravel = onTravelChange ?? ((patch: Partial<TravelState>) => {
    setLocalTravel(prev => ({ ...prev, ...patch }));
  });
  const cards = { filters, theme, onOpenInExplorer, onAddToDashboard, onCrossFilter, viewSelections, onSelectView };
  const mapConfig = useMemo(() => selectChartView({ ...WORLD_PHOTO_COVERAGE, colorScale }, mapMode === 'gps' ? 1 : 0),
    [mapMode, colorScale]);
  // The map needs every country. Its sorted first 18 also feed the bars
  // and the Top Country KPI, including when the map is in Clusters mode.
  const world = useExplorerData(WORLD_PHOTO_MAP, filters, true, DASHBOARD_CHART_ERROR);
  const countryRows = useMemo(() => world.rows.slice(0, TOP_COUNTRIES_CONFIG.topN), [world.rows]);
  const cities = useDashboardChart(TOP_CITIES_CONFIG, filters, theme);
  const byYear = useDashboardChart(COUNTRIES_BY_YEAR_CONFIG, filters, theme);
  const shoots = useDashboardChart(TOP_SHOOTS_CONFIG, filters, theme);
  const summary = useDashboardQuery(filters, loadLocations);
  const locStats = summary.data ?? EMPTY_LOCATION_STATS;

  const pctOfTotal = (n: number) =>
    locStats.total > 0 ? `${((n / locStats.total) * 100).toFixed(1)}%` : '—';
  const topCountry = countryRows[0];
  const countryStatus = {
    loading: world.loading || (!topCountry && summary.loading),
    failed: Boolean(world.issue) || (!topCountry && summary.failed),
  };

  return (
    <>
      <section className="kpi-grid" aria-label="GPS & Location Summary" aria-busy={summary.loading || world.loading}>
        <button
          type="button"
          className={`kpi-card kpi-card-btn ${filters.gps === 'with_gps' ? 'is-active' : ''}`}
          aria-pressed={filters.gps === 'with_gps'}
          onClick={() =>
            onCrossFilter({ gps: filters.gps === 'with_gps' ? 'all' : 'with_gps' })
          }
        >
          <span className="kpi-label">With GPS</span>
          <KpiValue query={summary}>{locStats.withGps.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>
            {pctOfTotal(locStats.withGps)} · {filters.gps === 'with_gps' ? 'Clear' : 'Filter'}
          </KpiDetail>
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
          <KpiValue query={summary}>{locStats.withoutGps.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>
            {pctOfTotal(locStats.withoutGps)} · {filters.gps === 'without_gps' ? 'Clear' : 'Filter'}
          </KpiDetail>
        </button>

        <article className="kpi-card">
          <span className="kpi-label">Catalog Locations</span>
          <KpiValue query={summary}>{locStats.lightroomLocations.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>
            {locStats.total ? `${pctOfTotal(locStats.lightroomLocations)} in Lightroom` : 'No matches'}
          </KpiDetail>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">LRStat Filled</span>
          <KpiValue query={summary}>{locStats.offlineGpsFilled.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>
            {locStats.total ? `${pctOfTotal(locStats.offlineGpsFilled)} from GPS` : 'No matches'}
          </KpiDetail>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Countries</span>
          <KpiValue query={summary}>{locStats.countriesCount.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{countLabel(locStats.citiesCount, 'city name')}</KpiDetail>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Top Country</span>
          <KpiValue query={countryStatus}>{topCountry?.row_count.toLocaleString() ?? '—'}</KpiValue>
          <KpiDetail query={countryStatus}>
            {topCountry?.x_val ?? (locStats.total ? 'No known country' : 'No matches')}
          </KpiDetail>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">With City Tag</span>
          <KpiValue query={summary}>{locStats.withCity.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{filteredShare(locStats.withCity, locStats.total)}</KpiDetail>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Days with GPS</span>
          <KpiValue query={summary}>{locStats.gpsDays.toLocaleString()}</KpiValue>
          <KpiDetail query={summary} title="Capture days with at least one geotagged entry">
            {locStats.total && !locStats.shootingDays
              ? 'No dated entries'
              : filteredShare(locStats.gpsDays, locStats.shootingDays)}
          </KpiDetail>
        </article>
      </section>

      <div className="dashboard-grid">
      <WorldPhotoCoverageCard
        filters={filters}
        theme={theme}
        mode={mapMode}
        countryConfig={mapConfig}
        countryRows={world.rows}
        countryLoading={world.loading}
        countryIssue={world.issue}
        onCrossFilter={onCrossFilter}
        camera={target}
        onCameraChange={bounds => changeTravel({ bounds })}
        onModeChange={mode => changeTravel({ mode })}
        headerRight={mapMode === 'choropleth' && <label className="map-color-scale">Color scale
          <select className="input" aria-label="Country map color scaling" value={colorScale ?? 'adaptive'}
            onChange={event => {
              const value = event.currentTarget.value;
              changeTravel({ colorScale: value === 'linear' || value === 'log' ? value : undefined });
            }}>
            <option value="adaptive">Adaptive</option>
            <option value="linear">Linear</option>
            <option value="log">Log</option>
          </select>
        </label>}
        onOpenInExplorer={(_, bounds) => onOpenInExplorer(mapConfig, bounds)}
        onAddToDashboard={onAddToDashboard?.(mapConfig)}
      />

      <TravelGpsCoverageCard {...cards} gpsYearMode={gpsYearMode}
        onChangeGpsYearMode={gpsYearMode => changeTravel({ gpsYearMode })} />
      <TravelLocationBreakdownCard {...cards} breakdownMode={breakdownMode}
        onChangeBreakdownMode={breakdownMode => changeTravel({ breakdownMode })} />
      <TravelCountriesCard {...cards} photoRows={countryRows} photoLoading={world.loading} photoIssue={world.issue} />

      <EChartCard
        className="col-6"
        title="Top Cities"
        subtitle="Select a bar or label to filter by city"
        loading={cities.loading}
        emptyMessage={cities.issue ?? (!cities.loading && cities.rows.length === 0 ? 'No matching items with city names' : undefined)}
        option={cities.option}
        barFilter={{
          canSelect: name => Boolean(name),
          select: name => onCrossFilter({
            cities: filters.cities.length === 1 && filters.cities[0] === name ? [] : [name],
          }),
        }}
        onOpenInExplorer={() => onOpenInExplorer(TOP_CITIES_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(TOP_CITIES_CONFIG)}
      />

      <EChartCard
        className="col-8"
        title="Countries Visited by Year"
        loading={byYear.loading}
        emptyMessage={byYear.issue ?? (!byYear.loading && byYear.rows.length === 0 ? 'No matching items with capture years and country names' : undefined)}
        option={byYear.option}
        onOpenInExplorer={() => onOpenInExplorer(COUNTRIES_BY_YEAR_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(COUNTRIES_BY_YEAR_CONFIG)}
      />

      <EChartCard
        className="col-4"
        title="Top Shoots / Trips"
        subtitle="Select a bar or label to filter by shoot"
        loading={shoots.loading}
        emptyMessage={shoots.issue ?? (!shoots.loading && shoots.rows.length === 0 ? 'No matching items with shoot names' : undefined)}
        option={shoots.option}
        barFilter={{
          canSelect: name => Boolean(name),
          select: name => onCrossFilter({
            shootNames: filters.shootNames.length === 1 && filters.shootNames[0] === name ? [] : [name],
          }),
        }}
        onOpenInExplorer={() => onOpenInExplorer(TOP_SHOOTS_CONFIG)}
        onAddToDashboard={onAddToDashboard?.(TOP_SHOOTS_CONFIG)}
      />
      </div>
    </>
  );
}
