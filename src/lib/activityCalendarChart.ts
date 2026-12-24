import type { ActivityType, CalendarBreakdown, ResolvedTheme } from '../types/photo';
import type { CalendarBreakdownRow, CalendarRow } from './activityCalendar';
import { buildLegendOption, buildSeriesOption, getThemeColors } from './chartOptions';
import { developToolLabel } from './developToolLabels';
import type { ExplorerRow } from './duckdbEngine';
import { ACTIVITIES } from './metrics';

const HOUR_LABELS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0') + ':00');
const UNKNOWN_HOUR = 'Unknown hour';
type HourTotal = [hour: string, count: number];

export function calendarHourTotals(rows: readonly CalendarRow[]) {
  const counts = new Map(rows.map(row => [row.hour, row.count]));
  const totals: HourTotal[] = HOUR_LABELS.map((label, hour) => [label, counts.get(hour) ?? 0]);
  const activeHours = totals.filter(([, count]) => count > 0).length;
  const unknown = counts.get(null) ?? 0;
  if (unknown > 0) totals.push([UNKNOWN_HOUR, unknown]);
  return { totals, activeHours, unknown };
}

export function buildCalendarHourChart(
  totals: readonly HourTotal[],
  metric: ActivityType,
  breakdown: CalendarBreakdown,
  index: ReadonlyMap<string, readonly CalendarBreakdownRow[]> | undefined,
  theme: ResolvedTheme,
) {
  const activity = ACTIVITIES[metric];
  const split = breakdown !== 'none' && index !== undefined;
  const groups = split ? totals.map(([hour, count]) => {
    const categories = new Map<string, number>();
    let classified = 0;
    for (const row of index.get(hour) ?? []) {
      if (row.count <= 0) continue;
      const label = breakdown === 'develop_tool' ? developToolLabel(row.label) : row.label;
      categories.set(label, (categories.get(label) ?? 0) + row.count);
      classified += row.count;
    }
    // Only dated tools come from a separate history that can be incomplete.
    // Photo groups can overlap or deliberately exclude entries.
    if (breakdown === 'develop_tool' && classified !== count) {
      if (classified > count) {
        categories.clear();
        classified = 0;
      }
      categories.set('Unknown', (categories.get('Unknown') ?? 0) + count - classified);
    }
    return Array.from(categories, ([label, count]) => ({ cell: hour, label, count }));
  }) : [];
  const firstCategory = groups.find(rows => rows.length > 0)?.[0].label ?? activity.label;
  const rows: ExplorerRow[] = totals.flatMap(([hour, count], i) =>
    (groups[i]?.length ? groups[i] : [{ label: firstCategory, count: split ? 0 : count }]).map(row => ({
      x_val: hour, series_val: row.label, metric_val: row.count, row_count: row.count,
    }))
  );
  const option = buildSeriesOption({
    chartType: split ? 'stacked_bar' : 'bar',
    xDim: 'hour',
    metric: activity.metric,
    breakdownDim: split ? breakdown : undefined,
  }, rows, theme);
  option.animation = false;
  if (option.xAxis && !Array.isArray(option.xAxis)) {
    option.xAxis.axisLabel = {
      ...option.xAxis.axisLabel,
      interval: 'auto',
      formatter: (label: string) => label === UNKNOWN_HOUR ? 'Unknown' : label,
      rotate: 0,
      hideOverlap: true,
      showMaxLabel: totals.length > HOUR_LABELS.length ? true : undefined,
    };
  }
  if (option.yAxis && !Array.isArray(option.yAxis) && option.yAxis.type === 'value') {
    option.yAxis.minInterval = 1;
  }
  if (split && !option.legend) option.legend = buildLegendOption([firstCategory], getThemeColors(theme));
  if (option.grid && !Array.isArray(option.grid) && !option.legend) option.grid.bottom = 34;
  if (!split && option.tooltip && !Array.isArray(option.tooltip)) {
    option.tooltip.valueFormatter = value => Number(value).toLocaleString();
  }
  return { option, details: groups.flat() };
}
