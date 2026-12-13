import SQLiteESMFactory from 'wa-sqlite/dist/wa-sqlite.mjs';
import sqliteWasmUrl from 'wa-sqlite/dist/wa-sqlite.wasm?url';
import * as SQLite from 'wa-sqlite/src/sqlite-api.js';
import {
  Bool,
  Field,
  Float64,
  Int32,
  List,
  Table,
  Utf8,
  makeBuilder,
  tableToIPC,
} from 'apache-arrow';
import { FileSliceVfs } from './lrcatVfs';
import { preloadCountryLookup } from '../lib/geoLookup';
import {
  LOOKUP_QUERIES,
  buildMainPhotoQuery,
  normalizeCatalogRow,
  type CatalogLookups,
  type DevelopColumnAvailability,
  type NormalizedPhotoRow,
} from './lrcatSql';
import type { IngestProgress } from '../types/photo';

export interface IngestWorkerRequest {
  type: 'ingest';
  file: File;
  enableOfflineGps: boolean;
}

export type IngestWorkerResponse =
  | { type: 'progress'; progress: IngestProgress }
  | {
      type: 'complete';
      ipcBuffer: ArrayBuffer;
      totalRows: number;
      photoCount: number;
      videoCount: number;
      withGpsCount: number;
      withoutGpsCount: number;
      lightroomLocationCount: number;
      offlineGpsFilled: number;
      bytesReadFromDisk: number;
      scanDurationMs: number;
      catalogDbVersion?: string;
    }
  | { type: 'error'; error: string };

function postProgress(progress: IngestProgress): void {
  self.postMessage({ type: 'progress', progress } satisfies IngestWorkerResponse);
}

async function queryRows(
  sqlite3: SQLite.SQLiteAPI,
  db: number,
  sql: string
): Promise<unknown[][]> {
  const rows: unknown[][] = [];
  for await (const stmt of sqlite3.statements(db, sql)) {
    const cols = sqlite3.column_count(stmt);
    while ((await sqlite3.step(stmt)) === SQLite.SQLITE_ROW) {
      const row = new Array<unknown>(cols);
      for (let c = 0; c < cols; c++) {
        row[c] = sqlite3.column(stmt, c);
      }
      rows.push(row);
    }
  }
  return rows;
}

async function tableExists(
  sqlite3: SQLite.SQLiteAPI,
  db: number,
  tableName: string
): Promise<boolean> {
  const rows = await queryRows(
    sqlite3,
    db,
    `SELECT 1 FROM sqlite_master WHERE type='table' AND name='${tableName}' LIMIT 1`
  );
  return rows.length > 0;
}

async function getDevelopColumns(
  sqlite3: SQLite.SQLiteAPI,
  db: number
): Promise<DevelopColumnAvailability> {
  const hasTable = await tableExists(sqlite3, db, 'Adobe_imageDevelopSettings');
  const hasDngMetadataTable = await tableExists(sqlite3, db, 'AgHarvestedDNGMetadata');
  const hasDevelopAdditionalTable = await tableExists(
    sqlite3,
    db,
    'AgDevelopAdditionalMetadata'
  );
  const hasExifTable = await tableExists(sqlite3, db, 'AgHarvestedExifMetadata');

  const devNames = new Set<string>();
  if (hasTable) {
    const cols = await queryRows(sqlite3, db, 'PRAGMA table_info(Adobe_imageDevelopSettings)');
    for (const r of cols) devNames.add(String(r[1]));
  }

  const dngNames = new Set<string>();
  if (hasDngMetadataTable) {
    const cols = await queryRows(sqlite3, db, 'PRAGMA table_info(AgHarvestedDNGMetadata)');
    for (const r of cols) dngNames.add(String(r[1]));
  }

  const damNames = new Set<string>();
  if (hasDevelopAdditionalTable) {
    const cols = await queryRows(sqlite3, db, 'PRAGMA table_info(AgDevelopAdditionalMetadata)');
    for (const r of cols) damNames.add(String(r[1]));
  }

  const exifNames = new Set<string>();
  if (hasExifTable) {
    const cols = await queryRows(sqlite3, db, 'PRAGMA table_info(AgHarvestedExifMetadata)');
    for (const r of cols) exifNames.add(String(r[1]));
  }
  const focalLength35mmCol = exifNames.has('focalLengthIn35mmFilm')
    ? 'focalLengthIn35mmFilm'
    : exifNames.has('focalLength35mm')
      ? 'focalLength35mm'
      : null;

  return {
    hasTable,
    hasDevelopAdjustmentsEx: devNames.has('hasDevelopAdjustmentsEx'),
    hasGrayscale: devNames.has('grayscale'),
    hasIsHdrEditMode: devNames.has('isHdrEditMode'),
    hasMasks: devNames.has('hasMasks'),
    hasAIMasks: devNames.has('hasAIMasks'),
    hasLensBlur: devNames.has('hasLensBlur'),
    hasPointColor: devNames.has('hasPointColor'),
    hasRetouch: devNames.has('hasRetouch'),
    hasProfileCorrections: devNames.has('profileCorrections'),
    hasRemoveChromaticAberration: devNames.has('removeChromaticAberration'),
    hasProcessVersion: devNames.has('processVersion'),
    hasWhiteBalance: devNames.has('whiteBalance'),
    hasAiEditStatus: devNames.has('aiEditStatus'),
    hasCroppedWidth: devNames.has('croppedWidth'),
    hasCroppedHeight: devNames.has('croppedHeight'),
    hasDngMetadataTable,
    hasDngIsHdr: dngNames.has('isHDR'),
    hasDngIsPano: dngNames.has('isPano'),
    hasDevelopAdditionalTable,
    hasEnhanceCol: damNames.has('hasEnhance'),
    focalLength35mmCol,
  };
}

function toStringMap(rows: unknown[][]): Map<number, string> {
  const m = new Map<number, string>();
  for (const r of rows) {
    if (r[0] !== null && r[1] !== null && r[1] !== undefined) {
      m.set(Number(r[0]), String(r[1]));
    }
  }
  return m;
}

async function loadCatalogLookups(
  sqlite3: SQLite.SQLiteAPI,
  db: number
): Promise<CatalogLookups> {
  const cameras = await queryRows(sqlite3, db, LOOKUP_QUERIES.cameras);
  const cameraSNs = await queryRows(sqlite3, db, LOOKUP_QUERIES.cameraSNs);
  const lenses = await queryRows(sqlite3, db, LOOKUP_QUERIES.lenses);
  const countries = await queryRows(sqlite3, db, LOOKUP_QUERIES.countries);
  const isoCountryCodes = await queryRows(sqlite3, db, LOOKUP_QUERIES.isoCountryCodes);
  const states = await queryRows(sqlite3, db, LOOKUP_QUERIES.states);
  const cities = await queryRows(sqlite3, db, LOOKUP_QUERIES.cities);
  const subLocations = await queryRows(sqlite3, db, LOOKUP_QUERIES.subLocations);
  const rootFolders = await queryRows(sqlite3, db, LOOKUP_QUERIES.rootFolders);
  const folderRows = await queryRows(sqlite3, db, LOOKUP_QUERIES.folders);

  const folders = new Map<number, { pathFromRoot: string; rootFolderId: number | null }>();
  for (const r of folderRows) {
    folders.set(Number(r[0]), {
      pathFromRoot: r[1] ? String(r[1]) : '',
      rootFolderId: r[2] !== null && r[2] !== undefined ? Number(r[2]) : null,
    });
  }

  const keywordsByImage = new Map<number, string[]>();
  if (
    (await tableExists(sqlite3, db, 'AgLibraryKeyword')) &&
    (await tableExists(sqlite3, db, 'AgLibraryKeywordImage'))
  ) {
    const kwNames = toStringMap(await queryRows(sqlite3, db, LOOKUP_QUERIES.keywords));
    const kwLinks = await queryRows(sqlite3, db, LOOKUP_QUERIES.keywordImages);
    for (const r of kwLinks) {
      const imgId = Number(r[0]);
      const kwName = kwNames.get(Number(r[1]));
      if (!kwName) continue;
      let list = keywordsByImage.get(imgId);
      if (!list) {
        list = [];
        keywordsByImage.set(imgId, list);
      }
      list.push(kwName);
    }
  }

  const collectionsByImage = new Map<number, string[]>();
  if (
    (await tableExists(sqlite3, db, 'AgLibraryCollection')) &&
    (await tableExists(sqlite3, db, 'AgLibraryCollectionImage'))
  ) {
    const colNames = toStringMap(await queryRows(sqlite3, db, LOOKUP_QUERIES.collections));
    const colLinks = await queryRows(sqlite3, db, LOOKUP_QUERIES.collectionImages);
    for (const r of colLinks) {
      const imgId = Number(r[0]);
      const colName = colNames.get(Number(r[1]));
      if (!colName) continue;
      let list = collectionsByImage.get(imgId);
      if (!list) {
        list = [];
        collectionsByImage.set(imgId, list);
      }
      list.push(colName);
    }
  }

  const faceCountsByImage = new Map<number, number>();
  if (await tableExists(sqlite3, db, 'AgLibraryFace')) {
    const faceRows = await queryRows(sqlite3, db, LOOKUP_QUERIES.faceCounts);
    for (const r of faceRows) {
      faceCountsByImage.set(Number(r[0]), Number(r[1] ?? 0));
    }
  }

  const videoDurationsByImage = new Map<number, number>();
  if (await tableExists(sqlite3, db, 'AgVideoInfo')) {
    const vidRows = await queryRows(sqlite3, db, LOOKUP_QUERIES.videoDurations);
    for (const r of vidRows) {
      if (r[1] !== null && r[1] !== undefined) {
        videoDurationsByImage.set(Number(r[0]), Number(r[1]));
      }
    }
  }

  return {
    cameras: toStringMap(cameras),
    cameraSNs: toStringMap(cameraSNs),
    lenses: toStringMap(lenses),
    countries: toStringMap(countries),
    isoCountryCodes: toStringMap(isoCountryCodes),
    states: toStringMap(states),
    cities: toStringMap(cities),
    subLocations: toStringMap(subLocations),
    folders,
    rootFolders: toStringMap(rootFolders),
    keywordsByImage,
    collectionsByImage,
    faceCountsByImage,
    videoDurationsByImage,
  };
}

function createPhotoArrowAccumulator(): {
  append: (r: NormalizedPhotoRow) => void;
  finish: () => Uint8Array;
} {
  const intNullable = () => makeBuilder({ type: new Int32(), nullValues: [null] });
  const floatNullable = () => makeBuilder({ type: new Float64(), nullValues: [null] });
  const utf8Nullable = () => makeBuilder({ type: new Utf8(), nullValues: [null] });
  const boolBuilder = () => makeBuilder({ type: new Bool() });
  const listUtf8Builder = () =>
    makeBuilder({
      type: new List(Field.new({ name: 'item', type: new Utf8() })),
    });

  const bId = intNullable();
  const bCaptureTime = utf8Nullable();
  const bYear = intNullable();
  const bMonth = intNullable();
  const bDay = intNullable();
  const bHour = intNullable();
  const bDayOfWeek = intNullable();
  const bDateValid = boolBuilder();
  const bCameraRaw = utf8Nullable();
  const bCameraSn = utf8Nullable();
  const bLensRaw = utf8Nullable();
  const bFocalLength = floatNullable();
  const bFocalBucket = utf8Nullable();
  const bFocalLength35mmRaw = floatNullable();
  const bAperture = floatNullable();
  const bApertureBucket = utf8Nullable();
  const bShutterSeconds = floatNullable();
  const bShutterLabel = utf8Nullable();
  const bShutterBucket = utf8Nullable();
  const bIso = intNullable();
  const bIsoBucket = utf8Nullable();
  const bFlashFired = boolBuilder();
  const bHasGps = boolBuilder();
  const bLat = floatNullable();
  const bLon = floatNullable();
  const bCountryRaw = utf8Nullable();
  const bIsoCountryCode = utf8Nullable();
  const bState = utf8Nullable();
  const bCity = utf8Nullable();
  const bSubLocation = utf8Nullable();
  const bLocationSource = utf8Nullable();
  const bRating = intNullable();
  const bPick = intNullable();
  const bColorLabel = utf8Nullable();
  const bFileFormat = utf8Nullable();
  const bIsVirtualCopy = boolBuilder();
  const bIsVideo = boolBuilder();
  const bVideoDuration = floatNullable();
  const bWidth = intNullable();
  const bHeight = intNullable();
  const bMegapixels = floatNullable();
  const bAspectRatio = floatNullable();
  const bOrientation = utf8Nullable();
  const bCropRatio = floatNullable();
  const bIsEdited = boolBuilder();
  const bEditState = utf8Nullable();
  const bIsCropped = boolBuilder();
  const bIsBw = boolBuilder();
  const bIsHdr = boolBuilder();
  const bHasMasks = boolBuilder();
  const bHasAiMasks = boolBuilder();
  const bHasPointColor = boolBuilder();
  const bHasLensBlur = boolBuilder();
  const bHasProfileCorrections = boolBuilder();
  const bHasCaRemoval = boolBuilder();
  const bProcessVersion = utf8Nullable();
  const bWhiteBalance = utf8Nullable();
  const bHasRetouch = boolBuilder();
  const bHasHeal = boolBuilder();
  const bHasClone = boolBuilder();
  const bHasContentAwareRemove = boolBuilder();
  const bHasGenerativeRemove = boolBuilder();
  const bIsHdrMerge = boolBuilder();
  const bIsPano = boolBuilder();
  const bIsAiDenoise = boolBuilder();
  const bIsSuperRes = boolBuilder();
  const bIsRawDetails = boolBuilder();
  const bIsExternalEdit = boolBuilder();
  const bFaceCount = intNullable();
  const bRootFolder = utf8Nullable();
  const bFolderPath = utf8Nullable();
  const bShootName = utf8Nullable();
  const bKeywords = listUtf8Builder();
  const bCollections = listUtf8Builder();

  return {
    append(r: NormalizedPhotoRow): void {
      bId.append(r.id);
      bCaptureTime.append(r.capture_time);
      bYear.append(r.year);
      bMonth.append(r.month);
      bDay.append(r.day);
      bHour.append(r.hour);
      bDayOfWeek.append(r.day_of_week);
      bDateValid.append(r.date_valid);
      bCameraRaw.append(r.camera_raw);
      bCameraSn.append(r.camera_sn);
      bLensRaw.append(r.lens_raw);
      bFocalLength.append(r.focal_length);
      bFocalBucket.append(r.focal_length_bucket);
      bFocalLength35mmRaw.append(r.focal_length_35mm_raw);
      bAperture.append(r.aperture);
      bApertureBucket.append(r.aperture_bucket);
      bShutterSeconds.append(r.shutter_seconds);
      bShutterLabel.append(r.shutter_label);
      bShutterBucket.append(r.shutter_bucket);
      bIso.append(r.iso);
      bIsoBucket.append(r.iso_bucket);
      bFlashFired.append(r.flash_fired);
      bHasGps.append(r.has_gps);
      bLat.append(r.lat);
      bLon.append(r.lon);
      bCountryRaw.append(r.country_raw);
      bIsoCountryCode.append(r.iso_country_code);
      bState.append(r.state);
      bCity.append(r.city);
      bSubLocation.append(r.sub_location);
      bLocationSource.append(r.location_source);
      bRating.append(r.rating);
      bPick.append(r.pick);
      bColorLabel.append(r.color_label);
      bFileFormat.append(r.file_format);
      bIsVirtualCopy.append(r.is_virtual_copy);
      bIsVideo.append(r.is_video);
      bVideoDuration.append(r.video_duration);
      bWidth.append(r.width);
      bHeight.append(r.height);
      bMegapixels.append(r.megapixels);
      bAspectRatio.append(r.aspect_ratio);
      bOrientation.append(r.orientation);
      bCropRatio.append(r.crop_ratio);
      bIsEdited.append(r.is_edited);
      bEditState.append(r.edit_state);
      bIsCropped.append(r.is_cropped);
      bIsBw.append(r.is_bw);
      bIsHdr.append(r.is_hdr);
      bHasMasks.append(r.has_masks);
      bHasAiMasks.append(r.has_ai_masks);
      bHasPointColor.append(r.has_point_color);
      bHasLensBlur.append(r.has_lens_blur);
      bHasProfileCorrections.append(r.has_profile_corrections);
      bHasCaRemoval.append(r.has_ca_removal);
      bProcessVersion.append(r.process_version);
      bWhiteBalance.append(r.white_balance);
      bHasRetouch.append(r.has_retouch);
      bHasHeal.append(r.has_heal);
      bHasClone.append(r.has_clone);
      bHasContentAwareRemove.append(r.has_content_aware_remove);
      bHasGenerativeRemove.append(r.has_generative_remove);
      bIsHdrMerge.append(r.is_hdr_merge);
      bIsPano.append(r.is_pano);
      bIsAiDenoise.append(r.is_ai_denoise);
      bIsSuperRes.append(r.is_super_res);
      bIsRawDetails.append(r.is_raw_details);
      bIsExternalEdit.append(r.is_external_edit);
      bFaceCount.append(r.face_count);
      bRootFolder.append(r.root_folder);
      bFolderPath.append(r.folder_path);
      bShootName.append(r.shoot_name);
      bKeywords.append(r.keywords);
      bCollections.append(r.collections);
    },
    finish(): Uint8Array {
      const table = new Table({
        id: bId.finish().toVector(),
        capture_time: bCaptureTime.finish().toVector(),
        year: bYear.finish().toVector(),
        month: bMonth.finish().toVector(),
        day: bDay.finish().toVector(),
        hour: bHour.finish().toVector(),
        day_of_week: bDayOfWeek.finish().toVector(),
        date_valid: bDateValid.finish().toVector(),
        camera_raw: bCameraRaw.finish().toVector(),
        camera_sn: bCameraSn.finish().toVector(),
        lens_raw: bLensRaw.finish().toVector(),
        focal_length: bFocalLength.finish().toVector(),
        focal_length_bucket: bFocalBucket.finish().toVector(),
        focal_length_35mm_raw: bFocalLength35mmRaw.finish().toVector(),
        aperture: bAperture.finish().toVector(),
        aperture_bucket: bApertureBucket.finish().toVector(),
        shutter_seconds: bShutterSeconds.finish().toVector(),
        shutter_label: bShutterLabel.finish().toVector(),
        shutter_bucket: bShutterBucket.finish().toVector(),
        iso: bIso.finish().toVector(),
        iso_bucket: bIsoBucket.finish().toVector(),
        flash_fired: bFlashFired.finish().toVector(),
        has_gps: bHasGps.finish().toVector(),
        lat: bLat.finish().toVector(),
        lon: bLon.finish().toVector(),
        country_raw: bCountryRaw.finish().toVector(),
        iso_country_code: bIsoCountryCode.finish().toVector(),
        state: bState.finish().toVector(),
        city: bCity.finish().toVector(),
        sub_location: bSubLocation.finish().toVector(),
        location_source: bLocationSource.finish().toVector(),
        rating: bRating.finish().toVector(),
        pick: bPick.finish().toVector(),
        color_label: bColorLabel.finish().toVector(),
        file_format: bFileFormat.finish().toVector(),
        is_virtual_copy: bIsVirtualCopy.finish().toVector(),
        is_video: bIsVideo.finish().toVector(),
        video_duration: bVideoDuration.finish().toVector(),
        width: bWidth.finish().toVector(),
        height: bHeight.finish().toVector(),
        megapixels: bMegapixels.finish().toVector(),
        aspect_ratio: bAspectRatio.finish().toVector(),
        orientation: bOrientation.finish().toVector(),
        crop_ratio: bCropRatio.finish().toVector(),
        is_edited: bIsEdited.finish().toVector(),
        edit_state: bEditState.finish().toVector(),
        is_cropped: bIsCropped.finish().toVector(),
        is_bw: bIsBw.finish().toVector(),
        is_hdr: bIsHdr.finish().toVector(),
        has_masks: bHasMasks.finish().toVector(),
        has_ai_masks: bHasAiMasks.finish().toVector(),
        has_point_color: bHasPointColor.finish().toVector(),
        has_lens_blur: bHasLensBlur.finish().toVector(),
        has_profile_corrections: bHasProfileCorrections.finish().toVector(),
        has_ca_removal: bHasCaRemoval.finish().toVector(),
        process_version: bProcessVersion.finish().toVector(),
        white_balance: bWhiteBalance.finish().toVector(),
        has_retouch: bHasRetouch.finish().toVector(),
        has_heal: bHasHeal.finish().toVector(),
        has_clone: bHasClone.finish().toVector(),
        has_content_aware_remove: bHasContentAwareRemove.finish().toVector(),
        has_generative_remove: bHasGenerativeRemove.finish().toVector(),
        is_hdr_merge: bIsHdrMerge.finish().toVector(),
        is_pano: bIsPano.finish().toVector(),
        is_ai_denoise: bIsAiDenoise.finish().toVector(),
        is_super_res: bIsSuperRes.finish().toVector(),
        is_raw_details: bIsRawDetails.finish().toVector(),
        is_external_edit: bIsExternalEdit.finish().toVector(),
        face_count: bFaceCount.finish().toVector(),
        root_folder: bRootFolder.finish().toVector(),
        folder_path: bFolderPath.finish().toVector(),
        shoot_name: bShootName.finish().toVector(),
        keywords: bKeywords.finish().toVector(),
        collections: bCollections.finish().toVector(),
      });

      return tableToIPC(table, 'stream');
    },
  };
}

async function runIngest(file: File, enableOfflineGps: boolean): Promise<void> {
  const startedAt = performance.now();
  postProgress({
    stage: 'opening',
    percent: 5,
    message: `Opening ${file.name} (${(file.size / (1024 * 1024 * 1024)).toFixed(2)} GB) read-only...`,
  });

  const module = await SQLiteESMFactory({
    locateFile: (path: string) => (path.endsWith('.wasm') ? sqliteWasmUrl : path),
  });
  const sqlite3 = SQLite.Factory(module);

  const reader = new FileReaderSync();
  const catalogName = 'catalog.lrcat';
  const vfs = new FileSliceVfs(file, reader, catalogName);
  sqlite3.vfs_register(vfs, true);

  let db: number | null = null;
  try {
    db = await sqlite3.open_v2(catalogName, SQLite.SQLITE_OPEN_READONLY, vfs.name);
    await sqlite3.exec(db, 'PRAGMA temp_store = MEMORY;');
    await sqlite3.exec(db, 'PRAGMA cache_size = -32768;');

    let catalogDbVersion: string | undefined;
    if (await tableExists(sqlite3, db, 'Adobe_variablesTable')) {
      const verRows = await queryRows(
        sqlite3,
        db,
        "SELECT value FROM Adobe_variablesTable WHERE name='Adobe_DBVersion' LIMIT 1"
      );
      if (verRows[0]?.[0] !== undefined && verRows[0]?.[0] !== null) {
        catalogDbVersion = String(verRows[0][0]);
      }
    }

    const countRows = await queryRows(sqlite3, db, 'SELECT COUNT(*) FROM Adobe_images');
    const totalRows = Number(countRows[0]?.[0] ?? 0);

    postProgress({
      stage: 'reading_lookups',
      percent: 18,
      message: `Reading camera, lens, location, keyword, and collection lookups (${totalRows.toLocaleString()} items)...`,
      totalRows,
    });

    const lookups = await loadCatalogLookups(sqlite3, db);
    const devCols = await getDevelopColumns(sqlite3, db);
    const mainSql = buildMainPhotoQuery(devCols);

    if (enableOfflineGps) {
      postProgress({
        stage: 'reading_lookups',
        percent: 28,
        message: 'Loading offline 10m world country boundaries...',
        totalRows,
      });
      await preloadCountryLookup();
    }

    postProgress({
      stage: 'querying_photos',
      percent: 32,
      message: 'Streaming metadata from Lightroom catalog B-tree pages...',
      rowsProcessed: 0,
      totalRows,
    });

    const arrowAcc = createPhotoArrowAccumulator();
    let idx = 0;
    let photoCount = 0;
    let videoCount = 0;
    let withGpsCount = 0;
    let lightroomLocationCount = 0;
    let offlineGpsFilled = 0;

    for await (const stmt of sqlite3.statements(db, mainSql)) {
      const cols = sqlite3.column_count(stmt);
      const raw = new Array<unknown>(cols);
      while ((await sqlite3.step(stmt)) === SQLite.SQLITE_ROW) {
        for (let c = 0; c < cols; c++) {
          raw[c] = sqlite3.column(stmt, c);
        }
        const rec = normalizeCatalogRow(raw, lookups, enableOfflineGps);
        arrowAcc.append(rec);
        idx++;
        if (rec.is_video) videoCount++;
        else photoCount++;
        if (rec.has_gps) withGpsCount++;
        if (rec.location_source === 'lightroom') lightroomLocationCount++;
        else if (rec.location_source === 'offline_gps') offlineGpsFilled++;

        if (idx % 10000 === 0) {
          const pct = Math.min(82, 32 + Math.round((idx / Math.max(1, totalRows)) * 50));
          postProgress({
            stage: 'normalizing',
            percent: pct,
            message: `Processed ${idx.toLocaleString()} / ${totalRows.toLocaleString()} items...`,
            rowsProcessed: idx,
            totalRows,
          });
        }
      }
    }

    postProgress({
      stage: 'building_parquet',
      percent: 88,
      message: `Serializing ${idx.toLocaleString()} records into Arrow IPC...`,
      rowsProcessed: idx,
      totalRows: idx,
    });

    const ipcBytes = arrowAcc.finish();
    const stats = vfs.getStats();
    const transferBuf =
      ipcBytes.buffer instanceof ArrayBuffer &&
      ipcBytes.byteOffset === 0 &&
      ipcBytes.byteLength === ipcBytes.buffer.byteLength
        ? ipcBytes.buffer
        : ipcBytes.slice().buffer;

    self.postMessage(
      {
        type: 'complete',
        ipcBuffer: transferBuf,
        totalRows: idx,
        photoCount,
        videoCount,
        withGpsCount,
        withoutGpsCount: idx - withGpsCount,
        lightroomLocationCount,
        offlineGpsFilled,
        bytesReadFromDisk: stats.bytesReadFromDisk,
        scanDurationMs: Math.max(1, Math.round(performance.now() - startedAt)),
        catalogDbVersion,
      } satisfies IngestWorkerResponse,
      [transferBuf]
    );
  } finally {
    if (db !== null) {
      try {
        await sqlite3.close(db);
      } catch {
        // Ignore close errors so original ingestion errors are preserved
      }
    }
  }
}

self.onmessage = (event: MessageEvent<IngestWorkerRequest>) => {
  if (event.data?.type === 'ingest') {
    runIngest(event.data.file, event.data.enableOfflineGps).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      self.postMessage({ type: 'error', error: msg } satisfies IngestWorkerResponse);
    });
  }
};
