import { formatDateRange, toggleYearFilter } from '../../lib/dateFilters';
import { lazy, startTransition, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ActivityDateRange, ExplorerChartConfig } from '../../types/photo';
import {
  duckdbEngine,
  EMPTY_SUMMARY_KPIS,
  type ParameterAverageRow,
} from '../../lib/duckdbEngine';
import type { ChartColumn } from '../../lib/chartTable';
import { heatmapAxisLabels } from '../../lib/chartOptions';
import { dashboardViews } from '../../lib/chartViews';
import { FOCAL_SOURCE_FILTER_HINT, formatFocal35Sources, formatTableMetricValue, MEDIA_NOUNS } from '../../lib/metricPresentation';
import { PARAMETER_AVERAGES_CONFIG, PARAMETER_AVERAGES_TITLE } from '../../lib/parameterAverages';
import {
  formatBytes,
  formatEditDuration,
  formatPercentSigFigs,
} from '../../lib/snapshotMeta';
import { ChartTable } from '../ChartTable';
import { ChartViewOptions, ChartViewSwitch } from '../ChartViewSwitch';
import { EChartCard } from '../EChart';
import { PanelCard, usePanelFullscreen } from '../PanelCard';
import { perfMonitor } from '../../lib/perfMonitor';
import { COLOR_LABEL_FILTER_HINT, toggleColorLabelFilter } from './colorLabelFilter';
import { activityViews, yearViews } from './dashboardChartViews';
import { DashboardScaleSwitch } from './DashboardScaleSwitch';
import { EditTimeCutoffTable } from './EditTimeCutoffTable';
import { countLabel } from './kpiText';
import { RatingsDistributionCard, useRatingsDistribution, type RatingsDistributionSettings } from './RatingsDistributionCard';
import type { DashboardProps } from './types';
import { useDashboardChart } from './useDashboardChart';
import { useDashboardQuery, type DashboardQueryStatus } from './useDashboardQuery';
import { KpiDetail, KpiValue } from './DashboardKpi';

const ActivityCalendarCard = lazy(() =>
  import('../ActivityCalendarCard').then(module => ({ default: module.ActivityCalendarCard }))
);
const ACTIVITY_CHART_HEIGHT = 340;
const COMPLETENESS_VIEWS = ['Completeness', 'Edit Time'] as const;

function ParameterAveragesTable({ rows, mediaLabel }: { rows: readonly ParameterAverageRow[]; mediaLabel: string }) {
  const columns: ChartColumn<ParameterAverageRow>[] = [
    { id: 'year', label: 'Year', numeric: true, align: 'start', value: row => Number(row.year) },
    { id: 'items', label: mediaLabel, numeric: true, value: row => row.photos },
    { id: 'aperture', label: 'Avg Aperture', numeric: true, value: row => row.avg_aperture },
    { id: 'iso', label: 'Avg ISO', numeric: true, value: row => row.avg_iso },
    { id: 'focal-length', label: 'Avg Focal Length (35mm)', numeric: true, value: row => row.avg_focal_length_35mm },
    {
      id: 'sources', label: '35mm sources (EXIF / Database / Override)', shortLabel: 'EXIF / Database / Override', numeric: true,
      value: row => row.focal35Native + row.focal35Database + row.focal35Override,
      filterHint: FOCAL_SOURCE_FILTER_HINT,
    },
  ];
  return (
    <ChartTable key={mediaLabel} rows={rows} columns={columns} label={PARAMETER_AVERAGES_TITLE}
      renderRow={row => (
        <tr key={row.year}>
          <td>{row.year}</td>
          <td className="num">{row.photos.toLocaleString()}</td>
          <td className="num">{formatTableMetricValue('avg_aperture', row.avg_aperture)}</td>
          <td className="num">{formatTableMetricValue('avg_iso', row.avg_iso)}</td>
          <td className="num">{formatTableMetricValue('avg_focal_length_35mm', row.avg_focal_length_35mm)}</td>
          <td className="num">{formatFocal35Sources(row, 'table')}</td>
        </tr>
      )}
    />
  );
}

const HOUR_CONFIG: ExplorerChartConfig = {
  chartType: 'area',
  xDim: 'hour',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 24,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const PICK_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'pick_label',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: false,
};

const COLOR_LABEL_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'color_label',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

type YearCameraMode = 'stacked_bar' | 'stacked_bar_100';

interface OverviewDashboardProps extends DashboardProps, RatingsDistributionSettings {
  yearCameraMode: YearCameraMode;
  onChangeYearCameraMode: (mode: YearCameraMode) => void;
  onOpenCatalogInfo: () => void;
  tabHref: (tab: 'gear' | 'travel' | 'develop' | 'culling') => string;
}

const loadSummary = (filters: DashboardProps['filters']) => duckdbEngine.querySummaryKpis(filters);
const loadEditTime = (filters: DashboardProps['filters']) => duckdbEngine.querySelectionEditTime(filters);
const loadParameters = (filters: DashboardProps['filters']) => duckdbEngine.queryParameterAverages(filters);
const loadSourceSizes = (filters: DashboardProps['filters']) => duckdbEngine.querySourceSizeCoverage(filters);
const EDIT_TIME_HINT = 'Estimated from gaps up to 2 minutes between Develop actions for selected photos. Dates show recorded Develop actions in UTC.';

function KpiDateDetail({ query, from, to, missing }: ActivityDateRange & { query: DashboardQueryStatus; missing: string }) {
  const full = from && to ? formatDateRange(from, to, 'bounds') : missing;
  const compact = from && to && from.slice(0, 4) !== to.slice(0, 4) ? formatDateRange(from, to, 'months') : null;
  return (
    <KpiDetail query={query} className="kpi-date-range" title={compact ? full : undefined}>
      {compact ? <>
        <span className="kpi-date-exact">{full}</span>
        <span className="kpi-date-compact" aria-hidden="true">{compact}</span>
      </> : full}
    </KpiDetail>
  );
}

export function OverviewDashboard({
  yearCameraMode,
  onChangeYearCameraMode,
  excludeUnrated,
  onChangeExcludeUnrated,
  filters,
  theme,
  metadata,
  onOpenCatalogInfo,
  tabHref,
  onCrossFilter,
  onOpenInExplorer, onAddToDashboard,
  viewSelections,
  onSelectView,
}: OverviewDashboardProps) {
  const summary = useDashboardQuery(filters, loadSummary);
  const kpis = summary.data ?? EMPTY_SUMMARY_KPIS;
  const bootMarkedRef = useRef(false);
  const mediaLabel = MEDIA_NOUNS[filters.media];
  const shotsLabel = filters.media === 'photos' ? 'Shots' : mediaLabel;

  const yearActive = viewSelections?.years ?? 0;
  const yearConfig = useMemo(
    () => dashboardViews(yearViews(yearCameraMode), yearActive),
    [yearCameraMode, yearActive]
  );
  const yearChart = useDashboardChart(yearConfig, filters, theme);

  const activityActive = viewSelections?.activity ?? 0;
  const activityConfig = useMemo(
    () => dashboardViews(activityViews(filters.media), activityActive),
    [filters.media, activityActive]
  );
  const activityChart = useDashboardChart(activityConfig, filters, theme);
  const activityFullscreen = usePanelFullscreen();
  const isCalendar = activityConfig.chartType === 'calendar';
  const activityTitle = isCalendar ? 'Activity Calendar' : 'Shooting Activity: Year × Month';
  const activitySwitch = (
    <ChartViewSwitch
      config={activityConfig} ariaLabel="Shooting activity view"
      onSelect={index => startTransition(() => onSelectView?.('activity', index))}
    />
  );

  const hours = useDashboardChart(HOUR_CONFIG, filters, theme, { fillClockHours: true });
  const ratings = useRatingsDistribution({ filters, theme }, excludeUnrated);
  const picks = useDashboardChart(PICK_CONFIG, filters, theme);
  const colors = useDashboardChart(COLOR_LABEL_CONFIG, filters, theme);
  const parameters = useDashboardQuery(filters, loadParameters);
  const completenessActive = viewSelections?.completeness ?? 0;
  const showEditTime = completenessActive === 1;
  const coverageRef = useRef<HTMLDivElement>(null);
  const [sizeSelection, setSizeSelection] = useState<DashboardProps['filters']>();
  const hasItems = kpis.totalShots > 0;
  useEffect(() => {
    if (showEditTime || !hasItems || sizeSelection === filters || !coverageRef.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setSizeSelection(filters);
      return;
    }
    // Load the selection once it becomes visible. Scrolling away while the
    // query runs does not cancel it or require another read when returning.
    let current = true;
    const observer = new IntersectionObserver(entries => {
      if (!current || !entries.some(entry => entry.isIntersecting)) return;
      setSizeSelection(filters);
      observer.disconnect();
    }, { rootMargin: '120px 0px' });
    observer.observe(coverageRef.current);
    return () => {
      current = false;
      observer.disconnect();
    };
  }, [filters, hasItems, showEditTime, sizeSelection]);
  const sizes = useDashboardQuery(filters, loadSourceSizes, sizeSelection === filters);
  const editTime = useDashboardQuery(filters, loadEditTime);
  const paramRows = parameters.data ?? [];

  const bootReady = !summary.loading && !summary.failed && !editTime.loading && !editTime.failed
    && !parameters.loading && !parameters.failed
    && [yearChart, activityChart, hours, ratings, picks, colors].every(chart => !chart.loading && !chart.issue);
  useEffect(() => {
    if (!bootReady || bootMarkedRef.current || !perfMonitor.isEnabled()) return;
    bootMarkedRef.current = true;
    requestAnimationFrame(() => perfMonitor.markBootDone());
  }, [bootReady]);

  const edit = editTime.data;
  const missingEditDates = filters.media === 'videos' ? 'Photos only' : edit?.seconds != null ? 'No edit dates' : 'No edit history';
  const editHintId = useId();

  const unit = filters.media === 'photos' ? 'shot' : filters.media === 'videos' ? 'video' : 'item';
  const perDay = kpis.shootingDays ? Math.round(10 * kpis.datedCount / kpis.shootingDays) / 10 : null;
  const stillsScope = showEditTime && filters.media !== 'videos';
  const selectedCount = stillsScope ? kpis.stillCount : kpis.totalShots;
  const selectionLabel = summary.data && selectedCount > 0
    ? countLabel(selectedCount, `selected ${stillsScope || filters.media === 'photos' ? 'photo' : unit}`)
    : 'Current selection';
  const timedPhotos = kpis.timedEditCount === null || kpis.stillCount === 0 ? undefined
    : kpis.stillCount === kpis.totalShots ? countLabel(kpis.timedEditCount, 'photo')
      : `${kpis.timedEditCount.toLocaleString()} of ${countLabel(kpis.stillCount, 'photo')}`;
  const sourceSizes = sizes.data;
  const sizedFiles = sourceSizes?.knownFiles
    ? sourceSizes.knownFiles === kpis.totalShots ? countLabel(sourceSizes.measuredFiles, 'file')
      : `${sourceSizes.measuredFiles.toLocaleString()} of ${countLabel(sourceSizes.knownFiles, 'file')}`
    : undefined;

  const handleYearClick = ({ name }: { name: string }) => {
    const yr = Number(name);
    if (!Number.isFinite(yr) || yr <= 0) return;
    onCrossFilter(toggleYearFilter(filters, yr));
  };

  const handleHeatmapClick = ({ value }: { name: string; value?: unknown }) => {
    if (!Array.isArray(value) || value.length < 1) return;
    const years = heatmapAxisLabels('year', activityChart.heatCells.map(cell => cell.x_val));
    handleYearClick({ name: years[Number(value[0])] });
  };

  const handlePickClick = ({ name }: { name: string }) => {
    const mapped =
      name === 'Picked'
        ? 'picked'
        : name === 'Rejected'
          ? 'rejected'
          : name === 'Unflagged'
            ? 'unflagged'
            : null;
    if (!mapped) return;
    onCrossFilter({ pick: filters.pick === mapped ? 'all' : mapped });
  };

  const yearBreakdown = yearConfig.breakdownDim === 'camera_brand' ? 'Camera Brand'
    : yearConfig.breakdownDim === 'sensor_format' ? 'Sensor Format' : 'Camera Model';
  const yearSubtitle = `Top ${yearConfig.topN} ${yearBreakdown.toLowerCase()}s by volume`;

  return (
    <>
      <section className="kpi-grid" aria-label="Catalog Summary KPIs" aria-busy={summary.loading || editTime.loading}>
        <article className="kpi-card kpi-dated-card">
          <span className="kpi-label">
            Total {shotsLabel}
          </span>
          <KpiValue query={summary}>{kpis.totalShots.toLocaleString()}</KpiValue>
          <KpiDateDetail query={summary} from={kpis.firstCaptureDate} to={kpis.lastCaptureDate} missing="No capture dates" />
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Shooting Days</span>
          <KpiValue query={summary}>{kpis.shootingDays.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{perDay === null ? 'No dates' : `${countLabel(perDay, unit)}/day`}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Camera Models</span>
          <KpiValue query={summary}>{kpis.camerasCount.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.cameraBrandsCount, 'brand')}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Lenses</span>
          <KpiValue query={summary}>{kpis.lensesCount.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.lensBrandsCount, 'brand')}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Countries</span>
          <KpiValue query={summary}>{kpis.countriesCount.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{countLabel(kpis.citiesCount, 'city name')}</KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Picked</span>
          <KpiValue query={summary}>{kpis.pickedCount.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>
            {kpis.totalShots ? `${formatPercentSigFigs(kpis.pickedCount, kpis.totalShots, 3)} pick rate` : 'No matching items'}
          </KpiDetail>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Edited %</span>
          <KpiValue query={summary}>{kpis.totalShots ? `${kpis.editedPct.toFixed(1)}%` : '—'}</KpiValue>
          <KpiDetail query={summary}>{kpis.editedCount.toLocaleString()} edited</KpiDetail>
        </article>
        <article className="kpi-card kpi-dated-card" aria-describedby={editHintId} title={EDIT_TIME_HINT}>
          <span className="kpi-label">Edit time</span>
          <KpiValue query={editTime}>{edit?.seconds === 0 ? '0s' : formatEditDuration(edit?.seconds ?? null)}</KpiValue>
          <KpiDateDetail query={editTime} from={edit?.from ?? null} to={edit?.to ?? null} missing={missingEditDates} />
          <span id={editHintId} className="visually-hidden">{EDIT_TIME_HINT}</span>
        </article>
      </section>

      <div className="dashboard-grid">
        <EChartCard
          className="col-12 overview-yearly-chart"
          title={`${shotsLabel} per Year by ${yearBreakdown}`}
          subtitle={`${yearSubtitle} · click a bar to filter by year`}
          option={yearChart.option}
          height={350}
          loading={yearChart.loading}
          emptyMessage={yearChart.issue ??
            (!yearChart.loading && yearChart.rows.length === 0 ? `No matching ${mediaLabel.toLowerCase()}` : undefined)}
          headerRight={
            <DashboardScaleSwitch
              label="Chart scale" value={yearCameraMode} count="stacked_bar" share="stacked_bar_100"
              onChange={onChangeYearCameraMode}
            />
          }
          viewControl={
            <ChartViewSwitch
              config={yearConfig} ariaLabel="Yearly breakdown" onSelect={index => onSelectView?.('years', index)}
            />
          }
          onPointClick={handleYearClick}
          onOpenInExplorer={() => onOpenInExplorer(yearConfig)}
          onAddToDashboard={onAddToDashboard?.(yearConfig)}
        />

        <div className="col-6 overview-activity-chart" data-chart-view-owner>
          <Suspense fallback={
            <EChartCard title={activityTitle} fullscreen={activityFullscreen} viewControl={activitySwitch}
              height={ACTIVITY_CHART_HEIGHT} option={{}} emptyMessage="Loading activity…" />
          }>
            {isCalendar ? (
              <ActivityCalendarCard
                title={activityTitle} config={activityConfig} filters={filters} theme={theme}
                fullscreen={activityFullscreen} viewControl={activitySwitch} height={ACTIVITY_CHART_HEIGHT}
                onCrossFilter={onCrossFilter}
                onOpenInExplorer={change => onOpenInExplorer({ ...activityConfig, ...change })}
                onAddToDashboard={onAddToDashboard && ((change, title, trigger) =>
                  onAddToDashboard({ ...activityConfig, ...change })(title, trigger))}
              />
            ) : (
              <EChartCard
                title={activityTitle} fullscreen={activityFullscreen}
                subtitle={activityConfig.metric === 'distinct_days'
                  ? 'Distinct local capture dates per month · click a cell to filter year'
                  : 'Monthly cadence across years · click a cell to filter year'}
                option={activityChart.option}
                height={ACTIVITY_CHART_HEIGHT}
                loading={activityChart.loading}
                emptyMessage={activityChart.issue ??
                  (!activityChart.loading && activityChart.heatCells.length === 0 ? `No dated ${mediaLabel.toLowerCase()}` : undefined)}
                viewControl={activitySwitch}
                onPointClick={handleHeatmapClick}
                onOpenInExplorer={() => onOpenInExplorer(activityConfig)}
                onAddToDashboard={onAddToDashboard?.(activityConfig)}
              />
            )}
          </Suspense>
        </div>

        <EChartCard
          className="col-6"
          title="Shooting Cadence by Hour of Day"
          subtitle="Local time · the median wraps across midnight for spans under 12 hours"
          option={hours.option}
          height={340}
          loading={hours.loading}
          emptyMessage={hours.issue ?? (!hours.loading && hours.rows.length === 0 ? 'No hourly timestamps' : undefined)}
          onOpenInExplorer={() => onOpenInExplorer(HOUR_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(HOUR_CONFIG)}
        />

        <RatingsDistributionCard
          className="col-4"
          filters={filters} ratings={ratings} onCrossFilter={onCrossFilter}
          onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard}
          onChangeExcludeUnrated={onChangeExcludeUnrated}
        />

        <EChartCard
          className="col-4"
          title="Pick / Reject Flags"
          subtitle="Click a slice to filter pick status"
          option={picks.option}
          height={300}
          loading={picks.loading}
          emptyMessage={picks.issue ?? (!picks.loading && picks.rows.length === 0 ? 'No flag data' : undefined)}
          onPointClick={handlePickClick}
          onOpenInExplorer={() => onOpenInExplorer(PICK_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(PICK_CONFIG)}
        />

        <EChartCard
          className="col-4"
          title="Color Labels"
          subtitle={COLOR_LABEL_FILTER_HINT}
          option={colors.option}
          height={300}
          loading={colors.loading}
          emptyMessage={colors.issue ?? (!colors.loading && colors.rows.length === 0 ? 'No color labels' : undefined)}
          onPointClick={({ name }) => toggleColorLabelFilter(name, filters.colorLabels, onCrossFilter)}
          onOpenInExplorer={() => onOpenInExplorer(COLOR_LABEL_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(COLOR_LABEL_CONFIG)}
        />

        <PanelCard
          className="col-12"
          title={PARAMETER_AVERAGES_TITLE}
          subtitle="35mm equivalents use native EXIF where available, then a user crop factor or camera database estimate. Missing measurements are excluded."
          onOpenInExplorer={() => onOpenInExplorer(PARAMETER_AVERAGES_CONFIG)}
        >
          {parameters.loading || parameters.failed || !paramRows.length ? (
            <div role="status" style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
              {parameters.loading ? 'Loading yearly parameters…' : parameters.failed
                ? 'Unable to load yearly parameter data.' : 'No yearly parameter data for the current filters.'}
            </div>
          ) : (
            <ParameterAveragesTable mediaLabel={mediaLabel} rows={paramRows} />
          )}
        </PanelCard>

        <PanelCard
          className={`col-12 completeness-panel${showEditTime ? ' edit-time-cutoff-panel' : ''}`}
          title="Data completeness"
          subtitle={metadata ? `${selectionLabel} · ${metadata.sourceFileName}` : selectionLabel}
          ariaLabel="Data completeness"
          viewControl={<ChartViewOptions ariaLabel="Data completeness view"
            views={{ labels: COMPLETENESS_VIEWS, active: completenessActive }}
            onSelect={index => onSelectView?.('completeness', index)} />}
          headerRight={
            metadata && (
              <button type="button" className="btn btn-sm" aria-haspopup="dialog" onClick={onOpenCatalogInfo}>
                Catalog Info
              </button>
            )
          }
        >
          {showEditTime ? <EditTimeCutoffTable filters={filters} /> : (
            <div ref={coverageRef} className="completeness-results" aria-busy={summary.loading}>
              {summary.failed ? (
                <p className="card-subtitle">Coverage unavailable.</p>
              ) : summary.loading ? (
                <p className="card-subtitle">Loading selection coverage…</p>
              ) : kpis.totalShots === 0 ? (
                <p className="card-subtitle">No matching items.</p>
              ) : (
                <dl className="catalog-summary-grid">
                  <CoverageItem
                    label="Capture day and time"
                    onClick={() => onOpenInExplorer(HOUR_CONFIG)}
                    available={kpis.clockCount}
                    total={kpis.totalShots}
                    sub={kpis.clockCount === kpis.datedCount
                      ? `${kpis.clockCount.toLocaleString()} dated and timed`
                      : `${kpis.clockCount.toLocaleString()} timed · ${kpis.datedCount.toLocaleString()} dated`}
                  />
                  <CoverageItem
                    label="GPS coordinates"
                    href={tabHref('travel')}
                    available={kpis.gpsCount}
                    total={kpis.totalShots}
                  />
                  {([
                    ['Camera model', kpis.cameraModelCount],
                    ['Lens', kpis.lensLabelCount],
                    ['Focal length', kpis.focalLengthCount],
                    ['35 mm equivalent', kpis.focalLength35mmCount],
                    ['Aperture', kpis.apertureCount],
                    ['Shutter speed', kpis.shutterCount],
                    ['ISO', kpis.isoCount],
                    ['Exposure compensation', kpis.exposureBiasCount],
                  ] as const).map(([label, available]) => (
                    <CoverageItem
                      key={label}
                      label={label}
                      href={tabHref('gear')}
                      available={available}
                      total={kpis.totalShots}
                    />
                  ))}
                  <CoverageItem
                    label="Estimated edit time"
                    href={tabHref('develop')}
                    available={kpis.timedEditCount}
                    total={kpis.stillCount}
                    unavailable={kpis.stillCount ? undefined : 'Photos only'}
                    sub={timedPhotos && `${timedPhotos} · ≤2 min gaps`}
                  />
                  <CoverageItem
                    label="Recorded source size"
                    href={tabHref('culling')}
                    available={sourceSizes?.measuredFiles ?? null}
                    total={sourceSizes?.knownFiles ?? 0}
                    unavailable={sizes.failed ? 'Unable to load' : sizes.loading ? 'Loading…'
                      : sizes.data === undefined ? 'Calculated when visible' : sourceSizes
                      ? 'No identified source files' : 'Unavailable'}
                    sub={sizedFiles && (sourceSizes?.bytes == null
                      ? sizedFiles : `${sizedFiles} · ${formatBytes(sourceSizes.bytes)}`)}
                  />
                </dl>
              )}
            </div>
          )}
        </PanelCard>
      </div>
    </>
  );
}

type CoverageItemProps = {
  label: string;
  available: number | null;
  total: number;
  unavailable?: string;
  sub?: string;
} & ({ href: string; onClick?: never } | { href?: never; onClick: () => void });

function CoverageItem({ label, href, onClick, available, total, unavailable = 'Unavailable', sub }: CoverageItemProps) {
  const valueId = useId();
  const share = available === null ? null : formatPercentSigFigs(available, total, 3);
  const detail = share !== null && available !== null
    ? sub ?? `${available.toLocaleString()} known · ${(total - available).toLocaleString()} missing`
    : null;
  const description = detail ? `${valueId} ${valueId}-detail` : valueId;
  const content = <><span>{label}</span><ChevronRight size={14} aria-hidden="true" /></>;
  return (
    <div className="catalog-info-item completeness-item">
      <dt className="catalog-info-label">
        {href !== undefined
          ? <a className="coverage-link" href={href} aria-describedby={description}>{content}</a>
          : <button type="button" className="coverage-link" onClick={onClick} aria-describedby={description}>{content}</button>}
      </dt>
      <dd id={valueId} className="catalog-info-value">{share ?? unavailable}</dd>
      {detail && <dd id={`${valueId}-detail`} className="catalog-info-sub">{detail}</dd>}
    </div>
  );
}
