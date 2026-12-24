import * as VFS from '@journeyapps/wa-sqlite/src/VFS.js';
import { FacadeVFS } from '@journeyapps/wa-sqlite/src/FacadeVFS.js';

export interface SyncFileSliceReader {
  readAsArrayBuffer(blob: Blob): ArrayBuffer;
}

export interface FileLike {
  readonly size: number;
  slice(start?: number, end?: number): Blob;
}

const DEFAULT_BLOCK_SIZE = 64 * 1024; // 64 KiB aligned blocks
const DEFAULT_MAX_CACHE_BLOCKS = 512; // 32 MiB LRU cache

/**
 * Read-only SQLite VFS backed by File.slice() + FileReaderSync inside a Web Worker.
 * Uses full 64-bit JS Number offsets (up to Number.MAX_SAFE_INTEGER) so multi-GB
 * Lightroom catalogs (e.g. 11.4 GB) can be queried without loading the file into RAM.
 */
export class FileSliceVfs extends FacadeVFS {
  override mxPathname = 512;

  private readonly file: FileLike;
  private readonly reader: SyncFileSliceReader;
  private readonly catalogFilename: string;
  private readonly blockSize: number;
  private readonly maxCacheBlocks: number;
  private readonly cache = new Map<number, Uint8Array>();
  private readonly openFiles = new Set<number>();
  private bytesReadFromDisk = 0;

  constructor(
    module: object,
    file: FileLike,
    reader: SyncFileSliceReader,
    catalogFilename = 'catalog.lrcat',
    blockSize = DEFAULT_BLOCK_SIZE,
    maxCacheBlocks = DEFAULT_MAX_CACHE_BLOCKS
  ) {
    super('file-slice', module);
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

  override jAccess(name: string, flags: number, pResOut: DataView): number {
    const exists = this.normalizeName(name) === this.catalogFilename &&
      flags !== VFS.SQLITE_ACCESS_READWRITE;
    pResOut.setInt32(0, exists ? 1 : 0, true);
    return VFS.SQLITE_OK;
  }

  override jOpen(
    name: string | null,
    fileId: number,
    flags: number,
    pOutFlags: DataView
  ): number {
    if (this.normalizeName(name) !== this.catalogFilename ||
        !(flags & VFS.SQLITE_OPEN_READONLY) ||
        (flags & (VFS.SQLITE_OPEN_READWRITE | VFS.SQLITE_OPEN_CREATE | VFS.SQLITE_OPEN_DELETEONCLOSE))) {
      return VFS.SQLITE_CANTOPEN;
    }
    this.openFiles.add(fileId);
    pOutFlags.setInt32(0, VFS.SQLITE_OPEN_READONLY, true);
    return VFS.SQLITE_OK;
  }

  override jClose(fileId: number): number {
    this.openFiles.delete(fileId);
    return VFS.SQLITE_OK;
  }

  override jFileSize(_fileId: number, pSize64: DataView): number {
    pSize64.setBigInt64(0, BigInt(this.file.size), true);
    return VFS.SQLITE_OK;
  }

  override jSectorSize(_fileId: number): number {
    return 4096;
  }

  override jDeviceCharacteristics(_fileId: number): number {
    return VFS.SQLITE_IOCAP_IMMUTABLE;
  }

  override jLock(_fileId: number, _flags: number): number {
    return VFS.SQLITE_OK;
  }

  override jUnlock(_fileId: number, _flags: number): number {
    return VFS.SQLITE_OK;
  }

  override jCheckReservedLock(_fileId: number, pResOut: DataView): number {
    pResOut.setInt32(0, 0, true);
    return VFS.SQLITE_OK;
  }

  override jWrite(): number {
    return VFS.SQLITE_READONLY;
  }

  override jTruncate(): number {
    return VFS.SQLITE_READONLY;
  }

  override jDelete(): number {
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

    // Two adjacent cached blocks suggest a sequential scan. Amortize the
    // synchronous file API over up to eight blocks, keeping sparse lookups
    // small and never reading past an already cached block.
    let blocks = 1;
    if (this.cache.has(blockIndex - 1) && this.cache.has(blockIndex - 2)) {
      const limit = Math.min(8, this.maxCacheBlocks);
      while (blocks < limit && !this.cache.has(blockIndex + blocks)) blocks++;
    }
    const start = blockIndex * this.blockSize;
    const end = Math.min(start + this.blockSize * blocks, this.file.size);
    const bytes = new Uint8Array(this.reader.readAsArrayBuffer(this.file.slice(start, end)));
    this.bytesReadFromDisk += bytes.byteLength;

    // Copy individual blocks so retaining one never pins the whole read.
    for (let offset = 0; offset < bytes.length; offset += this.blockSize) {
      if (this.cache.size >= this.maxCacheBlocks) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) this.cache.delete(oldestKey);
      }
      const block = bytes.length <= this.blockSize ? bytes : bytes.slice(offset, offset + this.blockSize);
      this.cache.set(blockIndex + offset / this.blockSize, block);
    }
    // A short file read can yield an empty buffer. Let jRead zero-fill it.
    return bytes.subarray(0, this.blockSize);
  }

  override jRead(fileId: number, pData: Uint8Array, iOffset: number): number {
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
