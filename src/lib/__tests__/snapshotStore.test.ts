import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalOpfsStore, type SnapshotLoadProgress } from '../snapshotStore';
import type { SnapshotMetadata } from '../../types/photo';

const SAMPLE_META: SnapshotMetadata = {
  schemaVersion: 2,
  sourceFileName: 'TestCatalog.lrcat',
  ingestedAt: '2026-12-06T12:00:00.000Z',
  totalRows: 10,
  photoCount: 9,
  videoCount: 1,
  withGpsCount: 5,
  withoutGpsCount: 5,
  lightroomLocationCount: 4,
  offlineGpsFilled: 1,
  parquetBytes: 4,
};

// Only publish a write after the transaction completes. In particular, a
// request can succeed while the transaction itself subsequently aborts.
function createMockIndexedDb() {
  const records = new Map<string, unknown>();
  const faults = { abort: false };
  function request(result: unknown) {
    const req = { result, onsuccess: () => {} };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  }
  vi.stubGlobal('indexedDB', {
    open: () => request({
      close() {},
      transaction(_store: string, mode: IDBTransactionMode) {
        const writes: (() => void)[] = [];
        const tx = {
          objectStore: () => ({
            get: (key: string) => request(structuredClone(records.get(key))),
            put: (value: unknown, key: string) => writes.push(() => records.set(key, structuredClone(value))),
            delete: (key: string) => writes.push(() => records.delete(key)),
          }),
          oncomplete: () => {},
          onabort: () => {},
        };
        queueMicrotask(() => {
          if (mode === 'readwrite' && faults.abort) {
            tx.onabort?.();
          } else {
            for (const write of writes) write();
            tx.oncomplete?.();
          }
        });
        return tx;
      },
    }),
  });
  return Object.assign(faults, { records });
}

function createMockOpfs(options?: { streamingBinary?: boolean }) {
  const files = new Map<string, string | Uint8Array>();
  const faults = { close: false, metadata: false, remove: false };

  const root = {
    async *keys() {
      yield* files.keys();
    },
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      if (!opts?.create && !files.has(name)) {
        throw new Error(`Not found: ${name}`);
      }
      return {
        async createWritable() {
          let pending: string | Uint8Array;
          return {
            async write(data: BufferSource | string) {
              if (typeof data === 'string') {
                pending = data;
              } else if (data instanceof Uint8Array) {
                pending = new Uint8Array(data);
              } else {
                const view = data as ArrayBufferView;
                pending = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
              }
            },
            async close() {
              if (faults.close || (faults.metadata && typeof pending === 'string')) {
                throw new Error('OPFS write failed');
              }
              files.set(name, pending);
            },
            async abort() {},
          };
        },
        async getFile() {
          const val = files.get(name);
          if (val === undefined) throw new Error(`Missing: ${name}`);
          const baseFile = {
            async arrayBuffer() {
              const bytes =
                typeof val === 'string' ? new TextEncoder().encode(val) : val;
              return bytes.slice().buffer;
            },
            async text() {
              return typeof val === 'string'
                ? val
                : new TextDecoder().decode(val);
            },
          };

          if (options?.streamingBinary && val instanceof Uint8Array) {
            return {
              ...baseFile,
              size: val.byteLength,
              stream() {
                const mid = Math.ceil(val.byteLength / 2);
                return new ReadableStream<Uint8Array>({
                  start(controller) {
                    if (mid > 0) {
                      controller.enqueue(val.slice(0, mid));
                    }
                    if (mid < val.byteLength) {
                      controller.enqueue(val.slice(mid));
                    }
                    controller.close();
                  },
                });
              },
            };
          }

          return baseFile;
        },
      };
    },
    async removeEntry(name: string) {
      if (faults.remove) throw new Error('OPFS removal failed');
      files.delete(name);
    },
  };

  return { files, root, faults };
}

describe('LocalOpfsStore', () => {
  let idb: ReturnType<typeof createMockIndexedDb>;
  beforeEach(() => {
    idb = createMockIndexedDb();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves, loads, clears OPFS snapshots and requests persistent storage', async () => {
    const { files, root } = createMockOpfs();
    const persistMock = vi.fn().mockResolvedValue(true);

    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn().mockResolvedValue(root),
        persist: persistMock,
      },
    });

    const store = new LocalOpfsStore();
    const payload = new Uint8Array([1, 2, 3, 4]);
    await store.saveSnapshot(payload, SAMPLE_META);

    expect(persistMock).toHaveBeenCalledTimes(1);
    expect(files.size).toBeGreaterThan(0);

    const loaded = await store.loadSnapshot();
    expect(loaded).not.toBeNull();
    expect(Array.from(loaded!.bytes)).toEqual([1, 2, 3, 4]);
    expect(loaded!.metadata.sourceFileName).toBe('TestCatalog.lrcat');

    await store.clearSnapshot();
    expect(files.size).toBe(0);
  });

  it('ignores persistent storage rejection without failing saveSnapshot', async () => {
    const { root } = createMockOpfs();
    const persistMock = vi.fn().mockRejectedValue(new Error('Denied'));

    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn().mockResolvedValue(root),
        persist: persistMock,
      },
    });

    const store = new LocalOpfsStore();
    await expect(
      store.saveSnapshot(new Uint8Array([9, 8]), { ...SAMPLE_META, parquetBytes: 2 })
    ).resolves.toBeUndefined();
    expect(persistMock).toHaveBeenCalledTimes(1);
  });

  // Equal-sized data discriminates by identity, even if byte totals agree.
  const a = { bytes: new Uint8Array([1, 2, 3, 4]), metadata: SAMPLE_META };
  const b = {
    bytes: new Uint8Array([5, 6, 7, 8]),
    metadata: { ...SAMPLE_META, sourceFileName: 'B.lrcat', totalRows: 11, photoCount: 10 },
  };
  const reopen = () => new LocalOpfsStore().loadSnapshot();

  it('replaces a damaged index without reporting a failure after commit', async () => {
    vi.stubGlobal('navigator', { storage: {} });
    idb.records.set('active', 'damaged');
    await new LocalOpfsStore().saveSnapshot(b.bytes, b.metadata);
    expect(await reopen()).toEqual(b);
  });

  it.each(['close', 'metadata'] as const)(
    'restores all of B even if OPFS rejects a %s operation',
    async fault => {
      const { root, faults } = createMockOpfs();
      vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
      const store = new LocalOpfsStore();
      await store.saveSnapshot(a.bytes, a.metadata);
      faults[fault] = true;
      await store.saveSnapshot(b.bytes, b.metadata);
      expect(await reopen()).toEqual(b);
    }
  );

  it('rejects a truncated replacement before publishing it', async () => {
    const { root } = createMockOpfs();
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
    const store = new LocalOpfsStore();
    await store.saveSnapshot(a.bytes, a.metadata);
    await expect(store.saveSnapshot(b.bytes.subarray(1), b.metadata)).rejects.toThrow();
    expect(await reopen()).toEqual(a);
  });

  it('keeps the exact Parquet byte range in the IndexedDB fallback', async () => {
    vi.stubGlobal('navigator', { storage: {} });
    const store = new LocalOpfsStore();
    const backing = new Uint8Array([0, ...b.bytes, 0]);
    await store.saveSnapshot(backing.subarray(1, 5), b.metadata);
    expect(await reopen()).toEqual(b);
    await store.clearSnapshot();
    expect(await reopen()).toBeNull();
  });

  it.each([true, false])('keeps A if publishing B aborts (OPFS available: %s)', async opfs => {
    const { root, files } = createMockOpfs();
    vi.stubGlobal('navigator', { storage: opfs ? { getDirectory: async () => root } : {} });
    const store = new LocalOpfsStore();
    await store.saveSnapshot(a.bytes, a.metadata);
    const original = new Map(files);
    idb.abort = true;
    await expect(store.saveSnapshot(b.bytes, b.metadata)).rejects.toThrow();
    expect(await reopen()).toEqual(a);
    expect(files).toEqual(original);
  }, 1000);

  it('keeps A when both OPFS and the IndexedDB fallback fail', async () => {
    const { root, faults } = createMockOpfs();
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
    const store = new LocalOpfsStore();
    await store.saveSnapshot(a.bytes, a.metadata);
    faults.close = true;
    idb.abort = true;
    await expect(store.saveSnapshot(b.bytes, b.metadata)).rejects.toThrow();
    expect(await reopen()).toEqual(a);
  }, 1000);

  it('never revives an earlier IndexedDB fallback if OPFS access is later lost', async () => {
    const { root, faults } = createMockOpfs();
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
    const store = new LocalOpfsStore();
    faults.close = true;
    await store.saveSnapshot(a.bytes, a.metadata);
    expect(await reopen()).toEqual(a);
    faults.close = false;
    await store.saveSnapshot(b.bytes, b.metadata);
    expect(await reopen()).toEqual(b);
    vi.stubGlobal('navigator', { storage: {} });
    expect(await reopen()).toBeNull();
  });

  it('honours clear even if obsolete OPFS bytes cannot be removed', async () => {
    const { root, faults } = createMockOpfs();
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
    const store = new LocalOpfsStore();
    await store.saveSnapshot(a.bytes, a.metadata);
    faults.remove = true;
    await store.clearSnapshot();
    expect(await reopen()).toBeNull();
  });

  it('only removes abandoned OPFS files belonging to LRStat when clearing', async () => {
    const { root, files, faults } = createMockOpfs();
    const request = (_name: string, run: () => Promise<void>) => run();
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => root }, locks: { request } });
    const store = new LocalOpfsStore();
    files.set('unrelated.parquet', b.bytes);
    files.set('lrstat_snapshot_backup.parquet', a.bytes);
    files.set('lrstat_snapshot.parquet', a.bytes);
    files.set('lrstat_snapshot.meta.json', JSON.stringify(a.metadata));
    await store.saveSnapshot(a.bytes, a.metadata);
    faults.remove = true;
    await store.saveSnapshot(b.bytes, b.metadata);
    faults.remove = false;
    await store.clearSnapshot();
    expect([...files.keys()]).toEqual(['unrelated.parquet', 'lrstat_snapshot_backup.parquet']);
    expect(await reopen()).toBeNull();
  });

  it('keeps A if clearing the active record aborts', async () => {
    const { root } = createMockOpfs();
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
    const store = new LocalOpfsStore();
    await store.saveSnapshot(a.bytes, a.metadata);
    idb.abort = true;
    await expect(store.clearSnapshot()).rejects.toThrow();
    expect(await reopen()).toEqual(a);
  }, 1000);

  it('emits searching, found, and reading progress for non-streaming OPFS files', async () => {
    const { root } = createMockOpfs();

    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn().mockResolvedValue(root),
      },
    });

    const store = new LocalOpfsStore();
    const payload = new Uint8Array([1, 2, 3, 4]);
    await store.saveSnapshot(payload, SAMPLE_META);

    const events: SnapshotLoadProgress[] = [];
    const loaded = await store.loadSnapshot((ev) => events.push(ev));

    expect(loaded).not.toBeNull();
    expect(Array.from(loaded!.bytes)).toEqual([1, 2, 3, 4]);
    expect(events).toEqual([
      { phase: 'searching' },
      { phase: 'found', metadata: SAMPLE_META, bytesTotal: undefined },
      { phase: 'reading', metadata: SAMPLE_META, bytesLoaded: 4, bytesTotal: 4 },
    ]);
  });

  it('emits incremental reading progress and reassembles chunks for streaming OPFS files', async () => {
    const { root } = createMockOpfs({ streamingBinary: true });

    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: vi.fn().mockResolvedValue(root),
      },
    });

    const store = new LocalOpfsStore();
    const payload = new Uint8Array([10, 20, 30, 40, 50]);
    const meta = { ...SAMPLE_META, parquetBytes: payload.byteLength };
    await store.saveSnapshot(payload, meta);

    const events: SnapshotLoadProgress[] = [];
    const loaded = await store.loadSnapshot((ev) => events.push(ev));

    expect(loaded).not.toBeNull();
    expect(Array.from(loaded!.bytes)).toEqual([10, 20, 30, 40, 50]);
    expect(events).toEqual([
      { phase: 'searching' },
      { phase: 'found', metadata: meta, bytesTotal: 5 },
      { phase: 'reading', metadata: meta, bytesLoaded: 3, bytesTotal: 5 },
      { phase: 'reading', metadata: meta, bytesLoaded: 5, bytesTotal: 5 },
    ]);
  });
});
