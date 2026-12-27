import { toggleYearFilter } from '../../lib/dateFilters';
import { useId, useMemo } from 'react';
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
import { DEVELOP_KPIS } from '../../lib/developKpis';
import { hasScatterPoint, scatterBubbleNote, scatterCoverageNote } from '../../lib/scatter';
import { CROP_SCATTER_VIEWS } from '../../lib/scatterConfig';
import {
  duckdbEngine,
  type DevelopStats,
  type ExplorerRow,
  type SavedDevelopCoverage,
} from '../../lib/duckdbEngine';
import type { DevelopKpiKey, ExplorerChartConfig } from '../../types/photo';
import type { DashboardProps } from './types';
import { KpiDetail, KpiValue } from './DashboardKpi';
import { DASHBOARD_CHART_ERROR, useDashboardChart } from './useDashboardChart';
import { useDashboardQuery, type DashboardQueryStatus } from './useDashboardQuery';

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
  merged: 0,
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

function SavedDevelopToolsCard({ filters, theme, onOpenInExplorer, onAddToDashboard, coverage, summary }:
  Pick<DashboardProps, 'filters' | 'theme' | 'onOpenInExplorer' | 'onAddToDashboard'> & {
    coverage: SavedDevelopCoverage | null;
    summary: DashboardQueryStatus;
  }) {
  const config = SAVED_DEVELOP_TOOLS_CONFIG;
  const { option, loading, issue, rows } = useExplorerPreview(config, filters, theme, DASHBOARD_CHART_ERROR);
  const title = 'Saved Develop Tools';
  const hasCoverage = coverage && coverage.complete + coverage.partial > 0;
  const message = filters.media === 'videos' ? 'Saved Develop tools cover still photos.'
    : summary.loading ? 'Loading saved Develop tools…'
    : summary.failed ? 'Unable to load saved Develop tool coverage.'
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
      loading={loading}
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
  const { rows, option, loading, issue, table } = useExplorerPreview(config, filters, theme, DASHBOARD_CHART_ERROR);
  const title = 'Crop Aggressiveness by Lens';
  const hasPoints = rows.some(hasScatterPoint);
  const bubbleNote = hasPoints ? scatterBubbleNote(config, filters.media) : '';
  const media = MEDIA_NOUNS[filters.media].toLowerCase();
  const description = [
    `Top 15 lenses by cropped count with at least 10 matching ${media} per lens.`,
    table ? `Crop rate uses all matching ${media}.` : bubbleNote,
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
          emptyMessage={issue ?? (!loading && !hasPoints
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

const loadDevelop = (filters: DashboardProps['filters']) => duckdbEngine.queryDevelopStats(filters);
const loadTimeline = (filters: DashboardProps['filters']) => duckdbEngine.queryDevelopTimeline(filters);
const NO_TIMELINE: Awaited<ReturnType<typeof loadTimeline>> = [];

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
  const aiMasksId = useId();
  const mediaLabel = MEDIA_NOUNS[filters.media];
  const mediaPlural = mediaLabel.toLowerCase();
  const mediaSingular = mediaPlural.slice(0, -1);
  const oneItem = `${filters.media === 'all' ? 'An' : 'A'} ${mediaSingular}`;
  const summary = useDashboardQuery(filters, loadDevelop);
  const stats = summary.data ?? EMPTY_STATS;
  const adoption = useDashboardQuery(filters, loadTimeline);
  const timeline = adoption.data ?? NO_TIMELINE;
  const process = useDashboardChart(PROCESS_VERSION_CONFIG, filters, theme);
  const whiteBalance = useDashboardChart(WHITE_BALANCE_CONFIG, filters, theme);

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

  const handleYearClick = ({ name }: { name: string }) => {
    const yr = Number(name);
    if (!Number.isFinite(yr) || yr <= 0) return;
    onCrossFilter(toggleYearFilter(filters, yr));
  };

  const handleLensClick = (lens: string) => {
    const alreadyOnly = filters.lenses.length === 1 && filters.lenses[0] === lens;
    onCrossFilter({ lenses: alreadyOnly ? [] : [lens] });
  };

  function kpiButton(key: DevelopKpiKey, count: number, inline = false) {
    const selected = filters.developKpis.includes(key);
    const { label } = DEVELOP_KPIS[key];
    return {
      type: 'button' as const,
      className: `${inline ? 'kpi-inline-btn' : 'kpi-card'} kpi-card-btn${selected ? ' is-active' : ''}`,
      'aria-pressed': selected,
      disabled: !selected && (summary.loading || summary.failed || count === 0),
      title: selected ? `Clear ${label} filter` : `Filter to ${label}`,
      onClick: () => onCrossFilter({
        developKpis: selected ? filters.developKpis.filter(kpi => kpi !== key) : [...filters.developKpis, key],
      }),
    };
  }

  const hasRetouchData = retouchRows.some((r) => (r.metric_val ?? 0) > 0);
  const hasMergeData = mergeRows.some((r) => (r.metric_val ?? 0) > 0);

  return (
    <>
      <section className="kpi-grid" aria-label="Develop and Editing KPIs" aria-busy={summary.loading}>
        <button {...kpiButton('adjusted', stats.adjusted)}>
          <span className="kpi-label">Adjusted</span>
          <KpiValue query={summary}
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'center',
              gap: 6,
              flexWrap: 'wrap',
            }}
          >
            <span>{stats.adjusted.toLocaleString()}</span>
            {stats.total > 0 && (
              <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-muted)' }}>
                {formatPct(stats.adjusted, stats.total)}
              </span>
            )}
          </KpiValue>
          <KpiDetail query={summary} title="The Not edited filter includes Untouched and Reset photos.">
            {stats.untouched.toLocaleString()} untouched
            {stats.reset > 0 && ` · ${stats.reset.toLocaleString()} reset`}
          </KpiDetail>
        </button>

        <button {...kpiButton('cropped', stats.cropped)}>
          <span className="kpi-label">Cropped</span>
          <KpiValue query={summary}
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'center',
              gap: 6,
              flexWrap: 'wrap',
            }}
          >
            <span>{stats.cropped.toLocaleString()}</span>
            {stats.total > 0 && (
              <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-muted)' }}>
                {formatPct(stats.cropped, stats.total)}
              </span>
            )}
          </KpiValue>
          <KpiDetail query={summary}>
            {stats.avgCropPct !== null
              ? `Avg ${stats.avgCropPct.toFixed(1)}% removed`
              : 'No area data'}
          </KpiDetail>
        </button>

        <article className="kpi-card">
          <button {...kpiButton('masks', stats.masks, true)}>
            <span className="kpi-label">Masks</span>
            <KpiValue query={summary}>{stats.masks.toLocaleString()}</KpiValue>
          </button>
          <button
            {...kpiButton('ai_masks', stats.aiMasks, true)}
            aria-labelledby={`${aiMasksId}-label ${aiMasksId}-count`}
          >
            <span id={`${aiMasksId}-label`} hidden>AI Masks</span>
            <KpiDetail id={`${aiMasksId}-count`} query={summary}>{stats.aiMasks.toLocaleString()} with AI</KpiDetail>
          </button>
        </article>

        <button {...kpiButton('generative_remove', stats.generativeRemove)}>
          <span className="kpi-label">Generative Remove</span>
          <KpiValue query={summary}>{stats.generativeRemove.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{stats.retouchAny.toLocaleString()} retouched</KpiDetail>
        </button>

        <button {...kpiButton('merged', stats.merged)}>
          <span className="kpi-label">HDR Merge / Panos</span>
          <KpiValue query={summary}>{stats.merged.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}>{countLabel(stats.hdrPano, 'HDR pano')}</KpiDetail>
        </button>

        <button {...kpiButton('ai_denoise', stats.aiDenoise)}>
          <span className="kpi-label">AI Denoise</span>
          <KpiValue query={summary}>{stats.aiDenoise.toLocaleString()}</KpiValue>
          <KpiDetail query={summary} className="kpi-sub-wide">
            {stats.superRes.toLocaleString()} SR · {stats.rawDetails.toLocaleString()} Raw Details
          </KpiDetail>
        </button>

        <button {...kpiButton('hdr_edit', stats.hdrEdit)}>
          <span className="kpi-label">HDR Edit Mode</span>
          <KpiValue query={summary}>{stats.hdrEdit.toLocaleString()}</KpiValue>
          <KpiDetail query={summary} className="kpi-sub-wide">
            {stats.bw.toLocaleString()} B&amp;W · {stats.pointColor.toLocaleString()} Point Color
          </KpiDetail>
        </button>

        <button {...kpiButton('external_edit', stats.externalEdit)}>
          <span className="kpi-label">External / PS Edits</span>
          <KpiValue query={summary}>{stats.externalEdit.toLocaleString()}</KpiValue>
          <KpiDetail query={summary}
            title="Inferred from PSD format or an Edit marker in the filename. The editing app is unknown."
          >
            {filteredShare(stats.externalEdit, stats.total)}
          </KpiDetail>
        </button>
      </section>

      <div className="dashboard-grid">
        <SavedDevelopToolsCard
          filters={filters} theme={theme} onOpenInExplorer={onOpenInExplorer} onAddToDashboard={onAddToDashboard}
          coverage={stats.savedDevelopCoverage} summary={summary}
        />

        <EChartCard
          className="col-12"
          title="Develop & AI Feature Adoption by Year"
          subtitle={`Annual count of ${mediaPlural} using each develop or AI feature, grouped by capture year. Click a year to filter.`}
          option={timelineOption}
          height={340}
          loading={adoption.loading}
          emptyMessage={adoption.failed ? 'Unable to load Develop feature adoption'
            : !adoption.loading && !timeline.length ? 'No dated develop timeline data' : undefined}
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
          loading={summary.loading}
          emptyMessage={summary.failed ? 'Unable to load retouching tool usage'
            : !summary.loading && !hasRetouchData ? 'No retouching tool usage' : undefined}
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
          loading={summary.loading}
          emptyMessage={summary.failed ? 'Unable to load photo merge and AI enhance usage'
            : !summary.loading && !hasMergeData ? 'No photo merge or AI enhance usage' : undefined}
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
          option={process.option}
          height={330}
          loading={process.loading}
          emptyMessage={process.issue ?? (!process.loading && !process.rows.length ? 'No process version data' : undefined)}
          onPointClick={handleYearClick}
          onOpenInExplorer={() => onOpenInExplorer(PROCESS_VERSION_CONFIG)}
          onAddToDashboard={onAddToDashboard?.(PROCESS_VERSION_CONFIG)}
        />

        <EChartCard
          className="col-6"
          title="White Balance & Lens Corrections"
          subtitle={summary.data
            ? `${stats.profileCorrections.toLocaleString()} Profile Corr · ${stats.caRemoval.toLocaleString()} CA Removed`
            : 'Recorded white balance settings'}
          option={whiteBalance.option}
          height={330}
          loading={whiteBalance.loading}
          emptyMessage={whiteBalance.issue ?? (!whiteBalance.loading && !whiteBalance.rows.length ? 'No white balance data' : undefined)}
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
