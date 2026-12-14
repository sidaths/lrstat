import { useEffect, useState } from 'react';
import { duckdbEngine, type ExplorerRow, type HeatmapResult } from '../lib/duckdbEngine';
import { chartIssue } from '../lib/explorerRules';
import type { ExplorerChartConfig, GlobalFilters } from '../types/photo';

interface Result {
  config: ExplorerChartConfig;
  filters: GlobalFilters;
  rows?: ExplorerRow[];
  heatCells?: HeatmapResult[];
  error?: string;
}

const noRows: ExplorerRow[] = [];
const noCells: HeatmapResult[] = [];

/** Keep the chart, table and CSV tied to the same metric and filters. */
export function useExplorerData(config: ExplorerChartConfig, filters: GlobalFilters) {
  const [result, setResult] = useState<Result | null>(null);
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
  }, [config, filters, invalid]);

  // A changed metric is visible before effects run. Never pair its new
  // label with the last result, even if the replacement query fails.
  const current = result?.config === config && result.filters === filters ? result : null;
  return {
    rows: current?.rows ?? noRows,
    heatCells: current?.heatCells ?? noCells,
    issue: invalid ?? current?.error,
    loading: !invalid && !current,
  };
}
