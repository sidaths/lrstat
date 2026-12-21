import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BarChartHorizontal,
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  Download,
  Grid2x2,
  PieChart,
  Table2,
  TrendingUp,
} from 'lucide-react';
import { buildExplorerCardOptions, EChartCard } from './EChart';
import { CullingRateSwitch } from './CullingRateSwitch';
import { ExplorerTable } from './ExplorerTable';
import { PanelCard } from './PanelCard';
import { SearchableSelectDropdown } from './SearchableSelectDropdown';
import { formatChartDataSummary } from '../lib/chartOptions';
import {
  BREAKDOWN_GROUPS,
  CHART_TYPE_GROUPS,
  DIMENSION_GROUPS,
  DIMENSION_LABELS,
  METRIC_GROUPS,
  SORT_ORDER_GROUPS,
} from '../lib/explorerOptions';
import {
  canLimitExplorerCategories,
  editExplorer,
  explorerLimitTarget,
  metricIssue,
  supportsBreakdown,
} from '../lib/explorerRules';
import {
  findMatchingPresetIndex,
  getSessionExplorerPresets,
  isPresetActive,
  paginatePresets,
  PRESETS_PER_PAGE,
} from '../lib/explorerPresets';
import { medianAxis, medianOption } from '../lib/medianRules';
import { countUnit, denominatorScope, metricLabel } from '../lib/metricPresentation';
import { formatMetricCell, METRIC_DEFINITIONS } from '../lib/metrics';
import { duckdbEngine, type ExplorerRow } from '../lib/duckdbEngine';
import { useExplorerData } from './useExplorerData';
import {
  getPresetChartTone,
  type SelectOptionGroup,
} from '../lib/selectDropdownState';
import type {
  ChartKind,
  ExplorerChartConfig,
  GlobalFilters,
  SavedChart,
  SavedChartHeight,
  SavedChartWidth,
} from '../types/photo';

interface ExplorerViewProps {
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  config: ExplorerChartConfig;
  onChangeConfig: (config: ExplorerChartConfig) => void;
  onSaveChart: (chart: SavedChart) => Promise<boolean>;
}

const SAVE_WIDTH_GROUPS: SelectOptionGroup<SavedChartWidth>[] = [
  {
    id: 'width',
    label: 'Card Width',
    options: [
      { value: 'third', label: '1/3 Width' },
      { value: 'half', label: '1/2 Width' },
      { value: 'two_thirds', label: '2/3 Width' },
      { value: 'full', label: 'Full Width' },
    ],
  },
];

const SAVE_HEIGHT_GROUPS: SelectOptionGroup<SavedChartHeight>[] = [
  {
    id: 'height',
    label: 'Card Height',
    options: [
      { value: 'half', label: '1/2 Height' },
      { value: 'full', label: 'Full Height' },
    ],
  },
];

function renderPresetIcon(chartType: ChartKind) {
  switch (chartType) {
    case 'heatmap':
      return <Grid2x2 size={11} aria-hidden="true" />;
    case 'hbar':
    case 'stacked_hbar':
    case 'stacked_hbar_100':
      return <BarChartHorizontal size={11} aria-hidden="true" />;
    case 'line':
    case 'area':
      return <TrendingUp size={11} aria-hidden="true" />;
    case 'pie':
    case 'treemap':
    case 'world_map':
      return <PieChart size={11} aria-hidden="true" />;
    case 'table':
      return <Table2 size={11} aria-hidden="true" />;
    default:
      return <BarChart3 size={11} aria-hidden="true" />;
  }
}

const RANGE_KEYS = [
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
];

interface ExplorerLimitProps {
  id: string;
  target: NonNullable<ReturnType<typeof explorerLimitTarget>>;
  mode: 'all' | 'count' | 'percentile';
  countValue: number;
  percentileValue: number;
  allowAll?: boolean;
  labelPrefix?: string;
  modeGroupLabel: string;
  onModeChange: (mode: 'all' | 'count' | 'percentile') => void;
  onCommit: (value: number) => void;
}

function ExplorerLimit({
  id,
  target,
  mode,
  countValue,
  percentileValue,
  allowAll = false,
  labelPrefix,
  modeGroupLabel,
  onModeChange,
  onCommit,
}: ExplorerLimitProps) {
  const percentile = mode === 'percentile';
  const isAll = mode === 'all';
  const value = percentile ? percentileValue : countValue;
  const [preview, setPreview] = useState<number>();
  const gesture = useRef<'pointer' | 'keyboard' | 'cancelled' | null>(null);
  const shown = preview ?? value;

  // Preview locally so one drag or held key leads to one query and one
  // history entry. A release after Back must never overwrite that entry.
  useEffect(() => {
    const discard = () => {
      if (gesture.current) gesture.current = 'cancelled';
      setPreview(undefined);
    };
    window.addEventListener('popstate', discard);
    window.addEventListener('hashchange', discard);
    return () => {
      window.removeEventListener('popstate', discard);
      window.removeEventListener('hashchange', discard);
    };
  }, []);

  function commit(next: number) {
    if (next !== value) onCommit(next);
  }

  function finish() {
    if (gesture.current && gesture.current !== 'cancelled' && preview !== undefined) commit(preview);
    gesture.current = null;
    setPreview(undefined);
  }

  return (
    <div className="form-group">
      <div style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6,
      }}>
        {isAll ? (
          <span style={{ fontSize: 12, fontWeight: 600 }}>
            {labelPrefix ?? `Top N ${target}`} (All)
          </span>
        ) : (
          <label htmlFor={id}>
            {percentile
              ? labelPrefix
                ? `Top Percentile ${target} (${shown}%, max 50)`
                : `Top Percentile (${shown}%, max 50)`
              : `Top N ${target} (${shown})`}
          </label>
        )}
        <div className="segmented" role="group" aria-label={modeGroupLabel}>
          {allowAll && (
            <button type="button" aria-pressed={isAll} onClick={() => onModeChange('all')}>
              All
            </button>
          )}
          <button type="button" aria-pressed={mode === 'count'} onClick={() => onModeChange('count')}>
            Top N
          </button>
          <button
            type="button"
            aria-pressed={percentile}
            onClick={() => onModeChange('percentile')}
          >
            Percentile
          </button>
        </div>
      </div>
      {!isAll && (
        <input
          id={id}
          type="range"
          min={percentile ? 50 : target === 'series' ? 2 : 1}
          max={percentile ? 99 : 50}
          value={shown}
          onPointerDown={() => { gesture.current = 'pointer'; }}
          onPointerUp={finish}
          onPointerCancel={() => { gesture.current = null; setPreview(undefined); }}
          onKeyDown={e => {
            if (!e.repeat && !e.altKey && !e.metaKey && !e.ctrlKey && RANGE_KEYS.includes(e.key)) {
              gesture.current = 'keyboard';
            }
          }}
          onKeyUp={e => { if (RANGE_KEYS.includes(e.key)) finish(); }}
          onBlur={finish}
          onChange={e => {
            const next = e.currentTarget.valueAsNumber;
            if (!gesture.current) commit(next);
            else if (gesture.current !== 'cancelled') setPreview(next);
          }}
        />
      )}
      {percentile && (
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          Targets {shown}% coverage (up to 50 {target})
        </span>
      )}
    </div>
  );
}

function countStack({ metric, chartType, xDim, breakdownDim }: ExplorerChartConfig) {
  if (metric !== 'count' || breakdownDim === 'none' || breakdownDim === xDim) return;
  if (chartType === 'stacked_bar' || chartType === 'stacked_bar_100') {
    return { count: 'stacked_bar', share: 'stacked_bar_100' } as const;
  }
  if (chartType === 'stacked_hbar' || chartType === 'stacked_hbar_100') {
    return { count: 'stacked_hbar', share: 'stacked_hbar_100' } as const;
  }
}

export function ExplorerView({
  filters,
  theme,
  config,
  onChangeConfig,
  onSaveChart,
}: ExplorerViewProps) {
  const [showTable, setShowTable] = useState(false);
  const presets = useMemo(() => getSessionExplorerPresets(), []);
  // Recompute against this tab's shuffle on entry, without fighting manual paging.
  const [presetPage, setPresetPage] = useState(() =>
    Math.floor(Math.max(0, findMatchingPresetIndex(config, presets)) / PRESETS_PER_PAGE)
  );
  const pagedPresets = useMemo(
    () => paginatePresets(presets, presetPage, PRESETS_PER_PAGE),
    [presets, presetPage]
  );
  const [saveTitle, setSaveTitle] = useState('');
  const [saveWidth, setSaveWidth] = useState<SavedChartWidth>('half');
  const [saveHeight, setSaveHeight] = useState<SavedChartHeight>('half');
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // A 100% stack rescales the same underlying counts for display. Keep
  // the original chart type in the URL, the chart and the saved card.
  const scale = countStack(config);
  const queryChartType = scale?.count ?? config.chartType;
  const queryConfig = useMemo<ExplorerChartConfig>(
    () => ({
      chartType: queryChartType,
      xDim: config.xDim,
      yDim: config.yDim,
      breakdownDim: config.breakdownDim,
      metric: config.metric,
      median: config.median,
      topN: config.topN,
      topMode: config.topMode,
      topPercentile: config.topPercentile,
      xTopN: config.xTopN,
      xTopMode: config.xTopMode,
      xTopPercentile: config.xTopPercentile,
      sortOrder: config.sortOrder,
      hideUnknown: config.hideUnknown,
      showUnknownBreakdown: config.showUnknownBreakdown,
    }),
    [
      queryChartType,
      config.xDim,
      config.yDim,
      config.breakdownDim,
      config.metric,
      config.median,
      config.topN,
      config.topMode,
      config.topPercentile,
      config.xTopN,
      config.xTopMode,
      config.xTopPercentile,
      config.sortOrder,
      config.hideUnknown,
      config.showUnknownBreakdown,
    ]
  );

  const { rows, heatCells, issue, loading, pagination, limitNote } = useExplorerData(queryConfig, filters);

  const metric = METRIC_DEFINITIONS[config.metric];
  const limitTarget = metric?.kind === 'running' && config.breakdownDim === 'none'
    ? null : explorerLimitTarget(config);
  const metrics = METRIC_GROUPS.map(group => ({
    ...group,
    options: group.options.map(option => {
      const reason = metricIssue(config, option.value);
      const label = metricLabel({ ...config, metric: option.value }, filters.media);
      return reason ? { ...option, label, disabled: true, description: reason } : { ...option, label };
    }),
  }));
  if (!metric) {
    metrics.unshift({
      id: 'unavailable', label: 'Unavailable',
      options: [{ value: config.metric, label: 'Choose a metric', disabled: true }],
    });
  }
  const xLabel = DIMENSION_LABELS.get(config.xDim) ?? config.xDim;
  const yLabel = DIMENSION_LABELS.get(config.yDim) ?? config.yDim;
  const mLabel = metricLabel(config, filters.media);
  const reference = metricIssue(config, config.metric) ? undefined : medianOption(config);
  const referenceLabel = metric?.kind === 'measurement' ? metric.medianLabel
    : config.xDim === 'year' || config.xDim === 'year_month' ? 'Median Capture Date'
    : config.xDim === 'hour' ? 'Median Capture Time'
    : `Median ${xLabel.replace(/ Bucket$/, '')}`;
  const bLabel =
    config.breakdownDim === 'none'
      ? null
      : DIMENSION_LABELS.get(config.breakdownDim) ?? config.breakdownDim;

  const autoTitle =
    config.chartType === 'heatmap'
      ? `${mLabel}: ${xLabel} × ${yLabel}`
      : bLabel && metric?.kind === 'share'
        ? `${bLabel} ${mLabel}`
        : bLabel ? `${mLabel} by ${xLabel} (${bLabel})` : `${mLabel} by ${xLabel}`;

  const chartOptions = useMemo(
    () => issue ? { option: {} } : buildExplorerCardOptions({ ...config, media: filters.media }, rows, heatCells, theme),
    [config, filters.media, heatCells, rows, theme, issue]
  );

  const tableRows = useMemo(
    () => config.chartType === 'heatmap'
      ? heatCells.map(({ y_val, ...cell }) => ({ ...cell, series_val: y_val }))
      : rows,
    [config.chartType, heatCells, rows]
  );

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const exportId = useRef(0);
  useEffect(() => {
    setExporting(false);
    setExportError(false);
    return () => { exportId.current++; };
  }, [queryConfig, filters]);

  const downloadCsv = (data: readonly ExplorerRow[]) => {
    const header = [
      'x_value', 'series', 'metric_value', 'row_count', 'count_unit',
      'eligible_count', 'denominator_count', 'denominator_scope',
    ].join(',');
    const unit = countUnit(config, filters.media);
    const scope = denominatorScope(config);
    const lines = data.map((r) =>
      [
        `"${r.x_val.replace(/"/g, '""')}"`,
        `"${r.series_val.replace(/"/g, '""')}"`,
        formatMetricCell(r.metric_val, 'csv'),
        r.row_count,
        unit,
        r.eligible_count,
        scope === 'group' ? r.row_count : r.denominator_count,
        scope,
      ].join(',')
    );
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lrstat-${config.xDim}-${config.metric}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = async () => {
    // Charts and one-page tables already have the full result. Larger
    // standalone tables fetch the unpaged groups only for a download.
    if (pagination.total === tableRows.length) return downloadCsv(tableRows);
    const id = ++exportId.current;
    setExporting(true);
    setExportError(false);
    try {
      const all = await duckdbEngine.queryExplorer(queryConfig, filters);
      if (exportId.current === id) downloadCsv(all);
    } catch {
      if (exportId.current === id) setExportError(true);
    } finally {
      if (exportId.current === id) setExporting(false);
    }
  };

  const renderDataTable = (inline: boolean) => {
    const table = !tableRows.length && !loading ? (
      <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>No matching data</div>
    ) : (
      <ExplorerTable config={config} rows={tableRows} media={filters.media}
        label="Underlying data" pagination={pagination} />
    );
    if (inline) return table;
    return (
      <PanelCard
        title={`${autoTitle} — Underlying Data`}
        subtitle={`${pagination.total.toLocaleString()} rows${limitNote}`}
        headerRight={
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={exporting || loading || !tableRows.length}
            onClick={handleExportCsv}
            title={exporting ? 'Preparing CSV…' : 'Download all result rows as CSV'}
            aria-label="Download underlying data as CSV"
          >
            <Download size={14} aria-hidden="true" />
          </button>
        }
      >
        {exportError && <div className="error-banner" role="alert">CSV download failed. Please retry.</div>}
        {table}
      </PanelCard>
    );
  };

  const handleSave = async () => {
    const title = saveTitle.trim() || autoTitle;
    setSaving(true);
    const saved = await onSaveChart({
      id: `chart-${crypto.getRandomValues(new Uint32Array(2)).join('-')}`,
      title,
      width: saveWidth,
      height: saveHeight,
      config: { ...config },
      createdAt: new Date().toISOString(),
    });
    setSaving(false);
    if (!saved) {
      setSaveNotice(null);
      return;
    }
    setSaveTitle(current => current === saveTitle ? '' : current);
    setSaveNotice(`Saved "${title}" to Custom Board`);
    setTimeout(() => setSaveNotice(null), 3000);
  };

  const patch = (change: Partial<ExplorerChartConfig>) =>
    onChangeConfig(editExplorer(config, change));

  return (
    <div className="explorer-layout">
      <aside className="explorer-sidebar" aria-label="Chart configuration">
        <div className="form-group">
          <div className="preset-header">
            <label>Quick Presets</label>
            {pagedPresets.totalPages > 1 && (
              <div className="preset-pager" role="navigation" aria-label="Preset pages">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm chart-legend-pager-btn"
                  disabled={pagedPresets.page <= 0}
                  onClick={() => setPresetPage((p) => Math.max(0, p - 1))}
                  aria-label="Previous preset page"
                >
                  <ChevronLeft size={13} aria-hidden="true" />
                </button>
                <span className="chart-legend-pager-label" aria-live="polite">
                  {pagedPresets.page + 1} / {pagedPresets.totalPages}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm chart-legend-pager-btn"
                  disabled={pagedPresets.page >= pagedPresets.totalPages - 1}
                  onClick={() =>
                    setPresetPage((p) => Math.min(pagedPresets.totalPages - 1, p + 1))
                  }
                  aria-label="Next preset page"
                >
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
          <div className="preset-list">
            {pagedPresets.items.map((p) => {
              const isActive = isPresetActive(config, p);
              return (
                <button
                  key={p.label}
                  type="button"
                  className={`preset-chip${isActive ? ' is-active' : ''}`}
                  data-tone={getPresetChartTone(p.config.chartType)}
                  aria-pressed={isActive}
                  onClick={() => onChangeConfig(p.config)}
                >
                  {renderPresetIcon(p.config.chartType)}
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="exp-chart-type">Chart Type</label>
          <SearchableSelectDropdown
            id="exp-chart-type"
            ariaLabel="Chart Type"
            groups={CHART_TYPE_GROUPS}
            value={config.chartType}
            searchPlaceholder="Search chart types..."
            popoverWidth={330}
            onChange={(chartType) => patch({ chartType })}
          />
        </div>

        {config.chartType !== 'world_map' ? (
          <div className="form-group">
            <label htmlFor="exp-x-dim">
              {config.chartType === 'heatmap' ? 'X Axis Dimension' : 'Primary Dimension (X)'}
            </label>
            <SearchableSelectDropdown
              id="exp-x-dim"
              ariaLabel={config.chartType === 'heatmap' ? 'X Axis Dimension' : 'Primary Dimension (X)'}
              groups={DIMENSION_GROUPS}
              value={config.xDim}
              placeholder="Choose a dimension"
              searchPlaceholder="Search dimensions..."
              popoverWidth={340}
              onChange={(xDim) => patch({ xDim })}
            />
          </div>
        ) : <span>Dimension · Country</span>}

        {config.chartType === 'heatmap' ? (
          <div className="form-group">
            <label htmlFor="exp-y-dim">Y Axis Dimension</label>
            <SearchableSelectDropdown
              id="exp-y-dim"
              ariaLabel="Y Axis Dimension"
              groups={DIMENSION_GROUPS}
              value={config.yDim}
              placeholder="Choose a dimension"
              searchPlaceholder="Search dimensions..."
              popoverWidth={340}
              onChange={(yDim) => patch({ yDim })}
            />
          </div>
        ) : supportsBreakdown(config.chartType) && (
          <div className="form-group">
            <label htmlFor="exp-breakdown">Breakdown / Color By</label>
            <SearchableSelectDropdown
              id="exp-breakdown"
              ariaLabel="Breakdown / Color By"
              groups={BREAKDOWN_GROUPS}
              value={config.breakdownDim}
              placeholder="Choose a dimension"
              searchPlaceholder="Search breakdown dimensions..."
              popoverWidth={340}
              onChange={(breakdownDim) => patch({ breakdownDim })}
            />
          </div>
        )}

        <div className="form-group">
          <label htmlFor="exp-metric">Metric (Y)</label>
          <SearchableSelectDropdown
            id="exp-metric"
            ariaLabel="Metric (Y)"
            groups={metrics}
            value={config.metric}
            searchPlaceholder="Search metrics..."
            popoverWidth={340}
            onChange={(metric) => patch({ metric })}
          />
        </div>

        {reference && (
          <label
            className="filter-toggle"
            title={reference === 'y'
              ? 'Use individual photo readings across the series.'
              : 'Use the distribution of photos along the X axis.'}
          >
            <input
              id="exp-median"
              type="checkbox"
              checked={medianAxis(config) === reference}
              onChange={event => patch({ median: event.target.checked ? reference : 'off' })}
            />
            <span>{referenceLabel} · {reference === 'x' ? 'vertical' : 'horizontal'} line</span>
          </label>
        )}

        {(config.chartType === 'heatmap' || config.chartType === 'world_map') && (
          <div className="form-group">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <label>Color Scaling</label>
              <div className="segmented" role="group" aria-label="Color scaling mode">
                <button
                  type="button"
                  aria-pressed={config.colorScale !== 'linear'}
                  onClick={() => patch({ colorScale: 'adaptive' })}
                >
                  Adaptive
                </button>
                <button
                  type="button"
                  aria-pressed={config.colorScale === 'linear'}
                  onClick={() => patch({ colorScale: 'linear' })}
                >
                  Linear
                </button>
              </div>
            </div>
          </div>
        )}

        {config.chartType !== 'heatmap' && config.chartType !== 'world_map' && (
          <div className="form-group">
            <label htmlFor="exp-sort">Sort Order</label>
            <SearchableSelectDropdown
              id="exp-sort"
              ariaLabel="Sort Order"
              groups={metric?.kind === 'running' ? [SORT_ORDER_GROUPS[1]] : SORT_ORDER_GROUPS}
              value={config.sortOrder}
              searchPlaceholder="Search sort orders..."
              popoverWidth={310}
              onChange={(sortOrder) => patch({ sortOrder })}
            />
          </div>
        )}

        {limitTarget === 'series' && canLimitExplorerCategories(config) && (
          <ExplorerLimit
            id="exp-x-topn"
            target="categories"
            allowAll
            labelPrefix="Primary (X) categories"
            modeGroupLabel="Category limit mode"
            mode={config.xTopMode === 'percentile' ? 'percentile' : config.xTopN !== undefined ? 'count' : 'all'}
            countValue={config.xTopN ?? 15}
            percentileValue={config.xTopPercentile ?? 90}
            onModeChange={(nextMode) => {
              if (nextMode === 'all') {
                patch({ xTopN: undefined, xTopMode: undefined, xTopPercentile: undefined });
              } else if (nextMode === 'percentile') {
                patch({ xTopMode: 'percentile', xTopPercentile: config.xTopPercentile ?? 90, xTopN: undefined });
              } else {
                patch({ xTopMode: 'count', xTopN: config.xTopN ?? 15, xTopPercentile: undefined });
              }
            }}
            onCommit={(next) =>
              patch(
                config.xTopMode === 'percentile'
                  ? { xTopPercentile: next }
                  : { xTopN: next }
              )
            }
          />
        )}

        {limitTarget && (
          <ExplorerLimit
            id="exp-topn"
            target={limitTarget}
            allowAll={limitTarget === 'categories'}
            modeGroupLabel={limitTarget === 'categories' ? 'Category limit mode' : 'Series limit mode'}
            mode={config.topMode ?? 'count'}
            countValue={config.topN}
            percentileValue={config.topPercentile ?? 90}
            onModeChange={(nextMode) => {
              if (nextMode === 'percentile') {
                patch({ topMode: 'percentile', topPercentile: config.topPercentile ?? 90 });
              } else {
                patch({ topMode: nextMode });
              }
            }}
            onCommit={(next) =>
              patch(
                config.topMode === 'percentile'
                  ? { topPercentile: next }
                  : { topN: next }
              )
            }
          />
        )}

        <label className="filter-toggle">
          <input
            type="checkbox"
            checked={config.hideUnknown}
            onChange={(e) => patch({ hideUnknown: e.target.checked })}
          />
          <span>{config.showUnknownBreakdown ? 'Hide Unknown / Empty Categories' : 'Hide Unknown / Empty'}</span>
        </label>
        {limitTarget === 'series' && (
          <label className="filter-toggle">
            <input
              type="checkbox"
              checked={config.showUnknownBreakdown ?? false}
              onChange={(e) => patch({ showUnknownBreakdown: e.target.checked || undefined })}
            />
            <span>Keep Unknown in the breakdown</span>
          </label>
        )}

        <hr style={{ border: 0, borderBlockStart: '1px solid var(--border-subtle)', inlineSize: '100%' }} />

        <div className="form-group">
          <label htmlFor="exp-save-title">Save to Custom Board</label>
          <input
            id="exp-save-title"
            type="text"
            placeholder={autoTitle}
            value={saveTitle}
            onChange={(e) => setSaveTitle(e.target.value)}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBlockStart: 4 }}>
            <div style={{ flex: '1 1 130px', minInlineSize: 0 }}>
              <SearchableSelectDropdown
                id="exp-save-width"
                ariaLabel="Saved card width"
                groups={SAVE_WIDTH_GROUPS}
                value={saveWidth}
                searchable={false}
                popoverWidth={180}
                onChange={setSaveWidth}
              />
            </div>
            <div style={{ flex: '1 1 130px', minInlineSize: 0 }}>
              <SearchableSelectDropdown
                id="exp-save-height"
                ariaLabel="Saved card height"
                groups={SAVE_HEIGHT_GROUPS}
                value={saveHeight}
                searchable={false}
                popoverWidth={180}
                onChange={setSaveHeight}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || Boolean(issue)}
              onClick={handleSave}
              style={{ flex: '1 0 100%' }}
            >
              <BookmarkPlus size={14} aria-hidden="true" />
              <span>Save</span>
            </button>
          </div>
          {saveNotice && (
            <span style={{ fontSize: 12, color: 'var(--success)' }}>{saveNotice}</span>
          )}
        </div>
      </aside>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minInlineSize: 0 }}>
        {issue && <div className="error-banner" role="status">{issue}</div>}
        {!issue && config.chartType !== 'table' && (
          <EChartCard
            title={autoTitle}
            subtitle={formatChartDataSummary(config, rows, heatCells) + limitNote}
            {...chartOptions}
            renderDataTable={showTable ? renderDataTable : undefined}
            height={saveHeight === 'full' ? 680 : 440}
            className="col-12"
            loading={loading}
            emptyMessage={tableRows.length === 0 && !loading ? 'No matching data' : undefined}
            headerRight={
              <>
                {scale && (
                  <div className="segmented" role="group" aria-label="Stack scale">
                    <button type="button" aria-pressed={config.chartType === scale.count}
                      onClick={() => patch({ chartType: scale.count })}>Count</button>
                    <button type="button" aria-pressed={config.chartType === scale.share}
                      title="Share within each bar" onClick={() => patch({ chartType: scale.share })}>100%</button>
                  </div>
                )}
                {(config.metric === 'pick_rate' || config.metric === 'rated_3_plus_rate') && (
                  <CullingRateSwitch label="Culling rate" metric={config.metric} onChange={metric => patch({ metric })} />
                )}
                <button
                  type="button"
                  className={`btn btn-ghost btn-sm${showTable ? ' is-active' : ''}`}
                  onClick={() => setShowTable((s) => !s)}
                  aria-pressed={showTable}
                  title={showTable ? 'Hide data table' : 'Show data table'}
                  aria-label={showTable ? 'Hide underlying data table' : 'Show underlying data table'}
                >
                  <Table2 size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={exporting || loading || !tableRows.length}
                  onClick={handleExportCsv}
                  title={exporting ? 'Preparing CSV…' : 'Download all result rows as CSV'}
                  aria-label="Download underlying data as CSV"
                >
                  <Download size={14} aria-hidden="true" />
                </button>
              </>
            }
          />
        )}

        {!issue && config.chartType === 'table' && renderDataTable(false)}
      </div>
    </div>
  );
}
