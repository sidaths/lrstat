import type { GlobalFilters } from '../types/photo';
import { developToolLabel } from './developToolLabels';
import { STANDARD_EDIT_GAP_SECONDS } from './metrics';
import { buildWhereClause } from './sqlQueryBuilder';

const CUTOFFS = [60, STANDARD_EDIT_GAP_SECONDS, 300] as const;
const DURATION_COLUMNS = CUTOFFS.map(cutoff => `develop_history_seconds_${cutoff}`);

export function hasEditTimeCutoffs(columns: ReadonlySet<string>): boolean {
  return columns.has('develop_history_steps') && DURATION_COLUMNS.every(column => columns.has(column));
}

export function hasDevelopHistory(columns: ReadonlySet<string>): boolean {
  return hasEditTimeCutoffs(columns) && columns.has('develop_history_tool_counts');
}

interface PhotoCoverage {
  matching: number;
  covered: number;
}

interface DevelopActivityYear extends PhotoCoverage {
  year: number;
  measured: number;
  median: number | null;
}

export interface DevelopTiming {
  cutoff: typeof CUTOFFS[number];
  measured: number;
  total: number | null;
  median: number | null;
}

interface ToolUsage {
  year: number;
  tool: string;
  outsideBatches: number;
  includingBatches: number;
}

export interface EditTimeCutoffs extends PhotoCoverage {
  timing: DevelopTiming[];
}

export interface DevelopActivity extends EditTimeCutoffs {
  undated: number;
  years: DevelopActivityYear[];
  tools: ToolUsage[];
}

type TimingFields = Record<`${'measured' | 'total' | 'median'}_${typeof CUTOFFS[number]}`, number | null>;
export type EditTimeCutoffsRow = PhotoCoverage & TimingFields;

export type DevelopActivityRow =
  | ({ kind: 'summary'; undated: number } & EditTimeCutoffsRow)
  | ({ kind: 'year' } & DevelopActivityYear)
  | ({ kind: 'tool' } & ToolUsage);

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

export function buildDevelopActivityQuery(filters: GlobalFilters): string {
  // Use the same validated timings as Explorer. Join only the remaining
  // history fields from photos_raw and expand the tools after counting photos.
  return `
    WITH matching AS MATERIALIZED (
      SELECT cleaned.year, raw.develop_history_steps, raw.develop_history_tool_counts,
        ${DURATION_COLUMNS.map(column => `cleaned.${column}`).join(', ')}
      FROM (SELECT id, year, is_video, ${DURATION_COLUMNS.join(', ')} FROM photos_clean ${buildWhereClause(filters)}) cleaned
      JOIN photos_raw raw USING (id)
      WHERE NOT cleaned.is_video
    )
    SELECT
      'summary' AS kind, COUNT(*) AS matching, COUNT(develop_history_steps) AS covered,
      COUNT(develop_history_steps) FILTER (WHERE year IS NULL) AS undated,
      ${timingAggregates}
    FROM matching
    UNION ALL BY NAME
    SELECT 'year' AS kind, year, COUNT(*) AS matching, COUNT(develop_history_steps) AS covered,
      COUNT(develop_history_seconds_${STANDARD_EDIT_GAP_SECONDS}) AS measured,
      MEDIAN(develop_history_seconds_${STANDARD_EDIT_GAP_SECONDS}) AS median
    FROM matching
    WHERE year IS NOT NULL
    GROUP BY year
    UNION ALL BY NAME
    SELECT 'tool' AS kind, year, entry.tool AS tool,
      COUNT(*) FILTER (WHERE entry.individual_count > 0) AS outsideBatches,
      COUNT(*) FILTER (WHERE entry.individual_count > 0 OR entry.batch_count > 0) AS includingBatches
    FROM matching, UNNEST(develop_history_tool_counts) AS usage(entry)
    WHERE year IS NOT NULL AND develop_history_steps IS NOT NULL
    GROUP BY year, entry.tool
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

export function collectDevelopActivity(rows: readonly DevelopActivityRow[]): DevelopActivity {
  const summary = rows.find(row => row.kind === 'summary');
  return {
    ...collectEditTimeCutoffs(summary),
    undated: summary?.undated ?? 0,
    years: rows.flatMap(row => row.kind === 'year' ? [{
      year: row.year, matching: row.matching, covered: row.covered, measured: row.measured, median: row.median,
    }] : []).sort((a, b) => a.year - b.year),
    tools: rows.flatMap(row => row.kind === 'tool'
      ? [{ year: row.year, tool: row.tool, outsideBatches: row.outsideBatches, includingBatches: row.includingBatches }]
      : []),
  };
}

export function topDevelopTools(activity: DevelopActivity, includeBatches: boolean, limit: number) {
  const data = new Map<string, { total: number; years: Map<number, number> }>();
  for (const usage of activity.tools) {
    const count = includeBatches ? usage.includingBatches : usage.outsideBatches;
    if (!count) continue;
    const tool = data.get(usage.tool) ?? { total: 0, years: new Map<number, number>() };
    tool.total += count;
    tool.years.set(usage.year, count);
    data.set(usage.tool, tool);
  }
  return [...data.entries()]
    .sort(([keyA, a], [keyB, b]) => b.total - a.total || keyA.localeCompare(keyB))
    .slice(0, limit)
    .map(([key, { years }]) => ({
      key,
      name: developToolLabel(key),
      counts: activity.years.map(year => year.covered ? years.get(year.year) ?? 0 : null),
    }));
}
