import { expect, it } from 'vitest';
import { normalizeCatalogRow, parseVideoDuration, type CatalogLookups } from '../lrcatSql';
import { catalogRow } from './catalogRow';

const lookups: CatalogLookups = {
  cameras: new Map(), cameraSNs: new Map(), lenses: new Map(), countries: new Map(),
  isoCountryCodes: new Map(), states: new Map(), cities: new Map(), subLocations: new Map(),
  folders: new Map(), rootFolders: new Map(), keywordsByImage: new Map(), collectionsByImage: new Map(),
  faceCountsByImage: new Map(), videoDurationsByImage: new Map(),
};

it.each([
  [12.5, 12.5],
  [12n, 12],
  [' 12.5 ', 12.5],
  ['1.25e1', 12.5],
  ['0000000000000019/0000000000000002', 12.5],
  ['000000000000001e/000000000000000C', 2.5],
])('decodes video duration %s in seconds', (stored, seconds) => {
  expect(parseVideoDuration(stored)).toBe(seconds);
});

it.each([
  null, '', ' ', 'Infinity', NaN, Infinity, 0, -1, '-12.5', '0x19', '19/2',
  '0000000000000019/0000000000000000', '0000000000000000/0000000000000002',
  '000000000000001g/0000000000000002', '0000000000000019/0000000000000002/1',
])('leaves invalid video duration %s unknown', stored => {
  expect(parseVideoDuration(stored)).toBeNull();
});

it.each(['BC', 'DA', 'AD', 'CB'])('swaps axes for %s and preserves pixel area', orientation => {
  const row = catalogRow({
    id_local: 1, orientation, fileWidth: 6000, fileHeight: 4000,
    croppedWidth: 3000, croppedHeight: 4000,
  });
  expect(normalizeCatalogRow(row, lookups, false)).toMatchObject({
    width: 4000, height: 6000, aspect_ratio: 0.667, orientation: 'Portrait',
    megapixels: 24, crop_ratio: 0.5,
  });
});

it.each(['AB', 'CD', 'BA', 'DC', 'unknown', null])('keeps the axes for %s', orientation => {
  const row = catalogRow({ id_local: 1, orientation, fileWidth: 6000, fileHeight: 4000 });
  expect(normalizeCatalogRow(row, lookups, false)).toMatchObject({
    width: 6000, height: 4000, aspect_ratio: 1.5, orientation: 'Landscape',
  });
});

it.each([
  ['11000000000000', 3],
  ['00000000000001', 8192],
  ['11111111111111', 16383],
  ['00000000000000', 0],
  ['11000000000002', null],
  ['1100000000000', null],
  ['11000000000000\n', null],
  [11000000000000, null],
  [null, null],
])('packs valid saved mask status %s and keeps the raw mask flags', (maskTypeStatus, expected) => {
  const row = catalogRow({ id_local: 1, maskTypeStatus, hasMasks: 0, hasAIMasks: 1 });
  expect(normalizeCatalogRow(row, lookups, false)).toMatchObject({
    mask_type_bits: expected, has_masks: false, has_ai_masks: true,
  });
});

it.each(['bad:18', '0::18', '0:x:', '0:x:-18', '0:x:1.8', '0:x:1e8', '0:x:18a',
  '0:x:0', '0:x:9223372036854775808', null])('rejects an invalid recorded size in %s', importHash => {
  const row = catalogRow({ id_local: 1, importHash });
  expect(normalizeCatalogRow(row, lookups, false).file_size_bytes).toBeNull();
});

it('falls back to the exact final hash field when the direct asset size is unavailable', () => {
  const row = catalogRow({
    id_local: 1, assetFileSize: 0, importHash: '1.5:a:b.dng:9223372036854775807',
    rootFile: 9223372036854775807n, extension: ' .dNg ',
  });
  expect(normalizeCatalogRow(row, lookups, false)).toMatchObject({
    file_size_bytes: 9223372036854775807n, source_file_id: 9223372036854775807n,
    file_extension: 'DNG', last_export_time: null,
  });
});
