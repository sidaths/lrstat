declare module 'wa-sqlite/dist/wa-sqlite.mjs' {
  export default function SQLiteESMFactory(options?: {
    locateFile?: (path: string, prefix: string) => string;
  }): Promise<unknown>;
}

declare module 'wa-sqlite/dist/wa-sqlite.wasm?url' {
  const url: string;
  export default url;
}

declare module 'wa-sqlite/src/VFS.js' {
  export * from 'wa-sqlite/src/sqlite-constants.js';
  export class Base {
    mxPathName: number;
    xClose(fileId: number): number;
    xRead(fileId: number, pData: Uint8Array, iOffset: number): number;
    xWrite(fileId: number, pData: Uint8Array, iOffset: number): number;
    xTruncate(fileId: number, iSize: number): number;
    xSync(fileId: number, flags: number): number;
    xFileSize(fileId: number, pSize64: DataView): number;
    xLock(fileId: number, flags: number): number;
    xUnlock(fileId: number, flags: number): number;
    xCheckReservedLock(fileId: number, pResOut: DataView): number;
    xFileControl(fileId: number, op: number, pArg: DataView): number;
    xSectorSize(fileId: number): number;
    xDeviceCharacteristics(fileId: number): number;
    xOpen(name: string | null, fileId: number, flags: number, pOutFlags: DataView): number;
    xDelete(name: string, syncDir: number): number;
    xAccess(name: string, flags: number, pResOut: DataView): number;
  }
}

declare module 'wa-sqlite/src/sqlite-api.js' {
  export * from 'wa-sqlite/src/sqlite-constants.js';
  export interface SQLiteAPI {
    vfs_register(vfs: unknown, makeDefault?: boolean): number;
    open_v2(zFilename: string, flags?: number, zVfs?: string): Promise<number>;
    close(db: number): Promise<number>;
    prepare_v2(db: number, sql: string): AsyncIterable<number>;
    step(stmt: number): Promise<number>;
    finalize(stmt: number): Promise<number>;
    column_count(stmt: number): number;
    column(stmt: number, iCol: number): unknown;
    statements(db: number, sql: string): AsyncIterable<number>;
    exec(db: number, sql: string, callback?: (row: unknown[], columns: string[]) => void): Promise<number>;
  }
  export function Factory(module: unknown): SQLiteAPI;
}

declare module 'wa-sqlite/src/sqlite-constants.js' {
  export const SQLITE_OK: number;
  export const SQLITE_ROW: number;
  export const SQLITE_DONE: number;
  export const SQLITE_CANTOPEN: number;
  export const SQLITE_IOERR: number;
  export const SQLITE_IOERR_SHORT_READ: number;
  export const SQLITE_READONLY: number;
  export const SQLITE_OPEN_READONLY: number;
  export const SQLITE_OPEN_MAIN_DB: number;
  export const SQLITE_IOCAP_IMMUTABLE: number;
}
