import { describe, it, expect } from 'vitest';
import * as VFS from 'wa-sqlite/src/VFS.js';
import { FileSliceVfs, type FileLike, type SyncFileSliceReader } from '../lrcatVfs';
import { buildMainPhotoQuery } from '../lrcatProjection';
import { normalizeCatalogRow, type CatalogLookups } from '../lrcatSql';
import { catalogRow } from './catalogRow';
import { preloadTestCountryLookup } from '../../lib/__tests__/atlasFixture';

describe('FileSliceVfs', () => {
  it('supports 64-bit offsets past 4 GB and blocks sidecar/journal opens', () => {
    const VIRTUAL_SIZE = 12 * 1024 * 1024 * 1024; // 12 GB virtual size
    const TEST_OFFSET = 9 * 1024 * 1024 * 1024 + 12345; // > 4 GB offset
    const payload = new TextEncoder().encode('LRSTAT_64BIT_OK');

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
    expect(new TextDecoder().decode(readBuf)).toBe('LRSTAT_64BIT_OK');

    // Second read hits LRU cache (no extra disk reads)
    const before = vfs.getStats().bytesReadFromDisk;
    const readBuf2 = new Uint8Array(payload.length);
    expect(vfs.xRead(2, readBuf2, TEST_OFFSET)).toBe(VFS.SQLITE_OK);
    expect(vfs.getStats().bytesReadFromDisk).toBe(before);
  });
});

describe('lrcatSql normalization', () => {
  const fileColumns = {
    hasOrientation: true, hasSourceFileId: true, hasFileFolder: true, hasBaseName: true,
    hasFileExtension: false, hasImportHash: false, hasAssetFileSize: false, hasLastExportTimestamp: false,
  };

  it('builds resilient main query and normalizes a catalog row with offline GPS, merge, AI, and retouch flags', async () => {
    await preloadTestCountryLookup();
    const sql = buildMainPhotoQuery({
      ...fileColumns,
      hasTable: true,
      hasDevelopAdjustmentsEx: true,
      hasGrayscale: true,
      hasIsHdrEditMode: false,
      hasMasks: true,
      hasAIMasks: false,
      hasLensBlur: true,
      hasPointColor: true,
      hasRetouch: true,
      hasProfileCorrections: true,
      hasRemoveChromaticAberration: true,
      hasProcessVersion: true,
      hasWhiteBalance: true,
      hasAiEditStatus: true,
      hasCroppedWidth: true,
      hasCroppedHeight: true,
      hasDngMetadataTable: true,
      hasDngIsHdr: true,
      hasDngIsPano: true,
      hasDevelopAdditionalTable: true,
      hasEnhanceCol: true,
    });
    expect(sql).toContain('d.id_local = i.developSettingsIDCache');
    expect(sql).toContain('AgHarvestedDNGMetadata');
    expect(sql).toContain('AgDevelopAdditionalMetadata');
    expect(sql).toContain('NULL AS isHdrEditMode');
    expect(sql).toContain('NULL AS focalLength35mm');
    expect(sql).not.toContain('d.text');

    const sqlWith35 = buildMainPhotoQuery({
      ...fileColumns,
      hasTable: false,
      hasDevelopAdjustmentsEx: false,
      hasGrayscale: false,
      hasIsHdrEditMode: false,
      hasMasks: false,
      hasAIMasks: false,
      hasLensBlur: false,
      hasPointColor: false,
      hasRetouch: false,
      hasProfileCorrections: false,
      hasRemoveChromaticAberration: false,
      hasProcessVersion: false,
      hasWhiteBalance: false,
      hasAiEditStatus: false,
      hasCroppedWidth: false,
      hasCroppedHeight: false,
      hasDngMetadataTable: false,
      hasDngIsHdr: false,
      hasDngIsPano: false,
      hasDevelopAdditionalTable: false,
      hasEnhanceCol: false,
      focalLength35mmCol: 'focalLengthIn35mmFilm',
    });
    expect(sqlWith35).toContain('e.focalLengthIn35mmFilm AS focalLength35mm');

    const lookups: CatalogLookups = {
      cameras: new Map([[1, 'ILCE-1']]),
      cameraSNs: new Map([[1, 'SN123']]),
      lenses: new Map([[2, 'FE 24-70mm F2.8 GM II']]),
      countries: new Map(),
      isoCountryCodes: new Map(),
      states: new Map(),
      cities: new Map(),
      subLocations: new Map(),
      folders: new Map([[10, { pathFromRoot: '2026.05.02-04 Field trip/2026-05-03/', rootFolderId: 5 }]]),
      rootFolders: new Map([[5, '2026']]),
      keywordsByImage: new Map([[100, ['Landscape', 'Travel']]]),
      collectionsByImage: new Map([[100, ['Portfolio']]]),
      faceCountsByImage: new Map([[100, 2]]),
      videoDurationsByImage: new Map(),
    };

    const fields = {
      id_local: 100, captureTime: '2026-05-03T12:00:00', fileFormat: 'DNG',
      rating: 4, pick: 1, colorLabels: 'Winner', fileWidth: 8640, fileHeight: 5760,
      folder: 10, cameraModelRef: 1, cameraSNRef: 1, lensRef: 2, focalLength: 35,
      aperture: 2.970854, shutterSpeed: 7.965784, isoSpeedRating: 100, flashFired: 0,
      hasGPS: 1, gpsLatitude: 7.5, gpsLongitude: 80.5,
      hasDevelopAdjustmentsEx: 1, grayscale: 0, isHdrEditMode: 0, hasMasks: 1,
      hasAIMasks: 0, croppedWidth: 8000, croppedHeight: 5333, hasLensBlur: 0,
      hasPointColor: 1, hasRetouch: '10101', profileCorrections: 1,
      removeChromaticAberration: 1, processVersion: '15.4', whiteBalance: 'Custom',
      aiEditStatus: '001000000000010', isHDR: 1, isPano: 1, hasEnhance: '101',
      baseName: 'Sample-HDR-Pano-Enhanced-NR-Edit',
    };

    const norm = normalizeCatalogRow(catalogRow(fields), lookups, true);
    expect(norm.id).toBe(100);
    expect(norm.year).toBe(2026);
    expect(norm.aperture).toBe(2.8);
    expect(norm.shutter_label).toBe('1/250s');
    expect(norm.country_raw).toBe('Sri Lanka');
    expect(norm.location_source).toBe('gps_polygon');
    expect(norm.shoot_name).toBe('2026.05.02-04 Field trip');
    expect(norm.keywords).toEqual(['Landscape', 'Travel']);
    expect(norm.collections).toEqual(['Portfolio']);
    expect(norm.face_count).toBe(2);
    expect(norm.is_edited).toBe(true);
    expect(norm.edit_state).toBe('Adjusted');
    expect(norm.is_cropped).toBe(true);
    expect(norm.has_masks).toBe(true);
    expect(norm.has_point_color).toBe(true);
    expect(norm.has_retouch).toBe(true);
    expect(norm.has_heal).toBe(true);
    expect(norm.has_generative_remove).toBe(true);
    expect(norm.has_content_aware_remove).toBe(false);
    expect(norm.process_version).toBe('15.4');
    expect(norm.white_balance).toBe('Custom');
    expect(norm.is_hdr_merge).toBe(true);
    expect(norm.is_pano).toBe(true);
    expect(norm.is_ai_denoise).toBe(true);
    expect(norm.is_external_edit).toBe(true);
    expect(norm.focal_length).toBe(35);
    expect(norm.focal_length_35mm_raw).toBeNull();

    const rowWithNative35 = catalogRow({ ...fields, focalLength35mm: 52.5 });
    const normWithNative35 = normalizeCatalogRow(rowWithNative35, lookups, true);
    expect(normWithNative35.focal_length_35mm_raw).toBe(52.5);
  });
});
