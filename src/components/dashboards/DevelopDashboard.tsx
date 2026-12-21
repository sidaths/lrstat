import { toggleYearFilter } from '../../lib/dateFilters';
import { useEffect, useId, useMemo, useState } from 'react';
import { EChartCard } from '../EChart';
import { PanelCard } from '../PanelCard';
import { countLabel, filteredShare } from './kpiText';
import { buildSeriesOption } from '../../lib/chartOptions';
import { MEDIA_NOUNS } from '../../lib/metricPresentation';
import { buildDevelopTimelineOption, type TimelineMode } from '../../lib/developTimeline';
import {
  duckdbEngine,
  type CropByLensRow,
  type DevelopStats,
  type DevelopTimelineRow,
  type ExplorerRow,
} from '../../lib/duckdbEngine';
import type { ExplorerChartConfig } from '../../types/photo';
import type { DashboardProps } from './types';

const EMPTY_STATS: DevelopStats = {
  total: 0,
  adjusted: 0,
  reset: 0,
  untouched: 0,
  cropped: 0,
  avgCropPct: null,
  masks: 0,
  aiMasks: 0,
  bw: 0,
  hdrEdit: 0,
  hdrMerge: 0,
  pano: 0,
  hdrPano: 0,
  pointColor: 0,
  retouchAny: 0,
  heal: 0,
  clone: 0,
  contentAwareRemove: 0,
  generativeRemove: 0,
  aiDenoise: 0,
  superRes: 0,
  rawDetails: 0,
  externalEdit: 0,
  profileCorrections: 0,
  caRemoval: 0,
};

const RETOUCH_EXPLORER_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'retouch_type',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const MERGE_EXPLORER_CONFIG: ExplorerChartConfig = {
  chartType: 'hbar',
  xDim: 'merge_type',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 10,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

const PROCESS_VERSION_CONFIG: ExplorerChartConfig = {
  chartType: 'stacked_bar',
  xDim: 'year',
  yDim: 'month',
  breakdownDim: 'process_version',
  metric: 'count',
  topN: 8,
  sortOrder: 'dim_asc',
  hideUnknown: true,
};

const WHITE_BALANCE_CONFIG: ExplorerChartConfig = {
  chartType: 'pie',
  xDim: 'white_balance',
  yDim: 'month',
  breakdownDim: 'none',
  metric: 'count',
  topN: 8,
  sortOrder: 'metric_desc',
  hideUnknown: true,
};

function formatPct(part: number, total: number): string {
  if (total <= 0) return '—';
  return `${((part / total) * 100).toFixed(1)}%`;
}

function toHbarRows(items: Array<{ label: string; count: number }>): ExplorerRow[] {
  return [...items]
    .sort((a, b) => b.count - a.count)
    .map((item) => ({
      x_val: item.label,
      series_val: 'Total',
      metric_val: item.count,
      row_count: item.count,
    }));
}

interface DevelopDashboardProps extends DashboardProps {
  timelineMode: TimelineMode;
  onChangeTimelineMode: (mode: TimelineMode) => void;
}

export function DevelopDashboard({
  timelineMode,
  onChangeTimelineMode,
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer,
}: DevelopDashboardProps) {
  const retouchDescriptionId = useId();
  const mergeDescriptionId = useId();
  const mediaLabel = MEDIA_NOUNS[filters.media];
  const mediaPlural = mediaLabel.toLowerCase();
  const mediaSingular = mediaPlural.slice(0, -1);
  const oneItem = `${filters.media === 'all' ? 'An' : 'A'} ${mediaSingular}`;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<DevelopStats>(EMPTY_STATS);
  const [timeline, setTimeline] = useState<DevelopTimelineRow[]>([]);
  const [processRows, setProcessRows] = useState<ExplorerRow[]>([]);
  const [wbRows, setWbRows] = useState<ExplorerRow[]>([]);
  const [cropLensRows, setCropLensRows] = useState<CropByLensRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      duckdbEngine.queryDevelopStats(filters),
      duckdbEngine.queryDevelopTimeline(filters),
      duckdbEngine.queryExplorer(PROCESS_VERSION_CONFIG, filters),
      duckdbEngine.queryExplorer(WHITE_BALANCE_CONFIG, filters),
      duckdbEngine.queryCropByLens(filters, 15),
    ])
      .then(([developStats, timelineRows, pvRows, whiteBalRows, cropRows]) => {
        if (cancelled) return;
        setStats(developStats);
        setTimeline(timelineRows);
        setProcessRows(pvRows);
        setWbRows(whiteBalRows);
        setCropLensRows(cropRows);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load develop statistics');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [filters]);

  const timelineOption = useMemo(
    () => buildDevelopTimelineOption(timeline, timelineMode, theme),
    [timeline, timelineMode, theme]
  );

  const retouchRows = useMemo(
    () =>
      toHbarRows([
        { label: 'Heal', count: stats.heal },
        { label: 'Clone', count: stats.clone },
        { label: 'Content-Aware Remove', count: stats.contentAwareRemove },
        { label: 'Generative Remove', count: stats.generativeRemove },
      ]),
    [stats.heal, stats.clone, stats.contentAwareRemove, stats.generativeRemove]
  );

  const retouchOption = useMemo(
    () => buildSeriesOption({ chartType: 'hbar', metric: 'count', media: filters.media }, retouchRows, theme),
    [retouchRows, theme, filters.media]
  );

  const mergeRows = useMemo(
    () =>
      toHbarRows([
        { label: 'HDR Merge', count: stats.hdrMerge },
        { label: 'Panorama', count: stats.pano },
        { label: 'HDR Panorama', count: stats.hdrPano },
        { label: 'AI Denoise', count: stats.aiDenoise },
        { label: 'Super Resolution', count: stats.superRes },
        { label: 'Raw Details', count: stats.rawDetails },
      ]),
    [
      stats.hdrMerge,
      stats.pano,
      stats.hdrPano,
      stats.aiDenoise,
      stats.superRes,
      stats.rawDetails,
    ]
  );

  const mergeOption = useMemo(
    () => buildSeriesOption({ chartType: 'hbar', metric: 'count', media: filters.media }, mergeRows, theme),
    [mergeRows, theme, filters.media]
  );

  const processOption = useMemo(
    () => buildSeriesOption({ ...PROCESS_VERSION_CONFIG, media: filters.media }, processRows, theme),
    [processRows, theme, filters.media]
  );

  const wbOption = useMemo(
    () => buildSeriesOption({ ...WHITE_BALANCE_CONFIG, media: filters.media }, wbRows, theme),
    [wbRows, theme, filters.media]
  );

  const handleYearClick = ({ name }: { name: string }) => {
    const yr = Number(name);
    if (!Number.isFinite(yr) || yr <= 0) return;
    onCrossFilter(toggleYearFilter(filters, yr));
  };

  const handleLensClick = (lens: string) => {
    const alreadyOnly = filters.lenses.length === 1 && filters.lenses[0] === lens;
    onCrossFilter({ lenses: alreadyOnly ? [] : [lens] });
  };

  const mergedImagesCount = Math.max(0, stats.hdrMerge + stats.pano - stats.hdrPano);
  const hasRetouchData = retouchRows.some((r) => (r.metric_val ?? 0) > 0);
  const hasMergeData = mergeRows.some((r) => (r.metric_val ?? 0) > 0);

  return (
    <>
      {error && <div className="error-banner">{error}</div>}

      <section className="kpi-grid" aria-label="Develop and Editing KPIs">
        <article className="kpi-card">
          <span className="kpi-label">Adjusted</span>
          <span
            className="kpi-value"
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'center',
              gap: 6,
              flexWrap: 'wrap',
            }}
          >
            <span>{stats.adjusted.toLocaleString()}</span>
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-muted)' }}>
              {formatPct(stats.adjusted, stats.total)}
            </span>
          </span>
          <span className="kpi-sub">{stats.untouched.toLocaleString()} untouched</span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Cropped</span>
          <span
            className="kpi-value"
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'center',
              gap: 6,
              flexWrap: 'wrap',
            }}
          >
            <span>{stats.cropped.toLocaleString()}</span>
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-muted)' }}>
              {formatPct(stats.cropped, stats.total)}
            </span>
          </span>
          <span className="kpi-sub">
            {stats.avgCropPct !== null
              ? `Avg ${stats.avgCropPct.toFixed(1)}% removed`
              : 'No area data'}
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Masks</span>
          <span className="kpi-value">{stats.masks.toLocaleString()}</span>
          <span className="kpi-sub">{stats.aiMasks.toLocaleString()} with AI</span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">Generative Remove</span>
          <span className="kpi-value">{stats.generativeRemove.toLocaleString()}</span>
          <span className="kpi-sub">{stats.retouchAny.toLocaleString()} retouched</span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">HDR Merge / Panos</span>
          <span className="kpi-value">{mergedImagesCount.toLocaleString()}</span>
          <span className="kpi-sub">{countLabel(stats.hdrPano, 'HDR pano')}</span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">AI Denoise</span>
          <span className="kpi-value">{stats.aiDenoise.toLocaleString()}</span>
          <span className="kpi-sub kpi-sub-wide">
            {stats.superRes.toLocaleString()} SR · {stats.rawDetails.toLocaleString()} Raw Details
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">HDR Edit Mode</span>
          <span className="kpi-value">{stats.hdrEdit.toLocaleString()}</span>
          <span className="kpi-sub kpi-sub-wide">
            {stats.bw.toLocaleString()} B&amp;W · {stats.pointColor.toLocaleString()} Point Color
          </span>
        </article>

        <article className="kpi-card">
          <span className="kpi-label">External / PS Edits</span>
          <span className="kpi-value">{stats.externalEdit.toLocaleString()}</span>
          <span
            className="kpi-sub"
            title="Inferred from PSD format or an Edit marker in the filename. The editing app is unknown."
          >
            {filteredShare(stats.externalEdit, stats.total)}
          </span>
        </article>
      </section>

      <div className="dashboard-grid">
        <EChartCard
          className="col-12"
          title="Develop & AI Feature Adoption by Year"
          subtitle={`Annual count of ${mediaPlural} using each develop or AI feature. Click a year to filter.`}
          option={timelineOption}
          height={340}
          loading={loading}
          emptyMessage={
            !loading && timeline.length === 0 ? 'No dated develop timeline data' : undefined
          }
          headerRight={
            <div className="segmented" role="group" aria-label="Timeline chart type">
              <button
                type="button"
                aria-pressed={timelineMode === 'line'}
                onClick={() => onChangeTimelineMode('line')}
              >
                Line
              </button>
              <button
                type="button"
                aria-pressed={timelineMode === 'stacked_bar'}
                onClick={() => onChangeTimelineMode('stacked_bar')}
              >
                Stacked Bar
              </button>
            </div>
          }
          onPointClick={handleYearClick}
        />

        <EChartCard
          className="col-6"
          title="Retouching & Removal Tools"
          subtitle={
            <span id={retouchDescriptionId}>
              {oneItem} counts under every tool used. Chart Explorer assigns one retouch category per {mediaSingular}.
            </span>
          }
          option={retouchOption}
          height={320}
          loading={loading}
          emptyMessage={!loading && !hasRetouchData ? 'No retouching tool usage' : undefined}
          headerRight={
            <button
              type="button"
              className="btn btn-sm"
              aria-label="Retouch categories in Chart Explorer"
              aria-describedby={retouchDescriptionId}
              onClick={() => onOpenInExplorer(RETOUCH_EXPLORER_CONFIG)}
            >
              Retouch categories
            </button>
          }
        />

        <EChartCard
          className="col-6"
          title="Photo Merge & AI Enhance"
          subtitle={
            <span id={mergeDescriptionId}>
              {oneItem} can count in several bars. Chart Explorer covers merges only.
              AI Denoise, Super Resolution and Raw Details are counted here.
            </span>
          }
          option={mergeOption}
          height={320}
          loading={loading}
          emptyMessage={
            !loading && !hasMergeData ? 'No photo merge or AI enhance usage' : undefined
          }
          headerRight={
            <button
              type="button"
              className="btn btn-sm"
              aria-label="Merge types only in Chart Explorer"
              aria-describedby={mergeDescriptionId}
              onClick={() => onOpenInExplorer(MERGE_EXPLORER_CONFIG)}
            >
              Merge types only
            </button>
          }
        />

        <EChartCard
          className="col-6"
          title="Process Version Over Time"
          subtitle="Lightroom / ACR process versions by capture year"
          option={processOption}
          height={330}
          loading={loading}
          emptyMessage={
            !loading && processRows.length === 0 ? 'No process version data' : undefined
          }
          onPointClick={handleYearClick}
          onOpenInExplorer={() => onOpenInExplorer(PROCESS_VERSION_CONFIG)}
        />

        <EChartCard
          className="col-6"
          title="White Balance & Lens Corrections"
          subtitle={`${stats.profileCorrections.toLocaleString()} Profile Corr · ${stats.caRemoval.toLocaleString()} CA Removed`}
          option={wbOption}
          height={330}
          loading={loading}
          emptyMessage={!loading && wbRows.length === 0 ? 'No white balance data' : undefined}
          onOpenInExplorer={() => onOpenInExplorer(WHITE_BALANCE_CONFIG)}
        />

        <PanelCard
          className="col-12"
          title="Crop Aggressiveness by Lens"
          subtitle={`Top 15 lenses with at least 10 ${mediaPlural}. Frame retention uses measured crops. Click a lens to filter.`}
        >

          {cropLensRows.length === 0 && !loading ? (
            <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
              No lens crop data for the current filters.
            </div>
          ) : (
            <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Lens</th>
                    <th className="num">Total {mediaLabel}</th>
                    <th className="num">Cropped {mediaLabel}</th>
                    <th className="num">Crop Rate (%)</th>
                    <th className="num">Measured Crops</th>
                    <th className="num">Avg Frame Retained (%)</th>
                  </tr>
                </thead>
                <tbody>
                  {cropLensRows.map((row) => {
                    const isFiltered =
                      filters.lenses.length === 1 && filters.lenses[0] === row.lens;
                    return (
                      <tr key={row.lens}>
                        <td>
                          <button
                            type="button"
                            onClick={() => handleLensClick(row.lens)}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              font: 'inherit',
                              color: isFiltered ? 'var(--accent)' : 'var(--text-primary)',
                              fontWeight: isFiltered ? 600 : 500,
                              textAlign: 'start',
                              cursor: 'pointer',
                              textDecoration: 'underline',
                              textDecorationColor: 'var(--border-strong)',
                              textUnderlineOffset: 3,
                            }}
                            title={`Filter by ${row.lens}`}
                          >
                            {row.lens}
                          </button>
                        </td>
                        <td className="num">{row.total_entries.toLocaleString()}</td>
                        <td className="num">{row.cropped_entries.toLocaleString()}</td>
                        <td className="num">{row.crop_rate_pct.toFixed(1)}%</td>
                        <td className="num">{row.measured_crops.toLocaleString()}</td>
                        <td className="num">
                          {row.avg_retained_pct === null ? 'Unavailable' : `${row.avg_retained_pct.toFixed(1)}%`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </PanelCard>
      </div>
    </>
  );
}
