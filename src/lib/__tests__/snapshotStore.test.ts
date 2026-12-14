import { afterEach, describe, expect, it, vi } from 'vitest';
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

function createMockOpfs(options?: { streamingBinary?: boolean }) {
  const files = new Map<string, string | Uint8Array>();

  const root = {
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      if (!opts?.create && !files.has(name)) {
        throw new Error(`Not found: ${name}`);
      }
      return {
        async createWritable() {
          return {
            async write(data: BufferSource | string) {
              if (typeof data === 'string') {
                files.set(name, data);
              } else if (data instanceof Uint8Array) {
                files.set(name, new Uint8Array(data));
              } else {
                const view = data as ArrayBufferView;
                files.set(
                  name,
                  new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
                );
              }
            },
            async close() {},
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
      files.delete(name);
    },
  };

  return { files, root };
}

describe('LocalOpfsStore', () => {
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
    expect(files.size).toBe(2);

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
      store.saveSnapshot(new Uint8Array([9, 8]), SAMPLE_META)
    ).resolves.toBeUndefined();
    expect(persistMock).toHaveBeenCalledTimes(1);
  });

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
