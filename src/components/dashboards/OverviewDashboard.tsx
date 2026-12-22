import { toggleYearFilter } from '../../lib/dateFilters';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ExplorerChartConfig } from '../../types/photo';
import {
  duckdbEngine,
  type ExplorerRow,
  type ParameterAverageRow,
  EMPTY_SUMMARY_KPIS,
} from '../../lib/duckdbEngine';
import { buildSeriesOption, heatmapAxisLabels } from '../../lib/chartOptions';
import { dashboardViews } from '../../lib/chartViews';
import { MEDIA_NOUNS } from '../../lib/metricPresentation';
import {
  formatBytes,
  formatBytesPerItem,
  formatDurationMs,
  formatPercentSigFigs,
  formatProcessedTimestamp,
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
}

export function OverviewDashboard({
  yearCameraMode,
  onChangeYearCameraMode,
  filters,
  theme,
  metadata,
  onCrossFilter,
  onOpenInExplorer,
  viewSelections,
  onSelectView,
}: OverviewDashboardProps) {
  const [kpis, setKpis] = useState(EMPTY_SUMMARY_KPIS);
  const [hourRows, setHourRows] = useState<ExplorerRow[]>([]);
  const [ratingRows, setRatingRows] = useState<ExplorerRow[]>([]);
  const [pickRows, setPickRows] = useState<ExplorerRow[]>([]);
  const [colorRows, setColorRows] = useState<ExplorerRow[]>([]);
  const [paramRows, setParamRows] = useState<ParameterAverageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const bootMarkedRef = useRef(false);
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
          summary,
          hrRows,
          rtRows,
          pkRows,
          clRows,
          paRows,
        ]) => {
          if (cancelled) return;
          endOverviewQueries?.();
          setKpis(summary);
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
              <ChartViewSwitch
                config={yearConfig} ariaLabel="Yearly breakdown" onSelect={index => onSelectView?.('years', index)}
              />
              <DashboardScaleSwitch
                label="Chart scale" value={yearCameraMode} count="stacked_bar" share="stacked_bar_100"
                onChange={onChangeYearCameraMode}
              />
            </>
          }
          onPointClick={handleYearClick}
          onOpenInExplorer={() => onOpenInExplorer(yearConfig)}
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

        {metadata && (
          <PanelCard
            className="col-12"
            title="Catalog & Snapshot Info"
            subtitle="Source Lightroom catalog provenance and local ingestion metrics"
            ariaLabel="Catalog & Snapshot Info"
          >
            <dl className="catalog-summary-grid">
              <div className="catalog-info-item">
                <dt className="catalog-info-label">Catalog File</dt>
                <dd className="catalog-info-value">{metadata.sourceFileName}</dd>
              </div>
              <div className="catalog-info-item">
                <dt className="catalog-info-label">Processed</dt>
                <dd className="catalog-info-value">
                  {formatProcessedTimestamp(metadata.ingestedAt)}
                </dd>
              </div>
              <div className="catalog-info-item">
                <dt className="catalog-info-label">Scan Time</dt>
                <dd className="catalog-info-value">{formatDurationMs(metadata.scanDurationMs)}</dd>
              </div>
              <div className="catalog-info-item">
                <dt className="catalog-info-label">Catalog Size</dt>
                <dd className="catalog-info-value">
                  {formatBytes(metadata.sourceFileSizeBytes)}
                </dd>
                {(() => {
                  const perItem = formatBytesPerItem(
                    metadata.sourceFileSizeBytes,
                    metadata.totalRows
                  );
                  const readPart =
                    metadata.bytesReadFromDisk !== undefined
                      ? `Read ${formatBytes(metadata.bytesReadFromDisk)}${
                          metadata.sourceFileSizeBytes
                            ? ` (${((metadata.bytesReadFromDisk / metadata.sourceFileSizeBytes) * 100).toFixed(1)}%)`
                            : ''
                        }`
                      : null;
                  const sub = [perItem, readPart].filter(Boolean).join(' · ');
                  return sub ? <dd className="catalog-info-sub">{sub}</dd> : null;
                })()}
              </div>
              <div className="catalog-info-item">
                <dt className="catalog-info-label">Snapshot Size</dt>
                <dd className="catalog-info-value">{formatBytes(metadata.parquetBytes)}</dd>
                {(() => {
                  const snapshotPct = formatPercentSigFigs(
                    metadata.parquetBytes,
                    metadata.sourceFileSizeBytes,
                    2
                  );
                  return snapshotPct ? (
                    <dd className="catalog-info-sub">{snapshotPct} of catalog</dd>
                  ) : null;
                })()}
              </div>
              <div className="catalog-info-item">
                <dt className="catalog-info-label">GPS Data</dt>
                <dd className="catalog-info-value">
                  {metadata.withGpsCount.toLocaleString()} with GPS
                </dd>
                <dd className="catalog-info-sub">
                  {metadata.withoutGpsCount.toLocaleString()} without (
                  {metadata.totalRows > 0
                    ? ((metadata.withoutGpsCount / metadata.totalRows) * 100).toFixed(1)
                    : '0.0'}
                  %)
                </dd>
              </div>
              <div className="catalog-info-item">
                <dt className="catalog-info-label">Location Names</dt>
                <dd className="catalog-info-value">
                  {metadata.lightroomLocationCount.toLocaleString()} included
                </dd>
                <dd className="catalog-info-sub">
                  {metadata.offlineGpsFilled.toLocaleString()} filled by LRStat
                </dd>
              </div>
              <div className="catalog-info-item">
                <dt className="catalog-info-label">Lightroom DB Version</dt>
                <dd className="catalog-info-value">{metadata.catalogDbVersion || '—'}</dd>
              </div>
            </dl>
          </PanelCard>
        )}
      </div>
    </>
  );
}
