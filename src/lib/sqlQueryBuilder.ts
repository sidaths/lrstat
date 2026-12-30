import { parseChartNumber, type ChartTableQuery } from './chartTable';
import {
  canLimitExplorerCategories,
  chartIssue,
  explorerLimitTarget,
  isCullingRateStack,
  MAX_GROUP_SIZE,
  minimumRateGroupSize,
  normalizeLimitCount,
  normalizeLimitPercentile,
  supportsUnratedExclusion,
  usesSeparateExplorerCategoryLimit,
  validHeatmapLimit,
} from './explorerRules';
import type {
  ActivityDateRange,
  CleanupRules,
  FieldCleanupRules,
  LensDecision,
  DimensionKey,
  EditFeatureKey,
  ExplorerChartConfig,
  GlobalFilters,
  GpsViewportBounds,
  MetricKey,
  RegexRule,
  SortOrder,
} from '../types/photo';
import { LOCATION_SOURCE_LABELS, OFFLINE_GPS_SOURCES } from '../types/photo';
import { buildActivityEventSource, buildFirstExportDelaySource } from './activityEventQuery';
import { atlasNames } from './atlasCountry';
import { DEVELOP_TOOL_LABELS } from './developToolLabels';
import { selectedDevelopTools } from './developToolSelection';
import { AI_MASK_BITS, SAVED_MASK_TYPES } from './savedMaskTypes';
import { SAVED_DEVELOP_COLUMNS, SAVED_DEVELOP_TOOLS } from './savedDevelopTools';
import { parseIsoDate, resolveDatePreset } from './dateFilters';
import { DEVELOP_KPIS } from './developKpis';
import { editYearSource } from './editYearQuery';
import { hasAlphabeticOrder } from './explorerOptions';
import { medianAxis } from './medianRules';
import { validTableColumns } from './tableColumns';
import type { LensSource } from './lensReview';
import {
  CROPPED_COUNT_SQL, CULLING_RATES, DEVELOP_TOOL_ACTION_BUCKETS, FLAGGED_COUNT_SQL,
  FOCAL_35MM_SOURCE_AGGREGATES, FOCAL_35MM_SOURCE_COLUMNS, MEASURED_CROPS_SQL, METRIC_DEFINITIONS,
  isActivityMetric, isCountMetric, metricSortOrder, metricSql, PARAMETER_AVERAGE_PRECISION,
  percentageSql, STANDARD_EDIT_GAP_SECONDS, VALID_ISO_READING,
} from './metrics';
import {
  APERTURE_BUCKET_ORDER,
  CAPTURE_CLOCK_SENTINEL_DATE,
  CAPTURE_MAX_YEAR,
  CAPTURE_TIME_PATTERN,
  COMPENSATION_ORDER,
  EXPOSURE_PROGRAMS,
  METERING_MODES,
  FOCAL_LENGTH_BUCKET_ORDER,
  ISO_BUCKET_ORDER,
  SENSOR_FORMAT_ORDER,
  SHUTTER_BUCKET_CUTOFFS,
  SHUTTER_BUCKET_ORDER,
} from './exifFormat';
import {
  LENS_APERTURE_TYPE_ORDER,
  LENS_FOCAL_CLASS_ORDER,
  LENS_SPEED_ORDER,
  LENS_TYPE_ORDER,
} from './lensSpecsParser';
import { ALL_VIDEO_FORMATS, UNKNOWN_VIDEO_FORMAT } from './catalogFilters';
import { EDIT_FEATURE_DEFS, maskTypeTest, savedDevelopToolTest, unknownMaskType } from './editFeatures';
import { sqlQuote } from './sqlQuote';

// Keep the existing query API for analytics callers. Welcome uses the
// small modules directly so it can render without loading the SQL builder.
export {
  ALL_VIDEO_FORMATS, canFilterClockResets, createDefaultFilters, UNKNOWN_VIDEO_FORMAT,
} from './catalogFilters';
export { EDIT_FEATURE_DEFS } from './editFeatures';
export { sqlQuote } from './sqlQuote';

export const SAVED_DEVELOP_COMPLETE_SQL = SAVED_DEVELOP_COLUMNS.map(column => `${column} IS NOT NULL`).join(' AND ');
const hasSavedDevelopTool = SAVED_DEVELOP_COLUMNS.map(column => `${column} <> 0`).join(' OR ');
const knownSavedDevelopMembership = "saved_develop_tool != 'Unknown'";

const EDIT_FEATURE_COLUMN_MAP = new Map<EditFeatureKey, string>(
  EDIT_FEATURE_DEFS.map((d) => [d.key, d.column])
);

export const OFFLINE_GPS_SQL = `location_source IN (${OFFLINE_GPS_SOURCES.map(sqlQuote).join(', ')})`;
function buildRegexListSql(
  colExpr: string,
  regexes?: readonly RegexRule[],
  normalizeInput = true
): string {
  const enabled = (regexes ?? []).filter((rx) => rx.enabled && rx.pattern);
  if (!normalizeInput && enabled.length === 0) {
    return colExpr;
  }
  let expr = normalizeInput
    ? `COALESCE(NULLIF(TRIM(${colExpr}), ''), 'Unknown')`
    : colExpr;
  for (const rx of enabled) {
    expr = `regexp_replace(${expr}, ${sqlQuote(rx.pattern)}, ${sqlQuote(rx.replacement)}, 'g')`;
  }
  return enabled.length > 0
    ? `COALESCE(NULLIF(TRIM(${expr}), ''), 'Unknown')`
    : expr;
}

function buildBrandCaseSql(
  cleanedCol: string, rules: FieldCleanupRules, result: (rx: RegexRule, index: number) => string
): string {
  const cases: string[] = [];
  rules.regexes.forEach((rx, index) => {
    if (rx.enabled && rx.pattern) {
      cases.push(`WHEN regexp_matches(${cleanedCol}, ${sqlQuote(rx.pattern)}, 'i') THEN ${result(rx, index)}`);
    }
  });
  return cases.length ? `CASE ${cases.join(' ')} END` : 'NULL';
}

/**
 * Builds a DuckDB CASE expression that maps a focal length (mm) expression into
 * the canonical 11 buckets from FOCAL_LENGTH_BUCKET_ORDER.
 */
export function buildFocalLengthBucketSql(colExpr: string): string {
  return `CASE
    WHEN ${colExpr} IS NULL OR ${colExpr} <= 0 THEN 'Unknown'
    WHEN ROUND(${colExpr}) <= 14 THEN '0–14 mm'
    WHEN ROUND(${colExpr}) <= 24 THEN '15–24 mm'
    WHEN ROUND(${colExpr}) <= 34 THEN '25–34 mm'
    WHEN ROUND(${colExpr}) <= 49 THEN '35–49 mm'
    WHEN ROUND(${colExpr}) <= 69 THEN '50–69 mm'
    WHEN ROUND(${colExpr}) <= 99 THEN '70–99 mm'
    WHEN ROUND(${colExpr}) <= 150 THEN '100–150 mm'
    WHEN ROUND(${colExpr}) <= 200 THEN '151–200 mm'
    WHEN ROUND(${colExpr}) <= 300 THEN '201–300 mm'
    WHEN ROUND(${colExpr}) <= 400 THEN '301–400 mm'
    ELSE '400+ mm'
  END`;
}

/**
 * Builds a DuckDB CASE expression that maps an aperture (f-stop) expression
 * into the canonical buckets from APERTURE_BUCKET_ORDER.
 */
export function buildApertureBucketSql(colExpr: string): string {
  return `CASE
    WHEN ${colExpr} IS NULL OR ${colExpr} <= 0 THEN 'Unknown'
    WHEN ${colExpr} <= 1.55 THEN '<=f/1.4'
    WHEN ${colExpr} <= 2.1 THEN 'f/1.8–2.0'
    WHEN ${colExpr} <= 3.0 THEN 'f/2.2–2.8'
    WHEN ${colExpr} <= 4.2 THEN 'f/3.2–4.0'
    WHEN ${colExpr} <= 5.9 THEN 'f/4.5–5.6'
    WHEN ${colExpr} <= 8.5 THEN 'f/6.3–8.0'
    WHEN ${colExpr} <= 12.0 THEN 'f/9–11'
    WHEN ${colExpr} <= 17.0 THEN 'f/13–16'
    ELSE 'f/18+'
  END`;
}

/**
 * Builds a DuckDB CASE expression that classifies sensor_crop_factor into
 * standard format buckets from SENSOR_FORMAT_ORDER.
 */
export function buildSensorFormatSql(colExpr: string): string {
  return `CASE
    WHEN ${colExpr} IS NULL OR ${colExpr} <= 0 THEN 'Unknown'
    WHEN ${colExpr} < 0.9 THEN 'Medium Format'
    WHEN ${colExpr} <= 1.15 THEN 'Full Frame'
    WHEN ${colExpr} <= 1.4 THEN 'APS-H'
    WHEN ${colExpr} <= 1.75 THEN 'APS-C'
    WHEN ${colExpr} <= 2.2 THEN 'Micro Four Thirds'
    WHEN ${colExpr} <= 3.1 THEN '1-inch'
    ELSE 'Compact / Small'
  END`;
}

function buildShutterBucketSql(colExpr: string): string {
  return `CASE
    WHEN ${colExpr} IS NULL OR NOT isfinite(${colExpr}) OR ${colExpr} <= 0 THEN 'Unknown'
    ${SHUTTER_BUCKET_CUTOFFS.map(([label, maxSeconds]) =>
      `WHEN ${colExpr} <= ${maxSeconds} THEN ${sqlQuote(label)}`
    ).join('\n    ')}
    ELSE '>10s'
  END`;
}

// Date-limited lens decisions must use the same validated capture date
// when enumerating distinct contexts, applying them and previewing counts.
function validatedCaptureSql() {
  return `
  capture_parts AS (
    SELECT *, regexp_extract(TRIM(capture_time), ${sqlQuote(CAPTURE_TIME_PATTERN)}, ['date_text', 'clock']) AS capture_parts
    FROM photos_raw
  ),
  parsed_capture AS (
    -- The shared pattern guarantees HH:MM with optional :SS[.fraction].
    -- Read fixed positions without splitting the same clock three times.
    SELECT * EXCLUDE (capture_parts),
      TRY_CAST(capture_parts.date_text AS DATE) AS parsed_date,
      3600 * TRY_CAST(substr(capture_parts.clock, 1, 2) AS INTEGER)
        + 60 * TRY_CAST(substr(capture_parts.clock, 4, 2) AS INTEGER)
        + COALESCE(TRY_CAST(substr(capture_parts.clock, 7) AS DOUBLE), 0) AS clock_seconds
    FROM capture_parts
  ),
  validated_capture AS (
    SELECT * EXCLUDE (parsed_date),
      CASE WHEN YEAR(parsed_date) BETWEEN 1 AND ${CAPTURE_MAX_YEAR}
        -- Keep video resets dated even when an older snapshot discarded
        -- their calendar fields. Photos retain the 1904 sentinel rule.
        AND (is_video OR parsed_date <> DATE ${sqlQuote(CAPTURE_CLOCK_SENTINEL_DATE)}
          OR clock_seconds IS DISTINCT FROM 0)
        THEN parsed_date
      END AS capture_date
    FROM parsed_capture
  )`;
}

function lensExpressions(rules: CleanupRules, forReview: boolean) {
  return {
    model: buildRegexListSql('mid_lens', rules.lens.postRegexes, false),
    brand: buildBrandCaseSql('lm.lens', rules.lensBrand, (rx, i) =>
      forReview ? String(i) : sqlQuote(rx.replacement.trim() || 'Unknown')),
  };
}

// Run final replacements on distinct resolved brands with the same flags,
// capture groups and whitespace handling as camera names.
export function buildLensBrandNamesSql(rules: CleanupRules, brands: string[]): string {
  const values = brands.map(brand => `(${sqlQuote(brand)})`).join(', ');
  return `SELECT brand, ${buildRegexListSql('brand', rules.lensBrand.postRegexes, false)} AS formatted
    FROM (VALUES ${values}) AS labels(brand)`;
}

// Every spelling with this exact key receives the same alias target. Run
// the SQL stages on that one new string, without reading any photo rows.
export function buildLensRenameSql(rules: CleanupRules, mid: string): string {
  const { model, brand } = lensExpressions(rules, true);
  return `WITH lens_mid AS (SELECT ${sqlQuote(mid)} AS mid_lens),
    lens_clean AS (SELECT ${model} AS lens FROM lens_mid)
    SELECT lm.lens AS model, ${brand} AS "patternIndex" FROM lens_clean lm`;
}

// Run the user's regexes in DuckDB once per spelling. The resolver also
// needs the camera, so expand the result to observed pairs only.
export function buildLensContextSql(
  rules: CleanupRules, decisions: readonly LensDecision[] = [], forReview = false
): string {
  const choices = decisions.filter(d => d.enabled);
  const scoped = choices.length > 0;
  // Group focal observations only after the same scope join that assigns
  // identities in photos_clean. Review uses already committed decision IDs.
  const observed = forReview
    ? `SELECT COALESCE(camera_raw, '') AS camera_raw, COALESCE(lens_raw, '') AS lens_raw,
         lens_decision_id AS choice_id, COUNT(*) AS n FROM photos_clean GROUP BY ALL`
    : `${scoped ? `WITH ${validatedCaptureSql()}` : ''}
       SELECT COALESCE(camera_raw, '') AS camera_raw, COALESCE(lens_raw, '') AS lens_raw,
         ${scoped ? 'scope.choice_id' : 'NULL::VARCHAR AS choice_id'},
         MIN(focal_length) FILTER (WHERE isfinite(focal_length) AND focal_length > 0) AS min_f,
         MAX(focal_length) FILTER (WHERE isfinite(focal_length) AND focal_length > 0) AS max_f
       FROM ${scoped ? `validated_capture p LEFT ${buildLensScopeJoin(choices, 'p.capture_date')}` : 'photos_raw'}
       GROUP BY ALL`;
  const lensRxExpr = buildRegexListSql('lens_raw', rules.lens.regexes);
  const { model, brand } = lensExpressions(rules, forReview);
  return `WITH
  distinct_lens AS (
    SELECT DISTINCT COALESCE(lens_raw, '') AS lens_raw FROM photos_raw
  ),
  lens_rx AS (
    SELECT lens_raw, ${lensRxExpr} AS rx_val FROM distinct_lens
  ),
  lens_mid AS (
    SELECT
      l.lens_raw, l.rx_val,
      COALESCE(a.to_val, NULLIF(TRIM(l.rx_val), ''), 'Unknown') AS mid_lens
    FROM lens_rx l
    LEFT JOIN (
      SELECT from_val, FIRST(to_val) AS to_val FROM alias_lens GROUP BY from_val
    ) a ON a.from_val = l.rx_val
  ),
  lens_clean AS (
    SELECT
      lens_raw, rx_val, mid_lens,
      ${model} AS lens
    FROM lens_mid
  )
SELECT
  p.camera_raw AS "cameraRaw",
  p.lens_raw AS "lensRaw",
  p.choice_id AS "decisionId",
  lm.rx_val AS key,
  lm.mid_lens AS mid,
  lm.lens AS model,
  ${forReview
    ? `${brand} AS "patternIndex", p.n AS count`
    : `${brand} AS "brandPattern", COALESCE(ab.to_val, "brandPattern") AS brand, p.min_f, p.max_f`}
FROM (${observed}) p
JOIN lens_clean lm ON lm.lens_raw = p.lens_raw
${forReview
    ? 'ORDER BY p.n DESC, p.camera_raw, p.lens_raw, p.choice_id'
    : 'LEFT JOIN alias_lens_brand ab ON ab.from_val = lm.lens'}`;
}

// Preview and materialization must agree on missing serials, invalid
// dates and inclusive bounds. Only the preview may contain overlaps.
export function buildLensScopeJoin(choices: readonly LensDecision[], date: string): string {
  const optional = (s?: string) => s ? sqlQuote(s) : 'NULL';
  const values = choices.map((d, i) =>
    `(${i}, ${sqlQuote(d.id)}, ${sqlQuote(d.cameraRaw)}, ${sqlQuote(d.lensRaw)}, ` +
    `${optional(d.body)}::VARCHAR, ${optional(d.from)}::DATE, ${optional(d.to)}::DATE)`
  );
  return `JOIN (VALUES ${values.join(', ')}) AS scope(idx, choice_id, camera, raw_lens, body, first_day, last_day)
    ON p.camera_raw = scope.camera AND p.lens_raw = scope.raw_lens
    AND (scope.body IS NULL OR p.camera_sn = scope.body)
    AND (scope.first_day IS NULL OR ${date} >= scope.first_day)
    AND (scope.last_day IS NULL OR ${date} <= scope.last_day)`;
}

// Group first so camera rules run once per recorded spelling. Keep the
// real DuckDB replacement (including capture groups) for exact matches.
export function buildCameraInputsSql(rules: CleanupRules): string {
  return `WITH distinct_cam AS (
    SELECT COALESCE(camera_raw, '') AS camera_raw, COUNT(*) AS count
    FROM photos_raw GROUP BY 1
  )
  SELECT camera_raw AS raw, ${buildRegexListSql('camera_raw', rules.camera.regexes)} AS key, count
  FROM distinct_cam`;
}

// Keep DuckDB's first matching pattern even when an exact mapping wins.
// A later mapping preview can use the saved match without repeating the
// regexes in JavaScript, where DuckDB patterns can have different meanings.
export function buildCameraNamesSql(
  rules: CleanupRules, rows: readonly { raw: string; mid: string }[]
): string {
  const values = rows.map(({ raw, mid }) => `(${sqlQuote(raw)}, ${sqlQuote(mid)})`);
  const brandIndex = buildBrandCaseSql('camera', rules.cameraBrand, (_, index) => String(index));
  return `WITH cam_mid(raw, mid_camera) AS (VALUES ${values.join(', ')}),
  cam_clean AS (
    SELECT raw, ${buildRegexListSql('mid_camera', rules.camera.postRegexes, false)} AS camera
    FROM cam_mid
  )
  SELECT raw, camera AS name, CASE WHEN camera <> 'Unknown' THEN ${brandIndex} END AS "brandIndex"
  FROM cam_clean`;
}

// Preserve individual spellings even if a replacement makes them share a
// key. DuckDB capture syntax must agree with the committed country rules.
export function buildCountryInputsSql(rules: CleanupRules): string {
  return `WITH distinct_ctry AS (
    SELECT COALESCE(country_raw, '') AS country_raw, COUNT(*) AS count
    FROM photos_raw GROUP BY 1
  )
  SELECT country_raw AS raw, ${buildRegexListSql('country_raw', rules.country.regexes)} AS key, count
  FROM distinct_ctry ORDER BY count DESC, country_raw`;
}

/**
 * Builds SQL that materializes `photos_clean` as a DuckDB table using
 * distinct-value lookup CTEs so regexes and alias joins evaluate once per
 * unique raw string instead of per photo row on every query.
 */
export function buildCleanupViewSql(
  rules: CleanupRules,
  options?: { hasNativeFocal35?: boolean; rawColumns?: ReadonlySet<string>; decisions?: readonly LensDecision[] }
): string {
  const choices = options?.decisions?.filter(d => d.enabled) ?? [];
  // Older snapshots predate recorded source files and exports. Keep a
  // missing measurement distinct from a genuine zero throughout analytics.
  const raw = options?.rawColumns;
  const fileExtension = raw?.has('file_extension') ? "NULLIF(TRIM(p.file_extension), '')" : 'NULL::VARCHAR';
  const sourceFile = raw?.has('source_file_id') ? 'CASE WHEN p.source_file_id > 0 THEN p.source_file_id END' : 'NULL::BIGINT';
  const fileSize = raw?.has('source_file_id') && raw.has('file_size_bytes')
    ? 'CASE WHEN p.source_file_id > 0 AND p.file_size_bytes > 0 THEN p.file_size_bytes END'
    : 'NULL::BIGINT';
  const lastExport = raw?.has('last_export_time') ? 'TRY_CAST(p.last_export_time AS DATE)' : 'NULL::DATE';
  const recordedExport = raw?.has('last_export_time') ? `${lastExport} IS NOT NULL` : 'NULL::BOOLEAN';
  const videoDuration = raw?.has('video_duration')
    ? 'CASE WHEN p.is_video AND isfinite(p.video_duration) AND p.video_duration > 0 THEN p.video_duration END'
    : 'NULL::DOUBLE';
  // The type field and general mask flags can each be present alone.
  // Preserve both sources in photos_raw and combine their evidence here.
  const maskBits = raw?.has('mask_type_bits') ? 'p.mask_type_bits' : 'NULL::SMALLINT';
  const savedDevelop = SAVED_DEVELOP_COLUMNS.map(column => {
    const value = raw?.has(column) ? `CASE WHEN NOT p.is_video THEN p.${column} END` : 'NULL::INTEGER';
    return `${value} AS ${column}`;
  });
  const developToolSteps = raw?.has('develop_history_steps') && raw.has('develop_history_tool_steps')
    ? 'CASE WHEN NOT p.is_video AND p.develop_history_steps IS NOT NULL THEN p.develop_history_tool_steps END'
    : 'NULL::INTEGER';
  const editTiming = [60, STANDARD_EDIT_GAP_SECONDS, 300].map(gap => {
    const column = `develop_history_seconds_${gap}`;
    const value = raw?.has('develop_history_steps') && raw.has(column)
      ? `CASE WHEN NOT p.is_video AND p.develop_history_steps IS NOT NULL
        AND isfinite(p.${column}) AND p.${column} >= 0 THEN p.${column} END`
      : 'NULL::DOUBLE';
    return `${value} AS ${column}`;
  });
  const ctryRxExpr = buildRegexListSql('country_raw', rules.country.regexes);
  // As in canRenameCountry, never alias a missing spelling or a pattern
  // result stripped to Unknown. A deliberate replacement label survives.
  const missingPlace = '[\\s\\p{Z}]*(unknown)?[\\s\\p{Z}]*';
  const computedFocal35Expr =
    'CASE WHEN p.focal_length IS NOT NULL AND p.focal_length > 0 AND cm_db.crop_factor IS NOT NULL AND cm_db.crop_factor > 0 THEN ROUND(p.focal_length * cm_db.crop_factor, 1) ELSE NULL END';
  const nativeFocal35 = options?.hasNativeFocal35
    ? 'CASE WHEN p.focal_length_35mm_raw > 0 THEN ROUND(p.focal_length_35mm_raw, 1) END'
    : 'NULL';
  const aperture35Expr =
    'CASE WHEN p.aperture IS NOT NULL AND p.aperture > 0 AND cm_db.crop_factor IS NOT NULL AND cm_db.crop_factor > 0 THEN ROUND(p.aperture * cm_db.crop_factor, 2) ELSE NULL END';

  return `
-- Keep the distinct country spellings for filter search and cleanup review.
-- Reading this lookup avoids grouping the whole cleaned catalog again.
CREATE OR REPLACE TEMP TABLE ctry_map AS
WITH
  distinct_ctry AS (
    SELECT DISTINCT country_raw FROM photos_raw
  ),
  ctry_rx AS (
    SELECT country_raw, ${ctryRxExpr} AS rx_val FROM distinct_ctry
  )
SELECT c.country_raw, c.rx_val,
  CASE WHEN regexp_full_match(COALESCE(a.to_val, c.rx_val), '${missingPlace}', 'i')
    THEN 'Unknown' ELSE COALESCE(a.to_val, c.rx_val) END AS country
FROM ctry_rx c
LEFT JOIN (
  SELECT from_val, FIRST(to_val) AS to_val FROM alias_country GROUP BY from_val
) a ON a.from_val = c.rx_val
  AND NOT regexp_full_match(c.country_raw, '${missingPlace}', 'i')
  AND NOT regexp_full_match(c.rx_val, '${missingPlace}', 'i');

CREATE OR REPLACE TABLE photos_clean AS
WITH
  ${validatedCaptureSql()},
  enriched AS (
SELECT
  -- Store just the inputs used by queries and audits. Keep the complete
  -- snapshot, including original dates and paths, in photos_raw for export.
  p.id, p.camera_raw, p.camera_sn, p.lens_raw,
  p.focal_length, p.focal_length_bucket, p.aperture, p.aperture_bucket,
  p.shutter_seconds, p.iso, p.iso_bucket,
  p.lat, p.lon, p.country_raw, p.state,
  ${raw && !raw.has('location_source') ? 'NULL::VARCHAR' : 'p.location_source'} AS location_source,
  -- A placeholder city should count as missing in cards, charts and GPS cells.
  CASE WHEN regexp_full_match(p.city, '${missingPlace}', 'i') THEN '' ELSE COALESCE(TRIM(p.city), '') END AS city,
  p.rating, p.pick, p.color_label, p.file_format, p.is_virtual_copy, p.is_video,
  ${videoDuration} AS video_duration,
  ${fileExtension} AS file_extension,
  ${sourceFile} AS source_file_id,
  ${fileSize} AS file_size_bytes,
  ${lastExport} AS last_export_date,
  ${recordedExport} AS recorded_export,
  ${developToolSteps} AS develop_history_tool_steps,
  ${editTiming.join(',\n  ')},
  ${raw?.has('xmp_exposure_bias_ev') ? 'p.xmp_exposure_bias_ev' : 'NULL::DOUBLE'} AS exposure_bias_ev,
  ${raw?.has('xmp_exposure_program') ? 'p.xmp_exposure_program' : 'NULL::INTEGER'} AS exposure_program,
  ${raw?.has('xmp_metering_mode') ? 'p.xmp_metering_mode' : 'NULL::INTEGER'} AS metering_mode,
  p.megapixels, p.orientation, p.crop_ratio,
  p.is_edited, p.edit_state, p.is_cropped, p.is_bw, p.is_hdr,
  ${maskBits} AS mask_type_bits,
  ${savedDevelop.join(',\n  ')},
  (p.has_masks OR p.has_ai_masks OR COALESCE(${maskBits}, 0) <> 0) AS has_masks,
  (p.has_ai_masks OR (COALESCE(${maskBits}, 0) & ${AI_MASK_BITS}) <> 0) AS has_ai_masks,
  p.has_point_color, p.has_lens_blur,
  p.has_profile_corrections, p.has_ca_removal, p.process_version, p.white_balance,
  p.has_retouch, p.has_heal, p.has_clone,
  p.has_content_aware_remove, p.has_generative_remove,
  p.is_hdr_merge, p.is_pano, p.is_ai_denoise, p.is_super_res, p.is_raw_details,
  p.is_external_edit, p.face_count, p.root_folder, p.shoot_name, p.keywords, p.collections,
  ${buildGpsPresenceSql('p.')} AS has_gps,
  ${buildShutterBucketSql('p.shutter_seconds')} AS shutter_bucket,
  p.capture_date,
  p.capture_date IS NOT NULL AS date_valid,
  YEAR(p.capture_date)::INTEGER AS year,
  MONTH(p.capture_date)::INTEGER AS month,
  DAYOFWEEK(p.capture_date)::INTEGER AS day_of_week,
  CASE WHEN p.capture_date IS NOT NULL THEN FLOOR(p.clock_seconds / 3600)::INTEGER END AS hour,
  CASE WHEN p.capture_date IS NOT NULL THEN p.clock_seconds END AS capture_seconds,
  COALESCE(p.is_video AND p.clock_seconds = 0 AND
    p.capture_date IN (DATE ${sqlQuote(CAPTURE_CLOCK_SENTINEL_DATE)}, DATE '1970-01-01'), FALSE)
    AS suspected_clock_reset,
  cm_db.camera,
  lm.lens,
  lm.model AS lens_model,
  lm.brand_source AS lens_brand_source,
  lm.decision_id AS lens_decision_id,
  lm.lens_map_id,
  ctm.country,
  cm_db.camera_brand,
  lm.lens_brand,
  COALESCE(lm.lens_type, 'Unknown') AS lens_type,
  COALESCE(lm.lens_focal_class, 'Unknown') AS lens_focal_class,
  COALESCE(lm.lens_focal_classes, []::VARCHAR[]) AS lens_focal_classes,
  COALESCE(lm.lens_speed_class, 'Unknown') AS lens_speed_class,
  COALESCE(lm.lens_aperture_type, 'Unknown') AS lens_aperture_type,
  COALESCE(lm.lens_traits, []::VARCHAR[]) AS lens_traits,
  cm_db.crop_factor AS sensor_crop_factor,
  COALESCE(cm_db.camera_mount, 'Unknown') AS camera_mount,
  COALESCE(cm_db.camera_type, 'Unknown') AS camera_type,
  COALESCE(${nativeFocal35}, ${computedFocal35Expr}) AS focal_length_35mm,
  CASE
    WHEN (${nativeFocal35}) IS NOT NULL THEN 'native'
    WHEN p.focal_length > 0 AND cm_db.crop_factor > 0 THEN cm_db.crop_factor_source
  END AS focal_length_35mm_source,
  ${aperture35Expr} AS aperture_35mm
FROM validated_capture p
${choices.length ? 'LEFT ' + buildLensScopeJoin(choices, 'p.capture_date') : ''}
LEFT JOIN lens_map lm ON lm.lens_raw = COALESCE(p.lens_raw, '')
  AND lm.camera_raw = COALESCE(p.camera_raw, '')
  AND lm.decision_id IS NOT DISTINCT FROM ${choices.length ? 'scope.choice_id' : 'NULL'}
LEFT JOIN ctry_map ctm ON ctm.country_raw IS NOT DISTINCT FROM p.country_raw
LEFT JOIN camera_metadata cm_db ON cm_db.camera_raw = COALESCE(p.camera_raw, '')
  )
SELECT
  * REPLACE (CASE
    WHEN is_video IS NOT TRUE THEN file_format
    WHEN UPPER(file_extension) NOT IN (${sqlQuote(ALL_VIDEO_FORMATS)}, 'UNKNOWN') THEN UPPER(file_extension)
    -- Older sample snapshots stored the container in the format column.
    WHEN UPPER(TRIM(file_format)) NOT IN ('', ${sqlQuote(ALL_VIDEO_FORMATS)}, 'UNKNOWN') THEN UPPER(TRIM(file_format))
    ELSE ${sqlQuote(UNKNOWN_VIDEO_FORMAT)}
  END AS file_format),
  ${buildFocalLengthBucketSql('focal_length_35mm')} AS focal_length_35mm_bucket,
  ${buildApertureBucketSql('aperture_35mm')} AS aperture_35mm_bucket,
  ${buildSensorFormatSql('sensor_crop_factor')} AS sensor_format
FROM enriched`.trim();
}

// Apply these exclusions before enumerating facet values. Media, year range
// and other selections only affect each option's count.
export function buildPopulationClauses(filters: GlobalFilters): string[] {
  const clauses: string[] = [];

  if (filters.excludeInvalidDates) {
    clauses.push('date_valid = TRUE');
    // Keep the valid timestamp available for opt-in and full catalog counts.
    if (!filters.includeSuspectedClockResets) clauses.push('NOT suspected_clock_reset');
  }
  if (filters.excludeVirtualCopies) {
    clauses.push('is_virtual_copy = FALSE');
  }
  return clauses;
}

export function buildGpsPresenceSql(prefix = ''): string {
  return `COALESCE(${prefix}has_gps AND ${prefix}lat BETWEEN -90 AND 90 AND ${prefix}lon BETWEEN -180 AND 180, FALSE)`;
}

export function buildGpsBoundsClause(bounds: GpsViewportBounds): string {
  if (![bounds.minLat, bounds.maxLat, bounds.minLon, bounds.maxLon].every(Number.isFinite)) {
    return 'FALSE';
  }
  const minLat = Math.max(-90, Math.min(90, bounds.minLat));
  const maxLat = Math.max(-90, Math.min(90, bounds.maxLat));
  const minLon = Math.max(-180, Math.min(180, bounds.minLon));
  const maxLon = Math.max(-180, Math.min(180, bounds.maxLon));
  if (minLat >= maxLat || minLon === maxLon || (minLon === 180 && maxLon === -180)) {
    return 'FALSE';
  }

  const minMaxLon = `lon BETWEEN ${minLon} AND ${maxLon}`;
  let longitude = minMaxLon;
  if (minLon > maxLon) {
    longitude = `(lon >= ${minLon} OR lon <= ${maxLon})`;
  } else if (minLon === -180 && maxLon !== 180) {
    longitude = `(${minMaxLon} OR lon = 180)`;
  } else if (maxLon === 180 && minLon !== -180) {
    longitude = `(${minMaxLon} OR lon = -180)`;
  }
  return `has_gps AND lat IS NOT NULL AND lon IS NOT NULL AND lat BETWEEN ${minLat} AND ${maxLat} AND ${longitude}`;
}

// Brands and models are alternative ways to include a row in the same
// picker. Exclusions apply to the union, or to the full set by default.
function gearClauses(
  column: 'camera' | 'lens',
  models: string[],
  brands: string[],
  excluded: string[]
): string[] {
  const includes = [];
  if (models.length) includes.push(`${column} IN (${models.map(sqlQuote).join(', ')})`);
  if (brands.length) includes.push(`${column}_brand IN (${brands.map(sqlQuote).join(', ')})`);
  const clauses = includes.length > 1 ? [`(${includes.join(' OR ')})`] : includes;
  if (excluded.length) clauses.push(`${column} NOT IN (${excluded.map(sqlQuote).join(', ')})`);
  return clauses;
}

const LENS_SPEC_FACETS = [
  { key: 'lensTypes', none: 'lensTypesMatchNone', column: 'lens_type' },
  { key: 'lensSpeedClasses', none: 'lensSpeedClassesMatchNone', column: 'lens_speed_class' },
  { key: 'lensApertureTypes', none: 'lensApertureTypesMatchNone', column: 'lens_aperture_type' },
  { key: 'focalLength35mmBuckets', none: 'focalLength35mmBucketsMatchNone', column: 'focal_length_35mm_bucket' },
  { key: 'lensFocalClasses', none: 'lensFocalClassesMatchNone', column: 'lens_focal_class' },
  { key: 'lensFocalCoverages', none: 'lensFocalCoveragesMatchNone', column: 'lens_focal_classes', many: true },
  { key: 'lensTraits', none: 'lensTraitsMatchNone', column: 'lens_traits', many: true },
] as const;

type LensSpecFacet = typeof LENS_SPEC_FACETS[number];
const LENS_SPEC_DEFAULTS = Object.fromEntries(LENS_SPEC_FACETS.flatMap(
  ({ key, none }) => [[key, []], [none, false]] as const,
));


function lensSpecClauses(filters: GlobalFilters, omitted?: LensSpecFacet['key']): string[] {
  return LENS_SPEC_FACETS.flatMap((facet) => {
    if (facet.key === omitted) return [];
    if (filters[facet.none]) return ['1 = 0'];
    const values = filters[facet.key].map(sqlQuote);
    if (!values.length) return [];
    if ('many' in facet) {
      return [`(${values.map(value => `list_contains(${facet.column}, ${value})`).join(' OR ')})`];
    }
    return [`${facet.column} IN (${values.join(', ')})`];
  });
}

export function buildWhereClause(filters: GlobalFilters): string {
  const clauses = buildPopulationClauses(filters);
  if (filters.media === 'photos') {
    clauses.push('is_video = FALSE');
  } else if (filters.media === 'videos') {
    clauses.push('is_video = TRUE');
  }
  if (filters.datePreset) {
    const { dateFrom, dateTo } = resolveDatePreset(filters.datePreset);
    clauses.push(`capture_date BETWEEN DATE ${sqlQuote(dateFrom)} AND DATE ${sqlQuote(dateTo)}`);
  } else if (filters.years.length > 0) {
    const uniqueYears = [...new Set(filters.years.map((y) => Math.trunc(y)).filter((y) => y > 0))];
    if (uniqueYears.length > 0) {
      clauses.push(`year IN (${uniqueYears.join(', ')})`);
    }
  } else {
    if (filters.dateFrom !== null && parseIsoDate(filters.dateFrom)) {
      clauses.push(`capture_date >= DATE ${sqlQuote(filters.dateFrom)}`);
    } else if (filters.yearFrom !== null) {
      clauses.push(`year >= ${Math.trunc(filters.yearFrom)}`);
    }
    if (filters.dateTo !== null && parseIsoDate(filters.dateTo)) {
      clauses.push(`capture_date <= DATE ${sqlQuote(filters.dateTo)}`);
    } else if (filters.yearTo !== null) {
      clauses.push(`year <= ${Math.trunc(filters.yearTo)}`);
    }
  }
  if (
    filters.camerasMatchNone ||
    filters.sensorFormatsMatchNone ||
    filters.cameraTypesMatchNone ||
    filters.cameraMountsMatchNone ||
    filters.lensesMatchNone ||
    filters.countriesMatchNone ||
    filters.citiesMatchNone ||
    filters.fileFormatsMatchNone ||
    filters.ratingsMatchNone ||
    filters.picksMatchNone ||
    filters.colorLabelsMatchNone ||
    filters.editFeaturesMatchNone ||
    filters.apertureBucketsMatchNone ||
    filters.isoBucketsMatchNone ||
    filters.shutterBucketsMatchNone
  ) {
    clauses.push('1 = 0');
  }
  clauses.push(...gearClauses('camera', filters.cameras, filters.cameraBrands, filters.excludedCameras));
  if (filters.sensorFormats.length > 0) {
    clauses.push(`sensor_format IN (${filters.sensorFormats.map(sqlQuote).join(', ')})`);
  }
  if (filters.cameraTypes.length > 0) {
    clauses.push(`camera_type IN (${filters.cameraTypes.map(sqlQuote).join(', ')})`);
  }
  if (filters.cameraMounts.length > 0) {
    clauses.push(`camera_mount IN (${filters.cameraMounts.map(sqlQuote).join(', ')})`);
  }
  clauses.push(...gearClauses('lens', filters.lenses, filters.lensBrands, filters.excludedLenses));
  clauses.push(...lensSpecClauses(filters));
  if (filters.countries.length > 0) {
    clauses.push(`country IN (${filters.countries.map(sqlQuote).join(', ')})`);
  }
  if (filters.cities.length > 0) {
    clauses.push(`city IN (${filters.cities.map(sqlQuote).join(', ')})`);
  }
  if (filters.fileFormats.length > 0) {
    const formats = filters.fileFormats.filter(format => format !== ALL_VIDEO_FORMATS);
    const matches = [];
    if (formats.length > 0) matches.push(`file_format IN (${formats.map(sqlQuote).join(', ')})`);
    if (formats.length !== filters.fileFormats.length) matches.push('is_video = TRUE');
    clauses.push(`(${matches.join(' OR ')})`);
  }
  if (filters.minRating > 0) {
    clauses.push(`rating >= ${Math.trunc(filters.minRating)}`);
  }
  if (filters.ratings.length > 0) {
    clauses.push(`rating IN (${filters.ratings.map((r) => Math.trunc(r)).join(', ')})`);
  }
  if (filters.pick === 'picked') {
    clauses.push('pick = 1');
  } else if (filters.pick === 'unflagged') {
    clauses.push('pick = 0');
  } else if (filters.pick === 'rejected') {
    clauses.push('pick = -1');
  }
  if (filters.picks.length > 0) {
    const pickNums = filters.picks.map((p) => (p === 'picked' ? 1 : p === 'rejected' ? -1 : 0));
    clauses.push(`pick IN (${pickNums.join(', ')})`);
  }
  if (filters.colorLabels.length > 0) {
    clauses.push(`color_label IN (${filters.colorLabels.map(sqlQuote).join(', ')})`);
  }
  if (filters.editStatus === 'edited') {
    clauses.push('is_edited = TRUE');
  } else if (filters.editStatus === 'unedited') {
    clauses.push('is_edited = FALSE');
  }
  if (filters.editFeatures.length > 0) {
    const cols = filters.editFeatures
      .map((k) => EDIT_FEATURE_COLUMN_MAP.get(k))
      .filter((c): c is string => Boolean(c));
    if (cols.length > 0) {
      clauses.push(`(${cols.map((c) => `${c} = TRUE`).join(' OR ')})`);
    }
  }
  if (filters.onlyHdr) clauses.push('is_hdr = TRUE');
  if (filters.onlyBw) clauses.push('is_bw = TRUE');
  for (const key of filters.developKpis) clauses.push(DEVELOP_KPIS[key].predicate);
  if (filters.gps === 'with_gps') {
    clauses.push('has_gps = TRUE');
  } else if (filters.gps === 'without_gps') {
    clauses.push('has_gps = FALSE');
  }
  if (!filters.includeOfflineGps) {
    clauses.push(`(${OFFLINE_GPS_SQL}) IS NOT TRUE`);
  }
  if (filters.locationBounds) {
    clauses.push(buildGpsBoundsClause(filters.locationBounds));
  }
  if (filters.focalLengthBucket) {
    clauses.push(`focal_length_bucket = ${sqlQuote(filters.focalLengthBucket)}`);
  }
  if (filters.apertureBuckets.length > 0) {
    clauses.push(`aperture_bucket IN (${filters.apertureBuckets.map(sqlQuote).join(', ')})`);
  }
  if (filters.isoBuckets.length > 0) {
    clauses.push(`iso_bucket IN (${filters.isoBuckets.map(sqlQuote).join(', ')})`);
  }
  if (filters.shutterBuckets.length > 0) {
    clauses.push(`shutter_bucket IN (${filters.shutterBuckets.map(sqlQuote).join(', ')})`);
  }
  if (filters.keywords.length > 0) {
    clauses.push(`list_has_any(keywords, [${filters.keywords.map(sqlQuote).join(', ')}])`);
  }
  if (filters.collection) {
    clauses.push(`list_contains(collections, ${sqlQuote(filters.collection)})`);
  }
  if (filters.shootNames.length > 0) {
    clauses.push(`shoot_name IN (${filters.shootNames.map(sqlQuote).join(', ')})`);
  }

  return clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
}

export function buildFacetCondition(
  filters: GlobalFilters,
  omit: Partial<GlobalFilters>
): string {
  const where = buildWhereClause({ ...filters, ...omit });
  if (!where) return 'TRUE';
  return `(${where.replace(/^WHERE\s+/i, '')})`;
}

export function buildLensFacetOptionsSql(filters: GlobalFilters, baseScope: string): string {
  const photoCondition = buildFacetCondition(filters, LENS_SPEC_DEFAULTS);
  const columns = LENS_SPEC_FACETS.map(facet => facet.key === 'focalLength35mmBuckets'
    ? facet.column
    : `COALESCE(lm.${facet.column}, ${'many' in facet ? '[]::VARCHAR[]' : "'Unknown'"}) AS ${facet.column}`);
  const optionRows = LENS_SPEC_FACETS.map(facet => {
    const value = 'many' in facet ? `UNNEST(${facet.column})` : facet.column;
    const requirements = lensSpecClauses(filters, facet.key).join(' AND ') || 'TRUE';
    return `SELECT '${facet.key}' AS facet, ${value} AS value,
      CASE WHEN ${requirements} THEN photo_count ELSE 0 END AS count FROM lens_facets`;
  });
  // The 35mm equivalent can vary from shot to shot on the same lens.
  // Group by both keys before expanding the optical attributes, so each
  // facet still omits only its own selection in a single catalog pass.
  return `WITH lens_facet_counts AS (
    SELECT lens_map_id, focal_length_35mm_bucket, COUNT(*) FILTER (WHERE ${photoCondition}) AS photo_count
    FROM photos_clean WHERE ${baseScope} GROUP BY lens_map_id, focal_length_35mm_bucket
  ), lens_facets AS MATERIALIZED (
    SELECT photo_count, ${columns.join(', ')}
    FROM lens_facet_counts LEFT JOIN lens_map lm USING (lens_map_id)
  )
  SELECT facet, value, SUM(count)::BIGINT AS count FROM (
    ${optionRows.join('\n    UNION ALL\n    ')}
  ) GROUP BY facet, value ORDER BY count DESC, value ASC`;
}

function buildBucketSortCase(colSql: string, order: readonly string[]): string {
  const whens = order
    .map((label, idx) => `WHEN ${sqlQuote(label)} THEN ${idx}`)
    .join(' ');
  return `CASE ${colSql} ${whens} ELSE 999 END`;
}

export interface DimensionSpec {
  selectExpr: string;
  orderExpr: string;
  unnestAlias?: string;
  unnestColumn?: 'keywords' | 'collections' | 'lens_focal_classes' | 'lens_traits' | 'saved_mask_types' | 'saved_develop_tools';
  unknownFilterExpr?: string;
  populationFilterExpr?: string;
}

const LENS_BRAND_SOURCE_LABELS: Record<LensSource, string> = {
  confirmed: 'Confirmed',
  inferred: 'Inferred',
  saved: 'Saved Rule',
  assigned: 'Lens Decision',
  unresolved: 'Unresolved',
  missing: 'Missing Lens Description',
};

function sourceDimension(column: string, alias: string, labels: Record<string, string>): DimensionSpec {
  const cases = Object.entries(labels).map(([value, label]) => `WHEN ${sqlQuote(value)} THEN ${sqlQuote(label)}`);
  return {
    selectExpr: `CASE ${column} ${cases.join(' ')} ELSE 'Unknown' END`,
    orderExpr: alias,
    unknownFilterExpr: `${column} IN (${Object.keys(labels).map(sqlQuote).join(', ')})`,
  };
}

function flagDimension(condition: string, alias: string, yes: string, no: string): DimensionSpec {
  return {
    selectExpr: `CASE (${condition}) WHEN TRUE THEN ${sqlQuote(yes)} WHEN FALSE THEN ${sqlQuote(no)} ELSE 'Unknown' END`,
    orderExpr: alias,
    unknownFilterExpr: `(${condition}) IS NOT NULL`,
  };
}

// Only compute display labels for the requested dimensions. Hide Unknown
// should exclude exactly the rows that receive the fallback label.
function editCategory(alias: string, cases: string, fallback: string): DimensionSpec {
  const selectExpr = `CASE ${cases} ELSE ${sqlQuote(fallback)} END`;
  return { selectExpr, orderExpr: alias, unknownFilterExpr: `${selectExpr} != ${sqlQuote(fallback)}` };
}

export function getDimensionSpec(dim: DimensionKey, alias = 'dim_val', activity = false): DimensionSpec {
  switch (dim) {
    case 'capture_year':
      return getDimensionSpec('year', alias);
    case 'edit_year':
      return { selectExpr: 'edit_year::VARCHAR', orderExpr: `TRY_CAST(${alias} AS INTEGER)` };
    case 'capture_date':
      return {
        selectExpr: 'capture_date::VARCHAR',
        orderExpr: alias,
        populationFilterExpr: 'capture_date IS NOT NULL',
      };
    case 'year': {
      const year = activity ? 'YEAR(activity_time)' : 'year';
      return {
        selectExpr: `COALESCE(CAST(${year} AS VARCHAR), 'Unknown')`,
        orderExpr: `TRY_CAST(${alias} AS INTEGER)`,
        unknownFilterExpr: `${year} IS NOT NULL`,
      };
    }
    case 'year_month': {
      const date = activity ? 'activity_time' : 'capture_date';
      return {
        selectExpr: `COALESCE(strftime(${date}, '%Y-%m'), 'Unknown')`,
        orderExpr: `${alias}`,
        unknownFilterExpr: `${date} IS NOT NULL`,
      };
    }
    case 'last_export_month':
    case 'last_export_date':
      return {
        selectExpr: `COALESCE(strftime(last_export_date, '${dim === 'last_export_date' ? '%Y-%m-%d' : '%Y-%m'}'), 'Unknown')`,
        orderExpr: alias,
        unknownFilterExpr: 'last_export_date IS NOT NULL',
      };
    case 'month': {
      const month = activity ? 'MONTH(activity_time)' : 'month';
      return {
        selectExpr:
          `CASE ${month} WHEN 1 THEN 'Jan' WHEN 2 THEN 'Feb' WHEN 3 THEN 'Mar' WHEN 4 THEN 'Apr' WHEN 5 THEN 'May' WHEN 6 THEN 'Jun' WHEN 7 THEN 'Jul' WHEN 8 THEN 'Aug' WHEN 9 THEN 'Sep' WHEN 10 THEN 'Oct' WHEN 11 THEN 'Nov' WHEN 12 THEN 'Dec' ELSE 'Unknown' END`,
        orderExpr: `CASE ${alias} WHEN 'Jan' THEN 1 WHEN 'Feb' THEN 2 WHEN 'Mar' THEN 3 WHEN 'Apr' THEN 4 WHEN 'May' THEN 5 WHEN 'Jun' THEN 6 WHEN 'Jul' THEN 7 WHEN 'Aug' THEN 8 WHEN 'Sep' THEN 9 WHEN 'Oct' THEN 10 WHEN 'Nov' THEN 11 WHEN 'Dec' THEN 12 ELSE 99 END`,
        unknownFilterExpr: `${month} IS NOT NULL`,
      };
    }
    case 'day_of_week': {
      const day = activity ? 'DAYOFWEEK(activity_time)' : 'day_of_week';
      return {
        selectExpr:
          `CASE ${day} WHEN 1 THEN 'Mon' WHEN 2 THEN 'Tue' WHEN 3 THEN 'Wed' WHEN 4 THEN 'Thu' WHEN 5 THEN 'Fri' WHEN 6 THEN 'Sat' WHEN 0 THEN 'Sun' ELSE 'Unknown' END`,
        orderExpr: `CASE ${alias} WHEN 'Mon' THEN 1 WHEN 'Tue' THEN 2 WHEN 'Wed' THEN 3 WHEN 'Thu' THEN 4 WHEN 'Fri' THEN 5 WHEN 'Sat' THEN 6 WHEN 'Sun' THEN 7 ELSE 99 END`,
        unknownFilterExpr: `${day} IS NOT NULL`,
      };
    }
    case 'hour': {
      const hour = activity ? 'HOUR(activity_time)' : 'hour';
      return {
        selectExpr:
          `CASE WHEN ${hour} IS NOT NULL THEN printf('%02d:00', ${hour}) ELSE 'Unknown' END`,
        orderExpr: `${alias}`,
        unknownFilterExpr: `${hour} IS NOT NULL`,
      };
    }
    case 'camera':
      return {
        selectExpr: 'camera',
        orderExpr: `${alias}`,
        unknownFilterExpr: "camera != 'Unknown'",
      };
    case 'camera_brand':
      return {
        selectExpr: 'camera_brand',
        orderExpr: `${alias}`,
        unknownFilterExpr: "camera_brand != 'Unknown'",
      };
    case 'sensor_format':
      return {
        selectExpr: 'sensor_format',
        orderExpr: buildBucketSortCase(alias, SENSOR_FORMAT_ORDER),
        unknownFilterExpr: "sensor_format != 'Unknown'",
      };
    case 'camera_type':
      return {
        selectExpr: 'camera_type',
        orderExpr: `${alias}`,
        unknownFilterExpr: "camera_type != 'Unknown'",
      };
    case 'camera_mount':
      return {
        selectExpr: 'camera_mount',
        orderExpr: `${alias}`,
        unknownFilterExpr: "camera_mount != 'Unknown'",
      };
    case 'crop_factor':
      return {
        selectExpr:
          "CASE WHEN sensor_crop_factor IS NOT NULL THEN printf('%.1f×', ROUND(sensor_crop_factor, 1)) ELSE 'Unknown' END",
        orderExpr: `TRY_CAST(REPLACE(${alias}, '×', '') AS DOUBLE)`,
        unknownFilterExpr: 'sensor_crop_factor IS NOT NULL',
      };
    case 'lens':
      return {
        selectExpr: 'lens',
        orderExpr: `${alias}`,
        unknownFilterExpr: "lens != 'Unknown'",
      };
    case 'lens_brand':
      return {
        selectExpr: 'lens_brand',
        orderExpr: `${alias}`,
        unknownFilterExpr: "lens_brand != 'Unknown'",
      };
    case 'lens_brand_source':
      return sourceDimension(dim, alias, LENS_BRAND_SOURCE_LABELS);
    case 'lens_type':
      return {
        selectExpr: 'lens_type',
        orderExpr: buildBucketSortCase(alias, LENS_TYPE_ORDER),
        unknownFilterExpr: "lens_type != 'Unknown'",
      };
    case 'lens_speed_class':
      return {
        selectExpr: 'lens_speed_class',
        orderExpr: buildBucketSortCase(alias, LENS_SPEED_ORDER),
        unknownFilterExpr: "lens_speed_class != 'Unknown'",
      };
    case 'lens_aperture_type':
      return {
        selectExpr: 'lens_aperture_type',
        orderExpr: buildBucketSortCase(alias, LENS_APERTURE_TYPE_ORDER),
        unknownFilterExpr: "lens_aperture_type != 'Unknown'",
      };
    case 'lens_focal_class':
      return {
        selectExpr: 'lens_focal_class',
        orderExpr: buildBucketSortCase(alias, LENS_FOCAL_CLASS_ORDER),
        unknownFilterExpr: "lens_focal_class != 'Unknown'",
      };
    case 'lens_focal_coverage':
      return {
        selectExpr: 'lcov_unnest',
        orderExpr: buildBucketSortCase(alias, LENS_FOCAL_CLASS_ORDER),
        unnestAlias: 'lcov_unnest',
        unnestColumn: 'lens_focal_classes',
        unknownFilterExpr: "lcov_unnest IS NOT NULL AND lcov_unnest != ''",
      };
    case 'lens_trait':
      return {
        selectExpr: 'ltrait_unnest',
        orderExpr: `${alias}`,
        unnestAlias: 'ltrait_unnest',
        unnestColumn: 'lens_traits',
        unknownFilterExpr: "ltrait_unnest IS NOT NULL AND ltrait_unnest != ''",
      };
    case 'focal_length_bucket':
      return {
        selectExpr: 'focal_length_bucket',
        orderExpr: buildBucketSortCase(alias, FOCAL_LENGTH_BUCKET_ORDER),
        unknownFilterExpr: "focal_length_bucket != 'Unknown'",
      };
    case 'focal_length_35mm_bucket':
      return {
        selectExpr: 'focal_length_35mm_bucket',
        orderExpr: buildBucketSortCase(alias, FOCAL_LENGTH_BUCKET_ORDER),
        unknownFilterExpr: "focal_length_35mm_bucket != 'Unknown'",
      };
    case 'focal_length_35mm_source':
      return sourceDimension(dim, alias, {
        native: 'Native EXIF', database: 'Camera Database', override: 'Crop Factor Override',
      });
    case 'aperture_bucket':
      return {
        selectExpr: 'aperture_bucket',
        orderExpr: buildBucketSortCase(alias, APERTURE_BUCKET_ORDER),
        unknownFilterExpr: "aperture_bucket != 'Unknown'",
      };
    case 'aperture_35mm_bucket':
      return {
        selectExpr: 'aperture_35mm_bucket',
        orderExpr: buildBucketSortCase(alias, APERTURE_BUCKET_ORDER),
        unknownFilterExpr: "aperture_35mm_bucket != 'Unknown'",
      };
    case 'shutter_bucket':
      return {
        selectExpr: 'shutter_bucket',
        orderExpr: buildBucketSortCase(alias, SHUTTER_BUCKET_ORDER),
        unknownFilterExpr: "shutter_bucket != 'Unknown'",
      };
    case 'exposure_compensation':
      return {
        selectExpr: `CASE WHEN exposure_bias_ev < 0 THEN '${COMPENSATION_ORDER[0]}'
          WHEN exposure_bias_ev = 0 THEN '${COMPENSATION_ORDER[1]}'
          WHEN exposure_bias_ev > 0 THEN '${COMPENSATION_ORDER[2]}' ELSE 'Unknown' END`,
        orderExpr: buildBucketSortCase(alias, COMPENSATION_ORDER),
        unknownFilterExpr: 'exposure_bias_ev IS NOT NULL',
      };
    case 'exposure_compensation_thirds':
    case 'nonzero_compensation_thirds': {
      const reading = 'exposure_bias_ev IS NOT NULL AND isfinite(exposure_bias_ev)';
      const thirds = 'ROUND(exposure_bias_ev * 3)';
      return {
        selectExpr: `CASE WHEN NOT (${reading}) THEN 'Unknown' WHEN ${thirds} = 0 THEN '0'
          ELSE printf('%+.2f', ${thirds} / 3.0) END`,
        orderExpr: `TRY_CAST(${alias} AS DOUBLE)`,
        unknownFilterExpr: reading,
        populationFilterExpr: dim === 'nonzero_compensation_thirds'
          ? `NOT (${reading}) OR ${thirds} != 0` : undefined,
      };
    }
    case 'exposure_program':
      return sourceDimension(dim, alias, EXPOSURE_PROGRAMS);
    case 'metering_mode':
      return sourceDimension(dim, alias, METERING_MODES);
    case 'iso_bucket':
      return {
        selectExpr: 'iso_bucket',
        orderExpr: buildBucketSortCase(alias, ISO_BUCKET_ORDER),
        unknownFilterExpr: "iso_bucket != 'Unknown'",
      };
    case 'country':
      return {
        selectExpr: 'country',
        orderExpr: `${alias}`,
        unknownFilterExpr: "country != 'Unknown'",
      };
    case 'state':
      return {
        selectExpr: "COALESCE(NULLIF(state, ''), 'Unknown')",
        orderExpr: `${alias}`,
        unknownFilterExpr: "state != ''",
      };
    case 'city':
      return {
        selectExpr: "COALESCE(NULLIF(city, ''), 'Unknown')",
        orderExpr: `${alias}`,
        unknownFilterExpr: "city != ''",
      };
    case 'gps_status':
      return {
        selectExpr: "CASE WHEN has_gps THEN 'With GPS' ELSE 'Without GPS' END",
        orderExpr: `CASE ${alias} WHEN 'With GPS' THEN 1 ELSE 2 END`,
      };
    case 'location_source':
      return {
        selectExpr: `CASE location_source
          ${Object.entries(LOCATION_SOURCE_LABELS)
            .map(([source, label]) => `WHEN ${sqlQuote(source)} THEN ${sqlQuote(label)}`)
            .join('\n          ')}
          ELSE 'Unknown' END`,
        orderExpr: buildBucketSortCase(alias, Object.values(LOCATION_SOURCE_LABELS)),
      };
    case 'shoot_name':
      return {
        selectExpr: "COALESCE(NULLIF(shoot_name, ''), 'Unknown')",
        orderExpr: `${alias}`,
        unknownFilterExpr: "shoot_name != ''",
      };
    case 'root_folder':
      return {
        selectExpr: 'root_folder',
        orderExpr: `${alias}`,
        unknownFilterExpr: "root_folder != 'Unknown'",
      };
    case 'file_format':
      return {
        selectExpr: 'file_format',
        orderExpr: `${alias}`,
        unknownFilterExpr: `file_format NOT IN ('UNKNOWN', ${sqlQuote(UNKNOWN_VIDEO_FORMAT)})`,
      };
    case 'file_extension':
      return {
        selectExpr: "COALESCE(file_extension, 'Unknown')",
        orderExpr: alias,
        unknownFilterExpr: 'file_extension IS NOT NULL',
      };
    case 'is_virtual_copy':
      return flagDimension(dim, alias, 'Virtual Copy', 'Original');
    case 'rating':
      return {
        selectExpr:
          "CASE WHEN rating = 0 THEN 'Unrated' ELSE CAST(rating AS VARCHAR) || ' ★' END",
        orderExpr: `CASE ${alias} WHEN 'Unrated' THEN 0 ELSE TRY_CAST(SUBSTR(${alias}, 1, 1) AS INTEGER) END`,
      };
    case 'pick_label':
      return {
        selectExpr: "CASE pick WHEN 1 THEN 'Picked' WHEN -1 THEN 'Rejected' ELSE 'Unflagged' END",
        orderExpr: `CASE ${alias} WHEN 'Picked' THEN 1 WHEN 'Unflagged' THEN 2 ELSE 3 END`,
      };
    case 'color_label':
      return {
        selectExpr: 'color_label',
        orderExpr: `${alias}`,
        unknownFilterExpr: "color_label != 'None'",
      };
    case 'orientation':
      return {
        selectExpr: 'orientation',
        orderExpr: `${alias}`,
        unknownFilterExpr: "orientation != 'Unknown'",
      };
    case 'develop_tool':
      // History stores lowercase, underscore-separated keys. Match the
      // calendar's title casing before grouping, sorting and exporting.
      return {
        selectExpr: `CASE activity_tool
          ${Array.from(DEVELOP_TOOL_LABELS, ([key, label]) => `WHEN ${sqlQuote(key)} THEN ${sqlQuote(label)}`).join(' ')}
          ELSE COALESCE(NULLIF(array_to_string(list_transform(string_split(activity_tool, '_'),
            word -> upper(left(word, 1)) || substr(word, 2)), ' '), ''), 'Unknown') END`,
        orderExpr: alias,
        unknownFilterExpr: "NULLIF(activity_tool, '') IS NOT NULL",
      };
    case 'saved_mask_type':
      return {
        selectExpr: 'saved_mask',
        orderExpr: alias,
        unnestAlias: 'saved_mask',
        unnestColumn: 'saved_mask_types',
        unknownFilterExpr: "saved_mask != 'Unknown'",
      };
    case 'saved_develop_tool':
      return {
        selectExpr: 'saved_develop_tool',
        orderExpr: alias,
        unnestAlias: 'saved_develop_tool',
        unnestColumn: 'saved_develop_tools',
        unknownFilterExpr: knownSavedDevelopMembership,
      };
    case 'develop_tool_actions':
      return {
        selectExpr: `CASE
          WHEN develop_history_tool_steps = 0 THEN '${DEVELOP_TOOL_ACTION_BUCKETS[0]}'
          WHEN develop_history_tool_steps BETWEEN 1 AND 4 THEN '${DEVELOP_TOOL_ACTION_BUCKETS[1]}'
          WHEN develop_history_tool_steps BETWEEN 5 AND 19 THEN '${DEVELOP_TOOL_ACTION_BUCKETS[2]}'
          WHEN develop_history_tool_steps >= 20 THEN '${DEVELOP_TOOL_ACTION_BUCKETS[3]}'
          ELSE 'Unknown' END`,
        orderExpr: buildBucketSortCase(alias, DEVELOP_TOOL_ACTION_BUCKETS),
        unknownFilterExpr: 'develop_history_tool_steps >= 0',
      };
    case 'edit_status':
      return {
        selectExpr: `CASE
          WHEN is_hdr AND is_bw THEN 'HDR + B&W'
          WHEN is_hdr THEN 'HDR'
          WHEN is_bw THEN 'B&W'
          WHEN has_ai_masks THEN 'AI Masks'
          WHEN has_masks THEN 'Masked'
          WHEN is_edited THEN 'Edited'
          ELSE 'Unedited' END`,
        orderExpr: `${alias}`,
      };
    case 'edit_state':
      return {
        selectExpr: 'edit_state',
        orderExpr: `CASE ${alias} WHEN 'Adjusted' THEN 1 WHEN 'Reset' THEN 2 ELSE 3 END`,
      };
    case 'merge_type':
      return editCategory(alias, `
        WHEN is_hdr_merge AND is_pano THEN 'HDR Panorama'
        WHEN is_hdr_merge THEN 'HDR Merge'
        WHEN is_pano THEN 'Panorama'`, 'Single Frame');
    case 'retouch_type':
      return editCategory(alias, `
        WHEN has_generative_remove THEN 'Generative Remove'
        WHEN has_content_aware_remove THEN 'Content-Aware Remove'
        WHEN has_heal AND has_clone THEN 'Heal & Clone'
        WHEN has_heal THEN 'Heal'
        WHEN has_clone THEN 'Clone'`, 'None');
    case 'enhance_type':
      return editCategory(alias, `
        WHEN is_ai_denoise THEN 'AI Denoise'
        WHEN is_super_res THEN 'Super Resolution'
        WHEN is_raw_details THEN 'Raw Details'`, 'None');
    case 'white_balance':
      return {
        selectExpr: 'white_balance',
        orderExpr: `${alias}`,
        unknownFilterExpr: "white_balance != 'Unknown'",
      };
    case 'process_version':
      return {
        selectExpr: 'process_version',
        orderExpr: `COALESCE(TRY_CAST(${alias} AS DOUBLE), 0)`,
        unknownFilterExpr: "process_version != 'Unknown'",
      };
    case 'crop_status':
      return {
        selectExpr: "CASE WHEN is_cropped THEN 'Cropped' ELSE 'Uncropped' END",
        orderExpr: `${alias}`,
      };
    case 'has_profile_corrections':
    case 'has_ca_removal':
      return flagDimension(dim, alias, 'Enabled', 'Not Recorded');
    case 'has_faces':
      return flagDimension('face_count > 0', alias, 'Faces Recorded', 'No Faces Recorded');
    case 'keyword':
      return {
        selectExpr: 'kw_unnest',
        orderExpr: `${alias}`,
        unnestAlias: 'kw_unnest',
        unnestColumn: 'keywords',
        unknownFilterExpr: "kw_unnest IS NOT NULL AND kw_unnest != ''",
      };
    case 'collection':
      return {
        selectExpr: 'col_unnest',
        orderExpr: `${alias}`,
        unnestAlias: 'col_unnest',
        unnestColumn: 'collections',
        unknownFilterExpr: "col_unnest IS NOT NULL AND col_unnest != ''",
      };
  }
}

export function filteredPhotoSource(filters: GlobalFilters): string {
  const where = buildWhereClause(filters);
  return where ? `(SELECT * FROM photos_clean ${where})` : 'photos_clean';
}

function explorerSource(
  filters: GlobalFilters, metric: MetricKey, dims: DimensionKey[], tools: readonly string[], range?: ActivityDateRange,
  padToolSeries = false, hasActivityHours = true,
): string {
  const photos = filteredPhotoSource(filters);
  if (metric === 'total_video_minutes') return `(SELECT * FROM ${photos} WHERE is_video)`;
  if (metric === 'median_first_export_days') return buildFirstExportDelaySource(photos, hasActivityHours);
  if (!isActivityMetric(metric)) return photos;

  // The photo selection, including capture date, happens before expanding
  // event hours. Tool selection uses the same raw keys as the history scan.
  const byTool = metric === 'develop_actions' && (tools.length > 0 || dims.includes('develop_tool'));
  const events = `SELECT *${byTool ? ', activity_tool AS activity_raw_tool' : ''}
    FROM (${buildActivityEventSource(metric, byTool, photos, range)})
    WHERE activity_time::DATE BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'`;
  if (!byTool || tools.length === 0) return `(${events})`;

  const masking = tools.includes('masking');
  const maskFamily = "starts_with(activity_tool, 'mask_')";
  const keys = tools.map(sqlQuote).join(', ');
  const matches = `activity_tool IN (${keys})${masking ? ` OR ${maskFamily}` : ''}`;
  const compareTools = tools.length > 1 && dims.includes('develop_tool');
  const projection = masking && compareTools
    ? `* REPLACE (CASE WHEN ${maskFamily} THEN 'masking' ELSE activity_tool END AS activity_tool)`
    : '*';
  const period = dims[0] === 'year' ? 'year' : dims[0] === 'year_month' ? 'month' : null;
  if (period && dims.length === 1) {
    // Preserve the original single-axis timeline, including periods with
    // only nonmatching edits. Zero-weight rows leave activity totals intact.
    return `(SELECT * REPLACE (CASE WHEN ${matches} THEN activity_count ELSE 0 END AS activity_count)
      FROM (${events}))`;
  }
  if (period && compareTools && padToolSeries) {
    // Supply one zero-weight placeholder per selected series and recorded
    // period, even if that tool has no matching actions in the date range.
    return `(WITH events AS (${events}), periods AS (
      SELECT DISTINCT date_trunc('${period}', activity_time) AS activity_time FROM events
    )
    SELECT ${projection} FROM events WHERE ${matches}
    UNION ALL BY NAME
    SELECT activity_time, 0 AS activity_count, activity_tool
    FROM periods CROSS JOIN UNNEST([${keys}]) AS tools(activity_tool))`;
  }
  return `(SELECT ${projection} FROM (${events}) WHERE ${matches})`;
}

export function buildFromWithUnnest(
  source: string,
  specs: DimensionSpec[],
  extraConditions: string[],
  preserveEmptyList?: string
): string {
  const population = specs.flatMap(spec => spec.populationFilterExpr ? [spec.populationFilterExpr] : []);
  const conditions = [...extraConditions, ...[...new Set(population)].map(condition => `(${condition})`)];
  const unnestCols = new Map<string, string>();
  for (const s of specs) {
    if (s.unnestColumn && s.unnestAlias) {
      unnestCols.set(s.unnestColumn, s.unnestAlias);
    }
  }

  // A correlated CROSS JOIN forces DuckDB to pair each list with its
  // source row again. Project each list in its own layer instead. Two
  // UNNESTs in one SELECT would zip keywords and collections by position.
  for (const [col, alias] of unnestCols.entries()) {
    if (col === 'saved_develop_tools') {
      // Each recognized tool contributes one membership. Partial settings
      // can supply both known tools and a missing-settings membership.
      const showUnknown = !extraConditions.includes(knownSavedDevelopMembership);
      const unknown = showUnknown ? ` OR NOT (${SAVED_DEVELOP_COMPLETE_SQL})` : '';
      const labels = SAVED_DEVELOP_TOOLS.map(tool =>
        `CASE WHEN ${savedDevelopToolTest(tool)} THEN ${sqlQuote(tool.label)} END`);
      if (showUnknown) labels.push(`CASE WHEN NOT (${SAVED_DEVELOP_COMPLETE_SQL}) THEN 'Unknown' END`);
      source = `(SELECT *, UNNEST(list_filter([${labels.join(', ')}], t -> t IS NOT NULL)) AS ${alias}
        FROM ${source} WHERE NOT is_video AND (${hasSavedDevelopTool}${unknown}))`;
      continue;
    }
    if (col === 'saved_mask_types') {
      // Expand only for charts asking for types. Unmasked items must never
      // turn into an Unknown membership when showing missing breakdowns.
      const labels = SAVED_MASK_TYPES.map(({ label, bit }) =>
        `CASE WHEN ${maskTypeTest(bit)} THEN ${sqlQuote(label)} END`);
      labels.push(`CASE WHEN ${unknownMaskType} THEN 'Unknown' END`);
      source = `(SELECT *, UNNEST(list_filter([${labels.join(', ')}], t -> t IS NOT NULL)) AS ${alias}
        FROM ${source} WHERE has_masks)`;
      continue;
    }
    const list = col === preserveEmptyList ? `CASE WHEN len(${col}) > 0 THEN ${col} ELSE [NULL] END` : col;
    source = `(SELECT *, UNNEST(${list}) AS ${alias} FROM ${source})`;
  }
  return `FROM ${source}${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''}`;
}

function topFractionSql(percentile?: number): string {
  const pct = normalizeLimitPercentile(percentile);
  return (pct / 100).toFixed(4);
}

function buildTopSeriesCtesSql(config: ExplorerChartConfig): string {
  const topN = normalizeLimitCount(config.topN, 'series');
  const { rowCountSql = 'COUNT(*)' } = METRIC_DEFINITIONS[config.metric];
  // Missing data gets its own stack and does not use the budget for named series.
  const namedSeries = config.showUnknownBreakdown ? "WHERE b_raw != 'Unknown'" : '';
  const counts = `series_counts AS (
  SELECT b_raw, ${isActivityMetric(config.metric) ? rowCountSql : 'COUNT(*)'} AS cnt
  FROM base
  GROUP BY b_raw
)`;
  if (config.breakdownDim === 'develop_tool' && selectedDevelopTools(config).length) {
    return `${counts},\ntop_series AS (SELECT b_raw FROM series_counts)`;
  }
  return config.topMode === 'percentile'
    ? `${counts},
series_ranked AS (
  SELECT
    b_raw,
    cnt,
    SUM(cnt) OVER () AS total_cnt,
    COALESCE(
      SUM(cnt) OVER (
        ORDER BY cnt DESC, b_raw ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    ) AS prev_cum
  FROM series_counts
  ${namedSeries}
),
top_series AS (
  SELECT b_raw
  FROM series_ranked
  WHERE prev_cum < total_cnt * ${topFractionSql(config.topPercentile)}
  ORDER BY cnt DESC, b_raw ASC
  LIMIT 50
)`
    : `${counts},
top_series AS (
  SELECT b_raw
  FROM series_counts
  ${namedSeries}
  ORDER BY cnt DESC, b_raw ASC
  LIMIT ${topN}
)`;
}

function buildBreakdownInput(
  config: ExplorerChartConfig, source: string, xSpec: DimensionSpec, bSpec: DimensionSpec
): { fromSql: string; breakdown: string } {
  const conditions: string[] = [];
  if (config.hideUnknown && xSpec.unknownFilterExpr) conditions.push(xSpec.unknownFilterExpr);
  if (config.hideUnknown && !config.showUnknownBreakdown && bSpec.unknownFilterExpr) {
    conditions.push(bSpec.unknownFilterExpr);
  }
  const preserveEmptyList = config.showUnknownBreakdown ? bSpec.unnestColumn : undefined;
  const validBreakdown = bSpec.unknownFilterExpr ?? `NULLIF(${bSpec.selectExpr}, '') IS NOT NULL`;
  return {
    fromSql: buildFromWithUnnest(source, [xSpec, bSpec], conditions, preserveEmptyList),
    breakdown: config.showUnknownBreakdown
      ? `CASE WHEN ${validBreakdown} THEN ${bSpec.selectExpr} ELSE 'Unknown' END`
      : bSpec.selectExpr,
  };
}

// NULL identifies the remainder after ranking. Keep this expression shared by
// charts and medians so the same names contribute to both.
function bucketedSeriesSql(config: ExplorerChartConfig): string {
  const retainUnknown = config.showUnknownBreakdown ? "b_raw = 'Unknown' OR " : '';
  return `bucketed AS (
  SELECT
    * EXCLUDE (b_raw),
    CASE WHEN ${retainUnknown}b_raw IN (SELECT b_raw FROM top_series) THEN b_raw END AS series_val
  FROM base
)`;
}

function buildBreakdownCtes(
  config: ExplorerChartConfig,
  source: string,
  xSpec: DimensionSpec,
  bSpec: DimensionSpec,
  columns: string
): string {
  const { fromSql, breakdown } = buildBreakdownInput(config, source, xSpec, bSpec);
  return `
WITH base AS (
  SELECT
    ${breakdown} AS b_raw,
    ${columns}
  ${fromSql}
),
${buildTopSeriesCtesSql(config)},
${bucketedSeriesSql(config)}`;
}

// Label the remainder after grouping. Pick the first available label across
// the filtered population, so page boundaries and absent cells cannot rename it.
function remainderLabelCtes(dim: ExplorerChartConfig['breakdownDim'], fallback = 'Remaining series'): string {
  const label = sqlQuote(dim === 'keyword' ? 'Remaining keywords'
    : dim === 'collection' ? 'Remaining collections' : fallback);
  return `label_conflicts AS (
  SELECT b_raw FROM series_counts
  WHERE b_raw IN ('Other', ${label}) OR starts_with(b_raw, ${label} || ' (')
),
remainder_label AS (
  SELECT label FROM (
    SELECT i, CASE i WHEN 0 THEN 'Other' WHEN 1 THEN ${label}
      ELSE ${label} || ' (' || i || ')' END AS label
    FROM range((SELECT COUNT(*) + 1 FROM label_conflicts)) AS candidates(i)
  )
  WHERE label NOT IN (SELECT b_raw FROM label_conflicts)
  ORDER BY i
  LIMIT 1
)`;
}

// A photo can contribute to several X categories or to several labels
// grouped into the remainder. Count its reading once per displayed series, even
// when two photos have the same value. Ordinary dimensions need no IDs.
function measurementMedianSql(
  input: string,
  source: string,
  { bySeries, deduplicate, filter }: { bySeries: boolean; deduplicate: boolean; filter?: string }
): string {
  const key = bySeries ? 'series_val, ' : '';
  const readings = deduplicate
    ? `(SELECT DISTINCT ${key}id, ${input} FROM ${source})`
    : source;
  const aggregate = `MEDIAN(${input})${filter ? ` FILTER (WHERE ${filter})` : ''}`;
  return `SELECT ${key}${aggregate} AS y_median FROM ${readings}${bySeries ? ' GROUP BY series_val' : ''}`;
}

// Accumulate the stored event weights per UTC hour. The two middle ranks
// also work for odd event counts, where they refer to the same event.
function activityMedianCtes(source: string, bySeries = false): string {
  const key = bySeries ? 'series_val, ' : '';
  const partition = bySeries ? 'PARTITION BY series_val' : '';
  return `hourly AS (
  SELECT ${key}activity_time, SUM(activity_count) AS weight
  FROM ${source}
  GROUP BY ${key}activity_time
  HAVING SUM(activity_count) > 0
),
positions AS (
  SELECT *,
    SUM(weight) OVER (${partition} ORDER BY activity_time ROWS UNBOUNDED PRECEDING) AS cumulative_weight,
    SUM(weight) OVER (${partition}) AS total_weight
  FROM hourly
),
medians AS (
  SELECT ${key}(
    epoch(MIN(activity_time) FILTER (WHERE cumulative_weight >= (total_weight + 1) // 2)) +
    epoch(MIN(activity_time) FILTER (WHERE cumulative_weight >= (total_weight // 2) + 1))
  ) / 2 / 86400 AS x_median
  FROM positions${bySeries ? ' GROUP BY series_val' : ''}
)`;
}

// COUNT(column) follows the same NULL rules as the measurement aggregate.
// Keep COUNT(*) separately so an entirely unmeasured group is still visible.
function eligibleCountSql(metric: MetricKey): string {
  const { kind, inputs, eligibleCountSql: explicitCount } = METRIC_DEFINITIONS[metric];
  const count = explicitCount ?? (kind === 'measurement' || kind === 'sum' || metric === 'total_file_size_mb'
    ? `COUNT(${inputs[0]})` : null);
  return count ? `, ${count} AS eligible_count` : '';
}

// Ratios can supply a denominator within each group. Shares use the
// population before any display limit, even after percentile ranking.
function denominatorSql(metric: MetricKey, total?: string): string {
  const { kind, denominatorCountSql } = METRIC_DEFINITIONS[metric];
  const denominator = denominatorCountSql ?? (kind === 'share' ? total : undefined);
  return denominator ? `, ${denominator} AS denominator_count` : '';
}

const atlasRegionSql = `CASE country ${[...atlasNames]
  .map(([alias, name]) => `WHEN ${sqlQuote(alias)} THEN ${sqlQuote(name)}`).join(' ')} ELSE country END`;

function singleAxisFileSizeGroups(metric: MetricKey, category: string, fromSql: string, region?: string): string | undefined {
  if (metric !== 'total_file_size_mb' && metric !== 'median_file_size_mb') return;
  const total = metric === 'total_file_size_mb';
  const reduction = total ? 'SUM(bytes) / 1000000.0'
    : `ROUND(MEDIAN(bytes) / 1000000.0, ${METRIC_DEFINITIONS[metric].decimalPlaces})`;
  const counts = total
    ? 'SUM(entry_count)::BIGINT AS row_count, SUM(measured_entries)::BIGINT AS eligible_count'
    : 'COUNT(source_file_id) AS row_count, COUNT(bytes) AS eligible_count';
  // Reduce to one reading per file within each displayed group. Keep
  // unmeasured rows so they still contribute to the original population.
  return `
WITH files AS (
  SELECT ${region ?? category} AS x_val, source_file_id, MAX(file_size_bytes) AS bytes
    ${region ? ', MIN(country) AS country' : ''}
    ${total ? ', COUNT(*) AS entry_count, COUNT(file_size_bytes) AS measured_entries' : ''}
  ${fromSql}
  GROUP BY 1, 2
),
agg AS (
  SELECT ${region ? 'MIN(country) AS x_val' : 'x_val'}, ${reduction} AS metric_val, ${counts}
  FROM files
  GROUP BY x_val
)`;
}

export const EXPLORER_PAGE_SIZE = 200;

// A scatter row is one group, even when one or both readings are missing.
// The same ranked rows feed the plot, accessible table and CSV.
function buildScatterQuery(config: ExplorerChartConfig, filters: GlobalFilters): string {
  const xMetric = config.metric;
  const yMetric = config.yMetric ?? 'count';
  const group = getDimensionSpec(config.xDim, 'x_val');
  const conditions = config.hideUnknown && group.unknownFilterExpr ? [group.unknownFilterExpr] : [];
  const fromSql = buildFromWithUnnest(filteredPhotoSource(filters), [group], conditions);
  const requestedSize = config.minGroupSize ?? 1;
  const minGroupSize = Number.isSafeInteger(requestedSize) ? Math.max(1, Math.min(requestedSize, MAX_GROUP_SIZE)) : 1;
  const sample = minGroupSize > 1 && (xMetric === 'pick_share_of_flags' || yMetric === 'pick_share_of_flags')
    ? FLAGGED_COUNT_SQL : 'COUNT(*)';
  const coverage = (metric: MetricKey, axis: 'x' | 'y') => {
    const { kind, inputs, rowCountSql, denominatorCountSql, eligibleCountSql: explicitCount } = METRIC_DEFINITIONS[metric];
    const eligible = axis === 'x' ? 'eligible_count' : 'eligible_y_count';
    const denominator = axis === 'x' ? 'denominator_count' : 'denominator_y_count';
    if (metric === 'avg_frame_retained_pct') return [
      `${MEASURED_CROPS_SQL} AS ${eligible}`,
      `${CROPPED_COUNT_SQL} AS ${denominator}`,
    ];
    if (explicitCount) return [
      `${explicitCount} AS ${eligible}`,
      `${denominatorCountSql ?? rowCountSql ?? 'COUNT(*)'} AS ${denominator}`,
    ];
    if (kind === 'measurement' || kind === 'sum' || kind === 'distinct') return [
      `COUNT(${inputs[0]}) AS ${eligible}`,
    ];
    return kind === 'rate' ? [`COUNT(*) AS ${denominator}`] : [];
  };

  const { sortOrder } = config;
  const sortDirection = sortOrder.endsWith('_desc') ? 'DESC' : 'ASC';
  const dimensionOrder = hasAlphabeticOrder(config.xDim) ? 'x_val COLLATE NOCASE' : group.orderExpr;
  const sortField = sortOrder.startsWith('dim_') ? dimensionOrder
    : sortOrder.startsWith('frequency_') ? 'row_count' : 'metric_val';
  const rankByCrop = config.scatterRank === 'cropped';
  const orderBy = rankByCrop ? 'cropped_count DESC, crop_rank_rate DESC' : `${sortField} ${sortDirection} NULLS LAST`;
  const includesCrop = rankByCrop || [xMetric, yMetric].some(metric =>
    metric === 'crop_rate' || metric === 'avg_frame_retained_pct' || metric === 'cropped_count');
  const columns = [
    `${group.selectExpr} AS x_val`, "'Total' AS series_val", 'COUNT(*) AS row_count',
    `${metricSql(xMetric)} AS metric_val`, `${metricSql(yMetric)} AS metric_y_val`,
    ...coverage(xMetric, 'x'), ...coverage(yMetric, 'y'),
    ...(includesCrop ? [`${CROPPED_COUNT_SQL} AS cropped_count`, `${MEASURED_CROPS_SQL} AS measured_crops`] : []),
    ...(rankByCrop ? [`${metricSql('crop_rate')} AS crop_rank_rate`] : []),
  ];
  const limit = config.topMode === 'all' ? '' : `LIMIT ${normalizeLimitCount(config.topN, 'categories')}`;
  return `
SELECT ${columns.join(',\n  ')}
${fromSql}
GROUP BY 1
HAVING ${sample} >= ${minGroupSize}
ORDER BY ${orderBy}, x_val ASC NULLS LAST
${limit}`.trim();
}

function queryTableMetrics(config: ExplorerChartConfig): readonly MetricKey[] {
  if (config.chartType !== 'table' || config.tableColumns === undefined) return [];
  if (!validTableColumns(config, config.tableColumns)) throw new Error('Invalid Explorer table columns.');
  return config.tableColumns;
}

export function tableMetricSqlColumn(metric: MetricKey, primary: MetricKey) {
  return metric === primary ? 'metric_val' : `table_metric_${metric}` as const;
}

export function buildExplorerQuery(
  config: ExplorerChartConfig,
  filters: GlobalFilters,
  pageIndex?: number,
  hasActivityHours = true,
): string {
  if (config.xDim === 'edit_year' || config.breakdownDim === 'edit_year') {
    const problem = chartIssue(config);
    if (problem) throw new Error(problem);
  }
  // Paging applies to the final groups, after ranking, percentages and
  // running totals. Omitting the page gives CSV exactly the same ordering.
  const paged = pageIndex !== undefined;
  if (paged && (config.chartType !== 'table' || !Number.isSafeInteger(pageIndex) || pageIndex < 0)) {
    throw new Error('Expected a data table and a non-negative page index.');
  }
  if (config.chartType === 'scatter') return buildScatterQuery(config, filters);
  const pageCount = paged ? ', COUNT(*) OVER () AS total_rows' : '';
  const pageLimit = paged
    ? `LIMIT ${EXPLORER_PAGE_SIZE} OFFSET ${EXPLORER_PAGE_SIZE * pageIndex}`
    : '';
  const activity = isActivityMetric(config.metric);
  const breakdown = config.breakdownDim !== 'none' && config.breakdownDim !== config.xDim
    ? config.breakdownDim : undefined;
  const tools = selectedDevelopTools(config);
  const additionalMetrics = queryTableMetrics(config).filter(metric => metric !== config.metric);
  const showFocalSources = config.chartType === 'table'
    && (config.metric === 'focal_length_35mm_sources' || additionalMetrics.includes('focal_length_35mm_sources'));
  const focalSourceAggregates = showFocalSources ? `, ${FOCAL_35MM_SOURCE_AGGREGATES}` : '';
  const focalSourceColumns = showFocalSources ? `, ${FOCAL_35MM_SOURCE_COLUMNS.join(', ')}` : '';
  const showEditCoverage = config.chartType === 'table'
    && (config.metric === 'edit_estimate_count' || additionalMetrics.includes('edit_estimate_count'));
  // The ranking metric's row count can include videos or count files.
  const editCoverageAggregate = showEditCoverage ? ', COUNT(*) FILTER (WHERE NOT is_video) AS edit_estimate_population' : '';
  const editCoverageColumn = showEditCoverage ? ', edit_estimate_population' : '';
  const roundExposure = config.chartType === 'table' && config.roundExposureAverages;
  const groupedMetricSql = (metric: MetricKey) => metricSql(metric, roundExposure ? PARAMETER_AVERAGE_PRECISION[metric] : undefined);
  const supplementalDelay = additionalMetrics.includes('median_first_export_days');
  const exportDelay = config.metric === 'median_first_export_days';
  // With video and photo metrics side by side, keep every matching capture
  // group. The video aggregate itself only reads measured video durations.
  const source = config.xDim === 'edit_year' ? editYearSource(filteredPhotoSource(filters))
    : supplementalDelay ? buildFirstExportDelaySource(filteredPhotoSource(filters), hasActivityHours)
    : additionalMetrics.length > 0 && config.metric === 'total_video_minutes' ? filteredPhotoSource(filters)
      : explorerSource(filters, config.metric, breakdown ? [config.xDim, breakdown] : [config.xDim],
      tools, config.activityRange, breakdown === 'develop_tool', hasActivityHours);
  const xSpec = getDimensionSpec(config.xDim, 'x_val', activity);
  const { kind, inputs, rowCountSql = 'COUNT(*)', rateSampleSql = 'COUNT(*)' } = METRIC_DEFINITIONS[config.metric];
  const metricExpr = groupedMetricSql(config.metric);
  const allInputs = [...new Set([...inputs, ...additionalMetrics.flatMap(metric => METRIC_DEFINITIONS[metric].inputs)])];
  if (showEditCoverage && !allInputs.includes('is_video')) allInputs.push('is_video');
  const metricColumns = additionalMetrics.map(metric => `, ${tableMetricSqlColumn(metric, config.metric)}`).join('');
  const delayFilter = ' FILTER (WHERE first_delay_reading)';
  const metricAggregates = (deduplicateDelay: boolean) => additionalMetrics.map(metric => {
    const condition = deduplicateDelay && metric === 'median_first_export_days' ? delayFilter : '';
    return `, ${groupedMetricSql(metric)}${condition} AS ${tableMetricSqlColumn(metric, config.metric)}`;
  }).join('');
  const isoRange = config.metric === 'iso_percentile_range';
  const rangeAggregates = isoRange ? `, ${metricSql('iso_p10')} AS iso_p10, ${metricSql('iso_p90')} AS iso_p90` : '';
  const reference = medianAxis(config);
  const measurement = reference === 'y' ? inputs[0] : undefined;
  const measurementFilter = config.metric === 'iso_p10' || config.metric === 'iso_p90' ? VALID_ISO_READING : undefined;
  const activityMedian = activity && reference === 'x';
  const eligibleCount = eligibleCountSql(config.metric);
  const groupDenominator = denominatorSql(config.metric);
  const negativeDelays = exportDelay
    ? ', COUNT(*) FILTER (WHERE first_export_precedes_capture) AS negative_delay_count' : '';
  const negativeDelayColumn = exportDelay ? ', negative_delay_count' : '';
  const groupAggregates = (deduplicateDelay: boolean) => exportDelay && deduplicateDelay ? {
    metric: metricExpr + delayFilter,
    rowCount: rowCountSql + delayFilter,
    eligible: `, COUNT(first_export_delay_days)${delayFilter} AS eligible_count`,
    negative: ', COUNT(*) FILTER (WHERE first_export_precedes_capture AND first_delay_reading) AS negative_delay_count',
  } : { metric: metricExpr, rowCount: rowCountSql, eligible: eligibleCount, negative: negativeDelays };
  const minimum = minimumRateGroupSize(config);
  const rateStack = isCullingRateStack(config) ? CULLING_RATES[config.metric] : undefined;
  const isCumulative = kind === 'running';
  const sortOrder = metricSortOrder(config.metric, config.sortOrder);
  const sortByValue = !sortOrder.startsWith('dim_');
  const byFrequency = sortOrder.startsWith('frequency_') || kind === 'count' || kind === 'share';
  const sortDirection = sortOrder.endsWith('_desc') ? 'DESC' : 'ASC';
  const alphabetic = hasAlphabeticOrder(config.xDim);
  const orderCategories = (metric: string, dimension: DimensionSpec, label = 'x_val') => {
    const dimensionOrder = alphabetic ? `${label} COLLATE NOCASE` : dimension.orderExpr;
    return `${sortByValue ? metric : dimensionOrder} ${sortDirection} NULLS LAST, ${label} ASC NULLS LAST`;
  };

  if (!breakdown) {
    const conditions = config.excludeUnrated && supportsUnratedExclusion(config) ? ['rating > 0'] : [];
    if (config.hideUnknown && xSpec.unknownFilterExpr) conditions.push(xSpec.unknownFilterExpr);
    const fromSql = buildFromWithUnnest(source, [xSpec], conditions);
    const separate = usesSeparateExplorerCategoryLimit(config);
    const topMode = separate ? config.xTopMode : config.topMode;
    const topN = separate ? config.xTopN : config.topN;
    const topPercentile = separate ? config.xTopPercentile : config.topPercentile;
    const rankCategories =
      !isCumulative && explorerLimitTarget(config) === 'categories' && topMode !== 'all';
    const usePieRemainder = config.chartType === 'pie' && config.pieRemainder === true
      && rankCategories && (topN !== undefined || topMode === 'percentile')
      && (isCountMetric(config.metric) || kind === 'sum');
    const limitSql = rankCategories && topN !== undefined
      ? `LIMIT ${normalizeLimitCount(topN, 'categories')}`
      : pageLimit;

    // Rounded shares can be identical for different counts at a Top N cutoff.
    const orderBy = orderCategories(byFrequency ? 'row_count' : 'metric_val', xSpec);

    // Both limits describe a subset of the same filtered population. The
    // percentile query has already removed categories by the final SELECT.
    const usePercentile = topMode === 'percentile' && rankCategories;
    const totalCount = usePercentile ? 'total_cnt' : 'SUM(row_count) OVER ()';
    const metricSelectExpr =
      kind === 'share'
        ? percentageSql('row_count', totalCount)
        : isCumulative
          ? `SUM(metric_val) OVER (
              ORDER BY ${xSpec.orderExpr} ASC NULLS LAST, x_val ASC NULLS LAST
              ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
            )`
          : 'metric_val';

    // Keep the original readings available until the chart's category
    // order and limits have been applied. The normal query skips this CTE.
    const deduplicateDelay = !!xSpec.unnestColumn && (supplementalDelay || exportDelay && additionalMetrics.length > 0);
    const uniqueDelays = exportDelay && !!xSpec.unnestColumn && !deduplicateDelay;
    const readingColumns = activityMedian ? 'activity_time, activity_count'
      : measurement || uniqueDelays || deduplicateDelay
        ? `${allInputs.join(', ')}${xSpec.unnestColumn ? ', id' : ''}` : '';
    const delayReading = deduplicateDelay
      ? `, ROW_NUMBER() OVER (PARTITION BY ${xSpec.selectExpr}, id) = 1 AS first_delay_reading` : '';
    const readings = readingColumns ? `readings AS (
  SELECT ${uniqueDelays ? 'DISTINCT ' : ''}${xSpec.selectExpr} AS x_val, ${readingColumns}${delayReading}
  ${fromSql}
),
` : '';
    // Counts double as Travel's rankings, so the renderer sums those by
    // region. Other map metrics need the original readings grouped together
    // before calculating rates, medians or distinct files. Retain an actual
    // catalog label for the tooltip and table even when it differs from the atlas.
    const region = config.chartType === 'world_map' && config.metric !== 'count' ? atlasRegionSql : undefined;
    // Keep counts integral so the percentile cutoff uses exact decimal arithmetic.
    const fileSizeGroups = additionalMetrics.length === 0
      ? singleAxisFileSizeGroups(config.metric, xSpec.selectExpr, fromSql, region) : undefined;
    const aggregates = groupAggregates(deduplicateDelay);
    const groups = fileSizeGroups ?? `
WITH ${readings}agg AS (
  SELECT
    ${region ? 'MIN(country)' : readings ? 'x_val' : xSpec.selectExpr} AS x_val,
    ${usePieRemainder ? METRIC_DEFINITIONS[config.metric].aggregateSql : aggregates.metric} AS metric_val,
    ${aggregates.rowCount} AS row_count${aggregates.eligible}${groupDenominator}${aggregates.negative}${rangeAggregates}${metricAggregates(deduplicateDelay)}${focalSourceAggregates}${editCoverageAggregate}
  ${readings ? 'FROM readings' : fromSql}
  GROUP BY ${region ?? '1'}${minimum ? `\n  HAVING ${rateSampleSql} >= ${minimum}` : ''}
)`;
    const percentile = usePercentile ? `,
ranked AS (
  SELECT
    *,
    SUM(row_count) OVER () AS total_cnt,
    COALESCE(
      SUM(row_count) OVER (
        ORDER BY row_count DESC, x_val ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    ) AS prev_cum
  FROM agg
),
filtered AS (
  SELECT * FROM ranked
  WHERE prev_cum < total_cnt * ${topFractionSql(topPercentile)}
  ORDER BY row_count DESC, x_val ASC
  LIMIT 50
)` : '';
    if (usePieRemainder) {
      // Roll up additive, unrounded group values. Memberships keep their
      // original units, including several omitted memberships of one photo.
      const precision = METRIC_DEFINITIONS[config.metric].decimalPlaces;
      const rounded = precision === undefined ? 'metric_val' : `ROUND(metric_val, ${precision})`;
      const eligibleColumn = eligibleCount ? ', eligible_count' : '';
      return `
${groups}${percentile},
visible AS (
  SELECT x_val, metric_val, row_count${eligibleColumn}
  FROM ${usePercentile ? 'filtered' : 'agg'}
  ORDER BY ${orderBy}
  ${usePercentile ? '' : limitSql}
),
series_counts AS (SELECT x_val AS b_raw FROM agg WHERE x_val IS NOT NULL),
${remainderLabelCtes(config.xDim, 'Remaining categories')},
other AS (
  SELECT label AS x_val, label AS remainder_label, SUM(metric_val) AS metric_val,
    SUM(row_count) AS row_count${eligibleCount ? ', SUM(eligible_count) AS eligible_count' : ''}
  FROM agg CROSS JOIN remainder_label
  WHERE NOT EXISTS (SELECT 1 FROM visible WHERE visible.x_val IS NOT DISTINCT FROM agg.x_val)
  GROUP BY label
  HAVING COUNT(metric_val) > 0
),
slices AS (
  SELECT *, NULL::VARCHAR AS remainder_label FROM visible
  UNION ALL BY NAME SELECT * FROM other
)
SELECT x_val, 'Total' AS series_val, remainder_label, ${rounded} AS metric_val, row_count${eligibleColumn}
FROM slices
ORDER BY remainder_label IS NOT NULL, ${orderCategories(byFrequency ? 'row_count' : 'slices.metric_val', xSpec)}
`.trim();
    }
    const cells = `
SELECT
  x_val,
  'Total' AS series_val,
  ${metricSelectExpr} AS metric_val,
  row_count${eligibleCount ? ', eligible_count' : ''}${negativeDelayColumn}${isoRange ? ', iso_p10, iso_p90' : ''}${groupDenominator ? ', denominator_count' : denominatorSql(config.metric, totalCount)}${metricColumns}${focalSourceColumns}${editCoverageColumn}${pageCount}
FROM ${usePercentile ? 'filtered' : 'agg'}
ORDER BY ${orderBy}
${usePercentile ? '' : limitSql}`.trim();
    const medianSource = usePercentile || limitSql
      ? 'readings r SEMI JOIN displayed d ON r.x_val IS NOT DISTINCT FROM d.x_val'
      : 'readings';
    if (activityMedian) return `
${groups}${percentile},
displayed AS (
  ${cells}
),
${activityMedianCtes(medianSource)}
SELECT b.*, m.x_median
FROM displayed b CROSS JOIN medians m
ORDER BY ${orderBy}
`.trim();
    if (!measurement) return `${groups}${percentile}\n${cells}`.trim();
    const median = measurementMedianSql(measurement, medianSource, {
      bySeries: false, deduplicate: !!xSpec.unnestColumn, filter: measurementFilter,
    });
    return `
${groups}${percentile},
displayed AS (
  ${cells}
)
SELECT *, (${median}) AS y_median
FROM displayed
ORDER BY ${orderBy}
`.trim();
  }

  // Keep Top N (or percentile) series globally and group the remainder.
  const bSpec = getDimensionSpec(breakdown, 'b_val', activity);
  const bOrderSpec = getDimensionSpec(config.xDim, 'b.x_val');
  // A percentage series is its share within X. Sort X by its own share of all entries.
  const aggregateSortMetric = sortByValue && !byFrequency;
  const xMetric = aggregateSortMetric ? 'x_metric' : 'x_total';
  const xOrderExpr = orderCategories(xMetric, bOrderSpec, 'b.x_val');
  const canRankX = !isCumulative && canLimitExplorerCategories(config);
  const useXPercentile = canRankX && config.xTopMode === 'percentile';
  const useXCount = canRankX && !useXPercentile && config.xTopN !== undefined;
  const rankXCategories = useXPercentile || useXCount;
  const repeatedReadings = !!(xSpec.unnestColumn || bSpec.unnestColumn);
  const uniqueDelays = exportDelay && repeatedReadings;
  const deduplicateDelay = repeatedReadings && (supplementalDelay || exportDelay && additionalMetrics.length > 0);
  const rankUniqueEntries = (bSpec.unnestColumn !== undefined || uniqueDelays) && (sortByValue || rankXCategories);

  const columns = [...allInputs, `${xSpec.selectExpr} AS x_val`];
  if (rankUniqueEntries || uniqueDelays || deduplicateDelay || ((measurement || activityMedian) && repeatedReadings)) columns.push('id');
  // Remove repeated memberships from X ranking without collapsing activity
  // from the same photo in different hours or with different tools.
  if ((rankUniqueEntries && activity) || activityMedian) columns.push('activity_time');
  const toolEvents = config.metric === 'develop_actions' && (tools.length > 0 || config.xDim === 'develop_tool');
  if (toolEvents && (rankUniqueEntries || (activityMedian && repeatedReadings))) columns.push('activity_raw_tool');
  const uniqueKeys = ['x_val', 'id', ...(activity ? ['activity_time'] : []), ...(toolEvents ? ['activity_raw_tool'] : [])].join(', ');
  const remainderCtes = rateStack ? '' : `,\n${remainderLabelCtes(breakdown)}`;
  const breakdownCtes = buildBreakdownCtes(config, source, xSpec, bSpec, columns.join(', ')) + remainderCtes;
  const fallbackLabel = rateStack ? "'Other years'" : '(SELECT label FROM remainder_label)';
  const remainderLabel = (alias: string) =>
    `CASE WHEN ${alias}.series_val IS NULL THEN ${fallbackLabel} END AS remainder_label`;
  const seriesOrder = (alias: string) => `COALESCE(${alias}.series_val, ${fallbackLabel}) ASC`;

  if (isCumulative) {
    return `
${breakdownCtes},
period_counts AS (
  SELECT x_val, series_val, CAST(COUNT(*) AS DOUBLE) AS row_count
  FROM bucketed
  GROUP BY x_val, series_val
),
periods AS (SELECT DISTINCT x_val FROM period_counts),
series AS (SELECT DISTINCT series_val FROM period_counts)
SELECT
  b.x_val,
  s.series_val,
  ${remainderLabel('s')},
  SUM(COALESCE(c.row_count, 0)) OVER (
    PARTITION BY s.series_val
    ORDER BY ${bOrderSpec.orderExpr} ASC NULLS LAST, b.x_val ASC NULLS LAST
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
  ) AS metric_val,
  COALESCE(c.row_count, 0) AS row_count${pageCount}
FROM periods b
CROSS JOIN series s
LEFT JOIN period_counts c ON c.x_val IS NOT DISTINCT FROM b.x_val
  AND c.series_val IS NOT DISTINCT FROM s.series_val
ORDER BY ${xOrderExpr}, row_count DESC, ${seriesOrder('s')}
${pageLimit}
`.trim();
  }

  let ranked: string;
  if (rankXCategories || rateStack) {
    const { fromSql, breakdown: breakdownExpr } = buildBreakdownInput(config, source, xSpec, bSpec);
    const xRankSource = rankUniqueEntries
      ? `(SELECT DISTINCT ON (${uniqueKeys}) * EXCLUDE (b_raw) FROM raw_base)`
      : 'raw_base';
    const xTotalsCte = `x_totals AS (
  SELECT x_val, ${rowCountSql} AS x_total${aggregateSortMetric ? `, ${metricExpr} AS x_metric` : ''}
  FROM ${xRankSource}
  GROUP BY x_val${minimum ? `\n  HAVING ${rateSampleSql} >= ${minimum}` : ''}
)`;
    const topXCte = useXPercentile
      ? `x_ranked AS (
  SELECT
    x_val,
    x_total,
    SUM(x_total) OVER () AS total_cnt,
    COALESCE(
      SUM(x_total) OVER (
        ORDER BY x_total DESC, x_val ASC NULLS LAST
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ),
      0
    ) AS prev_cum
  FROM x_totals
),
top_x AS (
  SELECT x_val
  FROM x_ranked
  WHERE prev_cum < total_cnt * ${topFractionSql(config.xTopPercentile)}
  ORDER BY x_total DESC, x_val ASC NULLS LAST
  LIMIT 50
)`
      : `top_x AS (
  SELECT x_val
  FROM x_totals
  ${useXCount ? `ORDER BY ${orderCategories(xMetric, xSpec)}
  LIMIT ${normalizeLimitCount(config.xTopN!, 'categories')}` : ''}
)`;
    ranked = `
WITH raw_base AS (
  SELECT
    ${breakdownExpr} AS b_raw,
    ${columns.join(', ')}
  ${fromSql}
),
${xTotalsCte},
${topXCte},
base AS (
  SELECT rb.*
  FROM raw_base rb
  SEMI JOIN top_x tx ON rb.x_val IS NOT DISTINCT FROM tx.x_val
),
${buildTopSeriesCtesSql(config)},
${bucketedSeriesSql(config)}${remainderCtes}`;
  } else {
    // Top N ranks series only. A dimension sort needs no second aggregation.
    // Keyword and collection breakdowns can repeat an entry within one X value.
    // Keep those memberships in the series while ranking X by unique entries.
    const xRankSource = rankUniqueEntries
      ? `(SELECT DISTINCT ON (${uniqueKeys}) * EXCLUDE (b_raw) FROM base)`
      : 'base';
    ranked = sortByValue ? `
${breakdownCtes},
x_totals AS (
  SELECT x_val, ${rowCountSql} AS x_total${aggregateSortMetric ? `, ${metricExpr} AS x_metric` : ''}
  FROM ${xRankSource}
  GROUP BY x_val
)` : breakdownCtes;
  }
  const orderBy = `${xOrderExpr}, row_count DESC, ${seriesOrder('b')}`;
  const sortColumns = sortByValue ? `, t.x_total${aggregateSortMetric ? ', t.x_metric' : ''}` : '';
  const withinX = 'SUM(COUNT(*)) OVER (PARTITION BY b.x_val)';
  const aggregates = groupAggregates(deduplicateDelay);
  // Group the numerators first and divide each one by the same population.
  // Leave segments unrounded so their plotted heights add to the full rate.
  const cellMetric = rateStack ? `100.0 * (${rateStack.countSql}) / NULLIF(${withinX}, 0)`
    : kind === 'share' ? percentageSql('COUNT(*)', withinX) : aggregates.metric;
  const population = rateStack ? `, ${rateStack.countSql} AS eligible_count, ${withinX} AS denominator_count`
    : aggregates.eligible + denominatorSql(config.metric, withinX);
  // Export latency counts an item once per group, including Other. Keep
  // membership rows for companion metrics that count each assignment.
  const cellSource = deduplicateDelay ? `(SELECT *, ROW_NUMBER() OVER (PARTITION BY x_val, series_val, id) = 1 AS first_delay_reading
      FROM bucketed)` : uniqueDelays ? '(SELECT DISTINCT ON (x_val, series_val, id) * FROM bucketed)' : 'bucketed';
  const cells = `
SELECT
  b.x_val,
  b.series_val${measurement ? sortColumns : ''},
  ${remainderLabel('b')},
  ${cellMetric} AS metric_val,
  CAST(${aggregates.rowCount} AS DOUBLE) AS row_count${population}${aggregates.negative}${rangeAggregates}${metricAggregates(deduplicateDelay)}${focalSourceAggregates}${editCoverageAggregate}${pageCount}
FROM ${cellSource} b
${sortByValue ? 'JOIN x_totals t ON t.x_val IS NOT DISTINCT FROM b.x_val' : ''}
GROUP BY b.x_val, b.series_val${sortColumns}`;
  if (activityMedian) {
    // Several memberships may put the same event in the remainder.
    // Count it there once while keeping each separate hour and tool.
    const source = repeatedReadings
      ? `(SELECT DISTINCT series_val, id, activity_time, activity_count${toolEvents ? ', activity_raw_tool' : ''}
        FROM bucketed)`
      : 'bucketed';
    return `
${ranked},
displayed AS (${cells}
),
${activityMedianCtes(source, true)}
SELECT b.*, m.x_median
FROM displayed b
LEFT JOIN medians m ON m.series_val IS NOT DISTINCT FROM b.series_val
ORDER BY ${orderBy}
`.trim();
  }
  if (!measurement) return `${ranked}${cells}\nORDER BY ${orderBy}\n${pageLimit}`.trim();

  // Aggregate the reference per series over the same visible X values.
  // Join the small result to the chart cells, never to every photo.
  return `
${ranked},
displayed AS (${cells}
),
medians AS (
  ${measurementMedianSql(measurement, 'bucketed', {
    bySeries: true, deduplicate: repeatedReadings, filter: measurementFilter,
  })}
)
SELECT b.x_val, b.series_val, b.remainder_label, b.metric_val, b.row_count,
  b.eligible_count${negativeDelayColumn}, m.y_median
FROM displayed b
JOIN medians m ON m.series_val IS NOT DISTINCT FROM b.series_val
ORDER BY ${orderBy}
`.trim();
}

// Column controls operate on complete chart groups, after measures, limits
// and remainder labels are resolved. Return only the requested page to React.
export function buildExplorerTablePageQuery(
  config: ExplorerChartConfig, filters: GlobalFilters, pageIndex: number, query?: ChartTableQuery, hasActivityHours = true,
): string {
  if (!query || (!query.sort && !Object.keys(query.filters).length)) {
    return buildExplorerQuery(config, filters, pageIndex, hasActivityHours);
  }
  if (config.chartType !== 'table' || !Number.isSafeInteger(pageIndex) || pageIndex < 0) {
    throw new Error('Expected a data table and a non-negative page index.');
  }
  const breakdown = config.breakdownDim !== 'none' && config.breakdownDim !== config.xDim
    ? config.breakdownDim : undefined;
  const x = "COALESCE(x_val, 'Unknown')";
  const series = breakdown ? "COALESCE(series_val, remainder_label, 'Total')" : 'series_val';
  const population = eligibleCountSql(config.metric) ? 'eligible_count' : 'row_count';
  const tableMetrics = new Map<string, MetricKey>(queryTableMetrics(config).map(metric => [`metric:${metric}`, metric]));
  const values: Record<string, string> = {
    category: x, series, metric: 'metric_val',
    ...(config.metric === 'iso_percentile_range' && { iso_p10: 'iso_p10', iso_p90: 'iso_p90' }),
    population: config.metric === 'recorded_export_rate'
      ? `CASE WHEN metric_val IS NOT NULL THEN ${population} END` : population,
    ...(config.metric === 'median_first_export_days' && { negative_delay: 'negative_delay_count' }),
  };
  for (const [id, metric] of tableMetrics) values[id] = tableMetricSqlColumn(metric, config.metric);
  if (METRIC_DEFINITIONS[config.metric].kind === 'per_day') values.denominator = 'denominator_count';
  const dimensionOrder = (key: DimensionKey, value: string) => {
    const expr = getDimensionSpec(key, value).orderExpr;
    return expr === value ? `NULLIF(${value}, 'Unknown') COLLATE NOCASE`
      : `CASE WHEN ${value} <> 'Unknown' THEN ${expr} END`;
  };
  const orders: Record<string, string> = {
    ...values,
    category: dimensionOrder(config.xDim, x),
    series: breakdown ? dimensionOrder(breakdown, series) : series,
  };
  const predicates = Object.entries(query.filters).flatMap(([id, filter]) => {
    const expr = Object.hasOwn(values, id) && values[id];
    if (!expr || !filter.trim()) return [];
    if (id === 'category' || id === 'series') {
      return [`contains(lower(${expr}), lower(${sqlQuote(filter.trim())}))`];
    }
    if (filter === '—') return [`(${expr}) IS NULL`];
    const metric = id === 'metric' ? config.metric : tableMetrics.get(id);
    const definition = metric ? METRIC_DEFINITIONS[metric] : undefined;
    if (definition?.kind === 'date') {
      const comparison = tableMetrics.has(id) && /^(>=|<=|>|<|=)\s*(.*)$/.exec(filter.trim());
      if (comparison) {
        const date = parseIsoDate(comparison[2]);
        return [date ? `(${expr}) ${comparison[1]} ${date.getTime() / 86_400_000}` : 'FALSE'];
      }
      return [`contains(CAST(DATE '1970-01-01' + ${expr}::INTEGER AS VARCHAR), ${sqlQuote(filter.trim())})`];
    }
    const comparison = parseChartNumber(filter, definition?.unit);
    if (!comparison) return ['FALSE'];
    if (comparison.bounds) {
      const bounded = comparison.boundsScale ? `(${expr}) * ${comparison.boundsScale}` : `(${expr})`;
      return [`${bounded} >= ${comparison.bounds[0]} AND ${bounded} < ${comparison.bounds[1]}`];
    }
    const value = !comparison.size && metric === 'total_file_size_mb' ? `ROUND(${expr}, 3)` : expr;
    return [`(${value}) ${comparison.operator} ${comparison.value}`];
  });
  const sort = query.sort && Object.hasOwn(orders, query.sort.column) ? orders[query.sort.column] : undefined;
  const direction = query.sort?.direction === 'descending' ? 'DESC' : 'ASC';
  return `
WITH chart_table AS (
  SELECT *, ROW_NUMBER() OVER () AS display_order
  FROM (${buildExplorerQuery(config, filters, undefined, hasActivityHours)})
)
SELECT * EXCLUDE (display_order), COUNT(*) OVER () AS total_rows
FROM chart_table
${predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''}
ORDER BY ${sort ? `(${sort}) ${direction} NULLS LAST, ` : ''}display_order
LIMIT ${EXPLORER_PAGE_SIZE} OFFSET ${EXPLORER_PAGE_SIZE * pageIndex}
`.trim();
}

// Cleanup has already validated the local date with TRY_CAST. DATEDIFF
// propagates NULL, so missing dates never contribute to an exact median.
const DATE_MEDIAN_EXPR = "DATEDIFF('day', DATE '1970-01-01', capture_date)";

const EXACT_MEDIAN_SPECS: Partial<
  Record<DimensionKey, { expr: string; filterExpr?: string }>
> = {
  hour: { expr: 'capture_seconds' },
  year: { expr: DATE_MEDIAN_EXPR },
  year_month: { expr: DATE_MEDIAN_EXPR },
  focal_length_35mm_bucket: {
    expr: 'focal_length_35mm',
    filterExpr: 'focal_length_35mm IS NOT NULL AND focal_length_35mm > 0',
  },
  focal_length_bucket: {
    expr: 'focal_length',
    filterExpr: 'focal_length IS NOT NULL AND focal_length > 0',
  },
  aperture_bucket: {
    expr: 'aperture',
    filterExpr: 'aperture IS NOT NULL AND aperture > 0',
  },
  aperture_35mm_bucket: {
    expr: 'aperture_35mm',
    filterExpr: 'aperture_35mm IS NOT NULL AND aperture_35mm > 0',
  },
  shutter_bucket: {
    expr: 'shutter_seconds',
    filterExpr: 'shutter_seconds IS NOT NULL AND shutter_seconds > 0',
  },
  iso_bucket: {
    expr: 'iso',
    filterExpr: 'iso IS NOT NULL AND iso > 0',
  },
};

function exactMedianSql(dim: DimensionKey, value: string): string {
  if (dim !== 'hour') return `MEDIAN(${value})`;
  // A gap longer than half a day around noon puts every clock on a
  // shorter interval across midnight. Move evening times before zero
  // for the median, then wrap the result back onto the 24-hour axis.
  // If either half is empty the comparison is NULL and we use local order.
  return `CASE WHEN MIN(${value}) FILTER (WHERE ${value} >= 43200)
                 - MAX(${value}) FILTER (WHERE ${value} < 43200) > 43200
    THEN (MEDIAN(CASE WHEN ${value} >= 43200 THEN ${value} - 86400 ELSE ${value} END)
          + 86400) % 86400
    ELSE MEDIAN(${value}) END`;
}

/**
 * Builds a DuckDB query returning the exact numeric median (`x_median`) of the
 * underlying column or epoch-day date for supported Area and Line charts (per
 * series when broken down by a second dimension), or `null` when not applicable.
 */
export function buildAreaExactMedianQuery(
  config: ExplorerChartConfig,
  filters: GlobalFilters
): string | null {
  if (isActivityMetric(config.metric) || medianAxis(config) !== 'x') return null;
  const spec = EXACT_MEDIAN_SPECS[config.xDim];
  if (!spec) {
    return null;
  }

  const source = filteredPhotoSource(filters);
  const xSpec = getDimensionSpec(config.xDim, 'x_val');

  if (config.breakdownDim === 'none' || config.breakdownDim === config.xDim) {
    const conditions = spec.filterExpr ? [spec.filterExpr] : [];
    if (config.hideUnknown && xSpec.unknownFilterExpr) conditions.push(xSpec.unknownFilterExpr);
    const fromSql = buildFromWithUnnest(source, [xSpec], conditions);
    return `SELECT ${exactMedianSql(config.xDim, spec.expr)} AS x_median ${fromSql}`.trim();
  }

  // Null out invalid observations without dropping their rows from the
  // series counts. MEDIAN skips NULL and returns NULL for an empty sample.
  const value = spec.filterExpr ? `CASE WHEN ${spec.filterExpr} THEN ${spec.expr} END` : spec.expr;
  const bSpec = getDimensionSpec(config.breakdownDim, 'b_val');
  // Rank by memberships first. A photo with several labels in the remainder
  // contributes just one reading to that series, as for a Y median.
  const columns = `${bSpec.unnestColumn ? 'id, ' : ''}${value} AS median_val`;
  const readings = bSpec.unnestColumn
    ? '(SELECT DISTINCT series_val, id, median_val FROM bucketed)'
    : 'bucketed';
  return `
${buildBreakdownCtes(config, source, xSpec, bSpec, columns)}
SELECT
  series_val,
  ${exactMedianSql(config.xDim, 'median_val')} AS x_median
FROM ${readings}
GROUP BY series_val
`.trim();
}

function heatmapSource(
  xDim: DimensionKey,
  yDim: DimensionKey,
  metric: MetricKey,
  filters: GlobalFilters,
  hideUnknown = true,
  developTool?: string | readonly string[],
  range?: ActivityDateRange,
) {
  if (xDim === 'edit_year' || yDim === 'edit_year') {
    throw new Error('Choose a bar, line, area or data table to group by Edit Year.');
  }
  const tools = typeof developTool === 'string' ? [developTool] : developTool ?? [];
  const source = explorerSource(filters, metric, [xDim, yDim], tools, range);
  const activity = isActivityMetric(metric);
  const xSpec = getDimensionSpec(xDim, 'x_val', activity);
  const ySpec = getDimensionSpec(yDim, 'y_val', activity);
  const conds: string[] = [];
  if (hideUnknown && xSpec.unknownFilterExpr) conds.push(xSpec.unknownFilterExpr);
  if (hideUnknown && ySpec.unknownFilterExpr) conds.push(ySpec.unknownFilterExpr);
  const fromSql = buildFromWithUnnest(source, [xSpec, ySpec], conds);
  return { xSpec, ySpec, fromSql };
}

function heatmapCellMetrics(metric: MetricKey): string {
  const { kind, rowCountSql = 'COUNT(*)' } = METRIC_DEFINITIONS[metric];
  const gridTotal = 'SUM(COUNT(*)) OVER ()';
  const value = kind === 'share' ? percentageSql('COUNT(*)', gridTotal) : metricSql(metric);
  return `${value} AS metric_val,
  ${rowCountSql} AS row_count${eligibleCountSql(metric)}${denominatorSql(metric, gridTotal)}`;
}

export function buildHeatmapQuery(
  xDim: DimensionKey,
  yDim: DimensionKey,
  metric: MetricKey,
  filters: GlobalFilters,
  hideUnknown = true,
  developTool?: string | readonly string[],
  range?: ActivityDateRange,
): string {
  const { xSpec, ySpec, fromSql } = heatmapSource(xDim, yDim, metric, filters, hideUnknown, developTool, range);

  return `
SELECT
  ${xSpec.selectExpr} AS x_val,
  ${ySpec.selectExpr} AS y_val,
  ${heatmapCellMetrics(metric)}
${fromSql}
GROUP BY 1, 2
ORDER BY ${xSpec.orderExpr} ASC NULLS LAST, ${ySpec.orderExpr} ASC NULLS LAST
`.trim();
}

export function buildExplorerHeatmapQuery(config: ExplorerChartConfig, filters: GlobalFilters): string {
  const { xDim, yDim, metric, hideUnknown } = config;
  const { xSpec, ySpec, fromSql } = heatmapSource(
    xDim, yDim, metric, filters, hideUnknown, selectedDevelopTools(config), config.activityRange,
  );
  const { kind, aggregateSql, rankSql = aggregateSql, rowCountSql = 'COUNT(*)' } = METRIC_DEFINITIONS[metric];
  const axisOrder = (axis: 'x' | 'y', dimension: DimensionKey, spec: DimensionSpec, order: SortOrder = 'dim_asc', limit?: number) => {
    const label = `${axis}_val`;
    const natural = hasAlphabeticOrder(dimension) ? `${label} COLLATE NOCASE` : spec.orderExpr;
    // The original grid sorted its uncapped X axis with the dimension's SQL expression.
    const capped = validHeatmapLimit(limit);
    const legacyX = axis === 'x' && order === 'dim_asc' && !capped;
    const tieBreak = `(${label} = 'Unknown') ASC, ${natural} ASC NULLS LAST, ${label} ASC`;
    const frequency = order.startsWith('frequency_') || kind === 'count' || kind === 'share';
    const direction = order.endsWith('_desc') ? 'DESC' : 'ASC';
    const sort = legacyX ? `${spec.orderExpr} ASC NULLS LAST, ${label} ASC` : order.startsWith('dim_')
      ? `(${label} = 'Unknown') ASC, ${natural} ${direction} NULLS LAST, ${label} ASC`
      : `${frequency ? 'row_count' : 'rank_value'} ${direction} NULLS LAST, ${tieBreak}`;
    return { sort, limit: capped ? limit : undefined, needsMargin: capped || !order.startsWith('dim_') };
  };
  const x = axisOrder('x', xDim, xSpec, config.heatmapXOrder, config.heatmapXLimit);
  const y = axisOrder('y', yDim, ySpec, config.heatmapYOrder, config.heatmapYLimit);
  const xValue = `COALESCE(${xSpec.selectExpr}, 'Unknown')`;
  const yValue = `COALESCE(${ySpec.selectExpr}, 'Unknown')`;
  // Without a cap or metric order, only the cells need to be aggregated.
  // The position window orders the Y labels independently of their first X.
  if (!x.needsMargin && !y.needsMargin) return `
WITH cells AS (
  SELECT ${xValue} AS x_val,
    ${yValue} AS y_val,
    ${heatmapCellMetrics(metric)}
  ${fromSql}
  GROUP BY 1, 2
)
SELECT 2 AS kind, *, DENSE_RANK() OVER (ORDER BY ${y.sort}) AS y_position
FROM cells
ORDER BY ${x.sort}, y_position
`.trim();

  const axisRank = (axis: 'x' | 'y', { sort, limit }: ReturnType<typeof axisOrder>) => {
    const marginal = axis === 'x' ? 1 : 2;
    return `
ranked_${axis} AS (
  SELECT ${axis}_val, ROW_NUMBER() OVER (ORDER BY ${sort}) AS ${axis}_position
  FROM groups WHERE marginal = ${marginal}
  ${limit !== undefined ? `ORDER BY ${axis}_position LIMIT ${limit}` : ''}
)`;
  };
  const eligible = eligibleCountSql(metric);
  const groupDenominator = denominatorSql(metric);
  const gridTotal = 'SUM(row_count) OVER ()';
  const value = kind === 'share' ? percentageSql('row_count', gridTotal) : 'metric_val';
  // Aggregate the same observations at three grains before applying either cap.
  // Raw observations keep rates, medians and distinct counts valid at every grain.
  // Send sparse axis labels separately so a selected row/column can be entirely empty.
  return `
WITH groups AS (
  SELECT ${xValue} AS x_val,
    ${yValue} AS y_val,
    GROUPING_ID(x_val, y_val) AS marginal,
    ${metricSql(metric)} AS metric_val,
    ${rankSql} AS rank_value,
    ${rowCountSql} AS row_count${eligible}${groupDenominator}
  ${fromSql}
  GROUP BY GROUPING SETS ((x_val, y_val), (x_val), (y_val))
),${axisRank('x', x)},${axisRank('y', y)}
SELECT 0 AS kind, x_val, x_position FROM ranked_x
UNION ALL BY NAME
SELECT 1 AS kind, y_val, y_position FROM ranked_y
UNION ALL BY NAME
SELECT 2 AS kind, x_val, y_val, x_position, y_position, ${value} AS metric_val,
    row_count${eligible ? ', eligible_count' : ''}${groupDenominator ? ', denominator_count' : denominatorSql(metric, gridTotal)}
FROM groups JOIN ranked_x USING (x_val) JOIN ranked_y USING (y_val)
WHERE marginal = 0
ORDER BY kind, x_position, y_position
`.trim();
}
