import { photoColumnNames } from '../lrcatProjection';

type Column = (typeof photoColumnNames)[number];
type Fields = { id_local: number } & Partial<Record<Column, string | number | bigint | null>>;

// Supply just the Lightroom source fields relevant to a normalization test.
// The independent SQLite fixture checks the actual order and values.
export function catalogRow(fields: Fields) {
  return photoColumnNames.map(name => fields[name] ?? null);
}
