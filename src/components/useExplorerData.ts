import { useEffect, useState } from 'react';
import { duckdbEngine, type ExplorerRow, type HeatmapResult } from '../lib/duckdbEngine';
import { canLimitExplorerCategories, chartIssue, explorerLimitTarget } from '../lib/explorerRules';
import type { ExplorerChartConfig, GlobalFilters } from '../types/photo';

interface Result {
  config: ExplorerChartConfig;
  filters: GlobalFilters;
  rows?: ExplorerRow[];
  heatCells?: HeatmapResult[];
  error?: string;
  pageIndex?: number;
  totalRows?: number;
}

const noRows: ExplorerRow[] = [];
const noCells: HeatmapResult[] = [];

/** Keep the chart, table and CSV tied to the same metric and filters. */
export function useExplorerData(config: ExplorerChartConfig, filters: GlobalFilters) {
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
    if (invalid) return;
    let cancelled = false;
    async function load() {
      try {
        if (config.chartType === 'heatmap') {
          const heatCells = await duckdbEngine.queryHeatmap(
            config.xDim, config.yDim, config.metric, filters, config.hideUnknown
          );
          if (!cancelled) setResult({ config, filters, heatCells });
        } else if (config.chartType === 'table') {
          const data = await duckdbEngine.queryExplorerPage(config, filters, pageIndex);
          if (!cancelled) setResult({ config, filters, pageIndex, ...data });
        } else {
          const rows = await duckdbEngine.queryExplorer(config, filters);
          if (!cancelled) setResult({ config, filters, rows });
        }
      } catch (err) {
        const error = err instanceof Error && err.message ? err.message : 'Unable to load chart data';
        if (!cancelled) setResult({ config, filters, error });
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [config, filters, invalid, pageIndex]);

  // A changed metric is visible before effects run. Never pair its new
  // label with the last result, even if the replacement query fails.
  const current = result?.config === config && result.filters === filters ? result : null;
  const rows = current?.rows ?? noRows;
  const limitTarget = explorerLimitTarget(config);
  const rankedCategories = rows.length > 0 && config.metric !== 'cumulative' && limitTarget === 'categories';
  const rankedPrimary = rows.length > 0 && limitTarget === 'series' && canLimitExplorerCategories(config);
  let limitNote = '';
  if (rankedCategories && config.topMode !== 'all') {
    limitNote = config.topMode === 'percentile'
      ? ` · ${config.topPercentile ?? 90}% target (max 50)`
      : rows.length >= config.topN ? ` · Top ${config.topN}` : '';
  } else if (rankedPrimary) {
    if (config.xTopMode === 'percentile') {
      limitNote = ` · ${config.xTopPercentile ?? 90}% X target (max 50)`;
    } else if (config.xTopN !== undefined) {
      const distinctX = new Set(rows.map((r) => r.x_val)).size;
      if (distinctX >= config.xTopN) limitNote = ` · Top ${config.xTopN}`;
    }
  }
  return {
    rows,
    limitNote,
    heatCells: current?.heatCells ?? noCells,
    issue: invalid ?? current?.error,
    loading: !invalid && !current,
    pagination: {
      index: current?.pageIndex ?? page.index,
      total: current?.totalRows ?? current?.rows?.length ?? current?.heatCells?.length ?? 0,
      onChange: (index: number) => setPage({ config, filters, index }),
    },
  };
}
