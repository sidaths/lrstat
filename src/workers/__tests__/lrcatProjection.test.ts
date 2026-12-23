import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, expect, it } from 'vitest';
import * as SQLite from '@journeyapps/wa-sqlite';
import SQLiteESMFactory from '@journeyapps/wa-sqlite/dist/wa-sqlite.mjs';
import { buildMainPhotoQuery, type CatalogColumnAvailability } from '../lrcatProjection';

const fixture = readFileSync('scripts/fixtures/ingestion.sql', 'utf8');
let sqlite: ReturnType<typeof SQLite.Factory>;

beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve('@journeyapps/wa-sqlite/dist/wa-sqlite.wasm');
  sqlite = SQLite.Factory(await SQLiteESMFactory({ wasmBinary: readFileSync(wasm) }));
});

// Independent of the production projection. This is the exact SQLite row
// the worker should stream for image 11 in the browser ingestion fixture.
const expected = {
  id_local: 11, captureTime: '2024-12-31T23:30:00-05:00', fileFormat: 'DNG',
  rating: 0, pick: 1, colorLabels: null, fileWidth: 6000, fileHeight: 4000,
  masterImage: null, folder: 72, cameraModelRef: 31, cameraSNRef: 32, lensRef: 33,
  focalLength: 35, aperture: 4, shutterSpeed: -1, isoSpeedRating: 100,
  flashFired: 0, hasGPS: 1, gpsLatitude: 48.86, gpsLongitude: 2.35,
  countryRef: 41, isoCountryCodeRef: null, stateRef: null, cityRef: null, locationRef: null,
  hasDevelopAdjustmentsEx: 1, grayscale: null, isHdrEditMode: null, hasMasks: 0,
  maskTypeStatus: '11000000000000', hasAIMasks: 0,
  croppedWidth: null, croppedHeight: null, hasLensBlur: null,
  hasPointColor: null, hasRetouch: null, profileCorrections: null,
  removeChromaticAberration: null, processVersion: null, whiteBalance: null, aiEditStatus: null,
  isHDR: 1, isPano: null, hasEnhance: '001', baseName: 'IMG11-Edit', focalLength35mm: 52.5,
  orientation: 'BC', rootFile: 21, extension: 'dng', importHash: '700000000:fixture.dng:97531',
  assetFileSize: 5000000123, lastExportTime: '2001-01-01T00:00:02.250Z',
  xmpRowId: null,
  developSettingsText: null,
};

const available: CatalogColumnAvailability = {
  hasTable: true, hasDevelopAdjustmentsEx: true, hasGrayscale: false,
  hasIsHdrEditMode: false, hasMasks: true, hasMaskTypeStatus: true, hasAIMasks: true, hasLensBlur: false,
  hasPointColor: false, hasRetouch: false, hasProfileCorrections: false,
  hasRemoveChromaticAberration: false, hasProcessVersion: false, hasWhiteBalance: false,
  hasAiEditStatus: false, hasCroppedWidth: false, hasCroppedHeight: false,
  hasDngMetadataTable: true, hasDngIsHdr: true, hasDngIsPano: false,
  hasDevelopAdditionalTable: true, hasEnhanceCol: true,
  focalLength35mmCol: 'focalLengthIn35mmFilm',
  hasOrientation: true, hasSourceFileId: true, hasFileFolder: true, hasBaseName: true,
  hasFileExtension: true, hasImportHash: true, hasAssetFileSize: true, hasLastExportTimestamp: true,
};

async function query(columns: CatalogColumnAvailability, setup = '') {
  const db = await sqlite.open_v2(':memory:');
  try {
    await sqlite.exec(db, fixture + setup);
    const rows: unknown[][] = [];
    await sqlite.exec(db, buildMainPhotoQuery(columns), (row, names) => {
      expect(names).toEqual(Object.keys(expected));
      rows.push(row);
    });
    // Optional metadata must never drop scans or videos, or duplicate photos.
    const ids = rows.map(row => Number(row[0])).sort((a, b) => a - b);
    expect(ids).toEqual([11, 13, 29, 43, 51, 53, 55, 4294967307]);
    return rows.find(row => row[0] === 11);
  } finally {
    await sqlite.close(db);
  }
}

it('returns a stable column order with sparse Develop and DNG tables', async () => {
  expect(await query(available)).toEqual(Object.values(expected));
});

it('keeps the mask type slot when the column is absent', async () => {
  const row = await query({ ...available, hasMaskTypeStatus: false }, `
    ALTER TABLE Adobe_imageDevelopSettings DROP COLUMN maskTypeStatus;
  `);
  expect(row).toEqual(Object.values({ ...expected, maskTypeStatus: null }));
});

it('projects the current settings transiently within the size limit', async () => {
  const row = await query({ ...available, hasDevelopSettingsText: true }, `
    UPDATE Adobe_imageDevelopSettings SET text = 's = { Texture = 7 }' WHERE id_local = 91;
  `);
  expect(row).toEqual(Object.values({ ...expected, developSettingsText: 's = { Texture = 7 }' }));
});

it.each(["X'733D7B7D'", "printf('%0530000d', 0)", "'s = {}' || char(0) || 'trailing'"])(
  'excludes untrusted settings payload %s', async value => {
    const row = await query({ ...available, hasDevelopSettingsText: true }, `
      UPDATE Adobe_imageDevelopSettings SET text = ${value} WHERE id_local = 91;
    `);
    expect(row).toEqual(Object.values(expected));
  }
);

it.each(["X'3131303030303030303030303030'", "printf('%05000d', 0)",
  "'11000000000000' || char(0) || '0000000000000'"])('bounds the mask type projection for %s', async value => {
  const row = await query(available, `
    UPDATE Adobe_imageDevelopSettings SET maskTypeStatus = ${value} WHERE id_local = 91;
  `);
  expect(row).toEqual(Object.values({ ...expected, maskTypeStatus: null }));
});

it('projects only the unambiguous packet key, preserving 64-bit row IDs', async () => {
  const columns = { ...available, hasXmp: true };
  const setup = `
    DROP TABLE IF EXISTS Adobe_AdditionalMetadata;
    CREATE TABLE Adobe_AdditionalMetadata (image INTEGER, xmp BLOB);
    INSERT INTO Adobe_AdditionalMetadata (rowid, image, xmp) VALUES (9007199254740993, 11, NULL);
  `;
  expect(await query(columns, setup)).toEqual(Object.values({ ...expected, xmpRowId: 9007199254740993n }));
  expect(await query(columns, setup + 'INSERT INTO Adobe_AdditionalMetadata VALUES (11, NULL);'))
    .toEqual(Object.values(expected));
  expect(buildMainPhotoQuery(columns)).not.toMatch(/\bxmp\b/i);
});

it('keeps NULL slots when optional tables and native focal length are absent', async () => {
  const row = await query({
    ...available, hasTable: false, hasDngMetadataTable: false,
    hasDevelopAdditionalTable: false, focalLength35mmCol: null,
    hasOrientation: false, hasFileExtension: false, hasImportHash: false,
    hasAssetFileSize: false, hasLastExportTimestamp: false,
  }, `
    DROP TABLE Adobe_imageDevelopSettings;
    DROP TABLE AgHarvestedDNGMetadata;
    DROP TABLE AgDevelopAdditionalMetadata;
    DROP TABLE AgLibraryFileAssetMetadata;
    ALTER TABLE AgLibraryImageAttributes DROP COLUMN lastExportTimestamp;
    ALTER TABLE Adobe_images DROP COLUMN orientation;
    ALTER TABLE AgLibraryFile DROP COLUMN extension;
    ALTER TABLE AgLibraryFile DROP COLUMN importHash;
    ALTER TABLE AgHarvestedExifMetadata DROP COLUMN focalLengthIn35mmFilm;
  `);
  expect(row).toEqual(Object.values({
    ...expected, hasDevelopAdjustmentsEx: null, hasMasks: null, hasAIMasks: null,
    maskTypeStatus: null, isHDR: null, hasEnhance: null, focalLength35mm: null,
    orientation: null, extension: null, importHash: null, assetFileSize: null, lastExportTime: null,
  }));
});

it('keeps entries when legacy catalogs are missing the root file link', async () => {
  const row = await query({ ...available, hasSourceFileId: false }, `
    ALTER TABLE Adobe_images DROP COLUMN rootFile;
  `);
  expect(row).toEqual(Object.values({
    ...expected, rootFile: null, folder: null, baseName: null, extension: null,
    importHash: null, assetFileSize: null,
  }));
});

it('retains positions across Develop additions and the other native focal length spelling', async () => {
  const row = await query({
    ...available, hasCroppedWidth: true, hasCroppedHeight: true, hasProcessVersion: true,
    hasAiEditStatus: true, hasDngIsPano: true, focalLength35mmCol: 'focalLength35mm',
  }, `
    ALTER TABLE Adobe_imageDevelopSettings ADD COLUMN aiEditStatus DEFAULT '101';
    ALTER TABLE Adobe_imageDevelopSettings ADD COLUMN processVersion DEFAULT '15.4';
    ALTER TABLE Adobe_imageDevelopSettings ADD COLUMN croppedHeight DEFAULT 2000;
    ALTER TABLE Adobe_imageDevelopSettings ADD COLUMN croppedWidth DEFAULT 3000;
    ALTER TABLE AgHarvestedDNGMetadata ADD COLUMN isPano DEFAULT 0;
    ALTER TABLE AgHarvestedExifMetadata RENAME COLUMN focalLengthIn35mmFilm TO focalLength35mm;
  `);
  expect(row).toEqual(Object.values({
    ...expected, croppedWidth: 3000, croppedHeight: 2000, processVersion: '15.4',
    aiEditStatus: '101', isPano: 0,
  }));
});
