import { readFileSync } from 'node:fs';
import { tableFromIPC } from 'apache-arrow';
import { expect, it, vi } from 'vitest';
import { createAnalyticsCatalog } from '../../lib/__tests__/fixtures/analyticsCatalog';
import { createPhotoArrowAccumulator } from '../photoArrow';

const batchSize = 4096;

it('reuses text and label encodings while preserving distinct UTF-8 spellings', () => {
  const [photo] = createAnalyticsCatalog();
  const names = ['Été', 'Été', 'E\u0301te\u0301', ''];
  const labels = names.map(name => name ? `Tag ${name}` : '');
  const encode = vi.spyOn(TextEncoder.prototype, 'encode');
  try {
    const encoder = createPhotoArrowAccumulator();
    names.forEach((city, id) => encoder.append({
      ...photo, id, city, keywords: [labels[id], labels[id]], collections: [labels[id]],
    }));
    const table = tableFromIPC(encoder.finish());
    expect(Array.from(table.getChild('city')!)).toEqual(names);
    expect(Array.from(table.getChild('keywords')!, list => Array.from(list))).toEqual(labels.map(label => [label, label]));
    expect(Array.from(table.getChild('collections')!, list => Array.from(list))).toEqual(labels.map(label => [label]));
    expect(encode.mock.calls.filter(([text]) => text === 'Été')).toHaveLength(1);
    expect(encode.mock.calls.filter(([text]) => text === 'Tag Été')).toHaveLength(1);
  } finally {
    encode.mockRestore();
  }
});

it('uses native UTF-8 for many unique labels and reuses labels in the next batch', () => {
  const [photo] = createAnalyticsCatalog();
  const keywords = Array.from({ length: 2048 }, (_, index) => `Keyword 山 ${index}`);
  const repeated = keywords[0];
  const collections = ['Collection 🌄', keywords.at(-1)!];
  keywords.push(repeated);
  const encode = vi.spyOn(TextEncoder.prototype, 'encode');
  try {
    const encoder = createPhotoArrowAccumulator();
    for (let id = 0; id < batchSize - 1; id++) encoder.append({ ...photo, id, keywords: [], collections: [] });
    encoder.append({ ...photo, id: batchSize - 1, keywords, collections });
    expect(encode.mock.calls.some(([value]) => value === repeated)).toBe(false);
    encoder.append({ ...photo, id: batchSize, keywords: [repeated, repeated], collections: [repeated] });

    const table = tableFromIPC(encoder.finish());
    expect(table.batches.map(batch => batch.numRows)).toEqual([batchSize, 1]);
    const before = table.get(batchSize - 1)!;
    const after = table.get(batchSize)!;
    expect(Array.from(before.keywords)).toEqual(keywords);
    expect(Array.from(before.collections)).toEqual(collections);
    expect(Array.from(after.keywords)).toEqual([repeated, repeated]);
    expect(Array.from(after.collections)).toEqual([repeated]);
    expect(encode.mock.calls.filter(([value]) => value === repeated)).toHaveLength(3);
  } finally {
    encode.mockRestore();
  }
});

it.each([0, batchSize])('writes one batch with its schema for %i rows', count => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  for (let i = 0; i < count; i++) encoder.append({ ...photo, id: i });
  const table = tableFromIPC(encoder.finish());
  expect(table.batches.map(batch => batch.numRows)).toEqual([count]);
  expect(table.numCols).toBe(Object.keys(photo).length);
});

it('keeps all batches in one stream when nulls and list lengths change', () => {
  const [photo] = createAnalyticsCatalog();
  const encoder = createPhotoArrowAccumulator();
  for (let i = 0; i < batchSize - 1; i++) encoder.append({ ...photo, id: i });
  encoder.append({ ...photo, id: batchSize - 1, keywords: ['山', '🌄'], collections: ['Été'] });
  encoder.append({
    ...photo, id: 2 ** 32, capture_time: null, iso: null, keywords: ['山'], collections: [],
  });
  const table = tableFromIPC(encoder.finish());
  expect(table.batches.map(batch => batch.numRows)).toEqual([batchSize, 1]);
  const firstBatchEnd = table.get(batchSize - 1)!;
  expect(firstBatchEnd.id).toBe(BigInt(batchSize - 1));
  expect(Array.from(firstBatchEnd.keywords)).toEqual(['山', '🌄']);
  expect(Array.from(firstBatchEnd.collections)).toEqual(['Été']);
  const last = table.get(batchSize)!;
  expect(last.id).toBe(2n ** 32n);
  expect(last.capture_time).toBeNull();
  expect(last.iso).toBeNull();
  expect(Array.from(last.keywords)).toEqual(['山']);
  expect(Array.from(last.collections)).toEqual([]);
});

it('round-trips every normalized field including missing values and lists', () => {
  const rows = createAnalyticsCatalog();
  rows.push({
    ...rows[0], id: 2 ** 32 + 1, location_source: 'gps_coastal', edit_state: 'Reset',
    has_gps: true, lat: -24.31, lon: 147.34, crop_ratio: 0.75,
    mask_type_bits: 8193,
    saved_develop_global_1: 514,
    saved_develop_global_2: 24,
    saved_develop_local: 256,
    keywords: ['Landscape', '山'], collections: ['Iceland', 'Winter'],
    file_extension: 'DNG', file_size_bytes: 9007199254740993n,
    source_file_id: 9223372036854775807n, last_export_time: '2025-02-03T04:05:06.789Z',
    develop_history_tool_steps: 9,
    develop_history_tool_counts: [{ tool: 'exposure', individual_count: 9, batch_count: 2 }],
    develop_history_edit_years: [{ edit_year: 2024, seconds: 62.5 }, { edit_year: 2025, seconds: 15 }],
    develop_tool_hours: [{ epoch_hour: 482959, tool: 'exposure', actions: 9 }],
    activity_hours: [
      { epoch_hour: 482959, develop_actions: 9, export_events: 0 },
      { epoch_hour: 482960, develop_actions: 0, export_events: 2 },
    ],
  });
  rows[0].develop_history_tool_counts = [];
  rows[0].develop_history_edit_years = [];
  rows[0].activity_hours = [];
  rows[0].develop_tool_hours = [];
  const encoder = createPhotoArrowAccumulator();
  for (const row of rows) encoder.append(row);
  const table = tableFromIPC(encoder.finish());
  expect(table.numRows).toBe(rows.length);
  rows.forEach((row, index) => {
    const actual = table.get(index)!.toJSON();
    expect({
      ...actual,
      id: Number(actual.id),
      keywords: Array.from(actual.keywords),
      collections: Array.from(actual.collections),
      activity_hours: actual.activity_hours === null
        ? null
        : Array.from(actual.activity_hours, (hour: { toJSON(): unknown }) => hour.toJSON()),
      develop_tool_hours: actual.develop_tool_hours === null
        ? null
        : Array.from(actual.develop_tool_hours, (hour: { toJSON(): unknown }) => hour.toJSON()),
      develop_history_tool_counts: actual.develop_history_tool_counts === null
        ? null
        : Array.from(actual.develop_history_tool_counts, (count: { toJSON(): unknown }) => count.toJSON()),
      develop_history_edit_years: actual.develop_history_edit_years === null
        ? null
        : Array.from(actual.develop_history_edit_years, (year: { toJSON(): unknown }) => year.toJSON()),
    }).toStrictEqual(row);
  });
});

it('matches the bundled snapshot column order and types', async () => {
  // Read the checked-in sample independently. Deriving the expected schema
  // from the encoder would hide accidental field removal or type changes.
  const { readParquet } = await import('parquet-wasm/node');
  const sample = tableFromIPC(readParquet(readFileSync('public/sample.lrstat')).intoIPCStream());
  const encoder = createPhotoArrowAccumulator();
  encoder.append(createAnalyticsCatalog()[0]);
  const encoded = tableFromIPC(encoder.finish());
  expect(encoded.schema.fields.map(f => [f.name, String(f.type)])).toEqual(
    sample.schema.fields.map(f => [f.name, String(f.type)])
  );
  expect(Array.from(sample).some(row => Array.from(
    row.develop_history_edit_years ?? [], (entry: { edit_year: number }) => entry.edit_year,
  ).some(editYear => editYear !== row.year))).toBe(true);
});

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
