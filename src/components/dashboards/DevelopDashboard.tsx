import { toggleYearFilter } from '../../lib/dateFilters';
import { useEffect, useId, useMemo, useState } from 'react';
import { ChartViewSwitch } from '../ChartViewSwitch';
import { EChartCard } from '../EChart';
import { PanelCard, usePanelFullscreen } from '../PanelCard';
import { ScatterTable } from '../ScatterTable';
import { useExplorerPreview } from '../useExplorerPreview';
import { countLabel, filteredShare } from './kpiText';
import { DevelopActivityCards } from './DevelopActivityCards';
import { buildSeriesOption } from '../../lib/chartOptions';
import { dashboardViews } from '../../lib/chartViews';
import { SAVED_DEVELOP_TOOLS_CONFIG } from '../../lib/explorerPresets';
import { MEDIA_NOUNS } from '../../lib/metricPresentation';
import { buildDevelopTimelineOption, type TimelineMode } from '../../lib/developTimeline';
import { hasScatterPoint, scatterCoverageNote } from '../../lib/scatter';
import { CROP_SCATTER_VIEWS } from '../../lib/scatterConfig';
import {
  duckdbEngine,
  type DevelopStats,
  type DevelopTimelineRow,
  type ExplorerRow,
  type SavedDevelopCoverage,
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
  savedDevelopCoverage: null,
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

interface CropComparisonCardProps extends Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer' | 'onAddToDashboard'> {
  active: number;
  onSelect: (index: number) => void;
  onLensClick: (lens: string) => void;
}

function SavedDevelopToolsCard({ filters, theme, onOpenInExplorer, onAddToDashboard, coverage, loading: statsLoading }:
  Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer' | 'onAddToDashboard'> & {
    coverage: SavedDevelopCoverage | null;
    loading: boolean;
  }) {
  const config = SAVED_DEVELOP_TOOLS_CONFIG;
  const { option, loading, issue, rows } = useExplorerPreview(config, filters, theme);
  const title = 'Saved Develop Tools';
  const hasCoverage = coverage && coverage.complete + coverage.partial > 0;
  const message = filters.media === 'videos' ? 'Saved Develop tools cover still photos.'
    : statsLoading ? 'Loading saved Develop tools…'
    : !coverage ? 'Reimport the Lightroom catalog to add saved Develop tools to this snapshot.'
    : coverage.stills === 0 ? 'No still photos match the current filters.'
    : 'No saved Develop settings could be read for the matching photos.';
  if (!hasCoverage) {
    return (
      <section className="card col-12" aria-label={title}>
        <h3 className="card-title">{title}</h3>
        <p className="card-subtitle" role="status">{message}</p>
      </section>
    );
  }
  const read = `${coverage.complete.toLocaleString()} of ${coverage.stills.toLocaleString()} still photos fully read`;
  const partial = coverage.partial > 0 ? ` · ${coverage.partial.toLocaleString()} partially read` : '';
  return (
    <EChartCard
      className="col-12"
      title={title}
      subtitle={`Most common active adjustments at scan time. Each photo counts once per tool. ${read}${partial}.`}
      option={option}
      height={360}
      loading={loading || statsLoading}
      emptyMessage={issue ?? (!loading && !rows.length ? 'No active saved tools for the matching photos.' : undefined)}
      onOpenInExplorer={() => onOpenInExplorer(config)}
      onAddToDashboard={onAddToDashboard?.(config)}
    />
  );
}

function CropComparisonCard({
  filters, theme, active, onSelect, onLensClick, onOpenInExplorer, onAddToDashboard,
}: CropComparisonCardProps) {
  const fullscreen = usePanelFullscreen();
  const config = useMemo(() => dashboardViews(CROP_SCATTER_VIEWS, active), [active]);
  const { rows, option, loading, issue, table } = useExplorerPreview(config, filters, theme);
  const title = 'Crop Aggressiveness by Lens';
  const media = MEDIA_NOUNS[filters.media].toLowerCase();
  const description = [
    `Top 15 lenses by cropped count, with at least 10 matching ${media}. Crop rate uses all matching ${media}.`,
    scatterCoverageNote(config, rows),
  ].filter(Boolean).join(' ');
  const emptyMessage = 'No lens crop data for the current filters.';
  const switcher = <ChartViewSwitch config={config} onSelect={onSelect} />;
  const open = () => onOpenInExplorer(config);
  const onPointClick = ({ name }: { name: string }) => { if (name) onLensClick(name); };

  return (
    <div className="col-12" data-chart-view-owner>
      {!table ? (
        <EChartCard
          className=""
          fullscreen={fullscreen}
          title={title}
          subtitle={description}
          headerRight={switcher}
          option={option}
          onOpenInExplorer={open}
          onAddToDashboard={onAddToDashboard?.(config)}
          onPointClick={onPointClick}
          loading={loading}
          height={390}
          emptyMessage={issue ?? (!loading && !rows.some(hasScatterPoint)
            ? rows.length ? 'No lenses have a measured crop.' : emptyMessage : undefined)}
        />
      ) : (
        <PanelCard
          fullscreen={fullscreen}
          title={title}
          subtitle={`${description} Click a lens to filter.`}
          headerRight={switcher}
          onOpenInExplorer={open}
          onAddToDashboard={onAddToDashboard?.(config)}
        >
          <ScatterTable
            config={config}
            rows={rows}
            media={filters.media}
            loading={loading}
            label="Lens crop data"
            height={650}
            emptyMessage={issue ?? emptyMessage}
            onGroupClick={onLensClick}
            activeGroup={filters.lenses.length === 1 ? filters.lenses[0] : undefined}
          />
        </PanelCard>
      )}
    </div>
  );
}

export function DevelopDashboard({
  timelineMode,
  onChangeTimelineMode,
  filters,
  theme,
  onCrossFilter,
  onOpenInExplorer, onAddToDashboard,
  viewSelections,
  onSelectView,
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

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      duckdbEngine.queryDevelopStats(filters),
      duckdbEngine.queryDevelopTimeline(filters),
      duckdbEngine.queryExplorer(PROCESS_VERSION_CONFIG, filters),
      duckdbEngine.queryExplorer(WHITE_BALANCE_CONFIG, filters),
    ])
      .then(([developStats, timelineRows, pvRows, whiteBalRows]) => {
        if (cancelled) return;
        setStats(developStats);
        setTimeline(timelineRows);
        setProcessRows(pvRows);
        setWbRows(whiteBalRows);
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
        <SavedDevelopToolsCard
          filters={filters} theme={theme} onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard}
          coverage={stats.savedDevelopCoverage} loading={loading}
        />

        <EChartCard
          className="col-12"
          title="Develop & AI Feature Adoption by Year"
          subtitle={`Annual count of ${mediaPlural} using each develop or AI feature, grouped by capture year. Click a year to filter.`}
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

        <DevelopActivityCards filters={filters} theme={theme} />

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
          onAddToDashboard={onAddToDashboard?.(PROCESS_VERSION_CONFIG)}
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
          onAddToDashboard={onAddToDashboard?.(WHITE_BALANCE_CONFIG)}
        />

        <CropComparisonCard
          active={viewSelections?.crop ?? 0}
          onSelect={index => onSelectView?.('crop', index)}
          onLensClick={handleLensClick}
          filters={filters}
          theme={theme}
          onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard}
        />
      </div>
    </>
  );
}
