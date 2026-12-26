import type { ActivityDateRange, ActivityType, CalendarBreakdown, GlobalFilters } from '../types/photo';
import { calendarPeriodBounds, validCalendarPeriod } from './activityCalendar';
import { buildActivityEventSource } from './activityEventQuery';
import { parseIsoDate } from './dateFilters';
import { validCalendarBreakdown } from './explorerRules';
import { ACTIVITIES } from './metrics';
import { buildFromWithUnnest, buildWhereClause, filteredPhotoSource, getDimensionSpec, sqlQuote } from './sqlQueryBuilder';

function activitySource(metric: ActivityType, range?: ActivityDateRange, selectedPhotos?: string, byTool = false) {
  const columns = selectedPhotos ? '*' : 'id';
  if (metric === 'captures') {
    // Suspect capture timestamps never set the calendar range or contribute
    // counts, even when included elsewhere via the Media filter.
    return `SELECT ${columns}, capture_date AS activity_date, hour AS activity_hour, 1 AS n
      FROM ${selectedPhotos ?? 'photos_clean'} WHERE NOT suspected_clock_reset`;
  }
  return `SELECT ${columns}, activity_time::DATE AS activity_date,
    HOUR(activity_time)::INTEGER AS activity_hour, activity_count AS n
    FROM (${buildActivityEventSource(ACTIVITIES[metric].metric, byTool, selectedPhotos, range)})`;
}

// Date filters always refer to photos_clean.capture_date, whatever the event clock.
export function buildActivityCalendarQuery(metric: ActivityType, filters: GlobalFilters, day?: string, range?: ActivityDateRange) {
  if (day !== undefined && !parseIsoDate(day)) throw new Error('Invalid calendar day.');
  const where = buildWhereClause(filters);
  const byHour = day !== undefined;
  const hasHistory = metric !== 'captures';
  // The undated row reports entries without source coverage. An empty
  // history list indicates a scanned entry with zero recorded events.
  const coverage = hasHistory && !byHour
    ? ' UNION ALL SELECT id, NULL, NULL, 1 FROM photos_raw WHERE activity_hours IS NULL' : '';
  return `
    WITH activity AS (${activitySource(metric, range)}${coverage}),
    selected AS (SELECT id FROM photos_clean ${where})
    SELECT activity_date::VARCHAR AS date, ${byHour ? 'activity_hour' : 'NULL::INTEGER'} AS hour,
           COALESCE(SUM(n) FILTER (WHERE selected.id IS NOT NULL), 0) AS count,
           SUM(n) AS catalog_count
    FROM activity
    LEFT JOIN selected USING (id)
    ${byHour ? `WHERE activity_date = DATE ${sqlQuote(day)}` : hasHistory ? "WHERE activity_date IS NULL OR YEAR(activity_date) BETWEEN 1 AND 9999" : ''}
    GROUP BY ${byHour ? 'activity_date, activity_hour' : 'activity_date'}
    ORDER BY activity_date, hour`;
}

export function buildActivityCalendarBreakdownQuery(
  metric: ActivityType, filters: GlobalFilters, period: string, breakdown: CalendarBreakdown, range?: ActivityDateRange,
) {
  if (!validCalendarPeriod(period) || breakdown === 'none' || !validCalendarBreakdown(metric, breakdown)) {
    throw new Error('Invalid calendar breakdown.');
  }
  const byTool = breakdown === 'develop_tool';
  const selectedPhotos = filteredPhotoSource(filters);
  // Ordinary time dimensions follow the activity clock. Capture Year and
  // other photo metadata still come from the source photo.
  const spec = getDimensionSpec(breakdown, 'label', metric !== 'captures');
  const label = byTool ? 'activity_tool' : spec.selectExpr;
  const [first, last] = calendarPeriodBounds(period) ?? ['0001-01-01', '9999-12-31'];
  const date = 'activity_date::VARCHAR';
  const cell = period === 'all' ? `SUBSTRING(${date}, 1, 3) || '0s'`
    : period.endsWith('s') ? `SUBSTRING(${date}, 1, 4)`
    : period.length === 4 ? `SUBSTRING(${date}, 1, 7)`
    : period.length === 7 ? date
    : "COALESCE(LPAD(activity_hour::VARCHAR, 2, '0') || ':00', 'Unknown hour')";

  return `
    WITH activity AS (
      SELECT * FROM (${activitySource(metric, range, selectedPhotos, byTool)})
      WHERE activity_date BETWEEN DATE ${sqlQuote(first)} AND DATE ${sqlQuote(last)}
    )
    SELECT ${cell} AS cell, COALESCE(NULLIF(${label}::VARCHAR, ''), 'Unknown') AS label, SUM(n) AS count
    ${buildFromWithUnnest('activity', [spec], [], spec.unnestColumn)}
    GROUP BY 1, 2
    ORDER BY cell, count DESC, label`;
}
