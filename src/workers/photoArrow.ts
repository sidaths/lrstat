import {
  Binary,
  Bool,
  type Builder,
  Field,
  Float64,
  Int16,
  Int32,
  Int64,
  List,
  RecordBatch,
  RecordBatchStreamWriter,
  Struct,
  Utf8,
  makeBuilder,
} from 'apache-arrow';
import { photoSchema, type NormalizedPhotoRow } from './photoSchema';

// Arrow keeps strings and lists in per-column maps until flush. Bound
// those maps while retaining one transferable IPC stream for DuckDB.
const BATCH_SIZE = 4096;

const text = () => makeBuilder({ type: new Binary(), nullValues: [null] });
const int = () => makeBuilder({ type: new Int32(), nullValues: [null] });
const builders = {
  id: () => makeBuilder({ type: new Int64() }),
  int,
  nullableInt: int,
  nullableInt16: () => makeBuilder({ type: new Int16(), nullValues: [null] }),
  nullableInt64: () => makeBuilder({ type: new Int64(), nullValues: [null] }),
  nullableFloat: () => makeBuilder({ type: new Float64(), nullValues: [null] }),
  text,
  nullableText: text,
  locationSource: text,
  editState: text,
  flag: () => makeBuilder({ type: new Bool() }),
  labels: () => makeBuilder({ type: new List(Field.new({ name: 'item', type: new Utf8() })) }),
  nullableToolCounts: () => makeBuilder({
    type: new List(Field.new({
      name: 'item',
      type: new Struct([
        Field.new({ name: 'tool', type: new Utf8(), nullable: false }),
        Field.new({ name: 'individual_count', type: new Int32(), nullable: false }),
        Field.new({ name: 'batch_count', type: new Int32(), nullable: false }),
      ]),
      nullable: false,
    })),
    nullValues: [null],
  }),
  nullableActivityHours: () => makeBuilder({
    type: new List(Field.new({
      name: 'item',
      type: new Struct([
        Field.new({ name: 'epoch_hour', type: new Int32(), nullable: false }),
        Field.new({ name: 'develop_actions', type: new Int32(), nullable: false }),
        Field.new({ name: 'export_events', type: new Int32(), nullable: false }),
      ]),
      nullable: false,
    })),
    nullValues: [null],
  }),
  nullableDevelopToolHours: () => makeBuilder({
    type: new List(Field.new({
      name: 'item',
      type: new Struct([
        Field.new({ name: 'epoch_hour', type: new Int32(), nullable: false }),
        Field.new({ name: 'tool', type: new Utf8(), nullable: false }),
        Field.new({ name: 'actions', type: new Int32(), nullable: false }),
      ]),
      nullable: false,
    })),
    nullValues: [null],
  }),
};

export function createPhotoArrowAccumulator(hasLastExportTimestamp = true) {
  const names = (Object.keys(photoSchema) as (keyof NormalizedPhotoRow)[])
    .filter(name => hasLastExportTimestamp || name !== 'last_export_time');
  const columns: Builder[] = names.map(name => builders[photoSchema[name]]());
  const writer = new RecordBatchStreamWriter();

  // Camera names, lens names and bucket labels recur across many photos.
  // Keep their UTF-8 bytes only until this batch is written.
  const textEncoder = new TextEncoder();
  const encoded = new Map<string, Uint8Array>();

  function encodeText(value: string) {
    let result = encoded.get(value);
    if (!result) {
      result = textEncoder.encode(value);
      encoded.set(value, result);
    }
    return result;
  }

  function flushBatch() {
    const data = names.map((name, i) => {
      const column = columns[i].flush();
      // Arrow Binary takes pre-encoded bytes. Utf8 has the same layout,
      // so expose those buffers as text without copying or decoding.
      return [name, column.type instanceof Binary ? column.clone(new Utf8()) : column];
    });
    encoded.clear();
    writer.write(new RecordBatch(Object.fromEntries(data)));
  }

  return {
    append(row: NormalizedPhotoRow): void {
      // SQLite keys can share the same low 32 bits. Lookup maps use JS
      // numbers, so reject IDs beyond their exact range before export.
      if (!Number.isSafeInteger(row.id)) {
        throw new Error('Lightroom image ID is outside the safe integer range.');
      }
      // Flush before the next row so finish always writes the final batch,
      // including the schema for an empty catalog.
      if (columns[0].length === BATCH_SIZE) flushBatch();
      for (let i = 0; i < columns.length; i++) {
        const name = names[i];
        const value = name === 'id' ? BigInt(row.id) : row[name];
        columns[i].append(typeof value === 'string' ? encodeText(value) : value);
      }
    },
    finish(): Uint8Array {
      flushBatch();
      return writer.finish().toUint8Array(true);
    },
  };
}
