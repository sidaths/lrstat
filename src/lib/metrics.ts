import type { ActivityType, MediaFilter, MetricKey, SortOrder } from '../types/photo';
import { formatActivityMedianDate } from './dateFilters';

// Both culling proportions use every row in the group, including unrated
// entries and rejected photos. Overview also needs the unscaled numerators.
export const CULLING_RATES = {
  pick_rate: { title: 'Pick Rate', column: 'pick', countSql: 'COUNT(*) FILTER (WHERE pick = 1)' },
  rated_3_plus_rate: { title: 'Rated 3★ or Higher', column: 'rating', countSql: 'COUNT(*) FILTER (WHERE rating >= 3)' },
} as const;
export type CullingRate = keyof typeof CULLING_RATES;

const focal35SourceCounts = {
  focal35Native: "COUNT(*) FILTER (WHERE focal_length_35mm_source = 'native')",
  focal35Database: "COUNT(*) FILTER (WHERE focal_length_35mm_source = 'database')",
  focal35Override: "COUNT(*) FILTER (WHERE focal_length_35mm_source = 'override')",
};
export type Focal35SourceCounts = Record<keyof typeof focal35SourceCounts, number>;
export const FOCAL_35MM_SOURCE_AGGREGATES = Object.entries(focal35SourceCounts)
  .map(([column, expr]) => `${expr} AS ${column}`).join(', ');
export const FOCAL_35MM_SOURCE_COLUMNS = Object.keys(focal35SourceCounts) as (keyof Focal35SourceCounts)[];

export const PARAMETER_AVERAGE_PRECISION: Partial<Record<MetricKey, number>> = {
  avg_aperture: 1,
  avg_iso: 0,
};

type MetricDefinition = {
  label: string;
  compactLabel?: string;
  unit: 'entries' | 'days' | '/day' | 'date' | '%' | 'ISO' | 'mm' | 'f/' | '×' | 'MP' | 'MB' | 'min' | 's';
  aggregateSql: string;
  rankSql?: string;
  rowCountSql?: string;
  eligibleCountSql?: string;
  denominatorCountSql?: string;
  rateSampleSql?: string;
  decimalPlaces?: number;
} & (
  // Breakdowns project these inputs before grouping. The first column
  // supplies the per-item reading for a measurement's Y median.
  | { kind: 'measurement'; inputs: readonly [string, ...string[]]; medianLabel: string }
  | { kind: 'filtered_count'; inputs: readonly [string]; plural: string }
  | { kind: 'date'; inputs: readonly [string]; defaultSortOrder: 'metric_asc' | 'metric_desc' }
  | { kind: 'count' | 'share' | 'running' | 'rate' | 'per_day' | 'distinct' | 'sum'; inputs: readonly string[] }
);

// Round once in hundredths of a percent. Scaling after division can move
// an exact tie such as 23 of 4,000 just below 0.575% in floating point.
export function percentageSql(numerator: string, denominator: string): string {
  return `ROUND(10000.0 * ${numerator} / NULLIF(${denominator}, 0)) / 100.0`;
}

// Count stacks can change scale without another trip to DuckDB.
export function countPercentage(count: number, total: number): number {
  return total ? Math.round(count * 10000 / total) / 100 : 0;
}

function rate(key: CullingRate): MetricDefinition {
  const { title, column, countSql } = CULLING_RATES[key];
  return {
    label: `${title} (%)`, kind: 'rate', unit: '%', inputs: [column],
    aggregateSql: percentageSql(countSql, 'COUNT(*)'),
    rankSql: `${countSql}::DOUBLE / NULLIF(COUNT(*), 0)`,
  };
}

const shootingDays = 'COUNT(DISTINCT capture_date)';
export const FLAGGED_COUNT_SQL = 'COUNT(*) FILTER (WHERE pick IN (-1, 1))';

function perShootingDay(label: string, inputs: readonly string[], numerator: string): MetricDefinition {
  // Days come from every dated reading in the group, including unpicked days.
  return {
    label, inputs, kind: 'per_day', unit: '/day', decimalPlaces: 2,
    aggregateSql: `${numerator}::DOUBLE / NULLIF(${shootingDays}, 0)`,
    eligibleCountSql: numerator,
    denominatorCountSql: shootingDays,
  };
}

// Shares and running totals first count observations. Their windows run
// later, after grouping, so these three metrics share a base aggregate.
const entries = { inputs: [], aggregateSql: 'CAST(COUNT(*) AS DOUBLE)' };
// An occupied hour can represent several actions on the same photo.
// Weight both plotted counts and frequency rankings by those actions.
const activity = {
  inputs: ['activity_count'],
  aggregateSql: 'SUM(activity_count)::BIGINT',
  rowCountSql: 'SUM(activity_count)::BIGINT',
};

// Charts persist a metric and calendars persist its activity type. Keep both
// selectors, their counts and the time axis tied to the same definition.
export const ACTIVITIES = {
  captures: {
    metric: 'count', label: 'Captures', shortLabel: 'Captures', axis: 'Capture', group: 'Time & Cadence',
    summary: 'Camera time',
    hint: 'Analyze catalog items by capture time on the camera clock',
  },
  develop: {
    metric: 'develop_actions', label: 'Develop Actions', shortLabel: 'Develop', axis: 'Edit', group: 'Develop Event',
    summary: 'Edit time (UTC) · Excludes likely batches',
    hint: 'Count recognized tool actions by edit time in UTC, excluding likely batches',
  },
  exports: {
    metric: 'export_events', label: 'Exports', shortLabel: 'Exports', axis: 'Export', group: 'Export Event',
    summary: 'Export time (UTC) · Includes repeat exports',
    hint: 'Count each recorded photo export by export time in UTC, including repeats',
  },
} as const satisfies Record<ActivityType, {
  metric: MetricKey; label: string; shortLabel: string; axis: string;
  group: string; summary: string; hint: string;
}>;

export function eventType(metric: MetricKey): ActivityType {
  if (metric === ACTIVITIES.develop.metric) return 'develop';
  if (metric === ACTIVITIES.exports.metric) return 'exports';
  return 'captures';
}

export function isActivityMetric(metric: MetricKey): metric is 'export_events' | 'develop_actions' {
  return eventType(metric) !== 'captures';
}

export const CROPPED_COUNT_SQL = 'COUNT(*) FILTER (WHERE is_cropped)';
export const MEASURED_CROPS_SQL = 'COUNT(crop_ratio) FILTER (WHERE is_cropped)';
export const DEVELOP_TOOL_ACTION_BUCKETS = ['0 actions', '1–4 actions', '5–19 actions', '20+ actions'] as const;

const recordedExports = 'COUNT(*) FILTER (WHERE recorded_export)';
const recordedExportSample = 'COUNT(recorded_export)';
const sortedMeasuredFiles = `list(DISTINCT (source_file_id, file_size_bytes)
  ORDER BY (source_file_id, file_size_bytes)) FILTER (WHERE file_size_bytes IS NOT NULL AND source_file_id > 0)`;
// Zip each file with its successor so the filter reads only two records
// per iteration. Indexing the aggregate inside a lambda repeats the list
// for each element, which becomes expensive for large extension groups.
const adjacentMeasuredFiles = `list_zip(
  ${sortedMeasuredFiles}, list_slice(list_append(${sortedMeasuredFiles}, NULL), 2, -1)
)`;

// Copies can disagree about the original file's size. Sorting by ID and
// bytes lets us keep the largest reading for each ID in the displayed group.
const largestSizesByFile = `list_transform(
  list_filter(${adjacentMeasuredFiles}, pair -> pair[1][1] IS DISTINCT FROM pair[2][1]),
  pair -> pair[1][2]
)`;

export const STANDARD_EDIT_GAP_SECONDS = 120;
const standardEditTime = `develop_history_seconds_${STANDARD_EDIT_GAP_SECONDS}`;

function medianEditTime(gap: number): MetricDefinition {
  const column = `develop_history_seconds_${gap}`;
  return {
    label: `Median Estimated Edit Time (${gap / 60} min gap)`,
    compactLabel: 'Median Estimated Edit Time',
    medianLabel: 'Median estimated edit time',
    kind: 'measurement', unit: 's', inputs: [column], aggregateSql: `MEDIAN(${column})`,
  };
}

// Keep unrounded seconds for ranking and export. SUM, AVG and MEDIAN all
// ignore missing estimates, and return NULL when none of the photos qualify.
const editTimeMetrics = {
  total_edit_seconds: {
    label: 'Total Edit Time', kind: 'sum', unit: 's',
    inputs: [standardEditTime], aggregateSql: `SUM(${standardEditTime})`,
  },
  avg_edit_seconds: {
    label: 'Average Edit Time', kind: 'measurement', unit: 's',
    inputs: [standardEditTime], aggregateSql: `AVG(${standardEditTime})`, medianLabel: 'Median estimated edit time',
  },
  median_edit_seconds_60: medianEditTime(60),
  median_edit_seconds_120: medianEditTime(STANDARD_EDIT_GAP_SECONDS),
  median_edit_seconds_300: medianEditTime(300),
} satisfies Partial<Record<MetricKey, MetricDefinition>>;

export function isEditTimeMetric(metric: MetricKey): metric is keyof typeof editTimeMetrics {
  return Object.hasOwn(editTimeMetrics, metric);
}

export function isTableOnlyMetric(metric: MetricKey): boolean {
  return metric === 'focal_length_35mm_sources' || metric === 'edit_estimate_count';
}

export const VALID_ISO_READING = 'iso > 0 AND isfinite(iso)';

function isoQuantile(label: string, fraction: number): MetricDefinition {
  return {
    label, kind: 'measurement', unit: 'ISO', medianLabel: 'Median photo ISO', inputs: ['iso'],
    aggregateSql: `QUANTILE_CONT(iso::DOUBLE, ${fraction}) FILTER (WHERE ${VALID_ISO_READING})`,
    eligibleCountSql: `COUNT(*) FILTER (WHERE ${VALID_ISO_READING})`, decimalPlaces: 1,
  };
}

export const METRIC_DEFINITIONS: Record<MetricKey, MetricDefinition> = {
  cropped_count: {
    label: 'Cropped Count', plural: 'Crops', kind: 'filtered_count', unit: 'entries', inputs: ['is_cropped'],
    aggregateSql: CROPPED_COUNT_SQL,
  },
  crop_rate: {
    label: 'Crop Rate (%)', kind: 'rate', unit: '%', inputs: ['is_cropped'],
    aggregateSql: `100.0 * (${CROPPED_COUNT_SQL}) / COUNT(*)`, decimalPlaces: 1,
  },
  avg_frame_retained_pct: {
    label: 'Average Frame Retained (%)', compactLabel: 'Frame Retained (%)',
    kind: 'rate', unit: '%', inputs: ['crop_ratio', 'is_cropped'],
    aggregateSql: '100.0 * AVG(crop_ratio) FILTER (WHERE is_cropped)', decimalPlaces: 1,
  },
  count: { label: 'Photo Count', kind: 'count', unit: 'entries', ...entries },
  export_events: { label: ACTIVITIES.exports.label, kind: 'count', unit: 'entries', ...activity },
  develop_actions: { label: ACTIVITIES.develop.label, kind: 'count', unit: 'entries', ...activity },
  pct: { label: '% of Total', kind: 'share', unit: '%', ...entries },
  cumulative: { label: 'Cumulative Count', kind: 'running', unit: 'entries', ...entries },
  distinct_days: {
    label: 'Distinct Shooting Days', compactLabel: 'Shooting Days', kind: 'distinct', unit: 'days',
    inputs: ['capture_date'],
    aggregateSql: `CAST(${shootingDays} AS DOUBLE)`,
  },
  photos_per_shooting_day: perShootingDay('Photos per Shooting Day', ['capture_date'], 'COUNT(capture_date)'),
  first_use: {
    label: 'First Use', kind: 'date', unit: 'date', inputs: ['capture_date'], defaultSortOrder: 'metric_asc',
    aggregateSql: "DATEDIFF('day', DATE '1970-01-01', MIN(capture_date))",
    eligibleCountSql: 'COUNT(capture_date)',
  },
  most_recent_use: {
    label: 'Most Recent Use', kind: 'date', unit: 'date', inputs: ['capture_date'], defaultSortOrder: 'metric_desc',
    aggregateSql: "DATEDIFF('day', DATE '1970-01-01', MAX(capture_date))",
    eligibleCountSql: 'COUNT(capture_date)',
  },
  total_megapixels: {
    label: 'Total Megapixels (MP)', kind: 'sum', unit: 'MP',
    inputs: ['megapixels'], aggregateSql: 'SUM(megapixels)', decimalPlaces: 1,
  },
  total_video_minutes: {
    label: 'Total Video Duration (min)', kind: 'sum', unit: 'min', inputs: ['video_duration'],
    // Accumulate the source seconds with compensation before converting units.
    aggregateSql: 'FSUM(video_duration) / 60.0',
  },
  total_file_size_mb: {
    label: 'Recorded File Size', kind: 'distinct', unit: 'MB',
    inputs: ['file_size_bytes', 'source_file_id'],
    aggregateSql: `list_sum(${largestSizesByFile}) / 1000000.0`,
  },
  median_file_size_mb: {
    label: 'Median Recorded File Size', kind: 'distinct', unit: 'MB',
    inputs: ['file_size_bytes', 'source_file_id'],
    rowCountSql: 'COUNT(DISTINCT source_file_id) FILTER (WHERE source_file_id > 0)',
    eligibleCountSql: 'COUNT(DISTINCT source_file_id) FILTER (WHERE file_size_bytes IS NOT NULL AND source_file_id > 0)',
    aggregateSql: `list_aggregate(${largestSizesByFile}, 'median') / 1000000.0`,
    decimalPlaces: 2,
  },
  pick_count: {
    label: 'Pick Count', plural: 'Picks', kind: 'filtered_count', unit: 'entries', inputs: ['pick'],
    aggregateSql: CULLING_RATES.pick_rate.countSql,
  },
  reject_count: {
    label: 'Reject Count', plural: 'Rejects', kind: 'filtered_count', unit: 'entries', inputs: ['pick'],
    aggregateSql: 'COUNT(*) FILTER (WHERE pick = -1)',
  },
  picks_per_shooting_day: perShootingDay('Picks per Shooting Day', ['pick', 'capture_date'],
    'COUNT(*) FILTER (WHERE pick = 1 AND capture_date IS NOT NULL)'),
  flag_coverage: {
    label: 'Flag Coverage (%)', kind: 'rate', unit: '%', inputs: ['pick'],
    aggregateSql: percentageSql(FLAGGED_COUNT_SQL, 'COUNT(*)'),
    rankSql: `${FLAGGED_COUNT_SQL}::DOUBLE / NULLIF(COUNT(*), 0)`,
    eligibleCountSql: FLAGGED_COUNT_SQL,
    denominatorCountSql: 'COUNT(*)',
  },
  pick_share_of_flags: {
    label: 'Picks Among Flags (%)', kind: 'rate', unit: '%', inputs: ['pick'],
    aggregateSql: percentageSql(CULLING_RATES.pick_rate.countSql, FLAGGED_COUNT_SQL),
    rankSql: `${CULLING_RATES.pick_rate.countSql}::DOUBLE / NULLIF(${FLAGGED_COUNT_SQL}, 0)`,
    eligibleCountSql: CULLING_RATES.pick_rate.countSql,
    denominatorCountSql: FLAGGED_COUNT_SQL,
    rateSampleSql: FLAGGED_COUNT_SQL,
  },
  pick_rate: rate('pick_rate'),
  rated_3_plus_rate: rate('rated_3_plus_rate'),
  recorded_export_rate: {
    label: 'Recorded Export Rate (%)', kind: 'rate', unit: '%', inputs: ['recorded_export'],
    aggregateSql: percentageSql(recordedExports, recordedExportSample),
    rankSql: `${recordedExports}::DOUBLE / NULLIF(${recordedExportSample}, 0)`,
    eligibleCountSql: `CASE WHEN ${recordedExportSample} > 0 THEN ${recordedExports} END`,
    rateSampleSql: recordedExportSample,
  },
  median_first_export_days: {
    label: 'Median Time to First Recorded Export (days)', compactLabel: 'Median Time to First Recorded Export',
    kind: 'measurement', unit: 'days', inputs: ['first_export_delay_days', 'first_export_precedes_capture'],
    aggregateSql: 'MEDIAN(first_export_delay_days)', medianLabel: 'Median time to first export',
  },
  ...editTimeMetrics,
  edit_estimate_count: {
    label: 'Photos with an estimate', compactLabel: 'Edit Time Coverage', plural: 'Photos with an estimate',
    kind: 'filtered_count', unit: 'entries', inputs: [standardEditTime], aggregateSql: `COUNT(${standardEditTime})`,
  },
  edited_rate: {
    label: 'Edited Rate (%)', kind: 'rate', unit: '%', inputs: ['is_edited'],
    aggregateSql: percentageSql('COUNT(*) FILTER (WHERE is_edited)', 'COUNT(*)'),
    rankSql: 'COUNT(*) FILTER (WHERE is_edited)::DOUBLE / NULLIF(COUNT(*), 0)',
  },
  avg_iso: {
    label: 'Average ISO', kind: 'measurement', unit: 'ISO',
    medianLabel: 'Median photo ISO',
    inputs: ['iso'], aggregateSql: 'AVG(iso)', decimalPlaces: 1,
  },
  median_iso: {
    label: 'Median ISO', kind: 'measurement', unit: 'ISO',
    medianLabel: 'Median photo ISO',
    inputs: ['iso'], aggregateSql: 'MEDIAN(iso)', decimalPlaces: 1,
  },
  iso_p10: isoQuantile('ISO P10', 0.1),
  iso_p90: isoQuantile('ISO P90', 0.9),
  iso_percentile_range: isoQuantile('Median ISO (P10–P90 band)', 0.5),
  avg_focal_length_35mm: {
    label: 'Average Focal Length (35mm)', compactLabel: 'Avg Focal Length (35mm)',
    medianLabel: 'Median photo focal length (35mm)',
    kind: 'measurement', unit: 'mm',
    inputs: ['focal_length_35mm'], aggregateSql: 'AVG(focal_length_35mm)', decimalPlaces: 1,
  },
  focal_length_35mm_sources: {
    label: '35mm sources (EXIF / Database / Override)', compactLabel: '35mm Sources', plural: '35mm sources',
    kind: 'filtered_count', unit: 'entries', inputs: ['focal_length_35mm_source'],
    aggregateSql: Object.values(focal35SourceCounts).join(' + '),
  },
  avg_focal_length: {
    label: 'Average Focal Length (Actual)', compactLabel: 'Avg Focal Length (Actual)',
    medianLabel: 'Median photo focal length',
    kind: 'measurement', unit: 'mm',
    inputs: ['focal_length'], aggregateSql: 'AVG(focal_length)', decimalPlaces: 1,
  },
  avg_crop_factor: {
    label: 'Average Crop Factor', compactLabel: 'Avg Crop Factor',
    medianLabel: 'Median photo crop factor',
    kind: 'measurement', unit: '×',
    inputs: ['sensor_crop_factor'], aggregateSql: 'AVG(sensor_crop_factor)', decimalPlaces: 2,
  },
  avg_aperture: {
    label: 'Average Aperture (f/)', compactLabel: 'Avg Aperture (f/)',
    medianLabel: 'Median photo aperture',
    kind: 'measurement', unit: 'f/',
    inputs: ['aperture'], aggregateSql: 'AVG(aperture)', decimalPlaces: 2,
  },
  avg_aperture_35mm: {
    label: 'Average Aperture (35mm DoF Eq.)', compactLabel: 'Avg Aperture (35mm DoF Eq.)',
    medianLabel: 'Median photo aperture (35mm eq.)',
    kind: 'measurement', unit: 'f/',
    inputs: ['aperture_35mm'], aggregateSql: 'AVG(aperture_35mm)', decimalPlaces: 2,
  },
};

export const COUNT_LABELS: Record<MediaFilter, string> = {
  photos: METRIC_DEFINITIONS.count.label,
  videos: 'Video Count',
  all: 'Item Count',
};

// Both kinds support the Count / 100% scale. Only a plain count ranks
// identically to the frequency of the underlying group.
export function isCountMetric(metric: MetricKey): boolean {
  const kind = METRIC_DEFINITIONS[metric]?.kind;
  return kind === 'count' || kind === 'filtered_count';
}

// Only these metrics describe a distribution of photos along X. The exact
// query and the chart's bucket estimate must agree on this eligibility.
export function isPhotoFrequencyMetric(metric: MetricKey): boolean {
  return metric === 'count' || metric === 'pct' || metric === 'cumulative';
}

// The annual dashboard uses whole ISO and one decimal place for aperture.
// Round the source average once at the requested display precision.
export function metricSql(metric: MetricKey, precision = METRIC_DEFINITIONS[metric].decimalPlaces): string {
  const { aggregateSql } = METRIC_DEFINITIONS[metric];
  return precision === undefined ? aggregateSql : `ROUND(${aggregateSql}, ${precision})`;
}

// A legacy workspace can still carry a retired metric. The editor must
// stay usable while it asks the user to choose a replacement.
export function metricSortOrder(metric: MetricKey, order: SortOrder): SortOrder {
  const kind = METRIC_DEFINITIONS[metric]?.kind;
  if (kind === 'running' && !order.startsWith('dim_')) return 'dim_asc';
  // Counts and shares already rank by volume. Use the existing link
  // values for those charts so they have just one pair of frequency sorts.
  if (kind === 'count' || kind === 'share') {
    if (order === 'frequency_desc') return 'metric_desc';
    if (order === 'frequency_asc') return 'metric_asc';
  }
  return order;
}

export function metricSuffix(metric: MetricKey): string {
  const { unit } = METRIC_DEFINITIONS[metric];
  if (unit === 's') return ' s';
  if (unit === 'min') return ' min';
  if (unit === '/day') return ' / day';
  return unit === '%' ? '%' : '';
}

// Both outputs distinguish missing measurements from zero. Dates use the
// same ISO representation in the table and CSV, with epoch days for sorting.
export function formatMetricCell(value: number | null, target: 'table' | 'csv', metric?: MetricKey): string {
  if (value === null) return target === 'csv' ? '' : '—';
  if (metric && METRIC_DEFINITIONS[metric]?.kind === 'date') return formatActivityMedianDate(value);
  return target === 'csv' ? String(value) : value.toLocaleString();
}
