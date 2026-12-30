import { STANDARD_EDIT_GAP_SECONDS } from './metrics';
import { sqlQuote } from './sqlQuote';

export const EDIT_YEARS_COLUMN = 'develop_history_edit_years';
export const EDIT_YEAR_UNAVAILABLE = 'Reimport the Lightroom catalog to add estimates by edit year.';
const STANDARD_DURATION_COLUMN = `develop_history_seconds_${STANDARD_EDIT_GAP_SECONDS}`;
const ABSOLUTE_TOLERANCE = 1e-6;
const RELATIVE_TOLERANCE = 1e-12;

export function hasEditTimeByYear(columns: ReadonlySet<string>): boolean {
  return columns.has(EDIT_YEARS_COLUMN) && columns.has(STANDARD_DURATION_COLUMN);
}

export function editYearAllocations(source: string): string {
  return `SELECT id, entry.edit_year AS edit_year, SUM(entry.seconds) AS seconds
    FROM (
      SELECT id, UNNEST(${EDIT_YEARS_COLUMN}) AS entry FROM ${source} WHERE edit_seconds > 0
    )
    WHERE entry.edit_year BETWEEN 2001 AND 9999 AND isfinite(entry.seconds) AND entry.seconds > 0
    GROUP BY id, entry.edit_year`;
}

// The allocated seconds account for the same gaps as the capture total.
// Allow for differences in floating-point summation order.
export function completeEditYearAllocation(expected: number, allocated: number): boolean {
  return Number.isFinite(expected) &&
    Math.abs(allocated - expected) <= Math.max(ABSOLUTE_TOLERANCE, expected * RELATIVE_TOLERANCE);
}

export function editYearSource(photos: string): string {
  // Validate in the grouping key so a table filter cannot drop the check
  // as an unknown category before seeing an incomplete allocation.
  return `(WITH matching AS MATERIALIZED (
    SELECT id, cleaned.${STANDARD_DURATION_COLUMN} AS edit_seconds, raw.${EDIT_YEARS_COLUMN}
    FROM ${photos} cleaned JOIN photos_raw raw USING (id)
    WHERE NOT cleaned.is_video
  ), allocations AS MATERIALIZED (${editYearAllocations('matching')}),
  expected AS (SELECT COALESCE(SUM(edit_seconds), 0) AS total FROM matching),
  allocated AS (SELECT COALESCE(SUM(seconds), 0) AS total FROM allocations)
  SELECT edit_year, seconds AS ${STANDARD_DURATION_COLUMN} FROM allocations
  UNION ALL
  SELECT error(${sqlQuote(EDIT_YEAR_UNAVAILABLE)}), NULL FROM expected, allocated
  WHERE NOT isfinite(expected.total)
    OR NOT isfinite(allocated.total)
    OR ABS(allocated.total - expected.total) > GREATEST(${ABSOLUTE_TOLERANCE}, expected.total * ${RELATIVE_TOLERANCE}))`;
}
