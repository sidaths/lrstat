import type { ChartColumn } from '../lib/chartTable';
import type { ExplorerChartConfig, MediaFilter, MetricKey } from '../types/photo';
import type { ExplorerRow } from '../lib/duckdbEngine';
import { DIMENSION_LABELS } from '../lib/explorerOptions';
import { countUnit, MEDIA_NOUNS, metricLabel } from '../lib/metricPresentation';
import { METRIC_DEFINITIONS } from '../lib/metrics';
import { cropMeasurementDetail, formatScatterValue, isCropComparison, scatterAxisCoverage, scatterAxisCoverageCount } from '../lib/scatter';
import { ChartTable } from './ChartTable';
import { dimensionColumn } from './ExplorerTable';

const fileSizeFilter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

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
  const crop = isCropComparison(config);
  const showMeasured = crop && rows.some(cropMeasurementDetail);
  const yMetric = config.yMetric ?? 'count';
  const xCoverage = !crop && rows.some(row => scatterAxisCoverage(config, row, 'x', media));
  const yCoverage = !crop && rows.some(row => scatterAxisCoverage(config, row, 'y', media));
  const totalLabel = crop ? `Total ${MEDIA_NOUNS[media]}` : `Matching ${countUnit(config, media)}`;
  const countColumn = (
    id: string, label: string, value: ChartColumn<ExplorerRow>['value'], shortLabel?: string,
  ): ChartColumn<ExplorerRow> => ({ id, label, shortLabel, numeric: true, value });
  const metricColumn = (id: string, metric: MetricKey, getValue: (row: ExplorerRow) => number | null): ChartColumn<ExplorerRow> => {
    const reading = (row: ExplorerRow) => {
      const value = getValue(row);
      return Number.isFinite(value) ? value : null;
    };
    return {
      ...countColumn(id, metricLabel({ ...config, metric }, media), reading),
      unit: METRIC_DEFINITIONS[metric].unit,
      filterValue: metric === 'total_file_size_mb' ? row => {
        const value = reading(row);
        return value === null ? null : Number(fileSizeFilter.format(value));
      } : undefined,
    };
  };
  const columns: ChartColumn<ExplorerRow>[] = [
    dimensionColumn('category', DIMENSION_LABELS.get(config.xDim) ?? config.xDim, config.xDim, row => row.x_val),
    countColumn('total', totalLabel, row => row.row_count, crop ? 'Total' : undefined),
  ];
  if (crop) columns.push(countColumn('cropped', `Cropped ${MEDIA_NOUNS[media]}`, row => row.cropped_count ?? null, 'Cropped'));
  columns.push(metricColumn('x', config.metric, row => row.metric_val));
  if (showMeasured) columns.push(countColumn('measured', 'Measured Crops', row => row.measured_crops ?? null));
  if (xCoverage) columns.push(countColumn('x-coverage', 'X coverage', row => scatterAxisCoverageCount(config, row, 'x')));
  columns.push(metricColumn('y', yMetric, row => row.metric_y_val ?? null));
  if (yCoverage) columns.push(countColumn('y-coverage', 'Y coverage', row => scatterAxisCoverageCount(config, row, 'y')));
  if (!rows.length) {
    return <p className="card-subtitle" role="status">{loading ? 'Loading…' : emptyMessage}</p>;
  }

  return (
    <ChartTable key={JSON.stringify([config.xDim, config.metric, yMetric, config.viewSwitch?.active, media, xCoverage, yCoverage])}
      columns={columns} rows={rows} label={label} loading={loading} paginate style={{ maxBlockSize: height ?? 530 }}
      renderRow={row => (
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
      )}
    />
  );
}
