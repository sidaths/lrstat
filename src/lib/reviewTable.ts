export interface ReviewColumn<T> {
  label: string;
  value?: (row: T) => string | number | null;
  /** Additional displayed details, such as the raw camera and mount. */
  search?: (row: T) => string;
  num?: boolean;
  short?: string;
}

export interface TableSort {
  column: string;
  direction: 'ascending' | 'descending';
}

export function nextSort(current: TableSort | undefined, column: string): TableSort | undefined {
  if (current?.column !== column) return { column, direction: 'ascending' };
  if (current.direction === 'ascending') return { column, direction: 'descending' };
  return undefined;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function match<T>({ value, search }: ReviewColumn<T>, query: string) {
  const text = query.trim().toLocaleLowerCase();
  const numeric = /^(>=|<=|>|<|=)?\s*([\d,]+(?:\.\d+)?|\.\d+)$/.exec(text);
  const target = numeric && Number(numeric[2].replaceAll(',', ''));
  return (row: T) => {
    const actual = value!(row);
    if (typeof actual === 'number' && numeric && target !== null) {
      switch (numeric[1]) {
        case '>': return actual > target;
        case '>=': return actual >= target;
        case '<': return actual < target;
        case '<=': return actual <= target;
        default: return actual === target;
      }
    }
    return String(actual ?? '').toLocaleLowerCase().includes(text) ||
      !!search?.(row).toLocaleLowerCase().includes(text);
  };
}

// Apply only to the list. Global previews require every group, while
// evaluation, undo and rule edits must always use the original order.
export function tableRows<T>(
  rows: readonly T[], columns: readonly ReviewColumn<T>[], filters: Record<string, string>, sort?: TableSort,
): T[] {
  const tests = columns.filter(c => c.value && filters[c.label]?.trim()).map(c => match(c, filters[c.label]));
  const result = rows.filter(row => tests.every(test => test(row)));
  const get = columns.find(c => c.label === sort?.column)?.value;
  if (!get || !sort) return result;
  const sign = sort.direction === 'ascending' ? 1 : -1;
  return result.sort((left, right) => {
    const a = get(left);
    const b = get(right);
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    if (typeof a === 'number' && typeof b === 'number') return sign * (a - b);
    return sign * collator.compare(String(a), String(b));
  });
}
