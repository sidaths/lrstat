import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ExplorerChartConfig, MediaFilter } from '../types/photo';
import type { ExplorerRow } from '../lib/duckdbEngine';
import { DIMENSION_LABELS } from '../lib/explorerOptions';
import { countUnit, MEDIA_NOUNS, metricLabel } from '../lib/metricPresentation';
import { cropMeasurementDetail, formatScatterValue, isCropComparison, scatterAxisCoverage } from '../lib/scatter';
import { EXPLORER_PAGE_SIZE } from '../lib/sqlQueryBuilder';

interface ScatterTableProps {
  config: ExplorerChartConfig;
  rows: readonly ExplorerRow[];
  media?: MediaFilter;
  loading?: boolean;
  label?: string;
  height?: number;
  emptyMessage?: string;
  onGroupClick?: (group: string) => void;
  activeGroup?: string;
}

export function ScatterTable({
  config, rows, media = 'photos', loading = false, label = 'Scatter data', height,
  emptyMessage = 'No groups match the current filters.', onGroupClick, activeGroup,
}: ScatterTableProps) {
  const [page, setPage] = useState({ rows, index: 0 });
  const index = page.rows === rows ? page.index : 0;
  const start = index * EXPLORER_PAGE_SIZE;
  const slice = rows.slice(start, start + EXPLORER_PAGE_SIZE);
  const crop = isCropComparison(config);
  const showMeasured = crop && rows.some(cropMeasurementDetail);
  const yMetric = config.yMetric ?? 'count';
  const xCoverage = !crop && rows.some(row => scatterAxisCoverage(config, row, 'x', media));
  const yCoverage = !crop && rows.some(row => scatterAxisCoverage(config, row, 'y', media));
  const totalLabel = crop ? `Total ${MEDIA_NOUNS[media]}` : `Matching ${countUnit(config, media)}`;
  if (!rows.length) {
    return <p className="card-subtitle" role="status">{loading ? 'Loading…' : emptyMessage}</p>;
  }

  return (
    <>
      <div
        className="table-wrap explorer-table"
        role="region"
        aria-label={label}
        aria-busy={loading}
        tabIndex={0}
        style={{ maxBlockSize: height ?? 530, opacity: loading ? 0.6 : 1 }}
      >
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{DIMENSION_LABELS.get(config.xDim) ?? config.xDim}</th>
              <th scope="col" className="num">{totalLabel}</th>
              {crop && <th scope="col" className="num">Cropped {MEDIA_NOUNS[media]}</th>}
              <th scope="col" className="num">{metricLabel(config, media)}</th>
              {showMeasured && <th scope="col" className="num">Measured Crops</th>}
              {xCoverage && <th scope="col" className="num">X coverage</th>}
              <th scope="col" className="num">{metricLabel({ ...config, metric: yMetric }, media)}</th>
              {yCoverage && <th scope="col" className="num">Y coverage</th>}
            </tr>
          </thead>
          <tbody>
            {slice.map(row => (
              <tr key={row.x_val}>
                <td>
                  {onGroupClick ? (
                    <button
                      type="button"
                      onClick={() => onGroupClick(row.x_val)}
                      aria-pressed={activeGroup !== undefined ? activeGroup === row.x_val : undefined}
                      title={`Filter by ${row.x_val}`}
                      style={{
                        background: 'none', border: 0, padding: 0, font: 'inherit',
                        color: activeGroup === row.x_val ? 'var(--accent)' : 'var(--text-primary)',
                        fontWeight: activeGroup === row.x_val ? 600 : 500,
                        textAlign: 'start', cursor: 'pointer', textDecoration: 'underline',
                        textDecorationColor: 'var(--border-strong)', textUnderlineOffset: 3,
                      }}
                    >
                      {row.x_val}
                    </button>
                  ) : row.x_val}
                </td>
                <td className="num">{row.row_count.toLocaleString()}</td>
                {crop && <td className="num">{row.cropped_count?.toLocaleString()}</td>}
                <td className="num">{formatScatterValue(config.metric, row.metric_val)}</td>
                {showMeasured && <td className="num">{row.measured_crops?.toLocaleString()}</td>}
                {xCoverage && <td className="num">{scatterAxisCoverage(config, row, 'x', media)}</td>}
                <td className="num">{formatScatterValue(yMetric, row.metric_y_val)}</td>
                {yCoverage && <td className="num">{scatterAxisCoverage(config, row, 'y', media)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > EXPLORER_PAGE_SIZE && (
        <div className="explorer-pager" role="group" aria-label={`${label} pages`}>
          <button className="btn btn-ghost btn-sm" type="button" aria-label="Previous page"
            disabled={index === 0} onClick={() => setPage({ rows, index: index - 1 })}>
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span role="status">
            {`${(start + 1).toLocaleString()}–${(start + slice.length).toLocaleString()} of ${rows.length.toLocaleString()}`}
          </span>
          <button className="btn btn-ghost btn-sm" type="button" aria-label="Next page"
            disabled={start + slice.length >= rows.length} onClick={() => setPage({ rows, index: index + 1 })}>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
