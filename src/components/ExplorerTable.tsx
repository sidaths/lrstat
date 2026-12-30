import type { ChartColumn } from '../lib/chartTable';
import { naturalSeriesRank, UNRANKED_SERIES } from '../lib/chartOptions';
import type { ExplorerRow } from '../lib/duckdbEngine';
import { dimensionLabel } from '../lib/explorerOptions';
import {
  countLabel, FOCAL_SOURCE_FILTER_HINT, formatFocal35Sources, formatTableMetricValue, MEDIA_NOUNS, metricLabel, populationValue,
} from '../lib/metricPresentation';
import { COUNT_LABELS, isCountMetric, isEditTimeMetric, METRIC_DEFINITIONS } from '../lib/metrics';
import type { DimensionKey, ExplorerChartConfig, GlobalFilters, MetricKey } from '../types/photo';
import { ChartTable, type ChartTablePage } from './ChartTable';

export const EXPLORER_TABLE_MAX_HEIGHT = 420;

const fileSizeFilter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3, useGrouping: false });

function formatTableCell(metric: MetricKey, value: number | null, row: ExplorerRow) {
  if (metric === 'focal_length_35mm_sources') return formatFocal35Sources(row, 'table');
  if (metric === 'edit_estimate_count' && value !== null && row.edit_estimate_population !== undefined) {
    return populationValue({ eligible_count: value, row_count: row.edit_estimate_population });
  }
  return formatTableMetricValue(metric, value);
}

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
  pagination?: ChartTablePage;
  loading?: boolean;
  emptyMessage?: string;
}

export function dimensionColumn<T>(
  id: string, label: string, dimension: DimensionKey | 'none', value: (row: T) => string,
): ChartColumn<T> {
  const rank = naturalSeriesRank(dimension);
  return {
    id, label, value,
    order: row => {
      const name = value(row);
      if (!rank) return name === 'Unknown' && dimension !== 'none' ? null : name;
      const position = rank(name);
      return position === UNRANKED_SERIES ? null : position;
    },
  };
}

export function ExplorerTable({
  config, rows, media, label, height, showSeries = true, onSelectCategory, filterCategory, selectedCategory,
  pagination, loading, emptyMessage,
}: ExplorerTableProps) {
  const metric = METRIC_DEFINITIONS[config.metric];
  const countShare = isCountMetric(config.metric) && config.chartType.endsWith('_100');
  const isCount = metric?.kind === 'count' && !countShare;
  const perDay = metric?.kind === 'per_day';
  const isDate = metric?.kind === 'date';
  const editTime = isEditTimeMetric(config.metric);
  const exportDelay = config.metric === 'median_first_export_days';
  const isoRange = config.metric === 'iso_percentile_range';
  const focalSources = config.metric === 'focal_length_35mm_sources';
  const editCoverage = config.metric === 'edit_estimate_count';
  const standalone = config.chartType === 'table';
  const customMetrics = standalone ? config.tableColumns : undefined;
  const formatValue = (value: number | null) => formatTableMetricValue(config.metric, value);
  const seriesDimension = config.chartType === 'heatmap' ? config.yDim : config.breakdownDim;
  const grouped = seriesDimension !== 'none' && seriesDimension !== config.xDim;
  const includeSeries = showSeries && (grouped || !(standalone || editTime || isoRange || exportDelay));
  const detailCount = isoRange ? 2 : Number(perDay || exportDelay);
  // Keep the original population/detail layout for default tables.
  const defaultMetricCapacity = grouped ? 2 : 3;
  const includePopulation = !isCount && !focalSources && !editCoverage
    && (!standalone || (!isDate && 1 + detailCount < defaultMetricCapacity));
  const seriesLabel = seriesDimension === 'none' ? 'Series' : dimensionLabel(seriesDimension, config.metric);
  const valueLabel = isoRange ? 'Median ISO' : metricLabel(config, media);
  const populationLabel = countLabel(config, media);
  const noun = MEDIA_NOUNS[media];
  const unavailableExportRate = (row: ExplorerRow) => config.metric === 'recorded_export_rate' && row.metric_val === null;
  const customColumns = customMetrics?.map(key => {
    const { kind, unit, compactLabel } = METRIC_DEFINITIONS[key];
    const numeric = kind !== 'date';
    const read = (row: ExplorerRow) => row.tableValues?.[key] ?? null;
    const label = metricLabel({ ...config, metric: key }, media);
    const sources = key === 'focal_length_35mm_sources';
    return {
      id: `metric:${key}`, label,
      shortLabel: sources ? 'EXIF / Database / Override' : label === COUNT_LABELS[media] ? noun : compactLabel,
      numeric, unit, value: (row: ExplorerRow) => numeric ? read(row) : formatTableMetricValue(key, read(row)),
      ...(!numeric && {
        order: read,
        filterHint: 'Enter a date, part of a date, a comparison such as >=2025-01-01, or — for missing dates.',
      }),
      ...(sources && { filterHint: FOCAL_SOURCE_FILTER_HINT }),
      ...(key === 'edit_estimate_count' && { filterHint: 'Compare the number of photos with an estimate.' }),
      render: (row: ExplorerRow) => formatTableCell(key, read(row), row),
    };
  });
  const columns: ChartColumn<ExplorerRow>[] = [
    dimensionColumn('category', dimensionLabel(config.xDim, config.metric), config.xDim, row => row.x_val),
    ...(includeSeries ? [dimensionColumn<ExplorerRow>('series', seriesLabel, seriesDimension, row => row.series_val)] : []),
    ...(customColumns ?? [{
      id: 'metric', label: valueLabel, numeric: !isDate,
      shortLabel: isoRange ? 'P50' : focalSources ? 'EXIF / Database / Override' : valueLabel === COUNT_LABELS[media] ? noun : undefined,
      unit: countShare ? '%' : metric?.unit, value: (row: ExplorerRow) => isDate ? formatValue(row.metric_val) : row.metric_val,
      ...(isDate && {
        order: (row: ExplorerRow) => row.metric_val,
        filterHint: 'Enter a date or part of a date, such as 2025-09. Enter — for missing dates.',
      }),
      ...(focalSources && { filterHint: FOCAL_SOURCE_FILTER_HINT }),
      ...(editCoverage && { filterHint: 'Compare the number of photos with an estimate.' }),
      filterValue: config.metric === 'total_file_size_mb'
        ? (row: ExplorerRow) => row.metric_val === null ? null : Number(fileSizeFilter.format(row.metric_val)) : undefined,
    }]),
  ];
  if (!customColumns && isoRange) columns.push(
    { id: 'iso_p10', label: 'ISO P10', shortLabel: 'P10', numeric: true, unit: 'ISO', value: row => row.iso_p10 ?? null },
    { id: 'iso_p90', label: 'ISO P90', shortLabel: 'P90', numeric: true, unit: 'ISO', value: row => row.iso_p90 ?? null },
  );
  if (!customColumns && includePopulation) columns.push({
    id: 'population', label: populationLabel, numeric: true,
    shortLabel: populationLabel === COUNT_LABELS[media] ? noun
      : editTime ? 'With an estimate' : populationLabel === `${noun} measured` ? 'Measured' : undefined,
    value: row => unavailableExportRate(row) ? null : row.eligible_count ?? row.row_count,
  });
  if (!customColumns && perDay) columns.push({
    id: 'denominator', label: 'Shooting Days', numeric: true, value: row => row.denominator_count ?? null,
  });
  if (!customColumns && exportDelay) columns.push({
    id: 'negative_delay', label: 'Items with export before capture', shortLabel: 'Excluded',
    numeric: true, value: row => row.negative_delay_count ?? 0,
  });

  return (
    <ChartTable key={JSON.stringify([config.chartType, config.xDim, seriesDimension, config.metric, config.viewSwitch?.active, media, customMetrics])}
      rows={rows} columns={columns} label={label} page={standalone ? pagination : undefined} paginate
      className={isoRange ? 'chart-table-iso-range' : undefined}
      loading={loading} empty={emptyMessage} style={height ? { blockSize: height } : { maxBlockSize: EXPLORER_TABLE_MAX_HEIGHT }}
      renderRow={row => {
        const filter = filterCategory?.(row.x_val);
        const select = onSelectCategory ? () => onSelectCategory(row.x_val) : undefined;
        return (
          <tr key={JSON.stringify([row.x_val, row.series_val])}>
            <td>
              {filter || select ? (
                <button type="button" className="btn btn-ghost btn-sm chart-table-cell-action"
                  aria-label={filter ? `Filter by ${row.x_val}` : undefined}
                  aria-pressed={select ? selectedCategory === row.x_val : undefined}
                  onClick={filter ?? select}>
                  {row.x_val}
                </button>
              ) : row.x_val}
            </td>
            {includeSeries && <td>{row.series_val}</td>}
            {customColumns ? customColumns.map(column => (
              <td key={column.id} className={column.numeric ? 'num' : 'chart-table-date'}>{column.render(row)}</td>
            )) : <>
              <td className={isDate ? 'chart-table-date' : 'num'}>{formatTableCell(config.metric, row.metric_val, row)}</td>
              {isoRange && <>
                <td className="num">{formatValue(row.iso_p10 ?? null)}</td>
                <td className="num">{formatValue(row.iso_p90 ?? null)}</td>
              </>}
              {includePopulation && <td className="num">{perDay ? row.eligible_count?.toLocaleString() ?? '—'
                : unavailableExportRate(row) ? '—' : populationValue(row)}</td>}
              {perDay && <td className="num">{row.denominator_count?.toLocaleString() ?? '—'}</td>}
              {exportDelay && <td className="num">{(row.negative_delay_count ?? 0).toLocaleString()}</td>}
            </>}
          </tr>
        );
      }}
    />
  );
}
