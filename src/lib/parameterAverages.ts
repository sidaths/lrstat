import type { ExplorerViewConfig } from '../types/photo';

export const PARAMETER_AVERAGES_TITLE = 'Parameter Averages by Year';

const tableColumns = [
  'count', 'avg_aperture', 'avg_iso', 'avg_focal_length_35mm', 'focal_length_35mm_sources',
] satisfies NonNullable<ExplorerViewConfig['tableColumns']>;

export const PARAMETER_AVERAGES_CONFIG: ExplorerViewConfig = {
  chartType: 'table', xDim: 'year', yDim: 'month', breakdownDim: 'none', metric: 'count',
  tableColumns, roundExposureAverages: true, topN: 10, sortOrder: 'dim_asc', hideUnknown: true,
};

export function isParameterAveragesTable(config: ExplorerViewConfig) {
  return config.chartType === 'table' && config.xDim === 'year' && config.breakdownDim === 'none' &&
    config.metric === 'count' && config.roundExposureAverages === true && config.sortOrder === 'dim_asc' &&
    config.hideUnknown && config.tableColumns?.length === tableColumns.length &&
    config.tableColumns.every((metric, index) => metric === tableColumns[index]);
}
