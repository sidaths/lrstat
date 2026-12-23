// The package supplies SQLite's API and raw VFS types, but leaves out the
// facade that translates raw pointers to strings, views and numeric offsets.
declare module '@journeyapps/wa-sqlite/src/FacadeVFS.js' {
  import { Base } from '@journeyapps/wa-sqlite/src/VFS.js';

  export class FacadeVFS extends Base {
    jOpen(name: string | null, fileId: number, flags: number, pOutFlags: DataView): number | Promise<number>;
    jDelete(name: string, syncDir: number): number | Promise<number>;
    jAccess(name: string, flags: number, pResOut: DataView): number | Promise<number>;
    jClose(fileId: number): number | Promise<number>;
    jRead(fileId: number, pData: Uint8Array, iOffset: number): number | Promise<number>;
    jWrite(fileId: number, pData: Uint8Array, iOffset: number): number | Promise<number>;
    jTruncate(fileId: number, size: number): number | Promise<number>;
    jFileSize(fileId: number, pSize64: DataView): number | Promise<number>;
    jLock(fileId: number, flags: number): number | Promise<number>;
    jUnlock(fileId: number, flags: number): number | Promise<number>;
    jCheckReservedLock(fileId: number, pResOut: DataView): number | Promise<number>;
    jSectorSize(fileId: number): number | Promise<number>;
    jDeviceCharacteristics(fileId: number): number | Promise<number>;
  }
}
