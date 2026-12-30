import { expect, it } from 'vitest';
import { parseChartNumber, selectChartTableRows, type ChartColumn } from '../chartTable';
import { formatStorageMb } from '../fileSize';

it('parses signed numeric comparisons and comma grouping', () => {
  expect(parseChartNumber('>= -1,000.25')).toEqual({ operator: '>=', value: -1000.25 });
  expect(parseChartNumber(' +.25 ')).toEqual({ operator: '=', value: 0.25 });
  for (const invalid of [',', '1,2', 'abc', '>']) expect(parseChartNumber(invalid)).toBeUndefined();
});

it('combines numeric and text filters, then sorts raw numbers with missing values last', () => {
  const rows = [
    { group: 'Canon 10', seconds: null },
    { group: 'Canon 2', seconds: 120 },
    { group: 'Nikon', seconds: 5 },
    { group: 'Canon 3', seconds: 9.5 },
  ];
  const columns: ChartColumn<(typeof rows)[number]>[] = [
    { id: 'group', label: 'Camera Model', value: row => row.group },
    { id: 'duration', label: 'Duration', numeric: true, value: row => row.seconds },
  ];
  expect(selectChartTableRows(rows, columns, {
    filters: { group: 'CANON', duration: '> 9' }, sort: { column: 'duration', direction: 'ascending' },
  })).toEqual([rows[3], rows[1]]);
  expect(selectChartTableRows(rows, columns, {
    filters: {}, sort: { column: 'duration', direction: 'descending' },
  })).toEqual([rows[1], rows[3], rows[2], rows[0]]);
  expect(selectChartTableRows(rows, columns, {
    filters: { duration: '—' },
  })).toEqual([rows[0]]);
});

it('sorts text case-insensitively in lexical order like standalone tables', () => {
  const rows = ['CITY 2', 'City 10', 'Airport'];
  expect(selectChartTableRows(rows, [{ id: 'label', label: 'Label', value: text => text }], {
    filters: {}, sort: { column: 'label', direction: 'ascending' },
  })).toEqual(['Airport', 'City 10', 'CITY 2']);
});

it('matches displayed percentages while sorting the raw values', () => {
  const rows = [33.34, 33.31, 66.7];
  const columns: ChartColumn<number>[] = [{
    id: 'rate', label: 'Rate (%)', numeric: true, unit: '%', value: n => n,
    filterValue: n => Number(n.toFixed(1)),
  }];
  expect(selectChartTableRows(rows, columns, {
    filters: { rate: '= 33.3%' }, sort: { column: 'rate', direction: 'ascending' },
  })).toEqual([33.31, 33.34]);
  expect(parseChartNumber('33.3%')).toBeUndefined();
});

it('filters sizes by explicit units and keeps bare numbers in MB', () => {
  const rows = [2_000_000, 1498, 1504.999, 1500, 1505, 999.995, 999.994, null, 0.000001];
  const columns: ChartColumn<number | null>[] = [{
    id: 'size', label: 'Recorded File Size', numeric: true, unit: 'MB', value: mb => mb,
    filterValue: mb => mb === null ? null : Number(mb.toFixed(3)),
  }];
  const matches = (size: string) => selectChartTableRows(rows, columns, {
    filters: { size }, sort: { column: 'size', direction: 'ascending' },
  });
  expect(matches('1.5 GB')).toEqual([1498, 1500, 1504.999]);
  expect(matches(formatStorageMb(1500))).toEqual([1498, 1500, 1504.999]);
  expect(matches('>= 1.5 GB')).toEqual([1500, 1504.999, 1505, 2_000_000]);
  expect(matches('1 GB')).toEqual([999.995]);
  expect(matches('> 1 tb')).toEqual([2_000_000]);
  expect(matches('1500')).toEqual([1500]);
  expect(matches('1 B')).toEqual([0.000001]);
  expect(matches('—')).toEqual([null]);
  for (const invalid of ['MB', '> MB', '1 GB/s', '1 MiB', '1 TB or 1=1']) {
    expect(parseChartNumber(invalid, 'MB')).toBeUndefined();
  }
});

it('matches the displayed duration to the tenth and keeps comparisons and sorting precise', () => {
  const rows = [89.35, 89.3125, 89.28125, 89.25, 89.24, 0.44999999999999996, 0.1, 0.06, 0, null];
  const columns: ChartColumn<number | null>[] = [{
    id: 'duration', label: 'Edit Time', numeric: true, unit: 's', value: seconds => seconds,
  }];
  const matches = (duration: string) => selectChartTableRows(rows, columns, {
    filters: { duration }, sort: { column: 'duration', direction: 'ascending' },
  });
  expect(matches('89.3')).toEqual([89.25, 89.28125, 89.3125]);
  expect(matches('= 1m 29.3s')).toEqual([89.25, 89.28125, 89.3125]);
  expect(matches('> 1m 29.3s')).toEqual([89.3125, 89.35]);
  expect(matches('= 89.28125')).toEqual([89.28125]);
  expect(matches('0s')).toEqual([0]);
  expect(matches('0.1s')).toEqual([0.1]);
  expect(matches('0.5')).toEqual([0.44999999999999996]);
  expect(matches('—')).toEqual([null]);
  expect(parseChartNumber('>= 1h 5m', 's')).toEqual({ operator: '>=', value: 3900 });
  expect(parseChartNumber('> 1,000m 1,200.25s', 's')).toEqual({ operator: '>', value: 61_200.25 });
  for (const invalid of ['1.5h', '1h s', 'h', '1m 2h', '1m > 2s']) {
    expect(parseChartNumber(invalid, 's')).toBeUndefined();
  }
  expect(parseChartNumber('1m 29.3s', 'MB')).toBeUndefined();
});

it('matches displayed video minutes without rounding the raw comparison boundaries', () => {
  const justBelow = 3.51 / 60;
  const atBoundary = 0.0585;
  const duration = 823.8 / 60;
  const rows = [0.058, justBelow, atBoundary, duration, null];
  const columns: ChartColumn<number | null>[] = [{
    id: 'duration', label: 'Video Duration', numeric: true, unit: 'min', value: minutes => minutes,
  }];
  const matches = (filter: string) => selectChartTableRows(rows, columns, {
    filters: { duration: filter }, sort: { column: 'duration', direction: 'descending' },
  });
  expect(matches('0.058')).toEqual([justBelow, 0.058]);
  expect(matches('=0.059')).toEqual([atBoundary]);
  expect(matches('13.73')).toEqual([duration]);
  expect(matches('<13.73')).toContain(duration);
  expect(matches('=0.0585')).toEqual([atBoundary]);
  expect(matches('—')).toEqual([null]);
});
