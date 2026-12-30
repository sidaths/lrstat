import { CardFilters, FixedFilterScope, useEffectiveCardFilters } from './CardFilters';
import { canCrossFilterCard, changeFixedFilterGroup, readCardFilters, resolveCardFilters } from '../lib/cardFilters';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Camera, Download, SlidersHorizontal, Table2, Upload } from 'lucide-react';
import { ExplorerLimit } from './ExplorerLimit';
import { ExplorerTableColumns } from './ExplorerTableColumns';
import { ExplorerPresets } from './ExplorerPresets';
import { focusChartHeading } from './chartNavigation';
import {
  explorerPresetConfig, findMatchingPresetIndex, getSessionExplorerPresets, STARTING_EXPLORER_CONFIGS,
} from '../lib/explorerPresets';
import { EChartCard } from './EChart';
import { ActivityDates } from './ActivityDates';
import { ActivityCalendarCard } from './ActivityCalendarCard';
import { DashboardSelect } from './DashboardSelect';
import { CULLING_RATE_LABELS, CullingRateSwitch } from './CullingRateSwitch';
import { STACK_SCALE_LABELS } from './dashboards/DashboardScaleSwitch';
import { ThresholdSelect } from './ThresholdSelect';
import { EXCLUDE_UNRATED_LABEL, EXCLUDE_UNRATED_SHORT_LABEL, ExcludeUnratedToggle } from './ExcludeUnratedToggle';
import { ChartControlPlacement, ChartPopulationControls, ChartPopulationControlWidths } from './ChartPopulationControls';
import { findChartAction, type ChartAction } from './ChartActions';
import { ChartViewEditor, ChartViewSwitch, ViewName } from './ChartViewSwitch';
import {
  DashboardDestinationFields, newDashboardChart, useDashboardDestination,
  type CreateDashboardForChart, type DashboardDestination,
} from './DashboardDestination';
import { DEFAULT_VIEW_LABELS, refitExplorerCalendars, selectChartView } from '../lib/chartViews';
import { filterKey } from '../lib/urlState';
import { EXPLORER_TABLE_MAX_HEIGHT, ExplorerTable } from './ExplorerTable';
import { DevelopToolTable } from './DevelopToolTable';
import { PanelCard, usePanelFullscreen } from './PanelCard';
import { SearchableSelectDropdown } from './SearchableSelectDropdown';
import { calendarPeriodLabel, DEFAULT_CALENDAR_BREAKDOWNS } from '../lib/activityCalendar';
import { defaultSeriesOrder } from '../lib/chartOptions';
import { isParameterAveragesTable, PARAMETER_AVERAGES_TITLE } from '../lib/parameterAverages';
import {
  BREAKDOWN_GROUPS,
  DEFAULT_EXPLORER_CONFIG,
  DEVELOP_METRIC_GROUPS,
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
  configureExplorer,
  editExplorer,
  explorerLimitTarget,
  metricIssue,
  minimumRateGroupSize,
  stackScales,
  supportsBreakdown,
  supportsEditYear,
  supportsRateMinimum,
  supportsUnratedExclusion,
} from '../lib/explorerRules';
import {
  editExplorerChartType, explorerChartTypeGroups, explorerSubject, selectExplorerSubject,
} from '../lib/explorerSubjects';
import { medianAxis, medianOption } from '../lib/medianRules';
import { metricLabel } from '../lib/metricPresentation';
import { TABLE_COLUMN_LIMIT } from '../lib/tableColumns';
import { developToolUseCsv, explorerCsv } from '../lib/explorerCsv';
import { developToolUseTitle, toolUseDimensionLabel } from '../lib/developToolTable';
import { isDevelopToolUseDimension } from '../lib/developToolUseDimensions';
import { explorerPointFilters } from '../lib/explorerPointFilters';
import { ACTIVITIES, eventType, isActivityMetric, isCountMetric, isEditTimeMetric, isTableOnlyMetric, METRIC_DEFINITIONS } from '../lib/metrics';
import { developToolPatch, selectedDevelopTools } from '../lib/developToolSelection';
import { DevelopToolPicker } from './DevelopToolPicker';
import { developToolLabel } from '../lib/developToolLabels';
import { duckdbEngine, type ExplorerRow } from '../lib/duckdbEngine';
import { useExplorerPreview } from './useExplorerPreview';
import { ScatterTable } from './ScatterTable';
import { WorldPhotoCoverageCard } from './WorldPhotoCoverageCard';
import { ScatterControls, ScatterRanking } from './ScatterControls';
import type { SelectOptionGroup } from '../lib/selectDropdownState';
import { ACTIVITY_TYPES, CALENDAR_OPENINGS } from '../types/photo';
import type {
  ActivityType,
  Dashboard,
  ExplorerChartConfig,
  ExplorerViewConfig,
  GlobalFilters,
  GpsViewportBounds,
  SavedChart,
  SavedChartHeight,
  SavedChartWidth,
} from '../types/photo';

interface ExplorerViewProps {
  revision: number;
  camera?: GpsViewportBounds | null;
  onCrossFilter: (patch: Partial<GlobalFilters>) => void;
  filterScope?: { current: { fixed: GlobalFilters | null; effective: GlobalFilters } | null };
  filters: GlobalFilters;
  theme: 'dark' | 'light';
  config: ExplorerChartConfig;
  edited: boolean;
  dashboards: readonly Dashboard[];
  editTarget?: { boardId: string; card: SavedChart };
  preferredBoardId?: string;
  onLoadPreset: (config: ExplorerChartConfig) => void;
  onChangeConfig: (config: ExplorerChartConfig) => void;
  onSaveChart: (destination: DashboardDestination, card: SavedChart) => Promise<Pick<Dashboard, 'id' | 'name'> | undefined>;
  onOpenDashboard: (boardId: string) => void;
  onCreateDashboard: CreateDashboardForChart;
  onUpdateCard: (
    boardId: string, cardId: string,
    update: Pick<SavedChart, 'config'> & Partial<Pick<SavedChart, 'title' | 'width' | 'height' | 'fixedFilterKey'>>,
  ) => Promise<boolean>;
}

const DEFAULT_SIZE = { width: 'half', height: 'half' } as const;

function previewRate(view: ExplorerViewConfig) {
  if (view.chartType !== 'scatter' && (view.metric === 'pick_rate' || view.metric === 'rated_3_plus_rate')) {
    return view.metric;
  }
}

function chartModeWidth(labels: Readonly<Record<string, string>>) {
  return (
    <span className="chart-mode-width">
      {Object.entries(labels).map(([key, label]) => <span key={key}>{label}</span>)}
    </span>
  );
}

function HeatmapAxisControls({ axis, config, onChange }: {
  axis: 'X' | 'Y';
  config: ExplorerChartConfig;
  onChange: (patch: Partial<ExplorerChartConfig>) => void;
}) {
  const orderKey = axis === 'X' ? 'heatmapXOrder' : 'heatmapYOrder';
  const xDim = axis === 'X' ? config.xDim : config.yDim;
  const id = `exp-heatmap-sort-${axis.toLowerCase()}`;
  return (
    <>
      <ExplorerLimit config={config} target="categories" axis={axis} onChange={onChange} />
      <div className="form-group explorer-setting-row">
        <label htmlFor={id}>{axis} Axis Sort Order</label>
        <SearchableSelectDropdown
          id={id}
          ariaLabel={`${axis} Axis Sort Order`}
          groups={primaryOrderGroups({ ...config, xDim })}
          value={config[orderKey] ?? 'dim_asc'}
          searchPlaceholder="Search sort orders..."
          popoverWidth={310}
          onChange={order => onChange({ [orderKey]: order })}
        />
      </div>
    </>
  );
}

const SUBJECTS = {
  captures: { icon: Camera, detail: 'Catalog items by capture time. Explore camera settings, saved edits and editing effort.' },
  develop: { icon: SlidersHorizontal, detail: 'Recognized tool actions by edit time (UTC), excluding likely batches.' },
  exports: { icon: Upload, detail: 'Recorded photo exports by export time (UTC), including repeats.' },
};

const CALENDAR_OPENING_LABELS = { all: 'Decades', decade: 'Decade', year: 'Year', month: 'Month', day: 'Day' };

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

export function ExplorerView({
  revision,
  filters: globalFilters,
  filterScope,
  theme,
  config,
  camera,
  onCrossFilter,
  edited,
  onLoadPreset,
  onChangeConfig,
  dashboards,
  editTarget,
  preferredBoardId,
  onSaveChart,
  onCreateDashboard,
  onOpenDashboard,
  onUpdateCard,
}: ExplorerViewProps) {
  const [showTable, setShowTable] = useState(false);
  const subject = explorerSubject(config);
  const presets = getSessionExplorerPresets();
  const activePreset = useMemo(() => findMatchingPresetIndex(config, presets), [config, presets]);
  const sourceCard = editTarget?.card;
  const [saveTitle, setSaveTitle] = useState<string>();
  const [draftWidth, setDraftWidth] = useState<SavedChartWidth>();
  const [draftHeight, setDraftHeight] = useState<SavedChartHeight>();
  const [draftFixedKey, setDraftFixedKey] = useState<string | null>();
  const [lastSaved, setLastSaved] = useState<{ width: SavedChartWidth; height: SavedChartHeight; fixedFilterKey?: string }>(DEFAULT_SIZE);
  const [saving, setSaving] = useState(false);
  const base = sourceCard ? {
    width: sourceCard.width ?? DEFAULT_SIZE.width,
    height: sourceCard.height ?? DEFAULT_SIZE.height,
    fixedFilterKey: sourceCard.fixedFilterKey,
  } : lastSaved;
  // An explicit draft can equal the old receipt while an update waits to
  // publish. Drop redundant overrides only after the save settles.
  if (!saving) {
    if (draftWidth === base.width) setDraftWidth(undefined);
    if (draftHeight === base.height) setDraftHeight(undefined);
    if (draftFixedKey !== undefined && (draftFixedKey ?? undefined) === base.fixedFilterKey) setDraftFixedKey(undefined);
  }
  const saveWidth = draftWidth ?? base.width;
  const saveHeight = draftHeight ?? base.height;
  const fixedFilterKey = draftFixedKey === undefined ? base.fixedFilterKey : draftFixedKey ?? undefined;
  const presetGeneration = useRef(0);
  const [saveNotice, setSaveNotice] = useState<{ message: string; boardId: string } | null>(null);
  const saveFeedback = useRef<HTMLDivElement>(null);
  const subjectDrafts = useRef(new Map<string, Partial<Record<ActivityType, {
    config: ExplorerViewConfig; filterKey: string;
  }>>>());
  const [saveFailed, setSaveFailed] = useState<'update' | 'insert' | null>(null);
  const picker = useDashboardDestination(dashboards, editTarget?.boardId ?? preferredBoardId);
  const firstSave = dashboards.length === 0;
  const editBoard = dashboards.find(board => board.id === editTarget?.boardId);
  const editCard = editBoard?.charts.find(card => card.id === editTarget?.card.id);
  const fixed = useMemo(() => readCardFilters(fixedFilterKey), [fixedFilterKey]);
  const filters = useEffectiveCardFilters(globalFilters, fixed);
  useLayoutEffect(() => {
    if (!filterScope) return;
    filterScope.current = { fixed, effective: filters };
    return () => { filterScope.current = null; };
  }, [filterScope, fixed, filters]);
  const changedTitle = saveTitle?.trim() && saveTitle.trim() !== sourceCard?.title;
  const unsaved = fixedFilterKey !== base.fixedFilterKey || edited || changedTitle || saveWidth !== base.width || saveHeight !== base.height;

  useEffect(() => {
    if (saveNotice) saveFeedback.current?.scrollIntoView({ block: 'nearest' });
  }, [saveNotice]);

  useEffect(() => {
    const resetDrafts = () => subjectDrafts.current.clear();
    window.addEventListener('popstate', resetDrafts);
    window.addEventListener('hashchange', resetDrafts);
    return () => {
      window.removeEventListener('popstate', resetDrafts);
      window.removeEventListener('hashchange', resetDrafts);
    };
  }, []);

  function loadPreset(next: ExplorerChartConfig, keepCard = false) {
    presetGeneration.current++;
    subjectDrafts.current.clear();
    setShowTable(false);
    setSaveTitle(undefined);
    setDraftWidth(undefined);
    setDraftHeight(undefined);
    setSaveNotice(null);
    setSaveFailed(null);
    if (keepCard) onChangeConfig(configureExplorer(next));
    else {
      setDraftFixedKey(undefined);
      setLastSaved(DEFAULT_SIZE);
      onLoadPreset(next);
    }
  }

  const scope = fixed && <FixedFilterScope fixed={fixed} />;
  const stack = stackScales(config);
  const {
    queryConfig, displayConfig, rows, heatCells, heatmap, issue, loading, pagination, limitNote,
    scatter, table, map, calendar, option, summary, emptyMessage, suggestion, measurementNote, developToolUse, toolColumns,
  } = useExplorerPreview(config, filters, theme);
  const toolTable = config.chartType === 'develop-tool-table';
  const chartHeight = !emptyMessage && config.chartType === 'heatmap' && config.yDim === 'saved_develop_tool'
    ? Math.max(440, 90 + 17 * (heatmap?.ys.length ?? 0))
    : 440;
  const brands = duckdbEngine.gearBrands;
  const pointFilters = useMemo(() => {
    const points = explorerPointFilters(displayConfig, rows, filters, brands);
    if (!points || !fixed) return points;
    return new Map([...points].filter(([, patch]) => canCrossFilterCard(fixed, patch)));
  }, [displayConfig, rows, filters, brands, fixed]);
  const filterMap = canCrossFilterCard(fixed, { locationBounds: null }) ? onCrossFilter : undefined;
  const filterCalendar = canCrossFilterCard(fixed, { years: [] }) ? onCrossFilter : undefined;
  const fullscreen = usePanelFullscreen();
  const views = config.viewSwitch;
  const multiple = Boolean(views?.alternates.length);
  const subjectView = multiple && views ? views.labels[views.active] : undefined;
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
  const patch = (change: Partial<ExplorerChartConfig>) =>
    changeConfig(editExplorer(config, change));
  const populationControls = (toolTable || config.showThreshold || config.showExcludeUnrated) && (
    <ChartPopulationControls config={config} onChange={patch} />
  );
  const rate = previewRate(config);
  const rateControl = rate && (
    <CullingRateSwitch className="explorer-mode" label="Culling rate" metric={rate}
      onChange={metric => patch({ metric })} />
  );
  const scale = isCountMetric(config.metric) ? stack : undefined;
  const plotOptions = (
    <>
      {scale && (
        <div className="explorer-mode" role="group" aria-label="Stack scale">
          <button type="button" aria-pressed={config.chartType === scale.count}
            title="Show counts in each bar" onClick={() => patch({ chartType: scale.count })}>{STACK_SCALE_LABELS.count}</button>
          <button type="button" aria-pressed={config.chartType === scale.share}
            title="Share within each bar" onClick={() => patch({ chartType: scale.share })}>{STACK_SCALE_LABELS.share}</button>
        </div>
      )}
      {rateControl}
      {populationControls}
    </>
  );
  const optionReserve = views?.alternates.map(view => (
    <>
      {isCountMetric(view.metric) && stackScales(view) && chartModeWidth(STACK_SCALE_LABELS)}
      {previewRate(view) && chartModeWidth(CULLING_RATE_LABELS)}
      <ChartPopulationControlWidths config={view} />
    </>
  ));
  const viewSwitch = multiple && (
    <ChartViewSwitch config={config} onSelect={index => {
      if (!fullscreen.isFullscreen) previousTop.current = preview.current?.getBoundingClientRect().top;
      changeConfig(selectChartView(config, index));
    }} />
  );

  const metric = METRIC_DEFINITIONS[config.metric];
  const activity = calendar ? subject : eventType(config.metric);
  const editCoverage = config.metric === 'edit_estimate_count';
  const editTime = !calendar && (isEditTimeMetric(config.metric) || editCoverage);
  const isHeatmap = config.chartType === 'heatmap';
  const worldMap = config.chartType === 'world_map';
  const clusters = config.chartType === 'gps_clusters';
  const capabilities = duckdbEngine.activityCapabilities();
  const primaryLabel = scatter ? 'Group by' : isHeatmap ? 'X Axis Dimension' : 'Primary Dimension';
  const hasSeries = explorerLimitTarget(config) === 'series';
  const hasTools = duckdbEngine.hasDatedDevelopTools();
  const selectedTools = selectedDevelopTools(config);
  const showToolPicker = config.metric === 'develop_actions' && (hasTools || selectedTools.length > 0);
  const selectedToolBreakdown = config.breakdownDim === 'develop_tool' && selectedTools.length > 0;
  const [toolResult, setToolResult] = useState<{ revision: number; tools?: string[]; failed?: true }>();
  const currentTools = toolResult?.revision === revision ? toolResult : undefined;
  const tools = currentTools?.tools;
  const [presetQuery, setPresetQuery] = useState('');
  const readTools = showToolPicker || (hasTools && !!presetQuery.trim());
  useEffect(() => {
    if (!readTools || tools) return;
    let current = true;
    duckdbEngine.queryDevelopTools().then(
      keys => { if (current) setToolResult({ revision, tools: keys }); },
      () => { if (current) setToolResult({ revision, failed: true }); },
    );
    return () => { current = false; };
  }, [readTools, revision, tools]);
  const editYear = config.xDim === 'edit_year';
  const dimensions = toolTable ? DIMENSION_GROUPS.map(group => ({
    ...group,
    options: group.options.filter(option => option.value !== 'capture_year' && isDevelopToolUseDimension(option.value))
      .map(option => ({ ...option, label: toolUseDimensionLabel(option.value) })),
  })).filter(group => group.options.length) : dimensionGroups(DIMENSION_GROUPS, config.metric, hasTools,
    editYear || supportsEditYear(config));
  const defaultOrder = defaultSeriesOrder(config.breakdownDim);
  const develop = subject === 'develop';
  const exports = subject === 'exports';
  const metrics = (develop ? DEVELOP_METRIC_GROUPS : METRIC_GROUPS).map(group => ({
    ...group,
    options: group.options.filter(option => (!stack || option.value !== 'pct') &&
      (!isTableOnlyMetric(option.value) || config.chartType === 'table' || option.value === config.metric)).map(option => {
      // A Develop Tool breakdown can become a single-series bar when switching to a photo metric.
      const target = develop && option.value !== config.metric ? editExplorer(config, { metric: option.value }) : config;
      const reason = metricIssue(target, option.value);
      const label = develop || METRIC_DEFINITIONS[option.value].kind === 'filtered_count'
        ? option.label : metricLabel({ ...config, metric: option.value }, filters.media);
      return reason ? { ...option, label, disabled: true, description: reason } : { ...option, label };
    }),
  }));
  if (!metric) {
    metrics.unshift({
      id: 'unavailable', label: 'Unavailable',
      options: [{ value: config.metric, label: 'Choose a metric', disabled: true }],
    });
  }
  const dataTable = config.chartType === 'table';
  const columns = config.tableColumns;
  const breakdownBlock = columns?.length === TABLE_COLUMN_LIMIT ? 'Remove a metric column to add a breakdown.'
    : dataTable && config.metric === 'iso_percentile_range' ? 'Choose a single ISO metric to add a breakdown.' : undefined;
  const metricPicker = (
    <div className="form-group explorer-setting-row explorer-metric">
      <label htmlFor="exp-metric">Metric</label>
      <SearchableSelectDropdown
        id="exp-metric"
        ariaLabel="Metric"
        groups={metrics}
        value={config.metric}
        searchPlaceholder="Search metrics..."
        popoverWidth={develop ? 300 : 340}
        searchable={!develop}
        onChange={metric => patch({ metric })}
      />
    </div>
  );
  const metricField = exports ? (
    <dl className="explorer-setting-row explorer-metric explorer-fixed-metric">
      <dt>Metric</dt><dd>{metricLabel(displayConfig, filters.media)}</dd>
    </dl>
  ) : metricPicker;
  const sortOrderPicker = (
    <div className="form-group explorer-setting-row">
      <label htmlFor="exp-sort">Sort Order</label>
      <SearchableSelectDropdown
        id="exp-sort"
        ariaLabel="Sort Order"
        groups={primaryOrderGroups(config)}
        value={config.sortOrder}
        searchPlaceholder="Search sort orders..."
        popoverWidth={310}
        onChange={sortOrder => patch({ sortOrder })}
      />
    </div>
  );
  const xLabel = dimensionLabel(config.xDim, config.metric);
  const yLabel = dimensionLabel(config.yDim, config.metric);
  const mLabel = metricLabel(displayConfig, filters.media);
  const showRateMinimum = supportsRateMinimum(config);
  const reference = metricIssue(config, config.metric) ? undefined : medianOption(config);
  const referenceLabel = isActivityMetric(config.metric) ? `Median ${ACTIVITIES[eventType(config.metric)].axis} Date (UTC)`
    : metric?.kind === 'measurement' ? metric.medianLabel
    : config.xDim === 'year' || config.xDim === 'year_month' ? 'Median Capture Date'
    : config.xDim === 'hour' ? 'Median Capture Time'
    : `Median ${xLabel.replace(/ Bucket$/, '')}`;
  const referenceHelp = config.metric === 'develop_actions'
    ? 'Find the median UTC date, counting each recorded Develop action once.'
    : config.metric === 'export_events' ? 'Find the median UTC date, including repeat exports of the same photo.'
    : reference === 'y' ? 'Use individual photo readings across the series.'
    : 'Use the distribution of photos along the X axis.';
  const bLabel =
    config.breakdownDim === 'none'
      ? null
      : dimensionLabel(config.breakdownDim, config.metric);

  const toolComparison = selectedToolBreakdown && selectedTools.length >= 2 && selectedTools.length <= 3
    ? selectedTools.map(developToolLabel).join(' vs ') : null;
  const columnTitle = columns && new Intl.ListFormat('en').format(
    columns.map(metric => metricLabel({ ...displayConfig, metric }, filters.media, true)),
  );
  const autoTitle = calendar ? 'Activity Calendar' : clusters ? 'GPS Clusters'
    : toolTable ? developToolUseTitle(config.xDim)
    : isParameterAveragesTable(config) ? PARAMETER_AVERAGES_TITLE
    : columnTitle ? presets[activePreset]?.label ?? `${columnTitle} by ${xLabel}${bLabel ? ` (${bLabel})` : ''}`
    : scatter ? `${mLabel} × ${metricLabel({ ...config, metric: config.yMetric ?? 'count' }, filters.media)} by ${xLabel}`
    : config.chartType === 'heatmap'
      ? `${mLabel}: ${xLabel} × ${yLabel}`
      : toolComparison ? `${toolComparison} · ${mLabel} by ${xLabel}`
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
  const csvColumnOrder = columns?.join(',');
  useEffect(() => {
    setExporting(false);
    setExportError(false);
    return () => { exportId.current++; };
  }, [queryConfig, filters, csvColumnOrder]);

  const downloadCsv = (contents: string, fileName: string) => {
    const blob = new Blob([contents], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = async () => {
    if (toolTable) {
      if (!developToolUse?.groups.length) return;
      const batch = config.includeLikelyBatches ? '-including-batches' : '';
      return downloadCsv(developToolUseCsv(config.xDim, developToolUse, toolColumns),
        `lrstat-${config.xDim}-recorded-develop-tool-use${batch}.csv`);
    }
    const tool = selectedTools.length === 1 ? `-${selectedTools[0]}` : '';
    const fileName = `lrstat-${config.xDim}-${columns?.join('-') ?? displayConfig.metric}${tool}.csv`;
    const download = (data: readonly ExplorerRow[]) => downloadCsv(explorerCsv(displayConfig, data, filters.media), fileName);
    // CSV exports every chart result in chart order. Fetch the chart's
    // complete result when a standalone table is paged, customized or updating.
    const tableCustomized = pagination.query.sort || Object.keys(pagination.query.filters).length;
    if (!pagination.loading && !tableCustomized && pagination.total === tableRows.length) return download(tableRows);
    const id = ++exportId.current;
    setExporting(true);
    setExportError(false);
    try {
      const all = await duckdbEngine.queryExplorer(queryConfig, filters);
      if (exportId.current === id) download(all);
    } catch {
      if (exportId.current === id) setExportError(true);
    } finally {
      if (exportId.current === id) setExporting(false);
    }
  };

  const csvAction: ChartAction = {
    id: 'csv', icon: Download, label: 'Download data as CSV',
    ariaLabel: 'Download underlying data as CSV', description: 'Includes all chart result rows in chart order',
    tooltip: exporting ? 'Preparing CSV…' : 'Download all chart results as CSV',
    disabled: exporting || loading || !(toolTable ? developToolUse?.groups.length : pagination.total || tableRows.length),
    run: () => void handleExportCsv(),
  };

  function filterFromTable(name: string) {
    const patch = pointFilters?.get(name);
    if (!patch) return undefined;
    return () => {
      // The selected row disappears as the chart and table reload.
      (findChartAction(fullscreen.panelRef.current, 'data') ?? preview.current)?.focus({ preventScroll: true });
      onCrossFilter(patch);
    };
  }

  function changeCardFilters(key: string | undefined) {
    const refitted = refitExplorerCalendars(config);
    if (refitted !== config) {
      const next = resolveCardFilters(globalFilters, readCardFilters(key));
      if (filterKey(next) !== filterKey(filters)) changeConfig(refitted);
    }
    setDraftFixedKey(key ?? null);
    setSaveNotice(null);
  }

  const videoAction = !columns && config.metric === 'total_video_minutes' && filters.media === 'photos' ? (
    <button type="button" className="btn btn-primary btn-sm" onClick={() => {
      changeCardFilters(changeFixedFilterGroup(fixed, 'media', { ...filters, media: 'videos' }));
      requestAnimationFrame(() => focusChartHeading(preview.current?.querySelector<HTMLElement>('.card-title')));
    }}>
      Use videos for this card
    </button>
  ) : null;

  const renderDataTable = (inline: boolean) => {
    const content = toolTable ? (
      <DevelopToolTable key={views?.active} data={developToolUse} tools={toolColumns} dimension={config.xDim} label={autoTitle}
        includeBatches={!!config.includeLikelyBatches} empty={emptyMessage} loading={loading} height={EXPLORER_TABLE_MAX_HEIGHT} />
    ) : !pagination.total && !tableRows.length && !loading ? (
      <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
        {emptyMessage ?? 'No matching data'}
        {videoAction && <div style={{ marginTop: 12 }}>{videoAction}</div>}
      </div>
    ) : scatter ? (
      <ScatterTable config={config} rows={tableRows} media={filters.media} label="Underlying data" loading={loading} />
    ) : (
      <ExplorerTable config={displayConfig} rows={tableRows} media={filters.media}
        label="Underlying data" pagination={pagination} filterCategory={filterFromTable} loading={loading} />
    );
    if (inline) return content;
    return (
      <PanelCard
        fullscreen={table ? fullscreen : undefined}
        title={columns || toolTable ? autoTitle : `${autoTitle} — Underlying Data`}
        scope={table ? scope : undefined}
        subtitle={scatter || toolTable ? summary
          : [`${pagination.total.toLocaleString()} ${pagination.total === 1 ? 'row' : 'rows'}${limitNote}`, measurementNote].filter(Boolean).join(' · ')}
        viewControl={table && viewSwitch}
        headerRight={table && populationControls}
        optionReserve={table ? optionReserve : undefined}
        actions={[csvAction]}
      >
        {exportError && <div className="error-banner" role="alert">CSV download failed. Please retry.</div>}
        {content}
      </PanelCard>
    );
  };

  // A generated name such as "View 2" can survive removal of the first tab.
  // A pair of labels like Table / Plot does not identify the saved analysis.
  const titlePreset = multiple && activePreset === -1 ? findMatchingPresetIndex(config, presets, { forTitle: true }) : activePreset;
  const suggestedTitle = sourceCard?.title ?? (multiple && titlePreset >= 0 ? presets[titlePreset].label
    : views && (multiple || !DEFAULT_VIEW_LABELS.includes(views.labels[0]))
    ? views.labels.join(' / ') : autoTitle);
  const handleSave = async (update: boolean, trigger?: HTMLElement) => {
    const title = saveTitle?.trim() || suggestedTitle;
    const generation = presetGeneration.current;
    const { destination } = picker;
    if (saving || (update ? !editCard || !editBoard : !firstSave && !destination)) return;
    setSaveNotice(null);
    setSaveFailed(null);
    const makeChart = () => ({ ...newDashboardChart(title, config), width: saveWidth, height: saveHeight, fixedFilterKey });
    const finishSave = (board: Pick<Dashboard, 'id' | 'name'>) => {
      setSaveTitle(current => current === saveTitle ? undefined : current);
      if (!editTarget) {
        setLastSaved({ width: saveWidth, height: saveHeight, fixedFilterKey });
      }
      setSaveNotice({
        boardId: board.id,
        message: update ? `Updated "${title}" on ${board.name}` : `Saved "${title}" to ${board.name}`,
      });
    };
    if (firstSave && !update) {
      onCreateDashboard(makeChart(), trigger, board => {
        if (generation !== presetGeneration.current) return;
        picker.setSelected(board.id);
        finishSave(board);
      });
      return;
    }

    setSaving(true);
    let board: Pick<Dashboard, 'id' | 'name'> | undefined;
    if (update && editCard && editBoard) {
      const saved = await onUpdateCard(editBoard.id, editCard.id, {
          config,
          ...(changedTitle && { title }),
          ...(saveWidth !== base.width && { width: saveWidth }),
          ...(saveHeight !== base.height && { height: saveHeight }),
          ...(fixedFilterKey !== base.fixedFilterKey && { fixedFilterKey }),
      });
      if (saved) board = editBoard;
    } else {
      board = await onSaveChart(destination!, makeChart());
    }
    setSaving(false);
    if (generation !== presetGeneration.current) return;
    if (!board) {
      setSaveFailed(update ? 'update' : 'insert');
      return;
    }
    if (!update && picker.create) {
      picker.setName('');
      picker.setSelected(board.id);
    }
    finishSave(board);
  };

  function changeConfig(next: ExplorerChartConfig) {
    setSaveNotice(null);
    onChangeConfig(next);
  }

  function changeView(next: ExplorerChartConfig) {
    const previousLabels = views?.labels ?? [DEFAULT_VIEW_LABELS[0]];
    const nextLabels = next.viewSwitch?.labels ?? [DEFAULT_VIEW_LABELS[0]];
    const removed = previousLabels.find(label => !nextLabels.includes(label));
    if (removed) {
      const newLabel = nextLabels.find(label => !previousLabels.includes(label));
      const drafts = subjectDrafts.current.get(removed);
      subjectDrafts.current.delete(removed);
      if (newLabel && drafts) subjectDrafts.current.set(newLabel, drafts);
    }
    changeConfig(next);
  }

  function changeSubject(key: typeof subject) {
    if (key === subject) return;
    const label = views ? views.labels[views.active] : DEFAULT_VIEW_LABELS[0];
    const drafts = subjectDrafts.current.get(label) ?? {};
    const { viewSwitch, ...activeView } = config;
    const selectionKey = filterKey(filters);
    drafts[subject] = { config: activeView, filterKey: selectionKey };
    subjectDrafts.current.set(label, drafts);
    // The starting camera comparison is a preset. Start the other subjects
    // with their own overview when that comparison has not been edited.
    const startingView = !unsaved && presets[activePreset]?.config === DEFAULT_EXPLORER_CONFIG;
    const recalled = drafts[key];
    const next = recalled ? {
      ...(recalled.filterKey === selectionKey ? recalled.config : refitExplorerCalendars(recalled.config)), viewSwitch,
    }
      : startingView ? STARTING_EXPLORER_CONFIGS[key] : selectExplorerSubject(config, key);
    setSaveNotice(null);
    // A clean single view can browse subjects without a discard prompt.
    if (unsaved || views || editTarget) changeConfig(next);
    else onLoadPreset(next);
  }

  const dataTableLabel = showTable ? 'Hide data table' : 'Show data table';
  const dataActions: ChartAction[] = clusters ? [] : [
    {
      id: 'data', icon: Table2, label: dataTableLabel, pressed: showTable,
      ariaLabel: showTable ? 'Hide underlying data table' : 'Show underlying data table',
      run: () => setShowTable(shown => !shown),
    },
    csvAction,
  ];
  const colorScaling = (
    <div className="explorer-setting-row explorer-color-scaling">
      <span>Color Scaling</span>
      <div className="segmented" role="group" aria-label="Color scaling mode">
        <button type="button" aria-pressed={!config.colorScale || config.colorScale === 'adaptive'}
          onClick={() => patch({ colorScale: 'adaptive' })}>Adaptive</button>
        <button type="button" aria-pressed={config.colorScale === 'linear'}
          onClick={() => patch({ colorScale: 'linear' })}>Linear</button>
        {config.chartType === 'world_map' && <button type="button" aria-pressed={config.colorScale === 'log'}
          onClick={() => patch({ colorScale: 'log' })}>Log</button>}
      </div>
    </div>
  );

  return (
    <div className="explorer-layout">
      <aside className="explorer-sidebar" aria-label="Chart configuration">
        <ExplorerPresets presets={presets} query={presetQuery} onQueryChange={setPresetQuery} recordedTools={tools}
          active={activePreset} unsaved={unsaved} editingCard={Boolean(editTarget)}
          onLoad={(preset, keepCard) => loadPreset(explorerPresetConfig(preset, subject), keepCard)}
          onViewChart={() => focusChartHeading(preview.current?.querySelector<HTMLElement>('.card-title'))} />
        <section className="card explorer-subject" aria-labelledby="exp-subject-label">
          <div className="explorer-panel-header">
            <h3 id="exp-subject-label">Explore by</h3>
            {subjectView && <strong className="explorer-subject-view" id="exp-subject-view" title={subjectView}>{subjectView}</strong>}
          </div>
          <div className="explorer-subject-options" role="group" aria-labelledby="exp-subject-label"
            aria-describedby={subjectView ? 'exp-subject-view exp-subject-detail' : 'exp-subject-detail'}>
            {ACTIVITY_TYPES.map(key => {
              const Icon = SUBJECTS[key].icon;
              return (
                <button type="button" key={key} aria-pressed={key === subject}
                  onClick={() => changeSubject(key)}>
                  <Icon size={17} aria-hidden="true" />
                  {ACTIVITIES[key].shortLabel}
                </button>
              );
            })}
          </div>
          <p id="exp-subject-detail" className="explorer-subject-detail">
            {toolTable ? 'Compare recorded tool use across groups of photos. Dates filter by capture.'
              : editTime ? `${editCoverage ? 'Count photos with an estimate from retained Develop history.'
                : 'Estimated time spent editing the selected photos.'} Dates filter by capture.` : SUBJECTS[subject].detail}
            {editTime && filters.editStatus === 'unedited' && ' Reset photos can still have an estimate from prior edits.'}
            {activity !== 'captures' && !capabilities[activity] && ' Reimport the Lightroom catalog to include dated activity.'}
          </p>
        </section>
        <section className="card explorer-settings" aria-label="Chart Settings">
          <ChartViewEditor config={config} onChange={changeView} />
          {editTarget && (
            <p className="explorer-edit-target">Editing “{editTarget.card.title}” on {editBoard?.name ?? 'a removed dashboard'}</p>
          )}
          <div
            className="explorer-fields" role="tabpanel" id="exp-view-panel"
            aria-labelledby={`exp-view-${views?.active ?? 0}`}
          >
            <div className="explorer-field-group explorer-chart-fields">
              <ViewName key={views?.labels[views.active]} config={config} onChange={changeView} />
              <div className="form-group explorer-setting-row explorer-chart-type">
                <label htmlFor="exp-chart-type">Chart Type</label>
                <SearchableSelectDropdown
                  id="exp-chart-type"
                  ariaLabel="Chart Type"
                  groups={explorerChartTypeGroups(config)}
                  value={config.chartType}
                  searchPlaceholder="Search chart types..."
                  popoverWidth={330}
                  onChange={chartType => changeConfig(editExplorerChartType(config, chartType))}
                />
              </div>
              {scatter ? (
                <ScatterControls config={config} media={filters.media} onChange={patch} />
              ) : !calendar && !clusters && !dataTable && !toolTable && metricField}
              {showToolPicker && (
                <DevelopToolPicker selected={selectedTools} tools={tools} failed={Boolean(currentTools?.failed)}
                  onChange={keys => patch(developToolPatch(keys))} />
              )}
              {activity !== 'captures' && (
                <ActivityDates activity={activity} range={config.activityRange}
                  onChange={activityRange => patch({ activityRange })} />
              )}
              {calendar && (
                <div className="form-group explorer-setting-row">
                  <label htmlFor="exp-calendar-open">Open at</label>
                  <DashboardSelect id="exp-calendar-open"
                    value={config.calendarPeriod ? 'selected' : config.calendarOpen ?? 'auto'}
                    onChange={({ currentTarget }) => patch({
                      calendarOpen: CALENDAR_OPENINGS.find(value => value === currentTarget.value),
                      calendarPeriod: undefined,
                    })}>
                    <option value="auto">Auto</option>
                    {CALENDAR_OPENINGS.map(value =>
                      <option key={value} value={value}>{CALENDAR_OPENING_LABELS[value]}</option>)}
                    {config.calendarPeriod && (
                      <option value="selected" disabled>
                        {config.calendarPeriod === 'all' ? 'All catalog decades' : calendarPeriodLabel(
                          config.calendarPeriod, config.calendarPeriod.length === 7 ? 'full' : 'compact',
                        )}
                      </option>
                    )}
                  </DashboardSelect>
                </div>
              )}
              {calendar && (config.calendarPeriod ? config.calendarPeriod.length !== 10 : config.calendarOpen !== 'day') && colorScaling}
            </div>

            {calendar && (
              <div className="explorer-field-group" role="group" aria-labelledby="exp-calendar-breakdowns">
                <div className="explorer-setting-row"><span id="exp-calendar-breakdowns">Breakdowns</span></div>
                {ACTIVITY_TYPES.map(key => {
                  const id = `exp-calendar-breakdown-${key}`;
                  const label = ACTIVITIES[key].shortLabel;
                  return (
                    <div className="form-group explorer-setting-row" key={key}>
                      <label htmlFor={id}>{label}</label>
                      <SearchableSelectDropdown
                        id={id}
                        ariaLabel={`${label} breakdown`}
                        groups={dimensionGroups(BREAKDOWN_GROUPS, ACTIVITIES[key].metric, hasTools)}
                        value={config.calendarBreakdowns?.[key] ?? DEFAULT_CALENDAR_BREAKDOWNS[key]}
                        searchPlaceholder="Search breakdown dimensions..."
                        onChange={value => patch({ calendarBreakdowns: { ...config.calendarBreakdowns, [key]: value } })}
                      />
                    </div>
                  );
                })}
              </div>
            )}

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
                  ) : isHeatmap ? (
                    <HeatmapAxisControls axis="X" config={config} onChange={patch} />
                  ) : !dataTable && !toolTable && sortOrderPicker}
                </>
              )}
            </div>}

            {isHeatmap ? (
              <div className="explorer-field-group explorer-y" role="group" aria-label="Y Axis Dimension">
                <div className="form-group">
                  <label htmlFor="exp-y-dim">Y Axis Dimension</label>
                  <SearchableSelectDropdown
                    id="exp-y-dim"
                    ariaLabel="Y Axis Dimension"
                    groups={dimensionGroups(DIMENSION_GROUPS, config.metric, hasTools)}
                    value={config.yDim}
                    placeholder="Choose a dimension"
                    searchPlaceholder="Search dimensions..."
                    popoverWidth={340}
                    onChange={(yDim) => patch({ yDim })}
                  />
                </div>
                <HeatmapAxisControls axis="Y" config={config} onChange={patch} />
              </div>
            ) : !editYear && supportsBreakdown(config.chartType) && (
              <div className="explorer-field-group explorer-breakdown" role="group" aria-label="Breakdown">
                <div className="form-group">
                  <label htmlFor="exp-breakdown">Breakdown</label>
                  <SearchableSelectDropdown
                    id="exp-breakdown"
                    ariaLabel="Breakdown"
                    groups={dimensionGroups(BREAKDOWN_GROUPS, config.metric, hasTools).map(group => ({
                      ...group,
                      options: group.options.map(option =>
                        breakdownBlock && option.value !== 'none' && option.value !== config.xDim
                          ? { ...option, disabled: true, description: breakdownBlock }
                          : option),
                    }))}
                    value={config.breakdownDim}
                    placeholder="Choose a dimension"
                    searchPlaceholder="Search breakdown dimensions..."
                    popoverWidth={340}
                    onChange={(breakdownDim) => patch({ breakdownDim })}
                  />
                </div>
                {hasSeries && !selectedToolBreakdown && <ExplorerLimit config={config} target="series" onChange={patch} />}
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

            {dataTable && (
              <>
                <ExplorerTableColumns key={views?.labels[views.active]} config={config} media={filters.media}
                  defaultMetric={metricField} onChange={patch} />
                <div className="explorer-field-group" role="group" aria-label="Table order">
                  {sortOrderPicker}
                  {columns && (
                    <div className="form-group explorer-setting-row">
                      <label htmlFor="exp-sort-column">Sort column</label>
                      <SearchableSelectDropdown
                        id="exp-sort-column"
                        ariaLabel="Sort column"
                        groups={[{ id: 'table-columns', label: 'Table columns', options: columns.map(metric => ({
                          value: metric, label: metricLabel({ ...config, metric }, filters.media),
                        })) }]}
                        value={config.sortOrder.startsWith('metric_') ? config.metric : ''}
                        placeholder="Choose a column"
                        searchable={false}
                        onChange={metric => {
                          if (!metric) return;
                          const definition = METRIC_DEFINITIONS[metric];
                          patch({ metric, sortOrder: definition.kind === 'date' ? definition.defaultSortOrder
                            : config.sortOrder === 'metric_asc' ? 'metric_asc' : 'metric_desc' });
                        }}
                      />
                    </div>
                  )}
                </div>
              </>
            )}

            {!clusters && !calendar && !scatter && (showRateMinimum || isHeatmap || worldMap || reference) &&
            <div className="explorer-field-group" role="group" aria-label="Chart options">
              {showRateMinimum && (
                <ChartControlPlacement label="Threshold" shown={config.showThreshold}
                  onChange={showThreshold => patch({ showThreshold })}>
                  <ThresholdSelect minimum={minimumRateGroupSize(config)} onChange={minGroupSize => patch({ minGroupSize })} />
                </ChartControlPlacement>
              )}
              {reference && (
                <label className="filter-toggle" title={referenceHelp}>
                  <input
                    id="exp-median"
                    type="checkbox"
                    checked={medianAxis(config) === reference}
                    onChange={event => patch({ median: event.target.checked ? reference : 'off' })}
                  />
                  <span>{referenceLabel} · {reference === 'x' ? 'vertical' : 'horizontal'} line</span>
                </label>
              )}
              {(isHeatmap || worldMap) && colorScaling}
            </div>}

            {!clusters && !calendar && !editYear && (!toolTable || config.xDim !== 'capture_date') &&
            <div className="explorer-field-group explorer-missing" role="group" aria-label="Missing values">
              {supportsUnratedExclusion(config) && (
                <ChartControlPlacement label={EXCLUDE_UNRATED_LABEL} shortLabel={EXCLUDE_UNRATED_SHORT_LABEL}
                  shown={config.showExcludeUnrated}
                  onChange={showExcludeUnrated => patch({ showExcludeUnrated })}>
                  <ExcludeUnratedToggle checked={!!config.excludeUnrated}
                    onChange={checked => patch({ excludeUnrated: checked || undefined })} />
                </ChartControlPlacement>
              )}
              <label className="filter-toggle">
                <input
                  type="checkbox"
                  checked={config.hideUnknown}
                  onChange={(e) => patch({ hideUnknown: e.target.checked })}
                />
                <span>{config.showUnknownBreakdown ? 'Hide Unknown / Empty Categories' : 'Hide Unknown / Empty'}</span>
              </label>
              {hasSeries && !selectedToolBreakdown && (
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

      <div className="explorer-preview" data-standalone-table={dataTable || toolTable || undefined} ref={preview} tabIndex={-1}>
        {issue && !map && (multiple || fullscreen.isFullscreen || populationControls ? (
          <PanelCard title={autoTitle} scope={scope} fullscreen={fullscreen}
            viewControl={viewSwitch} headerRight={populationControls} optionReserve={optionReserve} actions={[]}>
            <div className="error-banner" role="status">{issue}</div>
          </PanelCard>
        ) : <div className="error-banner" role="status">{issue}</div>)}
        {map && (
          <WorldPhotoCoverageCard
            filters={filters} theme={theme} title={autoTitle} scope={scope} height={440}
            mode={clusters ? 'gps' : 'choropleth'} camera={camera}
            countryConfig={issue ? undefined : displayConfig} countryRows={rows}
            countryLoading={loading} countryIssue={config.metric === 'total_video_minutes' ? emptyMessage : issue}
            fullscreen={fullscreen} onCrossFilter={filterMap}
            viewControl={viewSwitch} headerRight={videoAction ?? rateControl} optionReserve={optionReserve}
            actions={issue ? undefined : dataActions}
            renderDataTable={showTable && !clusters && !issue ? renderDataTable : undefined}
          />
        )}
        {calendar && (
          <ActivityCalendarCard config={config} filters={filters} theme={theme} title={autoTitle} scope={scope}
            fullscreen={fullscreen} viewControl={viewSwitch} optionReserve={optionReserve}
            onChange={patch} onCrossFilter={filterCalendar} />
        )}
        {!issue && !map && !table && !calendar && (
          <EChartCard
            fullscreen={fullscreen}
            title={autoTitle}
            scope={scope}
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
            emptyAction={videoAction ?? (suggestion && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => {
                patch(suggestion.patch);
                requestAnimationFrame(() => focusChartHeading(preview.current?.querySelector<HTMLElement>('.card-title')));
              }}>
                {suggestion.label}
              </button>
            ))}
            viewControl={viewSwitch}
            headerRight={plotOptions}
            optionReserve={optionReserve}
            actions={dataActions}
          />
        )}

        {!issue && table && renderDataTable(false)}

        <section className="card explorer-save" aria-label="Save to Dashboard">
          <div className="explorer-panel-header">
            <h3>Save to Dashboard</h3>
            {multiple && views && (
              <span className="explorer-shared">
                {views.labels.length === 2 ? 'Both' : `All ${views.labels.length}`} views share this title and size.
              </span>
            )}
          </div>
          <CardFilters global={globalFilters} fixed={fixed} onChange={changeCardFilters} />
          {editTarget && !editCard && (
            <small role="alert">This card has been removed. Save as new to keep your changes.</small>
          )}
          <div className="explorer-save-fields">
            <div className="form-group">
              <label htmlFor="exp-save-title">Card title</label>
              <input
                id="exp-save-title"
                type="text"
                placeholder={suggestedTitle}
                value={saveTitle ?? sourceCard?.title ?? ''}
                onChange={(e) => { setSaveNotice(null); setSaveTitle(e.target.value); }}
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
                onChange={value => { setSaveNotice(null); setDraftWidth(value); }}
              />
              <SearchableSelectDropdown
                id="exp-save-height"
                ariaLabel="Saved card height"
                groups={SAVE_HEIGHT_GROUPS}
                value={saveHeight}
                searchable={false}
                popoverWidth={180}
                onChange={value => { setSaveNotice(null); setDraftHeight(value); }}
              />
            </div>
          </div>
          {!firstSave && <DashboardDestinationFields dashboards={dashboards} picker={picker} disabled={saving}
            label={editTarget ? 'Save as new to dashboard' : 'Dashboard'} />}
          <div className="dashboard-save-actions">
            {editTarget && (
              <button type="button" className="btn btn-primary"
                disabled={saving || !editCard || Boolean(issue || invalidName)}
                onClick={() => handleSave(true)}>
                Update card
              </button>
            )}
            <button type="button" className={editCard ? 'btn' : 'btn btn-primary'}
              disabled={saving || (!firstSave && !picker.destination) || Boolean(issue || invalidName)}
              onClick={event => handleSave(false, event.currentTarget)}>
              <BookmarkPlus size={14} aria-hidden="true" />
              <span>{editTarget ? 'Save as new' : 'Save'}</span>
            </button>
          </div>
          {views && invalidName && (
            <small role="alert">Check {invalidName} before saving. {chartIssue(views.alternates[invalidIndex])}</small>
          )}
          {saveFailed === 'update' && editCard && (
            <small role="alert">Couldn’t save the card. Reopen the current card to update it or save this draft as a new card.</small>
          )}
          {saveFailed === 'insert' && !picker.missing && (
            <small role="alert">Couldn’t save the card. Try again or choose another dashboard.</small>
          )}
          {saveNotice && (
            <div className="dashboard-save-actions" ref={saveFeedback}>
              <span className="explorer-save-notice" role="status">{saveNotice.message}</span>
              <button type="button" className="btn btn-sm" onClick={() => onOpenDashboard(saveNotice.boardId)}>Open dashboard</button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
