import {
  Bool,
  type Builder,
  Field,
  Float64,
  Int32,
  Int64,
  List,
  Table,
  Utf8,
  makeBuilder,
  tableToIPC,
} from 'apache-arrow';
import { photoSchema, type NormalizedPhotoRow } from './photoSchema';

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
  return {
    append(row: NormalizedPhotoRow): void {
      // SQLite keys can share the same low 32 bits. Lookup maps use JS
      // numbers, so reject IDs beyond their exact range before export.
      if (!Number.isSafeInteger(row.id)) {
        throw new Error('Lightroom image ID is outside the safe integer range.');
      }
      for (let i = 0; i < columns.length; i++) {
        const name = names[i];
        columns[i].append(name === 'id' ? BigInt(row.id) : row[name]);
      }
    },
    finish(): Uint8Array {
      const vectors = names.map((name, i) => [name, columns[i].finish().toVector()]);
      return tableToIPC(new Table(Object.fromEntries(vectors)), 'stream');
    },
  };
}
