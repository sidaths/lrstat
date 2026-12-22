import type { GlobalFilters } from '../types/photo';
import type { ReviewField } from './cleanupReview';
import { buildFacetCondition, sqlQuote } from './sqlQueryBuilder';

export interface FilterGain {
  label: string;
  name: string;
  count: number;
}

function activeTargets(field: ReviewField, filters: GlobalFilters) {
  const targets = [];
  if (field === 'camera' || field === 'cameraBrand') {
    targets.push(
      { column: 'camera', label: 'camera', names: filters.cameras },
      { column: 'camera', label: 'excluded camera', names: filters.excludedCameras, excluded: true },
      { column: 'camera_brand', label: 'camera brand', names: filters.cameraBrands },
    );
  } else if (field === 'lens' || field === 'lensBrand') {
    targets.push(
      { column: 'lens', label: 'lens', names: filters.lenses },
      { column: 'lens', label: 'excluded lens', names: filters.excludedLenses, excluded: true },
      { column: 'lens_brand', label: 'lens brand', names: filters.lensBrands },
    );
  } else if (field === 'country') {
    targets.push({ column: 'country', label: 'country', names: filters.countries });
  }
  return targets.filter(target => target.names.length);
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

export function formatActiveFilterMergeWarning(gains: readonly FilterGain[]): string {
  return gains.map(({ label, name, count }) =>
    `Cleanup added ${count.toLocaleString()} ${count === 1 ? 'item' : 'items'} to the ${label} filter — ${name}.`
  ).join(' ');
}
