import {
  Bool,
  type Builder,
  Field,
  Float64,
  Int32,
  Int64,
  List,
  RecordBatch,
  RecordBatchStreamWriter,
  Utf8,
  makeBuilder,
} from 'apache-arrow';
import { photoSchema, type NormalizedPhotoRow } from './photoSchema';

// Arrow keeps strings and lists in per-column maps until flush. Bound
// those maps while retaining one transferable IPC stream for DuckDB.
const BATCH_SIZE = 4096;

const text = () => makeBuilder({ type: new Utf8(), nullValues: [null] });
const int = () => makeBuilder({ type: new Int32(), nullValues: [null] });
const builders = {
  id: () => makeBuilder({ type: new Int64() }),
  int,
  nullableInt: int,
  nullableFloat: () => makeBuilder({ type: new Float64(), nullValues: [null] }),
  text,
  nullableText: text,
  locationSource: text,
  editState: text,
  flag: () => makeBuilder({ type: new Bool() }),
  labels: () => makeBuilder({ type: new List(Field.new({ name: 'item', type: new Utf8() })) }),
};

export function createPhotoArrowAccumulator() {
  const names = Object.keys(photoSchema) as (keyof NormalizedPhotoRow)[];
  const columns: Builder[] = names.map(name => builders[photoSchema[name]]());
  const writer = new RecordBatchStreamWriter();

  function flushBatch() {
    const data = names.map((name, i) => [name, columns[i].flush()]);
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
        columns[i].append(name === 'id' ? BigInt(row.id) : row[name]);
      }
    },
    finish(): Uint8Array {
      flushBatch();
      return writer.finish().toUint8Array(true);
    },
  };
}
