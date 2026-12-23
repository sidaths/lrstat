import { SQLITE_ERROR, SQLITE_OK } from '@journeyapps/wa-sqlite';
import { emptyXmp } from './photoSchema';
import { decodeXmpPrefix, MAX_PACKET_PREFIX, type XmpFields } from './xmpDecoder';

// The synchronous build exposes incremental BLOB I/O in WASM but not in
// SQLite.Factory(). Keep its pointer and split-int64 ABI local to this file.
interface BlobModule {
  _sqlite3_malloc(size: number): number;
  _sqlite3_free(ptr: number): void;
  ccall(name: string, result: string, types: string[], args: (string | number)[]): number;
  getValue(ptr: number, type: '*'): number;
  _sqlite3_blob_bytes(blob: number): number;
  _sqlite3_blob_read(blob: number, ptr: number, size: number, offset: number): number;
  _sqlite3_blob_close(blob: number): number;
  HEAPU8: Uint8Array;
}

export const XMP_TABLE = 'Adobe_AdditionalMetadata';

export function createXmpReader(module: BlobModule, db: number) {
  // One output handle slot followed by a reusable prefix buffer. Opening a
  // BLOB only pins its row until the prefix is copied, never across an await.
  const slot = module._sqlite3_malloc(4 + MAX_PACKET_PREFIX);
  if (!slot) throw new Error('Could not allocate the XMP read buffer.');
  const buffer = slot + 4;

  return {
    async read(key: number | bigint): Promise<XmpFields> {
      const row = BigInt(key);
      const open = module.ccall('sqlite3_blob_open', 'number',
        ['number', 'string', 'string', 'string', 'number', 'number', 'number', 'number'],
        [db, 'main', XMP_TABLE, 'xmp', Number(BigInt.asUintN(32, row)), Number(row >> 32n), 0, slot]);
      // NULL or a non-BLOB scalar has no readable packet. Other SQLite
      // failures, including filesystem errors, must abort the candidate.
      if (open === SQLITE_ERROR) return { ...emptyXmp, xmp_status: 'invalid' };
      if (open !== SQLITE_OK) throw new Error(`SQLite could not open the XMP packet (${open}).`);
      const blob = module.getValue(slot, '*');
      let length: number;
      let size: number;
      try {
        length = module._sqlite3_blob_bytes(blob);
        size = Math.min(length, MAX_PACKET_PREFIX);
        const rc = module._sqlite3_blob_read(blob, buffer, size, 0);
        if (rc !== SQLITE_OK) throw new Error(`SQLite could not read the XMP packet (${rc}).`);
      } finally {
        const close = module._sqlite3_blob_close(blob);
        if (close !== SQLITE_OK) throw new Error(`SQLite could not close the XMP packet (${close}).`);
      }
      return decodeXmpPrefix(module.HEAPU8.slice(buffer, buffer + size), size === length);
    },
    dispose() {
      module._sqlite3_free(slot);
    },
  };
}
