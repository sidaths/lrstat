import type { TableSort } from './reviewTable';
import { displayedSizeBounds, normalizeSizeNumber, sizeUnitInMegabytes } from './fileSize';

export interface ChartColumn<T> {
  id: string;
  label: string;
  /** Visible header when the full name is too long for the table. */
  shortLabel?: string;
  value: (row: T) => string | number | null;
  numeric?: boolean;
  order?: (row: T) => string | number | null;
  unit?: string;
  /** Precision for bare numeric filters when it differs from the sort value. */
  filterValue?: (row: T) => number | null;
  filterHint?: string;
}

export interface ChartTableQuery {
  sort?: TableSort;
  filters: Record<string, string>;
}

export const DEFAULT_TABLE_QUERY: ChartTableQuery = { filters: {} };

export function parseChartNumber(query: string, unit?: string) {
  let input = query.trim();
  const size = unit === 'MB' ? /\s*(kB|MB|GB|TB|PB|B)$/i.exec(input) : null;
  if (size) input = normalizeSizeNumber(input.slice(0, size.index));
  else if (unit === '%') input = input.replace(/%$/, '').trimEnd();
  const match = /^(>=|<=|>|<|=)?\s*([+-]?(?:(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?|\.[0-9]+))$/.exec(input);
  if (!match) return;
  const amount = Number(match[2].replaceAll(',', ''));
  const value = size ? sizeUnitInMegabytes(size[1], amount) : amount;
  if (value === undefined || !Number.isFinite(value)) return;
  const operator = match[1] ?? '=';
  return size ? { operator, value, size: true, bounds: operator === '=' ? displayedSizeBounds(value) : undefined }
    : { operator, value };
}

function matchingValue<T>(column: ChartColumn<T>, query: string): (row: T) => boolean {
  if (!column.numeric) {
    const needle = query.toLowerCase();
    return row => String(column.value(row) ?? '').toLowerCase().includes(needle);
  }
  const getValue = column.filterValue ?? column.value;
  if (query === '—') return row => getValue(row) === null;
  const comparison = parseChartNumber(query, column.unit);
  if (!comparison) return () => false;
  const { operator, value, bounds } = comparison;
  const read = comparison.size ? column.value : getValue;
  return row => {
    const actual = read(row);
    if (typeof actual !== 'number') return false;
    if (bounds) return actual >= bounds[0] && actual < bounds[1];
    switch (operator) {
      case '>': return actual > value;
      case '<': return actual < value;
      case '>=': return actual >= value;
      case '<=': return actual <= value;
      default: return actual === value;
    }
  };
}

export function selectChartTableRows<T>(
  rows: readonly T[], columns: readonly ChartColumn<T>[], { sort, filters }: ChartTableQuery,
): readonly T[] {
  const predicates = columns.flatMap(column => filters[column.id] ? [matchingValue(column, filters[column.id])] : []);
  const ordered = columns.find(column => column.id === sort?.column);
  const result = predicates.length ? rows.filter(row => predicates.every(test => test(row))) : rows;
  if (!ordered || !sort) return result;
  const direction = sort.direction === 'ascending' ? 1 : -1;
  const getValue = ordered.order ?? ordered.value;
  return result.toSorted((left, right) => {
    const a = getValue(left);
    const b = getValue(right);
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    if (typeof a === 'number' && typeof b === 'number') return direction * (a - b);
    const aText = String(a).toLowerCase();
    const bText = String(b).toLowerCase();
    return direction * (aText < bText ? -1 : aText > bText ? 1 : 0);
  });
}
