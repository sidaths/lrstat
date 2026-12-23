import { CALENDAR_BREAKDOWNS, type CalendarBreakdown, type CalendarMetric, type GlobalFilters } from '../types/photo';
import { calendarPeriodBounds, validCalendarPeriod } from './activityCalendar';
import { parseIsoDate } from './dateFilters';
import { buildWhereClause, getDimensionSpec, sqlQuote } from './sqlQueryBuilder';

const eventCount = { develop: 'develop_actions', exports: 'export_events' } as const;

function activitySource(metric: CalendarMetric, includeCoverage: boolean, byTool = false) {
  if (metric === 'captures') {
    // Suspect capture timestamps never set the calendar range or contribute
    // counts, even when included elsewhere via the Media filter.
    return 'SELECT id, capture_date AS activity_date, hour, 1 AS n FROM photos_clean WHERE NOT suspected_clock_reset';
  }
  const count = byTool ? 'h.actions' : `h.${eventCount[metric]}`;
  const stamp = 'make_timestamp(h.epoch_hour::BIGINT * 3600000000)';
  const hours = byTool ? 'develop_tool_hours' : 'activity_hours';
  const source = `SELECT id, ${stamp}::DATE AS activity_date,
    HOUR(${stamp})::INTEGER AS hour, ${count} AS n${byTool ? ', h.tool' : ''}
    FROM photos_raw, UNNEST(${hours}) hourly(h)
    WHERE ${count} > 0`;
  // The undated row carries source coverage, in entries, independently of
  // event counts. For scanned entries an empty list means zero recorded events.
  return includeCoverage
    ? source + ' UNION ALL SELECT id, NULL, NULL, 1 FROM photos_raw WHERE activity_hours IS NULL'
    : source;
}

// Date filters always refer to photos_clean.capture_date, whatever the event clock.
export function buildActivityCalendarQuery(metric: CalendarMetric, filters: GlobalFilters, day?: string) {
  if (day !== undefined && !parseIsoDate(day)) throw new Error('Invalid calendar day.');
  const where = buildWhereClause(filters);
  const byHour = day !== undefined;
  const hasHistory = metric !== 'captures';
  return `
    WITH activity AS (${activitySource(metric, !byHour)}),
    selected AS (SELECT id FROM photos_clean ${where})
    SELECT activity_date::VARCHAR AS date, ${byHour ? 'hour' : 'NULL::INTEGER AS hour'},
           COALESCE(SUM(n) FILTER (WHERE selected.id IS NOT NULL), 0) AS count,
           SUM(n) AS catalog_count
    FROM activity
    LEFT JOIN selected USING (id)
    ${byHour ? `WHERE activity_date = DATE ${sqlQuote(day)}` : hasHistory ? "WHERE activity_date IS NULL OR YEAR(activity_date) BETWEEN 1 AND 9999" : ''}
    GROUP BY ${byHour ? 'activity_date, hour' : 'activity_date'}
    ORDER BY activity_date, hour`;
}

export function buildActivityCalendarBreakdownQuery(
  metric: CalendarMetric, filters: GlobalFilters, period: string, breakdown: Exclude<CalendarBreakdown, 'none'>,
) {
  if (!validCalendarPeriod(period) || !CALENDAR_BREAKDOWNS.includes(breakdown)) {
    throw new Error('Invalid calendar breakdown.');
  }
  const byTool = breakdown === 'develop_tool';
  if (byTool && metric !== 'develop') throw new Error('Tool breakdown requires Develop actions.');
  const where = buildWhereClause(filters);
  const mediaLabel = byTool ? '' : `, ${getDimensionSpec(breakdown).selectExpr} AS category`;
  const label = byTool ? 'tool' : 'category';
  const [first, last] = calendarPeriodBounds(period) ?? ['0001-01-01', '9999-12-31'];
  const date = 'activity_date::VARCHAR';
  const cell = period === 'all' ? `SUBSTRING(${date}, 1, 3) || '0s'`
    : period.endsWith('s') ? `SUBSTRING(${date}, 1, 4)`
    : period.length === 4 ? `SUBSTRING(${date}, 1, 7)`
    : period.length === 7 ? date
    : "COALESCE(LPAD(hour::VARCHAR, 2, '0') || ':00', 'Unknown hour')";

  return `
    WITH selected AS (SELECT id${mediaLabel} FROM photos_clean ${where}),
    activity AS (${activitySource(metric, false, byTool)})
    SELECT ${cell} AS cell, COALESCE(NULLIF(${label}::VARCHAR, ''), 'Unknown') AS label, SUM(n) AS count
    FROM activity
    INNER JOIN selected USING (id)
    WHERE activity_date BETWEEN DATE ${sqlQuote(first)} AND DATE ${sqlQuote(last)}
    GROUP BY 1, 2
    ORDER BY cell, count DESC, label`;
}
