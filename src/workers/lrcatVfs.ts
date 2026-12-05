import * as VFS from 'wa-sqlite/src/VFS.js';

export interface SyncFileSliceReader {
  readAsArrayBuffer(blob: Blob): ArrayBuffer;
}

export interface FileLike {
  readonly size: number;
  slice(start?: number, end?: number): Blob;
}

const DEFAULT_BLOCK_SIZE = 64 * 1024; // 64 KB aligned blocks
const DEFAULT_MAX_CACHE_BLOCKS = 512; // 32 MB LRU cache

/**
 * Read-only SQLite VFS backed by File.slice() + FileReaderSync inside a Web Worker.
 * Uses full 64-bit JS Number offsets (up to Number.MAX_SAFE_INTEGER) so multi-GB
 * Lightroom catalogs (e.g. 11.4 GB) can be queried without loading the file into RAM.
 */
export class FileSliceVfs extends VFS.Base {
  readonly name = 'file-slice';
  override mxPathName = 512;

  private readonly file: FileLike;
  private readonly reader: SyncFileSliceReader;
  private readonly catalogFilename: string;
  private readonly blockSize: number;
  private readonly maxCacheBlocks: number;
  private readonly cache = new Map<number, Uint8Array>();
  private readonly openFiles = new Set<number>();
  private bytesReadFromDisk = 0;

  constructor(
    file: FileLike,
    reader: SyncFileSliceReader,
    catalogFilename = 'catalog.lrcat',
    blockSize = DEFAULT_BLOCK_SIZE,
    maxCacheBlocks = DEFAULT_MAX_CACHE_BLOCKS
  ) {
    super();
    this.file = file;
    this.reader = reader;
    this.catalogFilename = catalogFilename;
    this.blockSize = blockSize;
    this.maxCacheBlocks = maxCacheBlocks;
  }

  getStats() {
    return {
      bytesReadFromDisk: this.bytesReadFromDisk,
      cachedBlocks: this.cache.size,
      fileSize: this.file.size,
    };
  }

  private normalizeName(rawName: string | null): string {
    if (!rawName) return '';
    const stripped = rawName.split('?')[0];
    return stripped.startsWith('/') ? stripped.slice(1) : stripped;
  }

  private isSidecarOrJournal(name: string): boolean {
    return (
      name.endsWith('-wal') ||
      name.endsWith('-shm') ||
      name.endsWith('-journal')
    );
  }

  override xAccess(name: string, _flags: number, pResOut: DataView): number {
    const normalized = this.normalizeName(name);
    const exists =
      !this.isSidecarOrJournal(normalized) &&
      (normalized === this.catalogFilename || normalized.endsWith('.lrcat'));
    pResOut.setInt32(0, exists ? 1 : 0, true);
    return VFS.SQLITE_OK;
  }

  override xOpen(
    name: string | null,
    fileId: number,
    _flags: number,
    pOutFlags: DataView
  ): number {
    const normalized = this.normalizeName(name);
    if (!normalized || this.isSidecarOrJournal(normalized)) {
      return VFS.SQLITE_CANTOPEN;
    }
    this.openFiles.add(fileId);
    pOutFlags.setInt32(0, VFS.SQLITE_OPEN_READONLY, true);
    return VFS.SQLITE_OK;
  }

  override xClose(fileId: number): number {
    this.openFiles.delete(fileId);
    return VFS.SQLITE_OK;
  }

  override xFileSize(_fileId: number, pSize64: DataView): number {
    pSize64.setBigInt64(0, BigInt(this.file.size), true);
    return VFS.SQLITE_OK;
  }

  override xSectorSize(_fileId: number): number {
    return 4096;
  }

  override xDeviceCharacteristics(_fileId: number): number {
    return VFS.SQLITE_IOCAP_IMMUTABLE;
  }

  override xLock(_fileId: number, _flags: number): number {
    return VFS.SQLITE_OK;
  }

  override xUnlock(_fileId: number, _flags: number): number {
    return VFS.SQLITE_OK;
  }

  override xCheckReservedLock(_fileId: number, pResOut: DataView): number {
    pResOut.setInt32(0, 0, true);
    return VFS.SQLITE_OK;
  }

  override xWrite(): number {
    return VFS.SQLITE_READONLY;
  }

  override xTruncate(): number {
    return VFS.SQLITE_READONLY;
  }

  override xDelete(): number {
    return VFS.SQLITE_READONLY;
  }

  private getBlock(blockIndex: number): Uint8Array {
    const existing = this.cache.get(blockIndex);
    if (existing) {
      // Refresh LRU order
      this.cache.delete(blockIndex);
      this.cache.set(blockIndex, existing);
      return existing;
    }

    const start = blockIndex * this.blockSize;
    const end = Math.min(start + this.blockSize, this.file.size);
    const slice = this.file.slice(start, end);
    const buf = this.reader.readAsArrayBuffer(slice);
    const bytes = new Uint8Array(buf);
    this.bytesReadFromDisk += bytes.byteLength;

    if (this.cache.size >= this.maxCacheBlocks) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(blockIndex, bytes);
    return bytes;
  }

  override xRead(fileId: number, pData: Uint8Array, iOffset: number): number {
    if (!this.openFiles.has(fileId)) {
      return VFS.SQLITE_IOERR;
    }

    const requested = pData.byteLength;
    if (iOffset >= this.file.size) {
      pData.fill(0);
      return VFS.SQLITE_IOERR_SHORT_READ;
    }

    const available = Math.min(requested, this.file.size - iOffset);
    let copied = 0;

    while (copied < available) {
      const absPos = iOffset + copied;
      const blockIndex = Math.floor(absPos / this.blockSize);
      const offsetInBlock = absPos - blockIndex * this.blockSize;
      const block = this.getBlock(blockIndex);
      const remainingInBlock = block.byteLength - offsetInBlock;
      if (remainingInBlock <= 0) break;

      const toCopy = Math.min(available - copied, remainingInBlock);
      pData.set(block.subarray(offsetInBlock, offsetInBlock + toCopy), copied);
      copied += toCopy;
    }

    if (copied < requested) {
      pData.fill(0, copied);
      return VFS.SQLITE_IOERR_SHORT_READ;
    }
    return VFS.SQLITE_OK;
  }
}
