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

export interface PublicationGuard {
  signal: AbortSignal;
  check(): void;
}

export interface SnapshotStore {
  loadSnapshot(onProgress?: (ev: SnapshotLoadProgress) => void): Promise<StoredSnapshot | null>;
  saveSnapshot(bytes: Uint8Array, metadata: SnapshotMetadata, guard?: PublicationGuard): Promise<void>;
  clearSnapshot(): Promise<void>;
}

const SNAPSHOT_CACHE_CHANNEL = 'lrstat:snapshot-cache';

export function subscribeSnapshotCacheChanges(onChange: (sourceFileName: string | null) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  try {
    const channel = new BroadcastChannel(SNAPSHOT_CACHE_CHANNEL);
    channel.onmessage = event => {
      if (typeof event.data === 'string' || event.data === null) onChange(event.data);
    };
    return () => channel.close();
  } catch {
    return () => {};
  }
}

function announceSnapshotCache(sourceFileName: string | null) {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(SNAPSHOT_CACHE_CHANNEL);
    try {
      channel.postMessage(sourceFileName);
    } finally {
      channel.close();
    }
  } catch {
    // Cache publication is already complete when another tab is notified.
  }
}

const IDB_NAME = 'lrstat-db';
const IDB_STORE = 'snapshots';
const ACTIVE = 'active';
const GENERATED_FILE = /^lrstat_snapshot_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.parquet$/;
const LEGACY_FILES = ['lrstat_snapshot.parquet', 'lrstat_snapshot.meta.json'];

type CacheEntry = { metadata: SnapshotMetadata } & (
  | { generation: string }
  | { bytes: ArrayBuffer }
);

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

// One transaction owns the choice of backend as well as the metadata.
// Always read the displaced entry inside that transaction so a competing
// writer can never cause us to delete a newer file. Null means clear.
async function activeEntry(next?: CacheEntry | null, guard?: PublicationGuard): Promise<CacheEntry | undefined> {
  const db = await openIdb();
  try {
    guard?.check();
    return await new Promise((resolve, reject) => {
      // The old file may be unlinked as soon as oncomplete fires.
      const tx = next === undefined
        ? db.transaction(IDB_STORE, 'readonly')
        : db.transaction(IDB_STORE, 'readwrite', { durability: 'strict' });
      const store = tx.objectStore(IDB_STORE);
      const current = store.get(ACTIVE);
      const abort = () => {
        try { tx.abort(); } catch { /* The transaction already settled. */ }
      };
      const detach = () => guard?.signal.removeEventListener('abort', abort);
      guard?.signal.addEventListener('abort', abort, { once: true });
      tx.onabort = () => {
        detach();
        reject(guard?.signal.reason ?? tx.error ?? new Error('Snapshot transaction aborted.'));
      };
      tx.oncomplete = () => {
        detach();
        resolve(current.result);
      };
      if (next === undefined) return;

      // Never fall back to the old, independently written cache.
      store.delete('latest');
      if (next) store.put(next, ACTIVE);
      else store.delete(ACTIVE);
    });
  } finally {
    db.close();
  }
}

async function withSnapshotLock<T>(action: () => Promise<T>): Promise<T> {
  // Serialize staging and orphan collection across tabs where supported.
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('lrstat-snapshot', action)
    : action();
}

async function getDirectory(): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    return await navigator.storage.getDirectory();
  } catch {
    return undefined;
  }
}

function filename(generation: string) {
  return `lrstat_snapshot_${generation}.parquet`;
}

async function discardFile(root: FileSystemDirectoryHandle | undefined, name: string) {
  if (!GENERATED_FILE.test(name) && !LEGACY_FILES.includes(name)) return;
  try {
    await root?.removeEntry(name);
  } catch {
    // A failed unlink cannot roll back a committed replacement.
  }
}

async function discardPrevious(root: FileSystemDirectoryHandle | undefined, old: unknown) {
  // A corrupt previous record must not make a completed commit appear to fail.
  if (old && typeof old === 'object' && 'generation' in old && typeof old.generation === 'string') {
    await discardFile(root, filename(old.generation));
  }
}

async function stageFile(
  root: FileSystemDirectoryHandle | undefined, bytes: Uint8Array
): Promise<string | undefined> {
  if (!root || !crypto.randomUUID) return undefined;
  const generation = crypto.randomUUID();
  const name = filename(generation);
  let writer: FileSystemWritableFileStream | undefined;
  try {
    const handle = await root.getFileHandle(name, { create: true });
    writer = await handle.createWritable();
    await writer.write(bytes as BufferSource);
    await writer.close();
    const { size } = await handle.getFile();
    if (size !== undefined && size !== bytes.byteLength) throw new Error('Incomplete OPFS snapshot.');
    return generation;
  } catch {
    await writer?.abort().catch(() => {});
    await discardFile(root, name);
    return undefined;
  }
}

function validateMetadata(metadata: SnapshotMetadata, byteLength: number) {
  if (!byteLength || metadata.parquetBytes !== byteLength ||
      metadata.totalRows !== metadata.photoCount + metadata.videoCount) {
    throw new Error('The snapshot size or counts do not match its metadata.');
  }
}

async function getFile(generation: string): Promise<File> {
  const root = await navigator.storage.getDirectory();
  const handle = await root.getFileHandle(filename(generation));
  return handle.getFile();
}

async function readSnapshot(
  entry: CacheEntry, onProgress?: (ev: SnapshotLoadProgress) => void
): Promise<StoredSnapshot> {
  const { metadata } = entry;
  const payload = 'bytes' in entry ? entry.bytes : await getFile(entry.generation);
  const bytesTotal = payload instanceof ArrayBuffer ? payload.byteLength : payload.size;
  if (bytesTotal !== undefined) validateMetadata(metadata, bytesTotal);
  onProgress?.({ phase: 'found', metadata, bytesTotal });

  let bytes: Uint8Array;
  if (!(payload instanceof ArrayBuffer) && typeof payload.stream === 'function' && bytesTotal !== undefined) {
    bytes = new Uint8Array(bytesTotal);
    const reader = payload.stream().getReader();
    let bytesLoaded = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes.set(value, bytesLoaded);
        bytesLoaded += value.byteLength;
        onProgress?.({ phase: 'reading', metadata, bytesLoaded, bytesTotal });
      }
    } finally {
      reader.releaseLock();
    }
    validateMetadata(metadata, bytesLoaded);
  } else {
    bytes = new Uint8Array(payload instanceof ArrayBuffer ? payload : await payload.arrayBuffer());
    validateMetadata(metadata, bytes.byteLength);
    onProgress?.({ phase: 'reading', metadata, bytesLoaded: bytes.byteLength, bytesTotal: bytes.byteLength });
  }
  return { bytes, metadata };
}

async function requestPersistentStorage() {
  try {
    await navigator.storage.persist?.();
  } catch {
    // Persistence permission has no bearing on the completed save.
  }
}

/**
 * OPFS holds immutable Parquet payloads. If staging fails, IndexedDB can
 * store the bytes inline. Both paths need the same IndexedDB commit point.
 */
export class LocalOpfsStore implements SnapshotStore {
  async loadSnapshot(
    onProgress?: (ev: SnapshotLoadProgress) => void
  ): Promise<StoredSnapshot | null> {
    onProgress?.({ phase: 'searching' });
    return withSnapshotLock(async () => {
      try {
        const entry = await activeEntry();
        return entry ? await readSnapshot(entry, onProgress) : null;
      } catch {
        // An unavailable or damaged active entry is a cache miss. Probing
        // another backend here could resurrect a superseded catalogue.
        return null;
      }
    });
  }

  async saveSnapshot(bytes: Uint8Array, metadata: SnapshotMetadata, guard?: PublicationGuard): Promise<void> {
    validateMetadata(metadata, bytes.byteLength);
    await withSnapshotLock(async () => {
      guard?.check();
      const root = await getDirectory();
      const generation = await stageFile(root, bytes);
      let old: CacheEntry | undefined;
      try {
        old = await activeEntry(generation
          ? { metadata, generation }
          : { metadata, bytes: bytes.slice().buffer }, guard);
      } catch (cause) {
        if (generation) await discardFile(root, filename(generation));
        guard?.signal.throwIfAborted();
        throw new Error('Could not save the snapshot. Check browser storage access and available space.', { cause });
      }
      announceSnapshotCache(metadata.sourceFileName);
      await discardPrevious(root, old);
      void requestPersistentStorage();
    });
  }

  async clearSnapshot(): Promise<void> {
    await withSnapshotLock(async () => {
      const old = await activeEntry(null);
      if (old) announceSnapshotCache(null);
      const root = await getDirectory();
      if (!root) return;
      await discardPrevious(root, old);
      for (const name of LEGACY_FILES) await discardFile(root, name);
      // Without an exclusive lock, another tab might be staging a file.
      if (!navigator.locks) return;
      try {
        const directory = root as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
        for await (const name of directory.keys()) {
          if (GENERATED_FILE.test(name)) await discardFile(root, name);
        }
      } catch {
        // The active entry is already gone, even if enumeration fails.
      }
    });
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
