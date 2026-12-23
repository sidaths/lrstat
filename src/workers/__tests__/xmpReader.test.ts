import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import * as SQLite from '@journeyapps/wa-sqlite';
import SQLiteESMFactory from '@journeyapps/wa-sqlite/dist/wa-sqlite.mjs';
import { createXmpReader } from '../xmpReader';

it('reads only the prefix from the exact SQLite row and releases each handle', async () => {
  const wasm = createRequire(import.meta.url).resolve('@journeyapps/wa-sqlite/dist/wa-sqlite.wasm');
  const module = await SQLiteESMFactory({ wasmBinary: readFileSync(wasm) });
  const sqlite = SQLite.Factory(module);
  const db = await sqlite.open_v2(':memory:');
  const xml = Buffer.from('<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description xmlns:e="http://ns.adobe.com/exif/1.0/" e:ExposureBiasValue="-1/3"/>' +
    '</rdf:RDF>');
  const header = Buffer.alloc(4);
  header.writeUInt32BE(xml.length);
  const packet = Buffer.concat([header, deflateSync(xml)]);
  const read = vi.spyOn(module, '_sqlite3_blob_read');
  const close = vi.spyOn(module, '_sqlite3_blob_close');
  const reader = createXmpReader(module, db);
  try {
    await sqlite.exec(db, `
      CREATE TABLE Adobe_AdditionalMetadata (xmp BLOB);
      INSERT INTO Adobe_AdditionalMetadata(rowid, xmp) VALUES
        (1, zeroblob(2097152)), (9007199254740993, x'${packet.toString('hex')}'), (2, NULL);
    `);
    expect(await reader.read(9007199254740993n)).toMatchObject({
      xmp_status: 'complete', xmp_exposure_bias_ev: -1 / 3,
    });
    expect((await reader.read(1)).xmp_status).toBe('unsupported');
    expect((await reader.read(2)).xmp_status).toBe('invalid');
    expect(read.mock.calls.map(call => call.slice(2))).toEqual([[packet.length, 0], [4096, 0]]);
    expect(close).toHaveBeenCalledTimes(2);

    read.mockReturnValueOnce(SQLite.SQLITE_IOERR);
    await expect(reader.read(1)).rejects.toThrow(/could not read/);
    expect(close).toHaveBeenCalledTimes(3);
  } finally {
    reader.dispose();
    await sqlite.close(db);
  }
});
