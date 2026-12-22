import type { ExplorerChartConfig, MediaFilter } from '../types/photo';
import type { ExplorerRow } from './duckdbEngine';
import { countUnit, denominatorScope } from './metricPresentation';
import { formatMetricCell } from './metrics';

const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;

export function explorerCsv(config: ExplorerChartConfig, rows: readonly ExplorerRow[], media: MediaFilter) {
  const unit = countUnit(config, media);
  const scope = denominatorScope(config);
  const header = [
    'x_value', 'series', 'metric_value', 'row_count', 'count_unit',
    'eligible_count', 'denominator_count', 'denominator_scope',
  ];
  return [header.join(','), ...rows.map(row => [
    quote(row.x_val), quote(row.series_val), formatMetricCell(row.metric_val, 'csv'),
    row.row_count, unit, row.eligible_count, scope === 'group' ? row.row_count : row.denominator_count, scope,
  ].join(','))].join('\n');
}
