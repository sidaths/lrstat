import type { GlobalFilters } from '../types/photo';
import { activeTargets, type FilterGain, type RenameFilterCheck } from './cleanupFilterImpact';
import type { ReviewField } from './cleanupReview';
import { buildFacetCondition, sqlQuote } from './sqlQueryBuilder';

// Run the comparison against the transaction's actual before and after
// tables. Keep item identities inside DuckDB.
export function renameFilterCheckSql({ mapping, scopes }: RenameFilterCheck) {
  const counts = (table: string, column: string) => `(SELECT COUNT(*) FILTER (WHERE ${column}) FROM ${table})`;
  const select = (after: boolean) => scopes.flatMap((scope, i) => [
    `${buildFacetCondition(scope.before, {})} IS TRUE AS selected${i}`,
    ...(after && scope.repaired ? [`${buildFacetCondition(scope.repaired, {})} IS TRUE AS repaired${i}`] : []),
  ]);
  const canRepair = mapping && scopes.some(scope => scope.repaired);
  const name = canRepair ? `, ${mapping.column} AS name` : '';
  const before = `CREATE TEMP TABLE rename_filter_before AS SELECT id${name}, ${select(false).join(', ')} FROM photos_clean`;
  const oneToOne = canRepair && `
    (SELECT COUNT(*) = COUNT(DISTINCT id) FROM rename_filter_before)
    AND (SELECT COUNT(*) = COUNT(DISTINCT id) FROM rename_filter_after)
    AND EXISTS (SELECT 1 FROM rename_filter_before WHERE name = ${sqlQuote(mapping.from)})
    AND NOT EXISTS (SELECT 1 FROM rename_filter_before WHERE name = ${sqlQuote(mapping.to)})
    AND NOT EXISTS (SELECT 1 FROM renamed WHERE before_id IS NULL OR after_id IS NULL OR
      CASE WHEN before_name = ${sqlQuote(mapping.from)} THEN after_name IS DISTINCT FROM ${sqlQuote(mapping.to)}
           ELSE before_name IS DISTINCT FROM after_name END)`;
  const checked = scopes.flatMap(({ repaired }, i) => [
    `${counts('rename_filter_before', `selected${i}`)} AS before${i}`,
    `${counts('rename_filter_after', `selected${i}`)} AS after${i}`,
    ...(repaired && oneToOne ? [`CASE WHEN one_to_one AND NOT EXISTS (
      SELECT 1 FROM renamed WHERE selected${i} IS DISTINCT FROM repaired${i}
    ) THEN ${counts('rename_filter_after', `repaired${i}`)} END AS repaired${i}`] : []),
  ]);
  const after = `WITH rename_filter_after AS MATERIALIZED (
      SELECT id${name}, ${select(true).join(', ')} FROM photos_clean
    )${oneToOne ? `,
    renamed AS (
      SELECT b.id AS before_id, a.id AS after_id, b.name AS before_name, a.name AS after_name, ${scopes.flatMap(({ repaired }, i) =>
        [`b.selected${i}`, ...(repaired ? [`a.repaired${i}`] : [])]).join(', ')}
      FROM rename_filter_before b FULL JOIN rename_filter_after a ON b.id = a.id
    ), proof AS (SELECT ${oneToOne} AS one_to_one)` : ''}
    SELECT ${checked.join(', ')}${oneToOne ? ' FROM proof' : ''}`;
  return { before, after };
}

// Decision IDs and review groups are allowed to split and merge during a
// single edit. Compare the same catalog entries on either side instead.
// The session serializes edits, so this temporary table belongs to one
// operation. Only aggregate counts cross from DuckDB into JavaScript.
export async function trackFilterGains(
  field: ReviewField,
  filters: GlobalFilters,
  query: (sql: string) => Promise<FilterGain[]>,
  apply: () => Promise<void>,
): Promise<FilterGain[]> {
  const targets = activeTargets(field, filters);
  if (!targets.length) {
    await apply();
    return [];
  }
  const columns = [...new Set(targets.map(t => t.column))].join(', ');
  const selection = `SELECT id, ${columns}, ${buildFacetCondition(filters, {})} IS TRUE AS matched FROM photos_clean`;
  try {
    await query(`CREATE OR REPLACE TEMP TABLE before_cleanup AS ${selection}`);
  } catch (error) {
    console.warn('Could not capture the previous filter selection.', error);
    await apply();
    return [];
  }
  try {
    // An advisory failure must neither block a save nor mask its failure.
    await apply();
    const changes = targets.map(({ column, label, names, excluded }) => `
      SELECT ${sqlQuote(label)} AS label, a.${column} AS name, COUNT(*) AS count
      FROM after_cleanup a JOIN before_cleanup b USING (id)
      WHERE ${excluded ? 'b.matched AND NOT a.matched' : 'a.matched AND NOT b.matched'}
        AND a.${column} IS DISTINCT FROM b.${column}
        AND a.${column} IN (${names.map(sqlQuote).join(', ')})
      GROUP BY a.${column}`);
    try {
      return await query(`WITH after_cleanup AS (${selection})
        ${changes.join(' UNION ALL ')} ORDER BY label, name`);
    } catch (error) {
      console.warn('Could not compare the filter selection.', error);
      return [];
    }
  } finally {
    await query('DROP TABLE IF EXISTS before_cleanup').catch(error =>
      console.warn('Could not release the previous filter selection.', error));
  }
}
