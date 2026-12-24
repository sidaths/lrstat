import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EXPLORER_PAGE_SIZE } from '../lib/sqlQueryBuilder';
import type { ExplorerRow } from '../lib/duckdbEngine';
import { dimensionLabel } from '../lib/explorerOptions';
import { countLabel, metricLabel, populationValue } from '../lib/metricPresentation';
import { formatMetricCell, isActivityMetric, METRIC_DEFINITIONS } from '../lib/metrics';
import type { ExplorerChartConfig, GlobalFilters } from '../types/photo';

interface ExplorerTableProps {
  config: ExplorerChartConfig;
  rows: readonly ExplorerRow[];
  media: GlobalFilters['media'];
  label: string;
  height?: number;
  showSeries?: boolean;
  onSelectCategory?: (value: string) => void;
  filterCategory?: (value: string) => (() => void) | undefined;
  selectedCategory?: string;
  pagination: { index: number; total: number; onChange: (index: number) => void };
}

export function ExplorerTable({
  config, rows, media, label, height, showSeries = true, onSelectCategory, filterCategory, selectedCategory, pagination,
}: ExplorerTableProps) {
  const { index, total, onChange } = pagination;
  const start = index * EXPLORER_PAGE_SIZE;
  const page = config.chartType === 'table' ? rows : rows.slice(start, start + EXPLORER_PAGE_SIZE);
  const metric = METRIC_DEFINITIONS[config.metric];
  const isCount = metric?.kind === 'count' && !(isActivityMetric(config.metric) && config.chartType.endsWith('_100'));
  const seriesDimension = config.chartType === 'heatmap' ? config.yDim : config.breakdownDim;
  const seriesLabel = seriesDimension === 'none' ? 'Series'
    : dimensionLabel(seriesDimension, config.metric);

  return (
    <>
      <div className="table-wrap explorer-table" role="region" aria-label={label}
        tabIndex={0} key={index} style={height ? { blockSize: height } : { maxBlockSize: 420 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>{dimensionLabel(config.xDim, config.metric)}</th>
              {showSeries && <th>{seriesLabel}</th>}
              <th className="num">{metricLabel(config, media)}</th>
              {!isCount && <th className="num">{countLabel(config, media)}</th>}
            </tr>
          </thead>
          <tbody>
            {page.map((row, index) => {
              const filter = filterCategory?.(row.x_val);
              const select = onSelectCategory ? () => onSelectCategory(row.x_val) : undefined;
              return (
                <tr key={`${row.x_val}-${row.series_val}-${index}`}>
                  <td>
                    {filter || select ? (
                      <button type="button" className="btn btn-ghost btn-sm"
                        aria-label={filter ? `Filter by ${row.x_val}` : undefined}
                        aria-pressed={select ? selectedCategory === row.x_val : undefined}
                        onClick={filter ?? select}>
                        {row.x_val}
                      </button>
                    ) : row.x_val}
                  </td>
                  {showSeries && <td>{row.series_val}</td>}
                  <td className="num">{formatMetricCell(row.metric_val, 'table')}</td>
                  {!isCount && <td className="num">{
                    config.metric === 'recorded_export_rate' && row.metric_val === null ? '—' : populationValue(row)
                  }</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {total > EXPLORER_PAGE_SIZE && (
        <div className="explorer-pager" role="group" aria-label={`${label} pages`}>
          <button className="btn btn-ghost btn-sm" type="button" aria-label="Previous page"
            disabled={index === 0} onClick={() => onChange(index - 1)}>
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span role="status">
            {`${(start + 1).toLocaleString()}–${(start + page.length).toLocaleString()} of ${total.toLocaleString()}`}
          </span>
          <button className="btn btn-ghost btn-sm" type="button" aria-label="Next page"
            disabled={start + page.length >= total} onClick={() => onChange(index + 1)}>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
