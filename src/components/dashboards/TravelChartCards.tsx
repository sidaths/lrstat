import { useMemo, type ReactNode } from 'react';
import { buildSeriesOption } from '../../lib/chartOptions';
import { dashboardViews } from '../../lib/chartViews';
import { toggleYearFilter } from '../../lib/dateFilters';
import type { ExplorerRow } from '../../lib/duckdbEngine';
import { MEDIA_NOUNS } from '../../lib/metricPresentation';
import type { TravelState } from '../../lib/urlState';
import type { ExplorerChartConfig } from '../../types/photo';
import { ChartViewSwitch } from '../ChartViewSwitch';
import { EChartCard } from '../EChart';
import { ExplorerTable } from '../ExplorerTable';
import { PanelCard, usePanelFullscreen } from '../PanelCard';
import { useExplorerData } from '../useExplorerData';
import { countryViews, gpsYearViews, LOCATION_BREAKDOWN_VIEWS } from './dashboardChartViews';
import { DashboardScaleSwitch } from './DashboardScaleSwitch';
import type { DashboardProps } from './types';
import { DASHBOARD_CHART_ERROR, useDashboardChart } from './useDashboardChart';
import './TravelChartCards.css';

type GpsYearScale = TravelState['gpsYearMode'];
type LocationBreakdown = TravelState['breakdownMode'];

export function TravelGpsCoverageCard({
  filters, theme, onCrossFilter, onOpenInExplorer, onAddToDashboard, viewSelections, onSelectView,
  gpsYearMode, onChangeGpsYearMode,
}: DashboardProps & {
  gpsYearMode: GpsYearScale;
  onChangeGpsYearMode: (mode: GpsYearScale) => void;
}) {
  const active = viewSelections?.gps ?? 0;
  const config = useMemo(() => dashboardViews(gpsYearViews(gpsYearMode), active), [gpsYearMode, active]);
  const { option, rows, issue, loading } = useDashboardChart(config, filters, theme);
  const placeNames = config.breakdownDim === 'location_source';
  return (
    <EChartCard
      className="col-8"
      title="GPS Coverage by Year"
      subtitle={placeNames
        ? 'Source of place names each year · click a bar to filter year'
        : 'Items with and without GPS coordinates each year · click a bar to filter year'}
      loading={loading}
      emptyMessage={issue ?? (!loading && rows.length === 0 ? 'No matching items with capture years' : undefined)}
      option={option}
      headerRight={
        <DashboardScaleSwitch
          label="GPS year scale" value={gpsYearMode} count="stacked_bar" share="stacked_bar_100"
          onChange={onChangeGpsYearMode}
        />
      }
      viewControl={
        <ChartViewSwitch config={config} ariaLabel="Yearly GPS coverage view" onSelect={index => onSelectView?.('gps', index)} />
      }
      onPointClick={({ name }) => {
        const year = Number(name);
        if (Number.isInteger(year) && year > 0) onCrossFilter(toggleYearFilter(filters, year));
      }}
      onOpenInExplorer={() => onOpenInExplorer(config)}
      onAddToDashboard={onAddToDashboard?.(config)}
    />
  );
}

export function TravelLocationBreakdownCard({
  filters, theme, onCrossFilter, onOpenInExplorer, onAddToDashboard, breakdownMode, onChangeBreakdownMode,
}: DashboardProps & {
  breakdownMode: LocationBreakdown;
  onChangeBreakdownMode: (mode: LocationBreakdown) => void;
}) {
  const isGps = breakdownMode === 'gps';
  const config = useMemo(() => dashboardViews(LOCATION_BREAKDOWN_VIEWS, isGps ? 0 : 1), [isGps]);
  const { option, rows, issue, loading } = useDashboardChart(config, filters, theme);
  return (
    <EChartCard
      className="col-4"
      title="GPS & Location Breakdown"
      subtitle={isGps ? 'Items with vs. without GPS · click a slice to filter' : 'How place names were populated'}
      loading={loading}
      emptyMessage={issue ?? (!loading && rows.length === 0 ? 'No matching items' : undefined)}
      option={option}
      viewControl={
        <ChartViewSwitch
          config={config} ariaLabel="Breakdown mode" onSelect={index => onChangeBreakdownMode(index === 0 ? 'gps' : 'source')}
        />
      }
      onPointClick={isGps ? ({ name }) => {
        if (name === 'With GPS') onCrossFilter({ gps: filters.gps === 'with_gps' ? 'all' : 'with_gps' });
        if (name === 'Without GPS') onCrossFilter({ gps: filters.gps === 'without_gps' ? 'all' : 'without_gps' });
      } : undefined}
      onOpenInExplorer={() => onOpenInExplorer(config)}
      onAddToDashboard={onAddToDashboard?.(config)}
    />
  );
}

const COUNTRY_TITLE = 'Top Countries';
const NO_COUNTRIES = 'No matching items with country names';

interface CountryCardProps extends Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer' | 'onAddToDashboard'> {
  config: ExplorerChartConfig;
  viewSwitch: ReactNode;
  selectedCountry?: string;
  onSelectCountry: (name: string) => void;
  fullscreen: ReturnType<typeof usePanelFullscreen>;
}

function CountryRankChart({
  config, viewSwitch, fullscreen, filters, selectedCountry, onSelectCountry, onOpenInExplorer, onAddToDashboard, theme,
  rows, loading, issue,
}: CountryCardProps & { rows: ExplorerRow[]; loading: boolean; issue?: string }) {
  const { media } = filters;
  const option = useMemo(() => buildSeriesOption({ ...config, media }, rows, theme), [config, media, rows, theme]);
  const measure = config.metric === 'distinct_days' ? 'shooting days' : MEDIA_NOUNS[media].toLowerCase();
  const clickLabel = selectedCountry ? 'select again to clear the country filter' : 'select a bar or label to filter by country';
  return (
    <EChartCard
      title={COUNTRY_TITLE}
      subtitle={`Top 18 named countries by ${measure} · ${clickLabel}`}
      option={option}
      loading={loading}
      emptyMessage={issue ?? (!loading && rows.length === 0 ? NO_COUNTRIES : undefined)}
      viewControl={viewSwitch}
      fullscreen={fullscreen}
      barFilter={{ canSelect: name => Boolean(name) && name !== 'Unknown', select: onSelectCountry }}
      onOpenInExplorer={() => onOpenInExplorer(config)}
      onAddToDashboard={onAddToDashboard?.(config)}
    />
  );
}

function CountryTableCard({
  config, viewSwitch, fullscreen, filters, selectedCountry, onSelectCountry, onOpenInExplorer, onAddToDashboard,
  rows, issue, loading, pagination,
}: CountryCardProps & Pick<ReturnType<typeof useExplorerData>, 'rows' | 'issue' | 'loading' | 'pagination'>) {
  const measure = MEDIA_NOUNS[filters.media].toLowerCase();
  const emptyMessage = issue ?? (loading ? 'Loading countries…' : pagination.total === 0 ? NO_COUNTRIES : undefined);
  const clickLabel = selectedCountry ? 'select again to clear the country filter' : 'select a country to filter';
  return (
    <PanelCard
      fullscreen={fullscreen}
      title={COUNTRY_TITLE}
      subtitle={`All named countries by ${measure} · ${clickLabel}`}
      viewControl={viewSwitch}
      actions={[]}
      onOpenInExplorer={() => onOpenInExplorer(config)}
      onAddToDashboard={onAddToDashboard?.(config)}
    >
      {emptyMessage ? (
        <div className="country-table-status" role="status">{emptyMessage}</div>
      ) : (
        <ExplorerTable
          config={config} rows={rows} media={filters.media} label={COUNTRY_TITLE}
          height={300} pagination={pagination} showSeries={false}
          onSelectCategory={onSelectCountry} selectedCategory={selectedCountry}
        />
      )}
    </PanelCard>
  );
}

export function TravelCountriesCard({
  filters, theme, onCrossFilter, onOpenInExplorer, onAddToDashboard, viewSelections, onSelectView, photoRows, photoLoading, photoIssue,
}: DashboardProps & { photoRows: ExplorerRow[]; photoLoading: boolean; photoIssue?: string }) {
  const active = viewSelections?.countries ?? 0;
  const config = useMemo(() => dashboardViews(countryViews(filters.media), active), [filters.media, active]);
  const isPhotoRanking = config.metric === 'count' && config.chartType === 'hbar';
  // The Photos view shares the ranking already needed by the Top Country KPI.
  const { rows, issue, loading, pagination } = useExplorerData(config, filters, !isPhotoRanking, DASHBOARD_CHART_ERROR);
  const fullscreen = usePanelFullscreen();
  const selectedCountry = filters.countries.length === 1 ? filters.countries[0] : undefined;
  const props: CountryCardProps = {
    config, filters, theme, onOpenInExplorer, onAddToDashboard, fullscreen, selectedCountry,
    viewSwitch: <ChartViewSwitch config={config} ariaLabel="Top countries view" onSelect={index => onSelectView?.('countries', index)} />,
    onSelectCountry: name => {
      if (name && name !== 'Unknown') onCrossFilter({ countries: name === selectedCountry ? [] : [name] });
    },
  };

  return (
    <div className="col-6 dashboard-chart-slot">
      {config.chartType === 'table'
        ? <CountryTableCard {...props} rows={rows} issue={issue} loading={loading} pagination={pagination} />
        : <CountryRankChart {...props} rows={isPhotoRanking ? photoRows : rows}
            loading={isPhotoRanking ? photoLoading : loading} issue={isPhotoRanking ? photoIssue : issue} />}
    </div>
  );
}
