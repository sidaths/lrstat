import type { ExplorerRow } from '../lib/duckdbEngine';
import { DIMENSION_LABELS } from '../lib/explorerOptions';
import { COUNT_LABELS, formatMetricCell, METRIC_DEFINITIONS } from '../lib/metrics';
import type { ExplorerChartConfig, GlobalFilters } from '../types/photo';

interface ExplorerTableProps {
  config: ExplorerChartConfig;
  rows: readonly ExplorerRow[];
  media: GlobalFilters['media'];
}

export function ExplorerTable({ config, rows, media }: ExplorerTableProps) {
  const metric = METRIC_DEFINITIONS[config.metric];
  const isCount = metric?.kind === 'count';
  const countLabel = COUNT_LABELS[media];
  const seriesDimension = config.chartType === 'heatmap' ? config.yDim : config.breakdownDim;
  const seriesLabel = seriesDimension === 'none' ? 'Series'
    : DIMENSION_LABELS.get(seriesDimension) ?? seriesDimension;

  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>{DIMENSION_LABELS.get(config.xDim) ?? config.xDim}</th>
          <th>{seriesLabel}</th>
          <th className="num">{isCount ? countLabel : metric?.label ?? 'Choose a metric'}</th>
          {!isCount && <th className="num">{countLabel}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={`${row.x_val}-${row.series_val}-${index}`}>
            <td>{row.x_val}</td>
            <td>{row.series_val}</td>
            <td className="num">{formatMetricCell(row.metric_val, 'table')}</td>
            {!isCount && <td className="num">{row.row_count.toLocaleString()}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
