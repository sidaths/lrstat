import type { SnapshotMetadata } from '../types/photo';

export interface StoredSnapshot {
  bytes: Uint8Array;
  metadata: SnapshotMetadata;
}

export interface SnapshotLoadProgress {
  phase: 'searching' | 'found' | 'reading';
  metadata?: SnapshotMetadata;
  bytesLoaded?: number;
  bytesTotal?: number;
}

export interface SnapshotStore {
  loadSnapshot(onProgress?: (ev: SnapshotLoadProgress) => void): Promise<StoredSnapshot | null>;
  saveSnapshot(bytes: Uint8Array, metadata: SnapshotMetadata): Promise<void>;
  clearSnapshot(): Promise<void>;
}

const OPFS_PARQUET_NAME = 'lrstat_snapshot.parquet';
const OPFS_META_NAME = 'lrstat_snapshot.meta.json';
const IDB_NAME = 'lrstat-db';
const IDB_STORE = 'snapshots';

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, val: unknown): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Persists the compact Parquet snapshot in the browser's Origin Private File System (OPFS),
 * falling back to IndexedDB if OPFS is unavailable.
 */
export class LocalOpfsStore implements SnapshotStore {
  private async hasOpfs(): Promise<boolean> {
    return typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;
  }

  async loadSnapshot(
    onProgress?: (ev: SnapshotLoadProgress) => void
  ): Promise<StoredSnapshot | null> {
    onProgress?.({ phase: 'searching' });

    try {
      if (await this.hasOpfs()) {
        const root = await navigator.storage.getDirectory();
        const dataHandle = await root.getFileHandle(OPFS_PARQUET_NAME);
        const metaHandle = await root.getFileHandle(OPFS_META_NAME);
        const [dataFile, metaFile] = await Promise.all([
          dataHandle.getFile(),
          metaHandle.getFile(),
        ]);
        const metaText = await metaFile.text();
        const metadata = JSON.parse(metaText) as SnapshotMetadata;
        const reportedSize = typeof dataFile.size === 'number' ? dataFile.size : undefined;
        onProgress?.({ phase: 'found', metadata, bytesTotal: reportedSize });

        let bytes: Uint8Array;
        if (typeof dataFile.stream === 'function' && reportedSize !== undefined && reportedSize > 0) {
          const reader = dataFile.stream().getReader();
          const chunks: Uint8Array[] = [];
          let bytesLoaded = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                chunks.push(value);
                bytesLoaded += value.byteLength;
                onProgress?.({
                  phase: 'reading',
                  metadata,
                  bytesLoaded,
                  bytesTotal: reportedSize,
                });
              }
            }
          } finally {
            reader.releaseLock();
          }
          bytes = new Uint8Array(bytesLoaded);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
          }
        } else {
          const buf = await dataFile.arrayBuffer();
          bytes = new Uint8Array(buf);
          onProgress?.({
            phase: 'reading',
            metadata,
            bytesLoaded: bytes.byteLength,
            bytesTotal: bytes.byteLength,
          });
        }

        return { bytes, metadata };
      }
    } catch {
      // Not cached in OPFS yet or blocked; try IndexedDB fallback
    }

    try {
      const cached = await idbGet<{ bytes: ArrayBuffer; metadata: SnapshotMetadata }>('latest');
      if (!cached) return null;
      const bytes = new Uint8Array(cached.bytes);
      onProgress?.({
        phase: 'found',
        metadata: cached.metadata,
        bytesTotal: cached.bytes.byteLength,
      });
      onProgress?.({
        phase: 'reading',
        metadata: cached.metadata,
        bytesLoaded: cached.bytes.byteLength,
        bytesTotal: cached.bytes.byteLength,
      });
      return {
        bytes,
        metadata: cached.metadata,
      };
    } catch {
      return null;
    }
  }

  private requestPersistentStorage(): void {
    if (typeof navigator !== 'undefined' && typeof navigator.storage?.persist === 'function') {
      void navigator.storage.persist().catch(() => {});
    }
  }

  async saveSnapshot(bytes: Uint8Array, metadata: SnapshotMetadata): Promise<void> {
    try {
      if (await this.hasOpfs()) {
        const root = await navigator.storage.getDirectory();
        const dataHandle = await root.getFileHandle(OPFS_PARQUET_NAME, { create: true });
        const dataWritable = await dataHandle.createWritable();
        await dataWritable.write(bytes as unknown as BufferSource);
        await dataWritable.close();

        const metaHandle = await root.getFileHandle(OPFS_META_NAME, { create: true });
        const metaWritable = await metaHandle.createWritable();
        await metaWritable.write(JSON.stringify(metadata));
        await metaWritable.close();
        this.requestPersistentStorage();
        return;
      }
    } catch {
      // Fall through to IndexedDB
    }

    await idbSet('latest', {
      bytes: bytes.slice().buffer,
      metadata,
    });
    this.requestPersistentStorage();
  }

  async clearSnapshot(): Promise<void> {
    try {
      if (await this.hasOpfs()) {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(OPFS_PARQUET_NAME).catch(() => {});
        await root.removeEntry(OPFS_META_NAME).catch(() => {});
      }
    } catch {
      // ignore
    }
    await idbDelete('latest').catch(() => {});
  }
}

export function downloadBytesAsFile(
  bytes: Uint8Array,
  filename: string,
  mimeType = 'application/octet-stream'
): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const localSnapshotStore = new LocalOpfsStore();
