import type { TableSort } from './reviewTable';
import { displayedSizeBounds, normalizeUnitNumber, sizeUnitInMegabytes } from './fileSize';

export interface ChartColumn<T> {
  id: string;
  label: string;
  /** Visible header when the full name is too long for the table. */
  shortLabel?: string;
  value: (row: T) => string | number | null;
  numeric?: boolean;
  /** Match the cell edge when a sortable number is displayed as a row label. */
  align?: 'start' | 'end';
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
const durationPrefix = /^(>=|<=|>|<|=)?\s*/;
const durationUnits = 'hms';
const durationFactors = [3600, 60, 1];

function parseDuration(input: string) {
  const [prefix, operator] = durationPrefix.exec(input)!;
  const parts = input.slice(prefix.length).split(/([hms])/i);
  if (parts.pop() !== '' || !parts.length || parts.length > 6) return;
  let amount = 0;
  let previous = -1;
  for (let i = 0; i < parts.length; i += 2) {
    const index = durationUnits.indexOf(parts[i + 1].toLowerCase());
    if (index <= previous) return;
    const integer = index !== 2;
    const normalized = normalizeUnitNumber(parts[i].trim(), integer ? 'integer' : 'decimal');
    if (/^[+\-<>=]/.test(normalized) || !chartNumber.test(normalized)) return;
    const digits = normalized.replaceAll(',', '');
    if (integer && digits.includes('.')) return;
    amount += Number(digits) * durationFactors[index];
    previous = index;
  }
  return { operator, amount };
}

export function parseChartNumber(query: string, unit?: string) {
  let input = query.trim();
  const size = unit === 'MB' ? /\s*(kB|MB|GB|TB|PB|B)$/i.exec(input) : null;
  if (size) input = normalizeUnitNumber(input.slice(0, size.index));
  else if (unit === '%') input = input.replace(/%$/, '').trimEnd();
  const match = chartNumber.exec(input);
  const reading = match ? { operator: match[1], amount: Number(match[2].replaceAll(',', '')) }
    : unit === 's' ? parseDuration(input) : undefined;
  if (!reading) return;
  const { amount } = reading;
  const value = size ? sizeUnitInMegabytes(size[1], amount) : amount;
  if (value === undefined || !Number.isFinite(value)) return;
  const operator = reading.operator ?? '=';
  if (unit === 's' && operator === '=') {
    const tenths = Math.round(value * 10);
    // Match the formatter's rounding, including ties after multiplication.
    // Preserve exact equality for zero or values finer than the display.
    if (value >= 0.1 && Number.isSafeInteger(tenths) && tenths / 10 === value) {
      return { operator, value, bounds: [Math.max(1, tenths - 0.5), tenths + 0.5], boundsScale: 10 };
    }
  }
  if (unit === 'min' && operator === '=' && value >= 0) {
    const thousandths = Math.round(value * 1000);
    if (Number.isSafeInteger(2 * thousandths + 1) && thousandths / 1000 === value) {
      // The table shows up to three decimals. Compare against bounds
      // derived before rounding the raw minutes, including near a tie.
      return { operator, value, bounds: [(thousandths - 0.5) / 1000, (thousandths + 0.5) / 1000] };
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
