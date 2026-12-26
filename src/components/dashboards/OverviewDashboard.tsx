import { toggleYearFilter } from '../../lib/dateFilters';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ExplorerChartConfig } from '../../types/photo';
import {
  duckdbEngine,
  type ExplorerRow,
  type ParameterAverageRow,
  type SourceSizeCoverage,
  type SummaryKpis,
  EMPTY_SUMMARY_KPIS,
} from '../../lib/duckdbEngine';
import { buildSeriesOption, heatmapAxisLabels } from '../../lib/chartOptions';
import { dashboardViews } from '../../lib/chartViews';
import { MEDIA_NOUNS } from '../../lib/metricPresentation';
import {
  formatBytes,
  formatPercentSigFigs,
} from '../../lib/snapshotMeta';
import { ChartViewSwitch } from '../ChartViewSwitch';
import { EChartCard } from '../EChart';
import { PanelCard } from '../PanelCard';
import { perfMonitor } from '../../lib/perfMonitor';
import { COLOR_LABEL_FILTER_HINT, toggleColorLabelFilter } from './colorLabelFilter';
import { activityViews, yearViews } from './dashboardChartViews';
import { DashboardScaleSwitch } from './DashboardScaleSwitch';
import { countLabel } from './kpiText';
import type { DashboardProps } from './types';
import { useDashboardChart } from './useDashboardChart';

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

const RATING_CONFIG: ExplorerChartConfig = {
  chartType: 'bar',
  xDim: 'rating',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'dim_asc',
  hideUnknown: false,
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

interface OverviewDashboardProps extends DashboardProps {
  yearCameraMode: YearCameraMode;
  onChangeYearCameraMode: (mode: YearCameraMode) => void;
  onOpenCatalogInfo: () => void;
  tabHref: (tab: 'gear' | 'travel' | 'develop' | 'culling') => string;
}

export function OverviewDashboard({
  yearCameraMode,
  onChangeYearCameraMode,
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
  const [summary, setSummary] = useState<{ filters: typeof filters; kpis: SummaryKpis } | null>(null);
  const kpis = summary?.kpis ?? EMPTY_SUMMARY_KPIS;
  const [hourRows, setHourRows] = useState<ExplorerRow[]>([]);
  const [ratingRows, setRatingRows] = useState<ExplorerRow[]>([]);
  const [pickRows, setPickRows] = useState<ExplorerRow[]>([]);
  const [colorRows, setColorRows] = useState<ExplorerRow[]>([]);
  const [paramRows, setParamRows] = useState<ParameterAverageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const coverageLoading = loading || (!error && summary?.filters !== filters);
  const bootMarkedRef = useRef(false);
  const coverageRef = useRef<HTMLDivElement>(null);
  const [coverageVisible, setCoverageVisible] = useState(false);
  const [sizes, setSizes] = useState<{ filters: typeof filters; result: SourceSizeCoverage | null } | null>(null);

  useEffect(() => {
    const panel = coverageRef.current;
    if (!panel) return;
    const observer = new IntersectionObserver(entries => {
      setCoverageVisible(entries.some(entry => entry.isIntersecting));
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!coverageVisible || sizes?.filters === filters) return;
    let cancelled = false;
    duckdbEngine.querySourceSizeCoverage(filters)
      .then(result => {
        if (!cancelled) setSizes({ filters, result });
      })
      .catch(() => {
        if (!cancelled) setSizes({ filters, result: null });
      });
    return () => { cancelled = true; };
  }, [coverageVisible, filters, sizes?.filters]);
  const mediaLabel = MEDIA_NOUNS[filters.media];
  const shotsLabel = filters.media === 'photos' ? 'Shots' : mediaLabel;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const perfOn = perfMonitor.isEnabled();
    const endOverviewQueries = perfOn
      ? perfMonitor.start('ui', 'dashboard:overview:queries')
      : null;

    Promise.all([
      duckdbEngine.querySummaryKpis(filters),
      duckdbEngine.queryExplorer(HOUR_CONFIG, filters),
      duckdbEngine.queryExplorer(RATING_CONFIG, filters),
      duckdbEngine.queryExplorer(PICK_CONFIG, filters),
      duckdbEngine.queryExplorer(COLOR_LABEL_CONFIG, filters),
      duckdbEngine.queryParameterAverages(filters),
    ])
      .then(
        ([
          kpis,
          hrRows,
          rtRows,
          pkRows,
          clRows,
          paRows,
        ]) => {
          if (cancelled) return;
          endOverviewQueries?.();
          setSummary({ filters, kpis });
          setHourRows(hrRows);
          setRatingRows(rtRows);
          setPickRows(pkRows);
          setColorRows(clRows);
          setParamRows(paRows);
          setLoading(false);
        }
      )
      .catch((err: unknown) => {
        if (cancelled) return;
        endOverviewQueries?.({ error: true });
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [filters]);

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

  useEffect(() => {
    if (loading || error || yearChart.loading || yearChart.issue ||
        activityChart.loading || activityChart.issue || bootMarkedRef.current ||
        !perfMonitor.isEnabled()) return;
    bootMarkedRef.current = true;
    requestAnimationFrame(() => perfMonitor.markBootDone());
  }, [loading, error, yearChart.loading, yearChart.issue, activityChart.loading, activityChart.issue]);

  const hourOption = useMemo(
    () => buildSeriesOption({ ...HOUR_CONFIG, media: filters.media }, hourRows, theme),
    [hourRows, theme, filters.media]
  );

  const ratingOption = useMemo(
    () => buildSeriesOption({ ...RATING_CONFIG, media: filters.media }, ratingRows, theme),
    [ratingRows, theme, filters.media]
  );

  const pickOption = useMemo(
    () => buildSeriesOption({ ...PICK_CONFIG, media: filters.media }, pickRows, theme),
    [pickRows, theme, filters.media]
  );

  const colorOption = useMemo(
    () => buildSeriesOption({ ...COLOR_LABEL_CONFIG, media: filters.media }, colorRows, theme),
    [colorRows, theme, filters.media]
  );

  const yearSpanLabel =
    kpis.minYear !== null && kpis.maxYear !== null
      ? kpis.minYear === kpis.maxYear
        ? String(kpis.minYear)
        : `${kpis.minYear}–${kpis.maxYear}`
      : '—';

  const unit = filters.media === 'photos' ? 'shot' : filters.media === 'videos' ? 'video' : 'item';
  const perDay = kpis.shootingDays ? Math.round(10 * kpis.datedCount / kpis.shootingDays) / 10 : null;
  const selectionLabel = !coverageLoading && !error && kpis.totalShots > 0
    ? countLabel(kpis.totalShots, `selected ${filters.media === 'photos' ? 'photo' : unit}`)
    : 'Current selection';
  const timedPhotos = kpis.timedEditCount === null || kpis.stillCount === 0 ? undefined
    : kpis.stillCount === kpis.totalShots ? countLabel(kpis.timedEditCount, 'photo')
      : `${kpis.timedEditCount.toLocaleString()} of ${countLabel(kpis.stillCount, 'photo')}`;
  const matchingSizes = sizes?.filters === filters ? sizes : null;
  const sourceSizes = matchingSizes?.result;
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

  const handleRatingClick = ({ name }: { name: string }) => {
    if (name === 'Unrated') {
      onCrossFilter({ minRating: 0 });
      return;
    }
    const match = /^([1-5])\b/.exec(name);
    if (!match) return;
    const rating = Number(match[1]);
    onCrossFilter({ minRating: filters.minRating === rating ? 0 : rating });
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
  const yearSubtitle = yearConfig.breakdownDim === 'camera_brand' ? 'Top 10 camera brands by volume'
    : yearConfig.breakdownDim === 'sensor_format' ? 'Top 10 sensor formats by volume'
      : 'Top 10 camera models by volume';

  return (
    <>
      {error && <div className="error-banner">{error}</div>}

      <section className="kpi-grid" aria-label="Catalog Summary KPIs">
        <article className="kpi-card">
          <span className="kpi-label">
            Total {shotsLabel}
          </span>
          <span className="kpi-value">{kpis.totalShots.toLocaleString()}</span>
          <span className="kpi-sub">{yearSpanLabel}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Picked</span>
          <span className="kpi-value">{kpis.pickedCount.toLocaleString()}</span>
          <span className="kpi-sub">
            {kpis.totalShots ? `${formatPercentSigFigs(kpis.pickedCount, kpis.totalShots, 3)} pick rate` : 'No matching items'}
          </span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Camera Models</span>
          <span className="kpi-value">{kpis.camerasCount.toLocaleString()}</span>
          <span className="kpi-sub">{countLabel(kpis.cameraBrandsCount, 'brand')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Lenses</span>
          <span className="kpi-value">{kpis.lensesCount.toLocaleString()}</span>
          <span className="kpi-sub">{countLabel(kpis.lensBrandsCount, 'brand')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Countries</span>
          <span className="kpi-value">{kpis.countriesCount.toLocaleString()}</span>
          <span className="kpi-sub">{countLabel(kpis.citiesCount, 'city name')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Shooting Days</span>
          <span className="kpi-value">{kpis.shootingDays.toLocaleString()}</span>
          <span className="kpi-sub">{perDay === null ? 'No dates' : `${countLabel(perDay, unit)}/day`}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Median ISO</span>
          <span className="kpi-value">
            {kpis.medianIso !== null ? kpis.medianIso.toLocaleString() : '—'}
          </span>
          <span className="kpi-sub">{countLabel(kpis.isoCount, 'reading')}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Edited %</span>
          <span className="kpi-value">{kpis.totalShots ? `${kpis.editedPct.toFixed(1)}%` : '—'}</span>
          <span className="kpi-sub">{kpis.editedCount.toLocaleString()} edited</span>
        </article>
      </section>

      <div className="dashboard-grid">
        <EChartCard
          className="col-12"
          title={`${shotsLabel} per Year by ${yearBreakdown}`}
          subtitle={`${yearSubtitle} · click a bar to filter by year`}
          option={yearChart.option}
          height={350}
          loading={yearChart.loading}
          emptyMessage={yearChart.issue ??
            (!yearChart.loading && yearChart.rows.length === 0 ? `No matching ${mediaLabel.toLowerCase()}` : undefined)}
          headerRight={
            <>
              <DashboardScaleSwitch
                label="Chart scale" value={yearCameraMode} count="stacked_bar" share="stacked_bar_100"
                onChange={onChangeYearCameraMode}
              />
              <ChartViewSwitch
                config={yearConfig} ariaLabel="Yearly breakdown" onSelect={index => onSelectView?.('years', index)}
              />
            </>
          }
          onPointClick={handleYearClick}
          onOpenInExplorer={() => onOpenInExplorer(yearConfig)}
          onAddToDashboard={onAddToDashboard?.(yearConfig)}
        />

        <EChartCard
          className="col-6"
          title="Shooting Activity: Year × Month"
          subtitle={activityConfig.metric === 'distinct_days'
            ? 'Distinct local capture dates per month · click a cell to filter year'
            : 'Monthly cadence across years · click a cell to filter year'}
          option={activityChart.option}
          height={340}
          loading={activityChart.loading}
          emptyMessage={activityChart.issue ??
            (!activityChart.loading && activityChart.heatCells.length === 0 ? `No dated ${mediaLabel.toLowerCase()}` : undefined)}
          headerRight={
            <ChartViewSwitch
              config={activityConfig} ariaLabel="Shooting activity measure"
              onSelect={index => onSelectView?.('activity', index)}
            />
          }
          onPointClick={handleHeatmapClick}
          onOpenInExplorer={() => onOpenInExplorer(activityConfig)}
          onAddToDashboard={onAddToDashboard?.(activityConfig)}
        />

        <EChartCard
          className="col-6"
          title="Shooting Cadence by Hour of Day"
          subtitle="Local time · the median wraps across midnight for spans under 12 hours"
          option={hourOption}
          height={340}
          loading={loading}
          emptyMessage={!loading && hourRows.length === 0 ? 'No hourly timestamps' : undefined}
          onOpenInExplorer={() => onOpenInExplorer(HOUR_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(HOUR_CONFIG)}
        />

        <EChartCard
          className="col-4"
          title="Ratings Distribution"
          subtitle="Click a bar to set minimum star rating"
          option={ratingOption}
          height={300}
          loading={loading}
          emptyMessage={!loading && ratingRows.length === 0 ? 'No rating data' : undefined}
          onPointClick={handleRatingClick}
          onOpenInExplorer={() => onOpenInExplorer(RATING_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(RATING_CONFIG)}
        />

        <EChartCard
          className="col-4"
          title="Pick / Reject Flags"
          subtitle="Click a slice to filter pick status"
          option={pickOption}
          height={300}
          loading={loading}
          emptyMessage={!loading && pickRows.length === 0 ? 'No flag data' : undefined}
          onPointClick={handlePickClick}
          onOpenInExplorer={() => onOpenInExplorer(PICK_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(PICK_CONFIG)}
        />

        <EChartCard
          className="col-4"
          title="Color Labels"
          subtitle={COLOR_LABEL_FILTER_HINT}
          option={colorOption}
          height={300}
          loading={loading}
          emptyMessage={!loading && colorRows.length === 0 ? 'No color labels' : undefined}
          onPointClick={({ name }) => toggleColorLabelFilter(name, filters.colorLabels, onCrossFilter)}
          onOpenInExplorer={() => onOpenInExplorer(COLOR_LABEL_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(COLOR_LABEL_CONFIG)}
        />

        <PanelCard
          className="col-12"
          title="Parameter Averages by Year"
          subtitle="35mm equivalents use native EXIF where available, then a user crop factor or camera database estimate. Missing measurements are excluded."
        >
          {paramRows.length === 0 && !loading ? (
            <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
              No yearly parameter data for the current filters.
            </div>
          ) : (
            <div className="table-wrap" role="region" aria-label="Parameter Averages by Year"
              tabIndex={0} style={{ opacity: loading ? 0.6 : 1 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Year</th>
                    <th className="num">{mediaLabel}</th>
                    <th className="num">Avg Aperture</th>
                    <th className="num">Avg ISO</th>
                    <th className="num">Avg Focal Length (35mm)</th>
                    <th className="num">35mm sources (EXIF / Database / Override)</th>
                  </tr>
                </thead>
                <tbody>
                  {paramRows.map((row) => (
                    <tr key={row.year}>
                      <td>{row.year}</td>
                      <td className="num">{row.photos.toLocaleString()}</td>
                      <td className="num">
                        {row.avg_aperture !== null ? `f/${row.avg_aperture.toFixed(1)}` : '—'}
                      </td>
                      <td className="num">
                        {row.avg_iso !== null ? row.avg_iso.toLocaleString() : '—'}
                      </td>
                      <td className="num">
                        {row.avg_focal_length_35mm !== null
                          ? `${row.avg_focal_length_35mm.toFixed(1)} mm`
                          : '—'}
                      </td>
                      <td className="num">
                        {row.focal35Native.toLocaleString()} / {row.focal35Database.toLocaleString()} /{' '}
                        {row.focal35Override.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PanelCard>

        <PanelCard
          className="col-12 completeness-panel"
          title="Data completeness"
          subtitle={metadata ? `${selectionLabel} · ${metadata.sourceFileName}` : selectionLabel}
          ariaLabel="Data completeness"
          headerRight={
            metadata && (
              <button type="button" className="btn btn-sm" aria-haspopup="dialog" onClick={onOpenCatalogInfo}>
                Catalog Info
              </button>
            )
          }
        >
          <div ref={coverageRef} className="completeness-results" aria-busy={coverageLoading}>
            {error ? (
              <p className="card-subtitle">Coverage unavailable.</p>
            ) : coverageLoading ? (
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
                  unavailable={!matchingSizes ? 'Loading…' : sourceSizes
                    ? 'No identified source files' : 'Unavailable'}
                  sub={sizedFiles && (sourceSizes?.bytes == null
                    ? sizedFiles : `${sizedFiles} · ${formatBytes(sourceSizes.bytes)}`)}
                />
              </dl>
            )}
          </div>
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
