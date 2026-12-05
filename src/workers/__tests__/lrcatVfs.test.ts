import { describe, it, expect } from 'vitest';
import * as VFS from 'wa-sqlite/src/VFS.js';
import { FileSliceVfs, type FileLike, type SyncFileSliceReader } from '../lrcatVfs';
import { buildMainPhotoQuery, normalizeCatalogRow, type CatalogLookups } from '../lrcatSql';

describe('FileSliceVfs', () => {
  it('supports 64-bit offsets past 4 GB and blocks sidecar/journal opens', () => {
    const VIRTUAL_SIZE = 12 * 1024 * 1024 * 1024; // 12 GB virtual size
    const TEST_OFFSET = 9 * 1024 * 1024 * 1024 + 12345; // > 4 GB offset
    const payload = new TextEncoder().encode('SHOTSTATS_64BIT_OK');

    const mockFile: FileLike = {
      size: VIRTUAL_SIZE,
      slice(start = 0, end = VIRTUAL_SIZE) {
        return {
          start,
          end,
          size: Math.max(0, end - start),
        } as unknown as Blob;
      },
    };

    const mockReader: SyncFileSliceReader = {
      readAsArrayBuffer(blob: Blob) {
        const { start, end } = blob as unknown as { start: number; end: number };
        const buf = new ArrayBuffer(end - start);
        const view = new Uint8Array(buf);
        for (let i = 0; i < payload.length; i++) {
          const pos = TEST_OFFSET + i;
          if (pos >= start && pos < end) {
            view[pos - start] = payload[i];
          }
        }
        return buf;
      },
    };

    const vfs = new FileSliceVfs(mockFile, mockReader, 'catalog.lrcat', 4096, 8);

    // Rejects -wal / -shm / -journal in xAccess and xOpen
    const accessRes = new DataView(new ArrayBuffer(4));
    vfs.xAccess('catalog.lrcat-wal', 0, accessRes);
    expect(accessRes.getInt32(0, true)).toBe(0);
    vfs.xAccess('catalog.lrcat', 0, accessRes);
    expect(accessRes.getInt32(0, true)).toBe(1);

    const outFlags = new DataView(new ArrayBuffer(4));
    expect(vfs.xOpen('catalog.lrcat-journal', 1, 0, outFlags)).toBe(VFS.SQLITE_CANTOPEN);
    expect(vfs.xOpen('catalog.lrcat', 2, 0, outFlags)).toBe(VFS.SQLITE_OK);

    // Reports full 64-bit file size
    const size64 = new DataView(new ArrayBuffer(8));
    vfs.xFileSize(2, size64);
    expect(size64.getBigInt64(0, true)).toBe(BigInt(VIRTUAL_SIZE));

    // Reads across >4 GB boundary accurately
    const readBuf = new Uint8Array(payload.length);
    expect(vfs.xRead(2, readBuf, TEST_OFFSET)).toBe(VFS.SQLITE_OK);
    expect(new TextDecoder().decode(readBuf)).toBe('SHOTSTATS_64BIT_OK');

    // Second read hits LRU cache (no extra disk reads)
    const before = vfs.getStats().bytesReadFromDisk;
    const readBuf2 = new Uint8Array(payload.length);
    expect(vfs.xRead(2, readBuf2, TEST_OFFSET)).toBe(VFS.SQLITE_OK);
    expect(vfs.getStats().bytesReadFromDisk).toBe(before);
  });
});

describe('lrcatSql normalization', () => {
  it('builds resilient main query and normalizes a catalog row with offline GPS fallback', () => {
    const sql = buildMainPhotoQuery({
      hasTable: true,
      hasDevelopAdjustmentsEx: true,
      hasGrayscale: true,
      hasIsHdrEditMode: false,
      hasMasks: true,
      hasAIMasks: false,
      hasCroppedWidth: true,
      hasCroppedHeight: true,
    });
    expect(sql).toContain('d.digest = i.developSettingsIDCache');
    expect(sql).toContain('NULL AS isHdrEditMode');
    expect(sql).not.toContain('d.text');

    const lookups: CatalogLookups = {
      cameras: new Map([[1, 'ILCE-1']]),
      cameraSNs: new Map([[1, 'SN123']]),
      lenses: new Map([[2, 'FE 24-70mm F2.8 GM II']]),
      countries: new Map(),
      isoCountryCodes: new Map(),
      states: new Map(),
      cities: new Map(),
      subLocations: new Map(),
      folders: new Map([[10, { pathFromRoot: '2026.01.17-26 Tenerife/2026-01-23/', rootFolderId: 5 }]]),
      rootFolders: new Map([[5, '2026']]),
      keywordsByImage: new Map([[100, ['Landscape', 'Travel']]]),
      collectionsByImage: new Map([[100, ['Portfolio']]]),
      faceCountsByImage: new Map([[100, 2]]),
      videoDurationsByImage: new Map(),
    };

    const row = [
      100, '2026-01-23T17:15:00', 'DNG', 4, 1, 'Winner', 8640, 5760, null,
      10, 1, 1, 2, 35, 2.970854, 7.965784, 100, 0, 1, 6.8404, 80.5168,
      null, null, null, null, null,
      1, 0, 0, 1, 0, 8000, 5333,
    ];

    const norm = normalizeCatalogRow(row, lookups, true);
    expect(norm.id).toBe(100);
    expect(norm.year).toBe(2026);
    expect(norm.aperture).toBe(2.8);
    expect(norm.shutter_label).toBe('1/250s');
    expect(norm.country_raw).toBe('Sri Lanka');
    expect(norm.location_source).toBe('offline_gps');
    expect(norm.shoot_name).toBe('2026.01.17-26 Tenerife');
    expect(norm.keywords).toEqual(['Landscape', 'Travel']);
    expect(norm.collections).toEqual(['Portfolio']);
    expect(norm.face_count).toBe(2);
    expect(norm.is_edited).toBe(true);
    expect(norm.has_masks).toBe(true);
  });
});
