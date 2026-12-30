import { parseIsoDate, validActivityRange } from './dateFilters';
import type { ActivityDateRange, MetricKey } from '../types/photo';

type ActivityMetric = Extract<MetricKey, 'develop_actions' | 'export_events'>;

// An hourly row can contain several events. Keep the stored count as its
// weight and decode the UTC hour as a timestamp without a time zone.
export function buildActivityEventSource(
  metric: ActivityMetric, byTool = false, selectedPhotos?: string, range?: ActivityDateRange,
): string {
  // Restrict raw UTC hours before grouping. Capture filters select photos
  // independently, even for a breakdown by the photo's original year.
  if (range !== undefined && !validActivityRange(range)) throw new Error('Invalid activity date range.');
  const firstHour = (date: string) => parseIsoDate(date)!.getTime() / 3_600_000;
  const start = range?.from ? ` AND h.epoch_hour >= ${firstHour(range.from)}` : '';
  const end = range?.to ? ` AND h.epoch_hour < ${firstHour(range.to) + 24}` : '';
  const hours = byTool ? 'develop_tool_hours' : 'activity_hours';
  const count = byTool ? 'h.actions' : `h.${metric}`;
  const photoSource = selectedPhotos
    ? `${selectedPhotos} selected JOIN photos_raw raw USING (id)`
    : 'photos_raw raw';
  return `SELECT * EXCLUDE (h),
    make_timestamp(h.epoch_hour::BIGINT * 3600000000) AS activity_time,
    ${count} AS activity_count${byTool ? ', h.tool AS activity_tool' : ''}
    FROM (
      SELECT ${selectedPhotos ? 'selected.*' : 'raw.id'}, UNNEST(raw.${hours}) AS h
      FROM ${photoSource}
    )
    WHERE ${count} > 0${start}${end}`;
}

// Use retained Export history only. An empty or unavailable event list
// cannot establish when an item was first exported.
export function buildFirstExportDelaySource(photos: string, hasActivityHours: boolean): string {
  if (!hasActivityHours) {
    return `(SELECT *, NULL::INTEGER AS first_export_delay_days, FALSE AS first_export_precedes_capture
      FROM ${photos})`;
  }
  const epoch = "DATE '1970-01-01'";
  const start = `DATEDIFF('hour', ${epoch}, DATE '0001-01-01')`;
  const end = `DATEDIFF('hour', ${epoch}, DATE '9999-12-31') + 24`;
  const hours = `list_filter(raw.activity_hours, h ->
    h.export_events > 0 AND h.epoch_hour >= ${start} AND h.epoch_hour < ${end})`;
  const firstHour = `list_min(list_transform(${hours}, h -> h.epoch_hour))`;
  const exportDate = `${epoch} + FLOOR(${firstHour} / 24.0)::INTEGER`;
  return `(SELECT * EXCLUDE (delay),
      CASE WHEN delay >= 0 THEN delay END AS first_export_delay_days,
      delay < 0 AS first_export_precedes_capture
    FROM (
      SELECT selected.*, DATEDIFF('day', selected.capture_date, ${exportDate}) AS delay
      FROM ${photos} selected LEFT JOIN photos_raw raw USING (id)
    ))`;
}
