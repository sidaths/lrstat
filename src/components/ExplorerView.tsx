import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Download, Table2 } from 'lucide-react';
import { ExplorerLimit } from './ExplorerLimit';
import { ExplorerPresets } from './ExplorerPresets';
import { findMatchingPresetIndex, getSessionExplorerPresets } from '../lib/explorerPresets';
import { EChartCard } from './EChart';
import { ActivityCalendarCard } from './ActivityCalendarCard';
import { CullingRateSwitch } from './CullingRateSwitch';
import { ChartViewEditor, ChartViewSwitch, ViewName } from './ChartViewSwitch';
import { DEFAULT_VIEW_LABELS, selectChartView } from '../lib/chartViews';
import { ExplorerTable } from './ExplorerTable';
import { PanelCard, usePanelFullscreen } from './PanelCard';
import { SearchableSelectDropdown } from './SearchableSelectDropdown';
import { defaultSeriesOrder } from '../lib/chartOptions';
import {
  BREAKDOWN_GROUPS,
  calendarBreakdownGroups,
  CHART_TYPE_GROUPS,
  dimensionGroups,
  dimensionLabel,
  DIMENSION_GROUPS,
  METRIC_GROUPS,
  primaryOrderGroups,
  seriesOrderGroups,
} from '../lib/explorerOptions';
import {
  canLimitExplorerCategories,
  canOrderExplorerSeries,
  chartIssue,
  editExplorer,
  explorerLimitTarget,
  metricIssue,
  stackScales,
  supportsBreakdown,
} from '../lib/explorerRules';
import { medianAxis, medianOption } from '../lib/medianRules';
import { metricLabel } from '../lib/metricPresentation';
import { explorerCsv } from '../lib/explorerCsv';
import { explorerPointFilters } from '../lib/explorerPointFilters';
import { EVENT_COUNTS, eventType, isActivityMetric, METRIC_DEFINITIONS } from '../lib/metrics';
import { developToolLabel } from '../lib/developToolLabels';
import { duckdbEngine, type ExplorerRow } from '../lib/duckdbEngine';
import { useExplorerPreview } from './useExplorerPreview';
import { ScatterTable } from './ScatterTable';
import { WorldPhotoCoverageCard } from './WorldPhotoCoverageCard';
import { ScatterControls, ScatterRanking } from './ScatterControls';
import type { SelectOptionGroup } from '../lib/selectDropdownState';
import { ACTIVITY_TYPES, type ActivityType } from '../types/photo';
import type {
  ExplorerChartConfig,
  GlobalFilters,
  GpsViewportBounds,
  SavedChart,
  SavedChartHeight,
  SavedChartWidth,
} from '../types/photo';

interface ExplorerViewProps {
  camera?: GpsViewportBounds | null;
  onCrossFilter: (patch: Partial<GlobalFilters>) => void;
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  config: ExplorerChartConfig;
  edited: boolean;
  onLoadPreset: (config: ExplorerChartConfig) => void;
  onChangeConfig: (config: ExplorerChartConfig) => void;
  onSaveChart: (chart: SavedChart) => Promise<boolean>;
}

const DEFAULT_SIZE = { width: 'half', height: 'half' } as const;

const EVENTS: Record<ActivityType, { label: string; hint: string }> = {
  captures: { label: 'Captures', hint: 'Analyze catalog items by capture time on the camera clock' },
  develop: { label: 'Develop', hint: 'Count recognized tool actions by edit time in UTC, excluding likely batches' },
  exports: { label: 'Exports', hint: 'Count each recorded photo export by export time in UTC, including repeats' },
};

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

function DevelopToolPicker({ tool, onChange }: { tool?: string; onChange: (key?: string) => void }) {
  const [tools, setTools] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    duckdbEngine.queryDevelopTools().then(
      keys => { if (current) setTools(keys); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, []);
  const choices = tool && !tools.includes(tool) ? [tool, ...tools] : tools;
  return (
    <div className="form-group explorer-setting-row">
      <label htmlFor="exp-develop-tool">Tool</label>
      <SearchableSelectDropdown
        id="exp-develop-tool" ariaLabel="Tool" value={tool ?? ''}
        groups={[{ id: 'tools', label: 'Develop Tools', options: [
          { value: '', label: 'All tools' },
          ...choices.map(value => ({ value, label: developToolLabel(value) })),
        ] }]}
        searchPlaceholder="Search tools..."
        onChange={key => onChange(key || undefined)}
      />
      {failed && <span role="alert">Unable to load Develop tools.</span>}
    </div>
  );
}

export function ExplorerView({
  filters,
  theme,
  config,
  camera,
  onCrossFilter,
  edited,
  onLoadPreset,
  onChangeConfig,
  onSaveChart,
}: ExplorerViewProps) {
  const [showTable, setShowTable] = useState(false);
  const presets = useMemo(() => getSessionExplorerPresets(), []);
  const activePreset = useMemo(() => findMatchingPresetIndex(config, presets), [config, presets]);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveWidth, setSaveWidth] = useState<SavedChartWidth>(DEFAULT_SIZE.width);
  const [saveHeight, setSaveHeight] = useState<SavedChartHeight>(DEFAULT_SIZE.height);
  const [baseSize, setBaseSize] = useState<Pick<SavedChart, 'width' | 'height'>>(DEFAULT_SIZE);
  const [saving, setSaving] = useState(false);
  const presetGeneration = useRef(0);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const unsaved = edited || !!saveTitle.trim() || saveWidth !== baseSize.width || saveHeight !== baseSize.height;

  function loadPreset(next: ExplorerChartConfig) {
    presetGeneration.current++;
    setShowTable(false);
    setSaveTitle('');
    setSaveWidth(DEFAULT_SIZE.width);
    setSaveHeight(DEFAULT_SIZE.height);
    setBaseSize(DEFAULT_SIZE);
    setSaveNotice(null);
    onLoadPreset(next);
  }

  const stack = stackScales(config);
  const scale = config.metric === 'count' || isActivityMetric(config.metric) ? stack : undefined;
  const {
    queryConfig, displayConfig, rows, heatCells, issue, loading, pagination, limitNote,
    scatter, table, map, calendar, option, summary, emptyMessage, measurementNote,
  } = useExplorerPreview(config, filters, theme);
  const chartHeight = config.chartType === 'heatmap' && config.yDim === 'saved_develop_tool'
    ? Math.max(440, 90 + 17 * new Set(heatCells.map(cell => cell.y_val)).size)
    : 440;
  const brands = duckdbEngine.gearBrands;
  const pointFilters = useMemo(() => explorerPointFilters(displayConfig, rows, filters, brands),
    [displayConfig, rows, filters, brands]);
  const tableToggle = useRef<HTMLButtonElement>(null);
  const fullscreen = usePanelFullscreen();
  const views = config.viewSwitch;
  const multiple = Boolean(views?.alternates.length);
  const invalidIndex = views?.alternates.findIndex(view => chartIssue(view)) ?? -1;
  const invalidName = views && invalidIndex >= 0
    ? views.labels[invalidIndex < views.active ? invalidIndex : invalidIndex + 1] : null;
  // On phones the editor sits above the preview. A change of chart can
  // remove a whole group of fields. Keep the clicked switch under the
  // pointer, without scrolling on edits in Chart Settings or history.
  const preview = useRef<HTMLDivElement>(null);
  const previousTop = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const before = previousTop.current;
    previousTop.current = undefined;
    if (before === undefined || !preview.current) return;
    const shift = preview.current.getBoundingClientRect().top - before;
    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
  }, [views?.active]);
  const viewSwitch = multiple && (
    <ChartViewSwitch config={config} onSelect={index => {
      if (!fullscreen.isFullscreen) previousTop.current = preview.current?.getBoundingClientRect().top;
      onChangeConfig(selectChartView(config, index));
    }} />
  );

  const metric = METRIC_DEFINITIONS[config.metric];
  const heatmap = config.chartType === 'heatmap';
  const worldMap = config.chartType === 'world_map';
  const clusters = config.chartType === 'gps_clusters';
  const activity = eventType(config.metric);
  const capabilities = duckdbEngine.activityCalendarCapabilities();
  const primaryLabel = scatter ? 'Group by' : heatmap ? 'X Axis Dimension' : 'Primary Dimension';
  const hasSeries = explorerLimitTarget(config) === 'series';
  const hasTools = duckdbEngine.hasCalendarDevelopTools();
  const dimensions = dimensionGroups(DIMENSION_GROUPS, config.metric, hasTools);
  const defaultOrder = defaultSeriesOrder(config.breakdownDim);
  const metrics = METRIC_GROUPS.map(group => ({
    ...group,
    options: group.options.filter(option => !stack || option.value !== 'pct').map(option => {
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
  const xLabel = dimensionLabel(config.xDim, config.metric);
  const yLabel = dimensionLabel(config.yDim, config.metric);
  const mLabel = metricLabel(displayConfig, filters.media);
  const reference = metricIssue(config, config.metric) ? undefined : medianOption(config);
  const referenceLabel = metric?.kind === 'measurement' ? metric.medianLabel
    : config.xDim === 'year' || config.xDim === 'year_month' ? 'Median Capture Date'
    : config.xDim === 'hour' ? 'Median Capture Time'
    : `Median ${xLabel.replace(/ Bucket$/, '')}`;
  const bLabel =
    config.breakdownDim === 'none'
      ? null
      : dimensionLabel(config.breakdownDim, config.metric);

  const autoTitle = calendar ? 'Activity Calendar' : clusters ? 'GPS Clusters'
    : scatter ? `${mLabel} × ${metricLabel({ ...config, metric: config.yMetric ?? 'count' }, filters.media)} by ${xLabel}`
    : config.chartType === 'heatmap'
      ? `${mLabel}: ${xLabel} × ${yLabel}`
      : bLabel && displayConfig.metric === 'pct'
        ? `${bLabel} ${mLabel}`
        : bLabel ? `${mLabel} by ${xLabel} (${bLabel})` : `${mLabel} by ${xLabel}`;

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
    const blob = new Blob([explorerCsv(displayConfig, data, filters.media)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const tool = config.developTool ? `-${config.developTool}` : '';
    a.download = `lrstat-${config.xDim}-${displayConfig.metric}${tool}.csv`;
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

  function filterFromTable(name: string) {
    const patch = pointFilters?.get(name);
    if (!patch) return undefined;
    return () => {
      // The selected row disappears as the chart and table reload.
      (tableToggle.current ?? preview.current)?.focus({ preventScroll: true });
      onCrossFilter(patch);
    };
  }

  const renderDataTable = (inline: boolean) => {
    const content = !tableRows.length && !loading ? (
      <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>{emptyMessage ?? 'No matching data'}</div>
    ) : scatter ? (
      <ScatterTable config={config} rows={tableRows} media={filters.media} label="Underlying data" loading={loading} />
    ) : (
      <ExplorerTable config={displayConfig} rows={tableRows} media={filters.media}
        label="Underlying data" pagination={pagination} filterCategory={filterFromTable} />
    );
    if (inline) return content;
    return (
      <PanelCard
        fullscreen={table ? fullscreen : undefined}
        title={`${autoTitle} — Underlying Data`}
        subtitle={scatter ? summary
          : [`${pagination.total.toLocaleString()} rows${limitNote}`, measurementNote].filter(Boolean).join(' · ')}
        headerRight={
          <>
            {table && viewSwitch}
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
      >
        {exportError && <div className="error-banner" role="alert">CSV download failed. Please retry.</div>}
        {content}
      </PanelCard>
    );
  };

  // A generated name such as "View 2" can survive removal of the first tab.
  // A pair of labels like Table / Plot does not identify the saved analysis.
  const suggestedTitle = multiple && activePreset >= 0 ? presets[activePreset].label
    : views && (multiple || !DEFAULT_VIEW_LABELS.includes(views.labels[0]))
    ? views.labels.join(' / ') : autoTitle;
  const handleSave = async () => {
    const title = saveTitle.trim() || suggestedTitle;
    const generation = presetGeneration.current;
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
    if (generation !== presetGeneration.current) return;
    if (!saved) {
      setSaveNotice(null);
      return;
    }
    setSaveTitle(current => current === saveTitle ? '' : current);
    setBaseSize({ width: saveWidth, height: saveHeight });
    setSaveNotice(`Saved "${title}" to Custom Board`);
    setTimeout(() => setSaveNotice(null), 3000);
  };

  const patch = (change: Partial<ExplorerChartConfig>) =>
    onChangeConfig(editExplorer(config, change));

  const dataActions = !clusters && (
    <>
      <button
        ref={tableToggle}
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
  );
  const rateSwitch = !scatter && (config.metric === 'pick_rate' || config.metric === 'rated_3_plus_rate') && (
    <CullingRateSwitch className="explorer-mode" label="Culling rate" metric={config.metric}
      onChange={metric => patch({ metric })} />
  );
  const colorScaling = (
    <div className="explorer-setting-row">
      <span>Color Scaling</span>
      <div className="segmented" role="group" aria-label="Color scaling mode">
        <button type="button" aria-pressed={config.colorScale !== 'linear'}
          onClick={() => patch({ colorScale: 'adaptive' })}>Adaptive</button>
        <button type="button" aria-pressed={config.colorScale === 'linear'}
          onClick={() => patch({ colorScale: 'linear' })}>Linear</button>
      </div>
    </div>
  );

  return (
    <div className="explorer-layout">
      <aside className="explorer-sidebar" aria-label="Chart configuration">
        <ExplorerPresets presets={presets} active={activePreset} unsaved={unsaved} onLoad={loadPreset} />

        <section className="card explorer-settings" aria-label="Chart Settings">
          <ChartViewEditor config={config} onChange={onChangeConfig} />
          <div
            className="explorer-fields" role="tabpanel" id="exp-view-panel"
            aria-labelledby={`exp-view-${views?.active ?? 0}`}
          >
            <div className="explorer-field-group">
              <ViewName key={views?.labels[views.active]} config={config} onChange={onChangeConfig} />
              <div className="form-group explorer-setting-row">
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
              {!calendar && !map && !scatter && (
                <div className="explorer-setting-row">
                  <span>Event type</span>
                  <div className="segmented explorer-event" role="group" aria-label="Event type">
                    {ACTIVITY_TYPES.map(key => (
                      <button type="button" key={key} aria-pressed={activity === key}
                        disabled={key !== activity && !capabilities[key]}
                        title={capabilities[key] ? EVENTS[key].hint : 'Reimport the catalog to include dated activity'}
                        onClick={() => key !== activity && patch({ metric: EVENT_COUNTS[key] })}>
                        {EVENTS[key].label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {config.metric === 'develop_actions' && (hasTools || config.developTool) && (
                <DevelopToolPicker tool={config.developTool} onChange={developTool => patch({ developTool })} />
              )}
              {calendar && (
                <div className="form-group explorer-setting-row">
                  <label htmlFor="exp-calendar-breakdown">Breakdown</label>
                  <SearchableSelectDropdown
                    id="exp-calendar-breakdown"
                    ariaLabel="Breakdown"
                    groups={calendarBreakdownGroups(config.calendarMetric === 'develop', hasTools)}
                    value={config.calendarBreakdown ?? 'auto'}
                    searchPlaceholder="Search breakdown dimensions..."
                    onChange={breakdown => patch({ calendarBreakdown: breakdown === 'auto' ? undefined : breakdown })}
                  />
                </div>
              )}
              {calendar && config.calendarPeriod?.length !== 10 && colorScaling}
            </div>

            {clusters && (
              <div className="explorer-field-group">
                <span className="card-subtitle">Each marker counts items with GPS. Zoom to split clusters. Filter view applies the visible area to the whole catalog.</span>
              </div>
            )}
            {!clusters && !calendar && <div className="explorer-field-group explorer-primary" role="group" aria-label={primaryLabel}>
              {worldMap ? (
                <div className="explorer-setting-row"><span>Primary Dimension</span>Country</div>
              ) : (
                <>
                  <div className="form-group">
                    <label htmlFor="exp-x-dim">{primaryLabel}</label>
                    <SearchableSelectDropdown
                      id="exp-x-dim"
                      ariaLabel={primaryLabel}
                      groups={dimensions}
                      value={config.xDim}
                      placeholder="Choose a dimension"
                      searchPlaceholder="Search dimensions..."
                      popoverWidth={340}
                      onChange={(xDim) => patch({ xDim })}
                    />
                  </div>
                  {canLimitExplorerCategories(config) && (
                    <ExplorerLimit config={config} target="categories" onChange={patch} />
                  )}
                  {scatter ? (
                    <ScatterRanking config={config} onChange={patch} />
                  ) : !heatmap && (
                    <div className="form-group explorer-setting-row">
                      <label htmlFor="exp-sort">Sort Order</label>
                      <SearchableSelectDropdown
                        id="exp-sort"
                        ariaLabel="Sort Order"
                        groups={primaryOrderGroups(config)}
                        value={config.sortOrder}
                        searchPlaceholder="Search sort orders..."
                        popoverWidth={310}
                        onChange={(sortOrder) => patch({ sortOrder })}
                      />
                    </div>
                  )}
                </>
              )}
            </div>}

            {heatmap ? (
              <div className="explorer-field-group explorer-y" role="group" aria-label="Y Axis Dimension">
                <div className="form-group">
                  <label htmlFor="exp-y-dim">Y Axis Dimension</label>
                  <SearchableSelectDropdown
                    id="exp-y-dim"
                    ariaLabel="Y Axis Dimension"
                    groups={dimensions}
                    value={config.yDim}
                    placeholder="Choose a dimension"
                    searchPlaceholder="Search dimensions..."
                    popoverWidth={340}
                    onChange={(yDim) => patch({ yDim })}
                  />
                </div>
              </div>
            ) : supportsBreakdown(config.chartType) && (
              <div className="explorer-field-group explorer-breakdown" role="group" aria-label="Breakdown">
                <div className="form-group">
                  <label htmlFor="exp-breakdown">Breakdown</label>
                  <SearchableSelectDropdown
                    id="exp-breakdown"
                    ariaLabel="Breakdown"
                    groups={dimensionGroups(BREAKDOWN_GROUPS, config.metric, hasTools)}
                    value={config.breakdownDim}
                    placeholder="Choose a dimension"
                    searchPlaceholder="Search breakdown dimensions..."
                    popoverWidth={340}
                    onChange={(breakdownDim) => patch({ breakdownDim })}
                  />
                </div>
                {hasSeries && <ExplorerLimit config={config} target="series" onChange={patch} />}
                {canOrderExplorerSeries(config) && (
                  <div className="form-group explorer-setting-row">
                    <label htmlFor="exp-series-order">Series Order</label>
                    <SearchableSelectDropdown
                      id="exp-series-order"
                      ariaLabel="Series Order"
                      groups={seriesOrderGroups(config.breakdownDim)}
                      value={config.seriesOrder ?? defaultOrder}
                      searchable={false}
                      popoverWidth={220}
                      onChange={order => patch({ seriesOrder: order === defaultOrder ? undefined : order })}
                    />
                  </div>
                )}
              </div>
            )}

            {scatter ? (
              <ScatterControls config={config} media={filters.media} onChange={patch} />
            ) : !clusters && !calendar && (activity === 'captures' || heatmap || worldMap) &&
            <div className="explorer-field-group explorer-metric" role="group" aria-label="Metric">
              {(activity === 'captures' || worldMap) && <div className="form-group">
                <label htmlFor="exp-metric">Metric</label>
                <SearchableSelectDropdown
                  id="exp-metric"
                  ariaLabel="Metric"
                  groups={metrics}
                  value={config.metric}
                  searchPlaceholder="Search metrics..."
                  popoverWidth={340}
                  onChange={(metric) => patch({ metric })}
                />
              </div>}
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
              {(heatmap || worldMap) && colorScaling}
            </div>}

            {!clusters && !calendar && <div className="explorer-field-group explorer-missing" role="group" aria-label="Missing values">
              <label className="filter-toggle">
                <input
                  type="checkbox"
                  checked={config.hideUnknown}
                  onChange={(e) => patch({ hideUnknown: e.target.checked })}
                />
                <span>{config.showUnknownBreakdown ? 'Hide Unknown / Empty Categories' : 'Hide Unknown / Empty'}</span>
              </label>
              {hasSeries && (
                <label className="filter-toggle">
                  <input
                    type="checkbox"
                    checked={config.showUnknownBreakdown ?? false}
                    onChange={(e) => patch({ showUnknownBreakdown: e.target.checked || undefined })}
                  />
                  <span>Keep Unknown in the breakdown</span>
                </label>
              )}
            </div>}
          </div>
        </section>
      </aside>

      <div className="explorer-preview" ref={preview} tabIndex={-1}>
        {issue && !map && (multiple || fullscreen.isFullscreen ? (
          <PanelCard title={autoTitle} fullscreen={fullscreen} headerRight={viewSwitch}>
            <div className="error-banner" role="status">{issue}</div>
          </PanelCard>
        ) : <div className="error-banner" role="status">{issue}</div>)}
        {map && (
          <WorldPhotoCoverageCard
            filters={filters} theme={theme} title={autoTitle} height={440}
            mode={clusters ? 'gps' : 'choropleth'} camera={camera}
            countryConfig={issue ? undefined : displayConfig} countryRows={rows}
            countryLoading={loading} countryIssue={issue}
            fullscreen={fullscreen} onCrossFilter={onCrossFilter}
            headerRight={(rateSwitch || viewSwitch) && <>{rateSwitch}{viewSwitch}</>}
            cornerActions={!issue && dataActions}
            renderDataTable={showTable && !clusters && !issue ? renderDataTable : undefined}
          />
        )}
        {calendar && (
          <ActivityCalendarCard config={config} filters={filters} theme={theme} title={autoTitle}
            fullscreen={fullscreen} headerRight={viewSwitch} onChange={patch} onCrossFilter={onCrossFilter} />
        )}
        {!issue && !map && !table && !calendar && (
          <EChartCard
            fullscreen={fullscreen}
            title={autoTitle}
            subtitle={pointFilters?.size ? `${summary} · Select a bar or use the data table to filter` : summary}
            option={option}
            barFilter={{
              canSelect: name => !!pointFilters?.has(name),
              select: name => {
                const patch = pointFilters?.get(name);
                if (patch) onCrossFilter(patch);
              },
            }}
            renderDataTable={showTable ? renderDataTable : undefined}
            height={chartHeight}
            className="col-12"
            loading={loading}
            emptyMessage={emptyMessage}
            headerRight={
              <>
                {scale && (
                  <div className="explorer-mode" role="group" aria-label="Stack scale">
                    <button type="button" aria-pressed={config.chartType === scale.count}
                      title="Show counts in each bar" onClick={() => patch({ chartType: scale.count })}>Count</button>
                    <button type="button" aria-pressed={config.chartType === scale.share}
                      title="Share within each bar" onClick={() => patch({ chartType: scale.share })}>100%</button>
                  </div>
                )}
                {rateSwitch}
                {viewSwitch}
                {dataActions}
              </>
            }
          />
        )}

        {!issue && table && renderDataTable(false)}

        <section className="card explorer-save" aria-label="Save to Custom Board">
          <div className="explorer-panel-header">
            <h3>Save to Custom Board</h3>
            {multiple && views && (
              <span className="explorer-shared">
                {views.labels.length === 2 ? 'Both' : `All ${views.labels.length}`} views share this title and size.
              </span>
            )}
          </div>
          <div className="explorer-save-fields">
            <div className="form-group">
              <label htmlFor="exp-save-title">Card title</label>
              <input
                id="exp-save-title"
                type="text"
                placeholder={suggestedTitle}
                value={saveTitle}
                onChange={(e) => setSaveTitle(e.target.value)}
              />
            </div>
            <div className="explorer-card-size">
              <SearchableSelectDropdown
                id="exp-save-width"
                ariaLabel="Saved card width"
                groups={SAVE_WIDTH_GROUPS}
                value={saveWidth}
                searchable={false}
                popoverWidth={180}
                onChange={setSaveWidth}
              />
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
              disabled={saving || Boolean(issue || invalidName)}
              onClick={handleSave}
            >
              <BookmarkPlus size={14} aria-hidden="true" />
              <span>Save</span>
            </button>
          </div>
          {views && invalidName && (
            <small role="alert">Check {invalidName} before saving. {chartIssue(views.alternates[invalidIndex])}</small>
          )}
          {saveNotice && <span className="explorer-save-notice" role="status">{saveNotice}</span>}
        </section>
      </div>
    </div>
  );
}
