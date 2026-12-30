import type { ActivityType, ChartKind, ExplorerChartConfig } from '../types/photo';
import { CHART_TYPE_GROUPS, DEFAULT_EXPLORER_CONFIG } from './explorerOptions';
import { canLimitExplorerCategories, chartIssue, editExplorer, metricIssue, usesSeparateExplorerCategoryLimit } from './explorerRules';
import { ACTIVITIES, eventType, isEditTimeMetric } from './metrics';

export function explorerSubject(config: ExplorerChartConfig): ActivityType {
  if (config.chartType === 'calendar') return config.calendarMetric ?? 'captures';
  if (config.chartType === 'develop-tool-table') return 'develop';
  return isEditTimeMetric(config.metric) || config.metric === 'edit_estimate_count' ? 'develop' : eventType(config.metric);
}

export function selectExplorerSubject(config: ExplorerChartConfig, subject: ActivityType): ExplorerChartConfig {
  if (subject === explorerSubject(config)) return config;
  if (config.chartType === 'calendar') return editExplorer(config, { calendarMetric: subject });

  const metric = ACTIVITIES[subject].metric;
  if (config.chartType !== 'develop-tool-table' && !metricIssue(config, metric)) {
    const next = editExplorer(config, { metric });
    if (!chartIssue(next)) return next;
  }

  // A capture-only chart or an incompatible axis needs a dated view.
  // The active named view keeps its label and the other views stay intact.
  return editExplorer(config, {
    metric, chartType: 'line', xDim: 'year', breakdownDim: 'none', sortOrder: 'dim_asc',
    topMode: undefined, median: undefined,
  });
}

export function explorerChartTypeGroups(config: ExplorerChartConfig) {
  const subject = explorerSubject(config);
  const metric = config.chartType !== 'calendar' && isEditTimeMetric(config.metric)
    ? config.metric : ACTIVITIES[subject].metric;
  return CHART_TYPE_GROUPS.map(group => ({
    ...group,
    options: group.options.filter(({ value }) =>
      value === 'develop-tool-table' ? subject === 'develop'
        : value === config.chartType || !metricIssue({
          chartType: value, ...(config.xDim === 'edit_year' && { xDim: config.xDim }),
        }, metric)),
  }));
}

export function editExplorerChartType(config: ExplorerChartConfig, chartType: ChartKind) {
  const next = editExplorer(config, chartType === 'calendar'
    ? { chartType, calendarMetric: explorerSubject(config) } : { chartType });
  if (chartType === 'pie' && config.chartType !== 'pie' && canLimitExplorerCategories(next)) {
    const separateBefore = usesSeparateExplorerCategoryLimit(config);
    const separateAfter = usesSeparateExplorerCategoryLimit(next);
    const choseCategoryLimit = canLimitExplorerCategories(config) && (separateBefore
      ? config.xTopN !== undefined || config.xTopMode === 'percentile'
      : config.topMode !== undefined || config.topN !== DEFAULT_EXPLORER_CONFIG.topN);
    if (choseCategoryLimit) {
      // editExplorer already carries the primary limit out of a breakdown.
      // Scatter limits need moving into xTop for a doughnut on a fixed axis.
      if (separateBefore || !separateAfter) return next;
      return editExplorer(next, {
        xTopN: config.topMode === 'all' || config.topMode === 'percentile' ? undefined : config.topN,
        xTopMode: config.topMode === 'percentile' ? 'percentile' : undefined,
        xTopPercentile: config.topPercentile,
      });
    }
    return editExplorer(next, {
      ...(separateAfter
        ? { xTopN: 10, xTopMode: undefined } : { topN: 10, topMode: 'count' }),
      sortOrder: 'metric_desc', pieRemainder: true,
    });
  }
  if (chartType === 'heatmap' && next.xDim === next.yDim) {
    return editExplorer(next, { yDim: next.xDim === 'month' ? 'hour' : 'month' });
  }
  if (chartType.endsWith('_100') && next.breakdownDim === 'none') {
    return editExplorer(next, { breakdownDim: next.xDim === 'camera' ? 'camera_brand' : 'camera' });
  }
  return next;
}
