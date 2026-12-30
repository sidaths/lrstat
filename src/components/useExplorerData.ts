import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_TABLE_QUERY, type ChartTableQuery } from '../lib/chartTable';
import type { DevelopToolUse } from '../lib/developActivity';
import { duckdbEngine, type ExplorerRow, type HeatmapGrid } from '../lib/duckdbEngine';
import { EDIT_YEAR_UNAVAILABLE } from '../lib/editYearQuery';
import { canLimitExplorerCategories, chartIssue, stackScales, usesSeparateExplorerCategoryLimit } from '../lib/explorerRules';
import { displayMetricConfig, stackShareRows } from '../lib/metricPresentation';
import { isCountMetric } from '../lib/metrics';
import type { ExplorerChartConfig, GlobalFilters, MetricKey } from '../types/photo';

interface Result {
  config: ExplorerChartConfig;
  filters: GlobalFilters;
  rows?: ExplorerRow[];
  heatmap?: HeatmapGrid;
  developToolUse?: DevelopToolUse | null;
  error?: string;
  pageIndex?: number;
  totalRows?: number;
  unfilteredTotal?: number;
  tableQuery?: ChartTableQuery;
}

const noRows: ExplorerRow[] = [];
const noCells: HeatmapGrid['cells'] = [];

// A change to view labels, series order, color scale or the Count / 100%
// switch can reuse the current query, on the board as well as in Explorer.
function useQueryConfig(view: ExplorerChartConfig): ExplorerChartConfig {
  const {
    yMetric, minGroupSize, scatterRank, developTool, developTools, activityRange,
    xDim, yDim, breakdownDim, metric, median, topN, topMode, topPercentile,
    xTopN, xTopMode, xTopPercentile, sortOrder, hideUnknown, showUnknownBreakdown,
    heatmapXLimit, heatmapYLimit, heatmapXOrder, heatmapYOrder,
    pieRemainder, excludeUnrated, tableColumns, roundExposureAverages,
  } = view;
  const chartType = isCountMetric(metric) ? stackScales(view)?.count ?? view.chartType : view.chartType;
  // Display order belongs to the table. Reordering the same measures should
  // keep the current SQL result, filters and page.
  const tableMetricKey = chartType === 'table' && tableColumns ? tableColumns.toSorted().join(',') : undefined;
  const roundExposure = chartType === 'table' && roundExposureAverages;
  return useMemo(() => ({
    yMetric, minGroupSize, scatterRank, developTool, developTools, activityRange,
    chartType, xDim, yDim, breakdownDim, metric, median, topN, topMode, topPercentile,
    xTopN, xTopMode, xTopPercentile, sortOrder, hideUnknown, showUnknownBreakdown,
    heatmapXLimit, heatmapYLimit, heatmapXOrder, heatmapYOrder,
    pieRemainder, excludeUnrated,
    ...(tableMetricKey !== undefined && { tableColumns: tableMetricKey.split(',') as MetricKey[] }),
    ...(roundExposure && { roundExposureAverages: true as const }),
  }), [
    yMetric, minGroupSize, scatterRank, developTool, developTools, activityRange,
    chartType, xDim, yDim, breakdownDim, metric, median, topN, topMode, topPercentile,
    xTopN, xTopMode, xTopPercentile, sortOrder, hideUnknown, showUnknownBreakdown,
    heatmapXLimit, heatmapYLimit, heatmapXOrder, heatmapYOrder,
    pieRemainder, excludeUnrated, tableMetricKey, roundExposure,
  ]);
}

function categoryLimit(config: ExplorerChartConfig, rows: ExplorerRow[]) {
  if (!rows.length || !canLimitExplorerCategories(config)) return;
  const separate = usesSeparateExplorerCategoryLimit(config);
  const mode = separate ? config.xTopMode : config.topMode;
  if (mode === 'percentile') {
    const target = separate ? config.xTopPercentile : config.topPercentile;
    return { note: ` · ${target ?? 90}% target (max 50)`, top: false };
  }
  const limit = separate ? config.xTopN : config.topN;
  if (mode === 'all' || limit === undefined || rows.length < limit) return;
  if (separate && new Set(rows.map(row => row.x_val)).size < limit) return;
  return { note: ` · Top ${limit}`, top: true };
}

/** Keep the chart, table and CSV tied to the same metric and filters. */
export function useExplorerData(view: ExplorerChartConfig, filters: GlobalFilters, enabled = true, failureMessage?: string) {
  const config = useQueryConfig(view);
  const [result, setResult] = useState<Result | null>(null);
  const viewKey = view.viewSwitch?.active;
  const initialPage = { config, filters, viewKey, index: 0, query: DEFAULT_TABLE_QUERY };
  const [savedPage, setPage] = useState(initialPage);
  const page = savedPage.config === config && savedPage.filters === filters && savedPage.viewKey === viewKey
    ? savedPage : initialPage;
  if (page !== savedPage) setPage(initialPage);
  // Chart queries already need all plotted rows. Only a standalone table
  // asks DuckDB for another page when the user advances.
  const pageIndex = config.chartType === 'table' ? page.index : 0;
  const tableQuery = config.chartType === 'table' ? page.query : DEFAULT_TABLE_QUERY;
  const invalid = chartIssue(config);
  useEffect(() => {
    // Clusters query the current padded map viewport, never country rows.
    if (!enabled || invalid || config.chartType === 'gps_clusters') return;
    let cancelled = false;
    async function load() {
      try {
        if (config.chartType === 'heatmap') {
          const heatmap = await duckdbEngine.queryExplorerHeatmap(config, filters);
          if (!cancelled) setResult({ config, filters, heatmap });
        } else if (config.chartType === 'develop-tool-table') {
          // Both batch modes share one result. The checkbox changes only the display.
          const developToolUse = filters.media === 'videos' ? null
            : await duckdbEngine.queryDevelopToolUse(filters, config.xDim, config.hideUnknown);
          if (!cancelled) setResult({ config, filters, developToolUse });
        } else if (config.chartType === 'table') {
          const data = await duckdbEngine.queryExplorerPage(config, filters, pageIndex, tableQuery);
          if (!cancelled) setResult(previous => ({
            config, filters, pageIndex, tableQuery, ...data,
            unfilteredTotal: tableQuery === DEFAULT_TABLE_QUERY ? data.totalRows
              : previous?.config === config && previous.filters === filters ? previous.unfilteredTotal : undefined,
          }));
        } else {
          const rows = await duckdbEngine.queryExplorer(config, filters);
          if (!cancelled) setResult({ config, filters, rows });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        const error = config.xDim === 'edit_year' && message.includes(EDIT_YEAR_UNAVAILABLE)
          ? EDIT_YEAR_UNAVAILABLE : failureMessage ?? (message || 'Unable to load chart data');
        if (!cancelled) setResult({ config, filters, error });
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [config, enabled, failureMessage, filters, invalid, pageIndex, tableQuery]);

  // A changed metric is visible before effects run. Never pair its new
  // label with the last result, even if the replacement query fails.
  const current = result?.config === config && result.filters === filters ? result : null;
  const rawRows = current?.rows ?? noRows;
  const displayConfig = useMemo(() => displayMetricConfig(view), [view]);
  const showShares = isCountMetric(config.metric) && view.chartType === stackScales(view)?.share;
  const rows = useMemo(() => showShares ? stackShareRows(rawRows, config.metric) : rawRows, [rawRows, showShares, config.metric]);
  const limit = categoryLimit(config, rows);
  return {
    queryConfig: config,
    displayConfig,
    rows,
    limitNote: limit?.note ?? '',
    topLimitReached: limit?.top ?? false,
    heatCells: current?.heatmap?.cells ?? noCells,
    heatmap: current?.heatmap,
    developToolUse: current?.developToolUse,
    issue: invalid ?? current?.error,
    loading: enabled && config.chartType !== 'gps_clusters' && !invalid && !current,
    pagination: {
      index: current?.pageIndex ?? 0,
      total: current?.unfilteredTotal ?? current?.rows?.length ?? current?.heatmap?.cells.length ?? 0,
      matching: current?.totalRows ?? 0,
      loading: config.chartType === 'table' && (current?.pageIndex !== pageIndex || current.tableQuery !== tableQuery) && !current?.error,
      query: tableQuery,
      onChange: (index: number) => setPage({ ...page, index }),
      onQueryChange: (query: ChartTableQuery) => setPage({ ...page, index: 0, query }),
    },
  };
}
