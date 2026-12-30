import * as SQLite from '@journeyapps/wa-sqlite';
import SQLiteESMFactory from '@journeyapps/wa-sqlite/dist/wa-sqlite.mjs';
import sqliteWasmUrl from '@journeyapps/wa-sqlite/dist/wa-sqlite.wasm?url';
import { createPhotoArrowAccumulator } from './photoArrow';
import { FileSliceVfs } from './lrcatVfs';
import { readCatalogId } from '../lib/catalogIdentity';
import { preloadCountryLookup } from '../lib/geoLookup';
import {
  buildMainPhotoQuery,
  columnIndex,
  DEVELOP_HISTORY_COLUMNS,
  DEVELOP_HISTORY_SQL,
  DEVELOP_HISTORY_TABLE,
  type CatalogColumnAvailability,
} from './lrcatProjection';
import { createDevelopHistoryAccumulator } from './developHistory';
import { createXmpQueue } from './xmpQueue';
import type { NormalizedPhotoRow } from './photoSchema';
import { createXmpReader, XMP_TABLE } from './xmpReader';
import { LOOKUP_QUERIES, normalizeCatalogRow, parseVideoDuration, type CatalogLookups } from './lrcatSql';
import type { IngestProgress } from '../types/photo';

type SQLiteApi = ReturnType<typeof SQLite.Factory>;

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
      catalogId?: string;
    }
  | { type: 'error'; error: string };

function postProgress(progress: IngestProgress): void {
  self.postMessage({ type: 'progress', progress } satisfies IngestWorkerResponse);
}

async function queryRows(
  sqlite3: SQLiteApi,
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
  sqlite3: SQLiteApi,
  db: number,
  tableName: string
): Promise<boolean> {
  const rows = await queryRows(
    sqlite3,
    db,
    `SELECT 1 FROM sqlite_master WHERE type='table' AND name='${tableName}' COLLATE NOCASE LIMIT 1`
  );
  return rows.length > 0;
}

async function columnNames(sqlite3: SQLiteApi, db: number, table: string) {
  const rows = await queryRows(sqlite3, db, `PRAGMA table_info(${table})`);
  return new Set(rows.map(row => String(row[1]).toLowerCase()));
}

async function getCatalogColumns(
  sqlite3: SQLiteApi,
  db: number
): Promise<CatalogColumnAvailability> {
  const devNames = await columnNames(sqlite3, db, 'Adobe_imageDevelopSettings');
  const dngNames = await columnNames(sqlite3, db, 'AgHarvestedDNGMetadata');
  const damNames = await columnNames(sqlite3, db, 'AgDevelopAdditionalMetadata');
  const exifNames = await columnNames(sqlite3, db, 'AgHarvestedExifMetadata');
  const imageNames = await columnNames(sqlite3, db, 'Adobe_images');
  const fileNames = await columnNames(sqlite3, db, 'AgLibraryFile');
  const assetNames = await columnNames(sqlite3, db, 'AgLibraryFileAssetMetadata');
  const attributeNames = await columnNames(sqlite3, db, 'AgLibraryImageAttributes');
  const xmpNames = await columnNames(sqlite3, db, XMP_TABLE);
  // Incremental I/O requires an ordinary rowid table and an unshadowed key.
  const hasXmp = xmpNames.has('image') && xmpNames.has('xmp') && !xmpNames.has('_rowid_') &&
    (await queryRows(sqlite3, db, `SELECT 1 FROM pragma_table_list
      WHERE schema = 'main' AND name = '${XMP_TABLE}' COLLATE NOCASE AND type = 'table' AND wr = 0`)).length > 0;

  const focalLength35mmCol = exifNames.has('focallengthin35mmfilm')
    ? 'focalLengthIn35mmFilm'
    : exifNames.has('focallength35mm')
      ? 'focalLength35mm'
      : null;

  return {
    hasTable: devNames.has('id_local') && imageNames.has('developsettingsidcache'),
    hasDevelopAdjustmentsEx: devNames.has('hasdevelopadjustmentsex'),
    hasGrayscale: devNames.has('grayscale'),
    hasIsHdrEditMode: devNames.has('ishdreditmode'),
    hasMasks: devNames.has('hasmasks'),
    hasMaskTypeStatus: devNames.has('masktypestatus'),
    hasDevelopSettingsText: devNames.has('text'),
    hasAIMasks: devNames.has('hasaimasks'),
    hasLensBlur: devNames.has('haslensblur'),
    hasPointColor: devNames.has('haspointcolor'),
    hasRetouch: devNames.has('hasretouch'),
    hasProfileCorrections: devNames.has('profilecorrections'),
    hasRemoveChromaticAberration: devNames.has('removechromaticaberration'),
    hasProcessVersion: devNames.has('processversion'),
    hasWhiteBalance: devNames.has('whitebalance'),
    hasAiEditStatus: devNames.has('aieditstatus'),
    hasCroppedWidth: devNames.has('croppedwidth'),
    hasCroppedHeight: devNames.has('croppedheight'),
    hasDngMetadataTable: dngNames.has('image'),
    hasDngIsHdr: dngNames.has('ishdr'),
    hasDngIsPano: dngNames.has('ispano'),
    hasDevelopAdditionalTable: damNames.has('image'),
    hasEnhanceCol: damNames.has('hasenhance'),
    focalLength35mmCol,
    hasOrientation: imageNames.has('orientation'),
    hasSourceFileId: imageNames.has('rootfile'),
    hasFileFolder: fileNames.has('id_local') && fileNames.has('folder'),
    hasBaseName: fileNames.has('id_local') && fileNames.has('basename'),
    hasFileExtension: fileNames.has('id_local') && fileNames.has('extension'),
    hasImportHash: fileNames.has('id_local') && fileNames.has('importhash'),
    hasAssetFileSize: assetNames.has('fileid') && assetNames.has('filesize'),
    hasLastExportTimestamp: attributeNames.has('image') && attributeNames.has('lastexporttimestamp'),
    hasXmp,
  };
}

async function loadDevelopHistory(sqlite3: SQLiteApi, db: number, totalRows: number) {
  if (!await tableExists(sqlite3, db, DEVELOP_HISTORY_TABLE)) return null;
  const columns = await columnNames(sqlite3, db, DEVELOP_HISTORY_TABLE);
  if (!DEVELOP_HISTORY_COLUMNS.every(column => columns.has(column))) return null;

  postProgress({
    stage: 'reading_lookups',
    percent: null,
    message: 'Summarizing Develop history…',
    totalRows,
  });
  const history = createDevelopHistoryAccumulator();
  let steps = 0;
  for await (const stmt of sqlite3.statements(db, DEVELOP_HISTORY_SQL)) {
    while ((await sqlite3.step(stmt)) === SQLite.SQLITE_ROW) {
      history.append(
        Number(sqlite3.column(stmt, 0)),
        sqlite3.column(stmt, 1),
        sqlite3.column(stmt, 2),
        sqlite3.column(stmt, 3) === 1
      );
      if (++steps % 50000 === 0) {
        postProgress({
          stage: 'reading_lookups',
          percent: null,
          message: `Summarized ${steps.toLocaleString()} Develop steps…`,
          totalRows,
        });
      }
    }
  }
  history.finish();
  return history;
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

// Traverse the same SQLite result in order without retaining its link rows.
async function readImageMemberships(
  sqlite3: SQLiteApi,
  db: number,
  sql: string,
  names: ReadonlyMap<number, string>
): Promise<Map<number, string[]>> {
  const byImage = new Map<number, string[]>();
  for await (const stmt of sqlite3.statements(db, sql)) {
    while ((await sqlite3.step(stmt)) === SQLite.SQLITE_ROW) {
      const name = names.get(Number(sqlite3.column(stmt, 1)));
      if (!name) continue;
      const imgId = Number(sqlite3.column(stmt, 0));
      const list = byImage.get(imgId);
      if (list) list.push(name);
      else byImage.set(imgId, [name]);
    }
  }
  return byImage;
}

async function loadCatalogLookups(
  sqlite3: SQLiteApi,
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

  let keywordsByImage = new Map<number, string[]>();
  if (
    (await tableExists(sqlite3, db, 'AgLibraryKeyword')) &&
    (await tableExists(sqlite3, db, 'AgLibraryKeywordImage'))
  ) {
    const names = toStringMap(await queryRows(sqlite3, db, LOOKUP_QUERIES.keywords));
    keywordsByImage = await readImageMemberships(sqlite3, db, LOOKUP_QUERIES.keywordImages, names);
  }

  let collectionsByImage = new Map<number, string[]>();
  if (
    (await tableExists(sqlite3, db, 'AgLibraryCollection')) &&
    (await tableExists(sqlite3, db, 'AgLibraryCollectionImage'))
  ) {
    const names = toStringMap(await queryRows(sqlite3, db, LOOKUP_QUERIES.collections));
    collectionsByImage = await readImageMemberships(sqlite3, db, LOOKUP_QUERIES.collectionImages, names);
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
    for (const [image, duration] of vidRows) {
      const seconds = parseVideoDuration(duration);
      if (seconds !== null) videoDurationsByImage.set(Number(image), seconds);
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

async function runIngest(file: File, enableOfflineGps: boolean): Promise<void> {
  const startedAt = performance.now();
  postProgress({
    stage: 'opening',
    percent: null,
    message: 'Opening the Lightroom database read-only…',
  });

  const module = await SQLiteESMFactory({
    locateFile: (path: string) => (path.endsWith('.wasm') ? sqliteWasmUrl : path),
  });
  const sqlite3 = SQLite.Factory(module);

  const reader = new FileReaderSync();
  const catalogName = 'catalog.lrcat';
  const vfs = new FileSliceVfs(module, file, reader, catalogName);
  sqlite3.vfs_register(vfs, true);

  let db: number | null = null;
  let queue: ReturnType<typeof createXmpQueue> | undefined;
  let xmp: ReturnType<typeof createXmpReader> | undefined;
  try {
    db = await sqlite3.open_v2(catalogName, SQLite.SQLITE_OPEN_READONLY, vfs.name);
    await sqlite3.exec(db, 'PRAGMA temp_store = MEMORY;');
    await sqlite3.exec(db, 'PRAGMA cache_size = -32768;');

    let catalogDbVersion: string | undefined;
    let catalogId: string | undefined;
    if (await tableExists(sqlite3, db, 'Adobe_variablesTable')) {
      catalogId = await readCatalogId(queryRows.bind(null, sqlite3, db));
      const verRows = await queryRows(
        sqlite3,
        db,
        "SELECT value FROM Adobe_variablesTable WHERE name='Adobe_DBVersion' LIMIT 1"
      );
      if (verRows[0]?.[0] !== undefined && verRows[0]?.[0] !== null) {
        catalogDbVersion = String(verRows[0][0]);
      }
    }

    postProgress({ stage: 'opening', percent: null, message: 'Counting catalog items…' });
    const countRows = await queryRows(sqlite3, db, 'SELECT COUNT(*) FROM Adobe_images');
    const totalRows = Number(countRows[0]?.[0] ?? 0);

    postProgress({
      stage: 'reading_lookups',
      percent: null,
      message: 'Reading gear, location, keyword and collection tables…',
      totalRows,
    });

    const lookups = await loadCatalogLookups(sqlite3, db);
    const catalogColumns = await getCatalogColumns(sqlite3, db);
    const mainSql = buildMainPhotoQuery(catalogColumns);
    if (catalogColumns.hasXmp) xmp = createXmpReader(module, db);
    let history = await loadDevelopHistory(sqlite3, db, totalRows);

    if (enableOfflineGps) {
      postProgress({
        stage: 'reading_lookups',
        percent: null,
        message: 'Loading offline country boundaries…',
        totalRows,
      });
      await preloadCountryLookup();
    }

    const scanMessage = xmp
      ? 'Reading photo and video metadata, including XMP…'
      : 'Reading photo and video metadata…';
    postProgress({
      stage: 'querying_photos',
      percent: totalRows > 0 ? 0 : null,
      message: scanMessage,
      rowsProcessed: 0,
      totalRows,
    });

    // Column presence preserves export metadata coverage across Parquet
    // round-trips. An available source can have no recorded exports.
    const arrowAcc = createPhotoArrowAccumulator(catalogColumns.hasLastExportTimestamp);
    let idx = 0;
    let photoCount = 0;
    let videoCount = 0;
    let withGpsCount = 0;
    let lightroomLocationCount = 0;
    let offlineGpsFilled = 0;
    const scanStartedAt = performance.now();
    let lastReport = scanStartedAt;
    let nextReportCheck = 256;
    let timedPhotos = 0;
    let editSeconds = 0;

    function append(rec: NormalizedPhotoRow) {
      arrowAcc.append(rec);
      idx++;
      if (rec.is_video) videoCount++;
      else photoCount++;
      if (rec.has_gps) withGpsCount++;
      if (rec.location_source === 'lightroom') lightroomLocationCount++;
      else if (rec.location_source !== 'none') offlineGpsFilled++;

      // Use the existing per-photo estimate, including virtual copies in
      // the scan. Dashboard filters apply only after publication.
      if (rec.develop_history_seconds_120 !== null) {
        timedPhotos++;
        editSeconds += rec.develop_history_seconds_120;
      }
      if (idx >= nextReportCheck) {
        nextReportCheck = idx + 256;
        const now = performance.now();
        if (now - lastReport >= 500) {
          lastReport = now;
          postProgress({
            stage: 'querying_photos',
            percent: totalRows > 0 ? Math.min(100, idx / totalRows * 100) : null,
            message: scanMessage,
            rowsProcessed: idx,
            totalRows,
            scanElapsedMs: now - scanStartedAt,
            editEstimate: timedPhotos ? { photos: timedPhotos, seconds: editSeconds } : undefined,
            scanStats: { photoCount, videoCount, withGpsCount },
          });
        }
      }
    }

    if (xmp) queue = createXmpQueue(totalRows, append);
    for await (const stmt of sqlite3.statements(db, mainSql)) {
      const cols = sqlite3.column_count(stmt);
      const raw = new Array<unknown>(cols);
      while ((await sqlite3.step(stmt)) === SQLite.SQLITE_ROW) {
        for (let c = 0; c < cols; c++) {
          raw[c] = sqlite3.column(stmt, c);
        }
        const rec = normalizeCatalogRow(raw, lookups, enableOfflineGps);
        // Settings are transient, including while waiting for XMP decoding.
        raw[columnIndex.developSettingsText] = null;
        if (history && !rec.is_video) Object.assign(rec, history.forPhoto(rec.id));
        if (xmp && queue) {
          const key = raw[columnIndex.xmpRowId];
          const packet = typeof key === 'number' || typeof key === 'bigint' ? xmp.read(key) : null;
          const pending = queue.push(rec, packet);
          if (pending) await pending;
        } else {
          append(rec);
        }
      }
    }

    await queue?.finish();
    queue?.dispose();
    queue = undefined;

    // Arrow owns the normalized values now. Release the lookup before
    // allocating the final transferable IPC buffer.
    history = null;
    postProgress({
      stage: 'building_parquet',
      percent: null,
      message: 'Preparing the scanned metadata for analytics…',
      rowsProcessed: idx,
      totalRows: idx,
      scanStats: { photoCount, videoCount, withGpsCount },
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
        catalogId,
      } satisfies IngestWorkerResponse,
      [transferBuf]
    );
  } finally {
    queue?.dispose();
    xmp?.dispose();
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
