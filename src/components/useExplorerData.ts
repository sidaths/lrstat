import { useEffect, useMemo, useState } from 'react';
import { duckdbEngine, type ExplorerRow, type HeatmapGrid } from '../lib/duckdbEngine';
import { canLimitExplorerCategories, chartIssue, stackScales, usesSeparateExplorerCategoryLimit } from '../lib/explorerRules';
import { displayMetricConfig, stackShareRows } from '../lib/metricPresentation';
import { isActivityMetric } from '../lib/metrics';
import type { ExplorerChartConfig, GlobalFilters } from '../types/photo';

interface Result {
  config: ExplorerChartConfig;
  filters: GlobalFilters;
  rows?: ExplorerRow[];
  heatmap?: HeatmapGrid;
  error?: string;
  pageIndex?: number;
  totalRows?: number;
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
    pieRemainder, excludeUnrated,
  } = view;
  const chartType = metric === 'count' || isActivityMetric(metric) ? stackScales(view)?.count ?? view.chartType : view.chartType;
  return useMemo(() => ({
    yMetric, minGroupSize, scatterRank, developTool, developTools, activityRange,
    chartType, xDim, yDim, breakdownDim, metric, median, topN, topMode, topPercentile,
    xTopN, xTopMode, xTopPercentile, sortOrder, hideUnknown, showUnknownBreakdown,
    heatmapXLimit, heatmapYLimit, heatmapXOrder, heatmapYOrder,
    pieRemainder, excludeUnrated,
  }), [
    yMetric, minGroupSize, scatterRank, developTool, developTools, activityRange,
    chartType, xDim, yDim, breakdownDim, metric, median, topN, topMode, topPercentile,
    xTopN, xTopMode, xTopPercentile, sortOrder, hideUnknown, showUnknownBreakdown,
    heatmapXLimit, heatmapYLimit, heatmapXOrder, heatmapYOrder,
    pieRemainder, excludeUnrated,
  ]);
}

function categoryLimitNote(config: ExplorerChartConfig, rows: ExplorerRow[]): string {
  if (!rows.length || !canLimitExplorerCategories(config)) return '';
  const separate = usesSeparateExplorerCategoryLimit(config);
  const mode = separate ? config.xTopMode : config.topMode;
  if (mode === 'percentile') {
    const target = separate ? config.xTopPercentile : config.topPercentile;
    return ` · ${target ?? 90}% target (max 50)`;
  }
  const limit = separate ? config.xTopN : config.topN;
  if (mode === 'all' || limit === undefined || rows.length < limit) return '';
  if (separate && new Set(rows.map(row => row.x_val)).size < limit) return '';
  return ` · Top ${limit}`;
}

/** Keep the chart, table and CSV tied to the same metric and filters. */
export function useExplorerData(view: ExplorerChartConfig, filters: GlobalFilters, enabled = true, failureMessage?: string) {
  const config = useQueryConfig(view);
  const [result, setResult] = useState<Result | null>(null);
  const [page, setPage] = useState({ config, filters, index: 0 });
  if (page.config !== config || page.filters !== filters) {
    setPage({ config, filters, index: 0 });
  }
  // Chart queries already need all plotted rows. Only a standalone table
  // asks DuckDB for another page when the user advances.
  const pageIndex = config.chartType === 'table' ? page.index : 0;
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
        } else if (config.chartType === 'table') {
          const data = await duckdbEngine.queryExplorerPage(config, filters, pageIndex);
          if (!cancelled) setResult({ config, filters, pageIndex, ...data });
        } else {
          const rows = await duckdbEngine.queryExplorer(config, filters);
          if (!cancelled) setResult({ config, filters, rows });
        }
      } catch (err) {
        const error = failureMessage ?? (err instanceof Error && err.message ? err.message : 'Unable to load chart data');
        if (!cancelled) setResult({ config, filters, error });
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [config, enabled, failureMessage, filters, invalid, pageIndex]);

  // A changed metric is visible before effects run. Never pair its new
  // label with the last result, even if the replacement query fails.
  const current = result?.config === config && result.filters === filters ? result : null;
  const rawRows = current?.rows ?? noRows;
  const displayConfig = useMemo(() => displayMetricConfig(view), [view]);
  const showShares = (config.metric === 'count' || isActivityMetric(config.metric))
    && view.chartType === stackScales(view)?.share;
  const rows = useMemo(() => showShares ? stackShareRows(rawRows) : rawRows, [rawRows, showShares]);
  return {
    queryConfig: config,
    displayConfig,
    rows,
    limitNote: categoryLimitNote(config, rows),
    heatCells: current?.heatmap?.cells ?? noCells,
    heatmap: current?.heatmap,
    issue: invalid ?? current?.error,
    loading: enabled && config.chartType !== 'gps_clusters' && !invalid && !current,
    pagination: {
      index: current?.pageIndex ?? page.index,
      total: current?.totalRows ?? current?.rows?.length ?? current?.heatmap?.cells.length ?? 0,
      onChange: (index: number) => setPage({ config, filters, index }),
    },
  };
}
