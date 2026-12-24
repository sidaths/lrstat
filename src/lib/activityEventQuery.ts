import type { MetricKey } from '../types/photo';

type ActivityMetric = Extract<MetricKey, 'develop_actions' | 'export_events'>;

// An hourly row can contain several events. Keep the stored count as its
// weight and decode the UTC hour as a timestamp without a time zone.
export function buildActivityEventSource(metric: ActivityMetric, byTool = false, selectedPhotos?: string): string {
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
    WHERE ${count} > 0`;
}
