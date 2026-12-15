import { tableFromIPC } from 'apache-arrow';
import { expect, it } from 'vitest';
import { createAnalyticsCatalog } from '../../lib/__tests__/fixtures/analyticsCatalog';
import { createPhotoArrowAccumulator } from '../photoArrow';

it('preserves distinct SQLite image IDs across the signed 32-bit boundary', () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  // The first and third IDs have identical low 32 bits.
  const ids = [11, 2 ** 31, 2 ** 32 + 11, Number.MAX_SAFE_INTEGER];
  for (const id of ids) encoder.append({ ...photo, id });
  const table = tableFromIPC(encoder.finish());
  expect(Array.from(table.getChild('id')!, Number)).toEqual(ids);
});

it('refuses to serialize an image ID that cannot be represented exactly', () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  expect(() => encoder.append({ ...photo, id: Number.MAX_SAFE_INTEGER + 1 }))
    .toThrow(/image ID/i);
});
