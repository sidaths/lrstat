import { expect, it } from 'vitest';
import { reviewCrop } from '../cleanupReview';
import { nextSort, tableRows, type ReviewColumn } from '../reviewTable';

const rows = [
  { camera: 'Body 10', raw: 'ILCE-A', items: 10, crop: null },
  { camera: 'Body 2', raw: 'ILCE-B', items: 1234, crop: 1.5 },
  { camera: 'Body 2', raw: 'EOS 1', items: 2, crop: 1 },
];
const columns: ReviewColumn<typeof rows[number]>[] = [
  { label: 'Camera', value: row => row.camera, search: row => row.raw },
  { label: 'Items', value: row => row.items },
  { label: 'Crop', value: row => row.crop, search: row => row.crop === null ? 'Unmatched' : row.crop + '×' },
];

it('sorts displayed values naturally, keeps ties stable and restores source order on the third click', () => {
  const ascending = nextSort(undefined, 'Camera');
  const descending = nextSort(ascending, 'Camera');
  const original = [...rows];
  expect(tableRows(rows, columns, {}, ascending)).toEqual([original[1], original[2], original[0]]);
  expect(tableRows(rows, columns, {}, descending)).toEqual(original);
  expect(tableRows(rows, columns, {}, nextSort(descending, 'Camera'))).toEqual(original);
  expect(tableRows(rows, columns, {}, nextSort(descending, 'Items'))).toEqual([original[2], original[0], original[1]]);
  expect(rows).toEqual(original);
});

it('combines field filters without matching text in unrelated columns', () => {
  expect(tableRows(rows, columns, { Camera: ' ilce ', Items: '> 10' })).toEqual([rows[1]]);
  expect(tableRows(rows, columns, { Camera: 'body 2', Items: '<=2' })).toEqual([rows[2]]);
  expect(tableRows(rows, columns, { Items: '1,234' })).toEqual([rows[1]]);
  expect(tableRows(rows, columns, { Items: '2' })).toEqual([rows[2]]);
  expect(tableRows(rows, columns, { Camera: '1234' })).toEqual([]);
  expect(tableRows(rows, columns, { Camera: '  ' })).toEqual(rows);
});

it('supports fractional factors and leaves missing values last in both directions', () => {
  const asc = nextSort(undefined, 'Crop');
  const rounded = { ...rows[1], crop: reviewCrop(1.52836) };
  expect(tableRows([rounded], columns, { Crop: '1.528' })).toEqual([rounded]);
  expect(tableRows(rows, columns, {}, asc)).toEqual([rows[2], rows[1], rows[0]]);
  expect(tableRows(rows, columns, {}, nextSort(asc, 'Crop'))).toEqual([rows[1], rows[2], rows[0]]);
  expect(tableRows(rows, columns, { Crop: '>=1.5' })).toEqual([rows[1]]);
  expect(tableRows(rows, columns, { Crop: '1×' })).toEqual([rows[2]]);
  expect(tableRows(rows, columns, { Crop: 'unmatched' })).toEqual([rows[0]]);
});
