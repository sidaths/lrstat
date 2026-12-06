import type { SnapshotMetadata } from '../types/photo';

export interface StoredSnapshot {
  bytes: Uint8Array;
  metadata: SnapshotMetadata;
}

export interface SnapshotStore {
  loadSnapshot(): Promise<StoredSnapshot | null>;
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

  async loadSnapshot(): Promise<StoredSnapshot | null> {
    try {
      if (await this.hasOpfs()) {
        const root = await navigator.storage.getDirectory();
        const dataHandle = await root.getFileHandle(OPFS_PARQUET_NAME);
        const metaHandle = await root.getFileHandle(OPFS_META_NAME);
        const [dataFile, metaFile] = await Promise.all([
          dataHandle.getFile(),
          metaHandle.getFile(),
        ]);
        const [buf, metaText] = await Promise.all([
          dataFile.arrayBuffer(),
          metaFile.text(),
        ]);
        return {
          bytes: new Uint8Array(buf),
          metadata: JSON.parse(metaText) as SnapshotMetadata,
        };
      }
    } catch {
      // Not cached in OPFS yet or blocked; try IndexedDB fallback
    }

    try {
      const cached = await idbGet<{ bytes: ArrayBuffer; metadata: SnapshotMetadata }>('latest');
      if (!cached) return null;
      return {
        bytes: new Uint8Array(cached.bytes),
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

/**
 * Cloud Storage snapshot store designed for App Engine + Google Cloud Storage.
 * Calls the App Engine backend (/api/snapshot/*) which mints short-lived GCS signed URLs.
 */
export class CloudGcsStore implements SnapshotStore {
  private readonly apiBase: string;

  constructor(apiBase = (import.meta.env.VITE_CLOUD_API_BASE as string | undefined) || '/api') {
    this.apiBase = apiBase.replace(/\/$/, '');
  }

  async loadSnapshot(): Promise<StoredSnapshot | null> {
    const res = await fetch(`${this.apiBase}/snapshot/download-url`);
    if (!res.ok) return null;
    const { url, metadata } = (await res.json()) as {
      url: string;
      metadata: SnapshotMetadata;
    };
    const dataRes = await fetch(url);
    if (!dataRes.ok) return null;
    const buf = await dataRes.arrayBuffer();
    return { bytes: new Uint8Array(buf), metadata };
  }

  async saveSnapshot(bytes: Uint8Array, metadata: SnapshotMetadata): Promise<void> {
    const res = await fetch(`${this.apiBase}/snapshot/upload-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ metadata }),
    });
    if (!res.ok) {
      throw new Error(`Failed to request GCS upload URL (${res.status})`);
    }
    const { url } = (await res.json()) as { url: string };
    const putRes = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes as unknown as BodyInit,
    });
    if (!putRes.ok) {
      throw new Error(`GCS upload failed (${putRes.status})`);
    }
  }

  async clearSnapshot(): Promise<void> {
    await fetch(`${this.apiBase}/snapshot`, { method: 'DELETE' });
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
