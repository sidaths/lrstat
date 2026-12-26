import type { ActivityType, ChartKind, ExplorerChartConfig } from '../types/photo';
import { CHART_TYPE_GROUPS } from './explorerOptions';
import { chartIssue, editExplorer, metricIssue } from './explorerRules';
import { ACTIVITIES, eventType } from './metrics';

export function explorerSubject(config: ExplorerChartConfig): ActivityType {
  return config.chartType === 'calendar' ? config.calendarMetric ?? 'captures' : eventType(config.metric);
}

export function selectExplorerSubject(config: ExplorerChartConfig, subject: ActivityType): ExplorerChartConfig {
  if (subject === explorerSubject(config)) return config;
  if (config.chartType === 'calendar') return editExplorer(config, { calendarMetric: subject });

  const metric = ACTIVITIES[subject].metric;
  if (!metricIssue(config, metric)) {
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
  const metric = ACTIVITIES[explorerSubject(config)].metric;
  return CHART_TYPE_GROUPS.map(group => ({
    ...group,
    options: group.options.filter(({ value }) =>
      value === config.chartType || !metricIssue({ chartType: value }, metric)),
  }));
}

export function editExplorerChartType(config: ExplorerChartConfig, chartType: ChartKind) {
  const next = editExplorer(config, { chartType });
  if (chartType === 'heatmap' && next.xDim === next.yDim) {
    return editExplorer(next, { yDim: next.xDim === 'month' ? 'hour' : 'month' });
  }
  if (chartType.endsWith('_100') && next.breakdownDim === 'none') {
    return editExplorer(next, { breakdownDim: next.xDim === 'camera' ? 'camera_brand' : 'camera' });
  }
  return next;
}
