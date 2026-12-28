import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as SQLite from '@journeyapps/wa-sqlite';
import SQLiteESMFactory from '@journeyapps/wa-sqlite/dist/wa-sqlite.mjs';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { readCatalogId } from '../catalogIdentity';

const uuid = '00112233-4455-4677-8899-aabbccddeeff';
const digest = 'c9ea9abd222bcf8cfeb860dfd3667d89cfb05257d639bf5cce7192e09ef6cc3c';
let sqlite: ReturnType<typeof SQLite.Factory>;

beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve('@journeyapps/wa-sqlite/dist/wa-sqlite.wasm');
  sqlite = SQLite.Factory(await SQLiteESMFactory({ wasmBinary: readFileSync(wasm) }));
});
afterEach(() => vi.unstubAllGlobals());

async function read(values: string[], encoding = 'UTF-8') {
  const db = await sqlite.open_v2(':memory:');
  try {
    await sqlite.exec(db, `
      PRAGMA encoding = '${encoding}';
      CREATE TABLE Adobe_variablesTable (name TEXT, value TEXT);
      INSERT INTO Adobe_variablesTable VALUES ('Adobe_DBVersion', 'test-schema');
    `);
    for (const value of values) {
      await sqlite.exec(db, `INSERT INTO Adobe_variablesTable VALUES ('Adobe_storeProviderID', ${value})`);
    }
    return await readCatalogId(async sql => {
      const rows: unknown[][] = [];
      await sqlite.exec(db, sql, row => { rows.push(row); });
      expect(rows.length).toBeLessThanOrEqual(2);
      for (const [value] of rows) expect(value === null || typeof value === 'string' && value.length <= 72).toBe(true);
      return rows;
    });
  } finally {
    await sqlite.close(db);
  }
}

it('derives a stable, domain-separated catalog ID from one Lightroom provider UUID', async () => {
  expect(await read([`'${uuid}'`])).toBe(digest);
  expect(await read([`'${uuid.toUpperCase()}'`], 'UTF-16le')).toBe(digest);
  const other = await read([`'${uuid.replace('0011', '1122')}'`]);
  expect(other).toMatch(/^[a-f0-9]{64}$/);
  expect(other).not.toBe(digest);
});

it('leaves absent, malformed, oversized or ambiguous identities detached', async () => {
  const valid = `'${uuid}'`;
  for (const values of [
    [], ['NULL'], [`CAST(${valid} AS BLOB)`], [`${valid} || char(0) || printf('%035d', 0)`],
    ["printf('%0530000d', 0)"], ["'00000000-0000-0000-0000-000000000000'"],
    [`'${uuid.replace('0011', 'oops')}'`], [valid, 'NULL'], [valid, valid, valid],
  ]) {
    expect(await read(values)).toBeUndefined();
  }
});

it('skips the catalog ID if Web Crypto is missing or fails', async () => {
  const query = async () => [[uuid]];
  vi.stubGlobal('crypto', undefined);
  expect(await readCatalogId(query)).toBeUndefined();
  vi.stubGlobal('crypto', { subtle: { digest: vi.fn().mockRejectedValue(new Error('failed')) } });
  expect(await readCatalogId(query)).toBeUndefined();
});
