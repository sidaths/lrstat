import type { DimensionKey, GlobalFilters } from '../types/photo';
import { isDevelopToolUseDimension } from './developToolUseDimensions';
import { developToolLabel } from './developToolLabels';
import { hasAlphabeticOrder } from './explorerOptions';
import { STANDARD_EDIT_GAP_SECONDS } from './metrics';
import { buildFromWithUnnest, buildWhereClause, filteredPhotoSource, getDimensionSpec } from './sqlQueryBuilder';

const CUTOFFS = [60, STANDARD_EDIT_GAP_SECONDS, 300] as const;
const DURATION_COLUMNS = CUTOFFS.map(cutoff => `develop_history_seconds_${cutoff}`);
const STANDARD_DURATION_COLUMN = `develop_history_seconds_${STANDARD_EDIT_GAP_SECONDS}`;
const EDIT_YEARS_COLUMN = 'develop_history_edit_years';
const TOOL_LIMIT = 6;
const PHOTO_TOOL_COUNTS_SQL = `
  COUNT(DISTINCT id) FILTER (WHERE entry.individual_count > 0) AS outsideBatches,
  COUNT(DISTINCT id) FILTER (WHERE entry.individual_count > 0 OR entry.batch_count > 0) AS includingBatches`;

export function hasDevelopToolHistory(columns: ReadonlySet<string>): boolean {
  return columns.has('develop_history_steps') && columns.has('develop_history_tool_counts');
}

export function hasEditTimeCutoffs(columns: ReadonlySet<string>): boolean {
  return columns.has('develop_history_steps') && DURATION_COLUMNS.every(column => columns.has(column));
}

export function hasDevelopHistory(columns: ReadonlySet<string>): boolean {
  return columns.has(STANDARD_DURATION_COLUMN) && hasDevelopToolHistory(columns);
}

export function hasEditTimeByYear(columns: ReadonlySet<string>): boolean {
  return columns.has(EDIT_YEARS_COLUMN);
}

interface PhotoCoverage {
  matching: number;
  covered: number;
}

interface EditTimeEstimate {
  measured: number;
  total: number | null;
  median: number | null;
}

interface DevelopActivityYear extends PhotoCoverage, EditTimeEstimate {
  year: number;
}

interface EditTimeYear extends EditTimeEstimate {
  year: number;
  total: number;
  median: number;
}

export interface DevelopTiming extends EditTimeEstimate {
  cutoff: typeof CUTOFFS[number];
}

interface ToolCounts {
  tool: string;
  outsideBatches: number;
  includingBatches: number;
}

interface ToolUsage extends ToolCounts {
  year: number;
}

interface ToolUseGroup extends PhotoCoverage {
  group: string;
}

interface GroupToolUse extends ToolCounts {
  group: string;
}

export interface DevelopToolUse extends PhotoCoverage {
  undated: number;
  groups: ToolUseGroup[];
  tools: GroupToolUse[];
  totals: ToolCounts[];
}

export interface EditTimeCutoffs extends PhotoCoverage {
  timing: DevelopTiming[];
}

export interface DevelopActivity extends PhotoCoverage {
  undated: number;
  timing: DevelopTiming;
  years: DevelopActivityYear[];
  editYears: EditTimeYear[] | null;
  tools: ToolUsage[];
}

type TimingFields = Record<`${'measured' | 'total' | 'median'}_${typeof CUTOFFS[number]}`, number | null>;
export type EditTimeCutoffsRow = PhotoCoverage & TimingFields;

export type DevelopActivityRow =
  | ({ kind: 'summary'; undated: number } & PhotoCoverage & EditTimeEstimate)
  | ({ kind: 'year' } & DevelopActivityYear)
  | ({ kind: 'edit_year' } & EditTimeYear)
  | ({ kind: 'tool' } & ToolUsage);

export type DevelopToolUseRow =
  | ({ kind: 'summary'; undated: number } & PhotoCoverage)
  | ({ kind: 'group'; group_val: string } & PhotoCoverage)
  | ({ kind: 'tool'; group_val: string } & ToolCounts)
  | ({ kind: 'total' } & ToolCounts);

const timingAggregates = CUTOFFS.map(cutoff => `
    COUNT(develop_history_seconds_${cutoff}) AS measured_${cutoff},
    SUM(develop_history_seconds_${cutoff}) AS total_${cutoff},
    MEDIAN(develop_history_seconds_${cutoff}) AS median_${cutoff}
  `).join(', ');

export function buildEditTimeCutoffsQuery(filters: GlobalFilters): string {
  return `
    SELECT COUNT(*) AS matching, COUNT(raw.develop_history_steps) AS covered,
      ${timingAggregates}
    FROM (
      SELECT id, ${DURATION_COLUMNS.join(', ')}
      FROM photos_clean ${buildWhereClause({ ...filters, media: 'photos' })}
    ) matching
    JOIN (SELECT id, develop_history_steps FROM photos_raw) raw USING (id)
  `;
}

function editTimeAggregates(column: string): string {
  return `COUNT(${column}) AS measured, SUM(${column}) AS total, MEDIAN(${column}) AS median`;
}

export function buildDevelopActivityQuery(filters: GlobalFilters, includeEditYears: boolean): string {
  // Use the same validated timings as Explorer. Join only the remaining
  // history fields from photos_raw and expand the tools after counting photos.
  return `
    WITH matching AS MATERIALIZED (
      SELECT cleaned.id, cleaned.year, raw.develop_history_steps, raw.develop_history_tool_counts,
        cleaned.${STANDARD_DURATION_COLUMN} AS edit_seconds${includeEditYears ? `, raw.${EDIT_YEARS_COLUMN}` : ''}
      FROM (SELECT id, year, is_video, ${STANDARD_DURATION_COLUMN} FROM photos_clean ${buildWhereClause(filters)}) cleaned
      JOIN photos_raw raw USING (id)
      WHERE NOT cleaned.is_video
    )
    SELECT
      'summary' AS kind, COUNT(*) AS matching, COUNT(develop_history_steps) AS covered,
      COUNT(develop_history_steps) FILTER (WHERE year IS NULL) AS undated,
      ${editTimeAggregates('edit_seconds')}
    FROM matching
    UNION ALL BY NAME
    SELECT 'year' AS kind, year, COUNT(*) AS matching, COUNT(develop_history_steps) AS covered,
      ${editTimeAggregates('edit_seconds')}
    FROM matching
    WHERE year IS NOT NULL
    GROUP BY year
    UNION ALL BY NAME
    SELECT 'tool' AS kind, year, entry.tool AS tool, ${PHOTO_TOOL_COUNTS_SQL}
    FROM (
      SELECT id, year, UNNEST(develop_history_tool_counts) AS entry FROM matching
      WHERE year IS NOT NULL AND develop_history_steps IS NOT NULL
    )
    GROUP BY year, entry.tool
    ${includeEditYears ? `
    UNION ALL BY NAME
    SELECT 'edit_year' AS kind, year, ${editTimeAggregates('seconds')}
    FROM (
      SELECT id, entry.edit_year AS year, SUM(entry.seconds) AS seconds
      FROM (
        SELECT id, UNNEST(${EDIT_YEARS_COLUMN}) AS entry FROM matching WHERE edit_seconds > 0
      )
      WHERE entry.edit_year BETWEEN 2001 AND 9999 AND isfinite(entry.seconds) AND entry.seconds > 0
      GROUP BY id, entry.edit_year
    )
    GROUP BY year` : ''}
  `;
}

export function collectEditTimeCutoffs(summary: EditTimeCutoffsRow | undefined): EditTimeCutoffs {
  return {
    matching: summary?.matching ?? 0,
    covered: summary?.covered ?? 0,
    timing: CUTOFFS.map(cutoff => ({
      cutoff, measured: summary?.[`measured_${cutoff}`] ?? 0,
      total: summary?.[`total_${cutoff}`] ?? null, median: summary?.[`median_${cutoff}`] ?? null,
    })),
  };
}

export function collectDevelopActivity(rows: readonly DevelopActivityRow[], includeEditYears: boolean): DevelopActivity {
  const summary = rows.find(row => row.kind === 'summary');
  const editYears = rows.flatMap(row => row.kind === 'edit_year' ? [{
    year: row.year, measured: row.measured, total: row.total, median: row.median,
  }] : []).sort((a, b) => a.year - b.year);
  const expectedTotal = summary?.total ?? 0;
  const allocatedTotal = editYears.reduce((sum, year) => sum + year.total, 0);
  // The year allocations cover the same gaps as the standard total. A
  // discrepancy indicates incomplete data, allowing for summation order.
  const completeEditYears = includeEditYears && Number.isFinite(expectedTotal) &&
    Math.abs(allocatedTotal - expectedTotal) <= Math.max(1e-6, expectedTotal * 1e-12);
  return {
    matching: summary?.matching ?? 0,
    covered: summary?.covered ?? 0,
    undated: summary?.undated ?? 0,
    timing: {
      cutoff: STANDARD_EDIT_GAP_SECONDS, measured: summary?.measured ?? 0,
      total: summary?.total ?? null, median: summary?.median ?? null,
    },
    years: rows.flatMap(row => row.kind === 'year' ? [{
      year: row.year, matching: row.matching, covered: row.covered, measured: row.measured, total: row.total, median: row.median,
    }] : []).sort((a, b) => a.year - b.year),
    editYears: completeEditYears ? editYears : null,
    tools: rows.flatMap(row => row.kind === 'tool'
      ? [{ year: row.year, tool: row.tool, outsideBatches: row.outsideBatches, includingBatches: row.includingBatches }]
      : []),
  };
}

export function developToolUseFromActivity(activity: DevelopActivity): DevelopToolUse {
  const totals = new Map<string, ToolCounts>();
  for (const usage of activity.tools) {
    const total = totals.get(usage.tool) ?? { tool: usage.tool, outsideBatches: 0, includingBatches: 0 };
    total.outsideBatches += usage.outsideBatches;
    total.includingBatches += usage.includingBatches;
    totals.set(usage.tool, total);
  }
  return {
    matching: activity.matching, covered: activity.covered, undated: activity.undated,
    groups: activity.years.map(({ year, matching, covered }) => ({ group: String(year), matching, covered })),
    tools: activity.tools.map(({ year, ...usage }) => ({ group: String(year), ...usage })),
    totals: [...totals.values()],
  };
}

export function topDevelopToolUse(data: DevelopToolUse, includeBatches: boolean) {
  const countKey = includeBatches ? 'includingBatches' : 'outsideBatches';
  const top = data.totals.filter(total => total[countKey] > 0)
    .sort((a, b) => b[countKey] - a[countKey] || a.tool.localeCompare(b.tool))
    .slice(0, TOOL_LIMIT)
    .map(({ tool }) => tool);
  const counts = new Map(top.map(tool => [tool, new Map<string, number>()]));
  for (const usage of data.tools) counts.get(usage.tool)?.set(usage.group, usage[countKey]);
  return top.map(key => ({
    key,
    name: developToolLabel(key),
    counts: data.groups.map(({ group, covered }) => covered ? counts.get(key)?.get(group) ?? 0 : null),
  }));
}

export function buildDevelopToolUseQuery(filters: GlobalFilters, dimension: DimensionKey, hideUnknown: boolean): string {
  if (!isDevelopToolUseDimension(dimension)) throw new Error('Invalid recorded tool use grouping.');
  const spec = getDimensionSpec(dimension, 'group_val');
  const label = `COALESCE(NULLIF(${spec.selectExpr}, ''), 'Unknown')`;
  const conditions = spec.populationFilterExpr ? [spec.populationFilterExpr] : [];
  if (hideUnknown) conditions.push(`(${label}) <> 'Unknown'`);
  if (hideUnknown && spec.unknownFilterExpr) conditions.push(spec.unknownFilterExpr);
  const membershipFilter = conditions.map(condition => `(${condition})`).join(' AND ');
  const group = membershipFilter ? `CASE WHEN ${membershipFilter} THEN ${label} END` : label;
  const stills = `(SELECT * FROM ${filteredPhotoSource(filters)} WHERE NOT is_video)`;
  const from = buildFromWithUnnest(stills, [{ ...spec, populationFilterExpr: undefined }], [], spec.unnestColumn);
  const distinct = spec.unnestColumn ? 'DISTINCT ' : '';
  const order = hasAlphabeticOrder(dimension) ? 'group_val COLLATE NOCASE' : spec.orderExpr;

  // Keep every matched still for overall coverage. A null group marks
  // an excluded membership. Project only IDs, years and group labels.
  return `
    WITH memberships AS MATERIALIZED (
      SELECT ${distinct}id, year, ${group} AS group_val ${from}
    ),
    matching AS MATERIALIZED (
      SELECT selected.id, selected.year, raw.develop_history_steps, raw.develop_history_tool_counts
      FROM (SELECT ${distinct}id, year FROM memberships) selected JOIN photos_raw raw USING (id)
    ),
    tool_entries AS MATERIALIZED (
      SELECT id, UNNEST(develop_history_tool_counts) AS entry
      FROM matching SEMI JOIN (SELECT id FROM memberships WHERE group_val IS NOT NULL) USING (id)
      WHERE develop_history_steps IS NOT NULL
    ),
    totals AS (
      SELECT entry.tool AS tool, ${PHOTO_TOOL_COUNTS_SQL}
      FROM tool_entries GROUP BY tool
    ),
    candidates AS (
      SELECT * FROM totals
      QUALIFY (outsideBatches > 0 AND RANK() OVER (ORDER BY outsideBatches DESC) <= ${TOOL_LIMIT})
        OR (includingBatches > 0 AND RANK() OVER (ORDER BY includingBatches DESC) <= ${TOOL_LIMIT})
    )
    SELECT * FROM (
      SELECT 'summary' AS kind, COUNT(*) AS matching, COUNT(develop_history_steps) AS covered,
        COUNT(develop_history_steps) FILTER (WHERE year IS NULL) AS undated
      FROM matching
      UNION ALL BY NAME
      SELECT 'group' AS kind, group_val, COUNT(*) AS matching, COUNT(develop_history_steps) AS covered
      FROM memberships JOIN matching USING (id) WHERE group_val IS NOT NULL GROUP BY group_val
      UNION ALL BY NAME
      SELECT 'total' AS kind, * FROM candidates
      UNION ALL BY NAME
      SELECT 'tool' AS kind, group_val, entry.tool AS tool, ${PHOTO_TOOL_COUNTS_SQL}
      FROM tool_entries JOIN memberships USING (id) SEMI JOIN candidates ON entry.tool = candidates.tool
      WHERE group_val IS NOT NULL
      GROUP BY group_val, entry.tool
    )
    ORDER BY group_val = 'Unknown', ${order} NULLS LAST, group_val
  `;
}

export function collectDevelopToolUse(rows: readonly DevelopToolUseRow[]): DevelopToolUse {
  const summary = rows.find(row => row.kind === 'summary');
  return {
    matching: summary?.matching ?? 0, covered: summary?.covered ?? 0, undated: summary?.undated ?? 0,
    groups: rows.flatMap(row => row.kind === 'group'
      ? [{ group: row.group_val, matching: row.matching, covered: row.covered }] : []),
    tools: rows.flatMap(row => row.kind === 'tool'
      ? [{ group: row.group_val, tool: row.tool, outsideBatches: row.outsideBatches, includingBatches: row.includingBatches }]
      : []),
    totals: rows.flatMap(row => row.kind === 'total'
      ? [{ tool: row.tool, outsideBatches: row.outsideBatches, includingBatches: row.includingBatches }] : []),
  };
}
