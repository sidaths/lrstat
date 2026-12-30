import {
  Binary,
  BinaryBuilder,
  Bool,
  type Builder,
  type Data,
  Field,
  Float64,
  Int16,
  Int32,
  Int64,
  List,
  ListBuilder,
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

const LABEL_CACHE_LIMIT = 512;
const labelOutputType = new List(Field.new({ name: 'item', type: new Utf8() }));
const labelBytesType = new List(Field.new({ name: 'item', type: new Binary() }));

class LabelValueBuilder extends BinaryBuilder {
  constructor(private readonly encodeLabel: (label: string) => Uint8Array) {
    super({ type: labelBytesType.valueType });
  }

  override setValue(index: number, value: string | Uint8Array) {
    super.setValue(index, typeof value === 'string' ? this.encodeLabel(value) : value);
  }
}

function hasBoundedLabelSet(lists: readonly string[][]) {
  const distinct = new Set<string>();
  for (const list of lists) {
    for (const label of list) {
      distinct.add(label);
      if (distinct.size > LABEL_CACHE_LIMIT) return false;
    }
  }
  return true;
}

function labels(encodeLabel: (label: string) => Uint8Array) {
  const pending: string[][] = [];
  return {
    get length() { return pending.length; },
    append(list: string[]) { pending.push(list); },
    flush() {
      // Queue original list references. For repeated labels, encode lazily
      // as Arrow fills the byte builder. Use native UTF-8 on larger sets.
      const reuse = hasBoundedLabelSet(pending);
      const builder: Builder = reuse ? new ListBuilder({ type: labelBytesType }) : makeBuilder({ type: labelOutputType });
      if (reuse) builder.addChild(new LabelValueBuilder(encodeLabel), 'item');
      for (const list of pending) builder.append(list);
      pending.length = 0;
      const data = builder.flush();
      if (!reuse) return data;
      const utf8 = data.children[0].clone(labelOutputType.valueType);
      return data.clone(labelOutputType, undefined, undefined, undefined, undefined, [utf8]);
    },
  };
}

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
  labels,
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
  nullableDevelopEditYears: () => makeBuilder({
    type: new List(Field.new({
      name: 'item',
      type: new Struct([
        Field.new({ name: 'edit_year', type: new Int32(), nullable: false }),
        Field.new({ name: 'seconds', type: new Float64(), nullable: false }),
      ]),
      nullable: false,
    })),
    nullValues: [null],
  }),
};

export function createPhotoArrowAccumulator(hasLastExportTimestamp = true) {
  const names = (Object.keys(photoSchema) as (keyof NormalizedPhotoRow)[])
    .filter(name => hasLastExportTimestamp || name !== 'last_export_time');
  const writer = new RecordBatchStreamWriter();

  // Camera names, lens names and bucket labels recur across many photos.
  // Keep their UTF-8 bytes only until this batch is written.
  const textEncoder = new TextEncoder();
  const encoded = new Map<string, Uint8Array>();
  const encodedLabels = new Map<string, Uint8Array>();
  const columns: { append(value: unknown): void; flush(): Data; readonly length: number }[] =
    names.map(name => builders[photoSchema[name]](encodeLabel));

  function encodeLabel(label: string) {
    const cached = encodedLabels.get(label);
    if (cached) return cached;
    const bytes = textEncoder.encode(label);
    encodedLabels.set(label, bytes);
    return bytes;
  }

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
      if (column.type instanceof Binary) return [name, column.clone(new Utf8())];
      return [name, column];
    });
    encoded.clear();
    encodedLabels.clear();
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
