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

const chartNumber = /^(>=|<=|>|<|=)?\s*([+-]?(?:(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?|\.[0-9]+))$/;
const chartDuration = /^(>=|<=|>|<|=)?\s*(?:([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)\s*h\s*)?(?:([0-9]+)\s*m\s*)?(?:([0-9]+(?:\.[0-9]+)?|\.[0-9]+)\s*s)?$/i;

export function parseChartNumber(query: string, unit?: string) {
  let input = query.trim();
  const size = unit === 'MB' ? /\s*(kB|MB|GB|TB|PB|B)$/i.exec(input) : null;
  if (size) input = normalizeSizeNumber(input.slice(0, size.index));
  else if (unit === '%') input = input.replace(/%$/, '').trimEnd();
  const duration = unit === 's' && /[hms]$/i.test(input) ? chartDuration.exec(normalizeSizeNumber(input)) : null;
  const match = duration ?? chartNumber.exec(input);
  if (!match) return;
  const amount = duration
    ? Number(duration[2]?.replaceAll(',', '') ?? 0) * 3600 + Number(duration[3] ?? 0) * 60 + Number(duration[4] ?? 0)
    : Number(match[2].replaceAll(',', ''));
  const value = size ? sizeUnitInMegabytes(size[1], amount) : amount;
  if (value === undefined || !Number.isFinite(value)) return;
  const operator = match[1] ?? '=';
  if (unit === 's' && operator === '=') {
    const tenths = Math.round(value * 10);
    // Match the formatter's rounding, including ties after multiplication.
    // Preserve exact equality for zero or values finer than the display.
    if (value >= 0.1 && Number.isSafeInteger(tenths) && tenths / 10 === value) {
      return { operator, value, bounds: [Math.max(1, tenths - 0.5), tenths + 0.5], boundsScale: 10 };
    }
  }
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
  const { operator, value, bounds, boundsScale = 1 } = comparison;
  const read = comparison.size ? column.value : getValue;
  return row => {
    const actual = read(row);
    if (typeof actual !== 'number') return false;
    if (bounds) return actual * boundsScale >= bounds[0] && actual * boundsScale < bounds[1];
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
