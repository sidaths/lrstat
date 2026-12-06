import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalOpfsStore } from '../snapshotStore';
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

function createMockOpfs() {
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
          return {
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
});
