import { MAX_HISTORY_NAME_LENGTH } from './developHistory';
import { MAX_DEVELOP_SETTINGS_BYTES } from './developSettings';

export const DEVELOP_HISTORY_TABLE = 'Adobe_libraryImageDevelopHistoryStep';
export const DEVELOP_HISTORY_COLUMNS = ['image', 'datecreated', 'id_local', 'name'];

// A single chronological scan of narrow scalar fields. Do not project the
// Develop state text or other payloads, and bound the name crossing the WASM
// boundary. The extra character lets the classifier reject truncated names.
export const DEVELOP_HISTORY_SQL = `
SELECT i.id_local,
       CASE WHEN typeof(h.dateCreated) IN ('integer', 'real') THEN CAST(h.dateCreated AS REAL) END AS eventDate,
       CASE WHEN typeof(h.name) = 'text' THEN substr(h.name, 1, ${MAX_HISTORY_NAME_LENGTH + 1}) END,
       COALESCE(UPPER(TRIM(i.fileFormat)) = 'VIDEO', 0)
FROM ${DEVELOP_HISTORY_TABLE} h NOT INDEXED
CROSS JOIN Adobe_images i ON i.id_local = h.image
ORDER BY eventDate, h.id_local
`;

export interface CatalogColumnAvailability {
  hasTable: boolean;
  hasDevelopAdjustmentsEx: boolean;
  hasGrayscale: boolean;
  hasIsHdrEditMode: boolean;
  hasMasks: boolean;
  hasMaskTypeStatus: boolean;
  hasDevelopSettingsText?: boolean;
  hasAIMasks: boolean;
  hasLensBlur: boolean;
  hasPointColor: boolean;
  hasRetouch: boolean;
  hasProfileCorrections: boolean;
  hasRemoveChromaticAberration: boolean;
  hasProcessVersion: boolean;
  hasWhiteBalance: boolean;
  hasAiEditStatus: boolean;
  hasCroppedWidth: boolean;
  hasCroppedHeight: boolean;
  hasDngMetadataTable: boolean;
  hasDngIsHdr: boolean;
  hasDngIsPano: boolean;
  hasDevelopAdditionalTable: boolean;
  hasEnhanceCol: boolean;
  focalLength35mmCol?: 'focalLengthIn35mmFilm' | 'focalLength35mm' | null;
  hasOrientation: boolean;
  hasSourceFileId: boolean;
  hasFileFolder: boolean;
  hasBaseName: boolean;
  hasFileExtension: boolean;
  hasImportHash: boolean;
  hasAssetFileSize: boolean;
  hasLastExportTimestamp: boolean;
  hasXmp?: boolean;
}

// wa-sqlite streams positional arrays. Define the output name, source and
// availability together so missing columns occupy NULL slots and normalization
// can index the reusable row buffer by name, without allocating per-photo maps.
type Expression = string | ((c: CatalogColumnAvailability) => string | false);

const projection = {
  id_local: 'i.id_local',
  captureTime: 'i.captureTime',
  fileFormat: 'i.fileFormat',
  rating: 'i.rating',
  pick: 'i.pick',
  colorLabels: 'i.colorLabels',
  fileWidth: 'i.fileWidth',
  fileHeight: 'i.fileHeight',
  masterImage: 'i.masterImage',
  folder: c => c.hasSourceFileId && c.hasFileFolder && 'f.folder',
  cameraModelRef: 'e.cameraModelRef',
  cameraSNRef: 'e.cameraSNRef',
  lensRef: 'e.lensRef',
  focalLength: 'e.focalLength',
  aperture: 'e.aperture',
  shutterSpeed: 'e.shutterSpeed',
  isoSpeedRating: 'e.isoSpeedRating',
  flashFired: 'e.flashFired',
  hasGPS: 'e.hasGPS',
  gpsLatitude: 'e.gpsLatitude',
  gpsLongitude: 'e.gpsLongitude',
  countryRef: 'iptc.countryRef',
  isoCountryCodeRef: 'iptc.isoCountryCodeRef',
  stateRef: 'iptc.stateRef',
  cityRef: 'iptc.cityRef',
  locationRef: 'iptc.locationRef',
  hasDevelopAdjustmentsEx: c => c.hasTable && c.hasDevelopAdjustmentsEx && 'd.hasDevelopAdjustmentsEx',
  grayscale: c => c.hasTable && c.hasGrayscale && 'd.grayscale',
  isHdrEditMode: c => c.hasTable && c.hasIsHdrEditMode && 'd.isHdrEditMode',
  hasMasks: c => c.hasTable && c.hasMasks && 'd.hasMasks',
  // Only transfer short text candidates. Account for UTF-8 and UTF-16 SQLite
  // catalogs, and reject NULs before SQLite's UTF-8 reader can truncate them.
  maskTypeStatus: c => c.hasTable && c.hasMaskTypeStatus && `CASE
    WHEN typeof(d.maskTypeStatus) = 'text'
     AND octet_length(d.maskTypeStatus) IN (14, 28)
     AND instr(d.maskTypeStatus, char(0)) = 0
    THEN d.maskTypeStatus END`,
  hasAIMasks: c => c.hasTable && c.hasAIMasks && 'd.hasAIMasks',
  croppedWidth: c => c.hasTable && c.hasCroppedWidth && 'd.croppedWidth',
  croppedHeight: c => c.hasTable && c.hasCroppedHeight && 'd.croppedHeight',
  hasLensBlur: c => c.hasTable && c.hasLensBlur && 'd.hasLensBlur',
  hasPointColor: c => c.hasTable && c.hasPointColor && 'd.hasPointColor',
  hasRetouch: c => c.hasTable && c.hasRetouch && 'd.hasRetouch',
  profileCorrections: c => c.hasTable && c.hasProfileCorrections && 'd.profileCorrections',
  removeChromaticAberration: c => c.hasTable && c.hasRemoveChromaticAberration && 'd.removeChromaticAberration',
  processVersion: c => c.hasTable && c.hasProcessVersion && 'd.processVersion',
  whiteBalance: c => c.hasTable && c.hasWhiteBalance && 'd.whiteBalance',
  aiEditStatus: c => c.hasTable && c.hasAiEditStatus && 'd.aiEditStatus',
  isHDR: c => c.hasDngMetadataTable && c.hasDngIsHdr && 'dng.isHDR',
  isPano: c => c.hasDngMetadataTable && c.hasDngIsPano && 'dng.isPano',
  hasEnhance: c => c.hasDevelopAdditionalTable && c.hasEnhanceCol && 'dam.hasEnhance',
  baseName: c => c.hasSourceFileId && c.hasBaseName && 'f.baseName',
  focalLength35mm: c => c.focalLength35mmCol ? `e.${c.focalLength35mmCol}` : false,
  orientation: c => c.hasOrientation && 'i.orientation',
  rootFile: c => c.hasSourceFileId && 'i.rootFile',
  extension: c => c.hasSourceFileId && c.hasFileExtension && 'f.extension',
  importHash: c => c.hasSourceFileId && c.hasImportHash && 'f.importHash',
  assetFileSize: c => c.hasSourceFileId && c.hasAssetFileSize && 'asset.fileSize',
  lastExportTime: c => c.hasLastExportTimestamp && 'attributes.lastExportTime',
  xmpRowId: c => !!c.hasXmp && 'packet.packetId',
  // Transfer only one size-checked still record at a time. octet_length can
  // use the SQLite record header to reject large TEXT values before loading
  // the string. A NUL would truncate wa-sqlite's UTF-8 string conversion.
  developSettingsText: c => !!c.hasDevelopSettingsText && c.hasTable && `CASE
    WHEN UPPER(TRIM(i.fileFormat)) IS NOT 'VIDEO' AND typeof(d.text) = 'text'
     AND octet_length(d.text) BETWEEN 1 AND ${MAX_DEVELOP_SETTINGS_BYTES}
    THEN CASE WHEN instr(d.text, char(0)) = 0 THEN d.text END END`,
} satisfies Record<string, Expression>;

type PhotoColumn = keyof typeof projection;
export const photoColumnNames = Object.keys(projection) as readonly PhotoColumn[];
export const columnIndex = Object.fromEntries(
  photoColumnNames.map((name, index) => [name, index])
) as Readonly<Record<PhotoColumn, number>>;

/**
 * Builds the main metadata extraction query.
 * - LEFT JOINs everywhere so videos, scans, and manual lenses are never dropped.
 * - Joins Adobe_imageDevelopSettings 1:1 via d.id_local = i.developSettingsIDCache.
 * - Joins AgHarvestedDNGMetadata (HDR/Pano merge) and AgDevelopAdditionalMetadata (Enhance).
 * - Transfers bounded settings transiently and excludes the full XMP payload.
 */
export function buildMainPhotoQuery(cols: CatalogColumnAvailability): string {
  const fields = photoColumnNames.map(name => {
    const source = projection[name];
    const expression = typeof source === 'string' ? source : source(cols);
    return `${expression || 'NULL'} AS ${name}`;
  });

  const devJoin = cols.hasTable
    ? 'LEFT JOIN Adobe_imageDevelopSettings d\n  ON d.id_local = i.developSettingsIDCache'
    : '';
  const dngJoin = cols.hasDngMetadataTable
    ? 'LEFT JOIN AgHarvestedDNGMetadata dng\n  ON dng.image = i.id_local'
    : '';
  const damJoin = cols.hasDevelopAdditionalTable
    ? 'LEFT JOIN AgDevelopAdditionalMetadata dam\n  ON dam.image = i.id_local'
    : '';
  const fileJoin = cols.hasSourceFileId &&
    (cols.hasFileFolder || cols.hasBaseName || cols.hasFileExtension || cols.hasImportHash)
    ? 'LEFT JOIN AgLibraryFile f ON f.id_local = i.rootFile'
    : '';
  // Both optional tables can contain repeated keys. Reduce each to a single
  // row, keeping the largest valid recorded size and the latest valid export.
  // Exclude reals beyond the exact integer range and reject clamped text casts.
  const assetJoin = cols.hasSourceFileId && cols.hasAssetFileSize ? `LEFT JOIN (
  SELECT fileId, MAX(CAST(fileSize AS INTEGER)) AS fileSize
  FROM AgLibraryFileAssetMetadata
  WHERE CAST(fileSize AS INTEGER) > 0 AND (
    typeof(fileSize) = 'integer'
    OR (typeof(fileSize) = 'real' AND fileSize < 9007199254740992 AND fileSize = CAST(fileSize AS INTEGER))
    OR (typeof(fileSize) = 'text' AND CAST(CAST(fileSize AS INTEGER) AS TEXT) = ltrim(fileSize, '0'))
  )
  GROUP BY fileId
) asset ON asset.fileId = i.rootFile` : '';
  // Lightroom stores seconds since 2001-01-01 UTC. strftime also rejects
  // timestamps beyond the supported calendar range before MAX is applied.
  const attributesJoin = cols.hasLastExportTimestamp ? `LEFT JOIN (
  SELECT image, MAX(strftime('%Y-%m-%dT%H:%M:%fZ', lastExportTimestamp + 978307200, 'unixepoch')) AS lastExportTime
  FROM AgLibraryImageAttributes
  WHERE typeof(lastExportTimestamp) IN ('integer', 'real') AND lastExportTimestamp > 0
  GROUP BY image
) attributes ON attributes.image = i.id_local` : '';
  // Only join the row key. SQLite can use Lightroom's covering image index
  // without visiting the packet. Multiple packets make attribution ambiguous.
  const packetJoin = cols.hasXmp ? `LEFT JOIN (
  SELECT image, MIN(_rowid_) AS packetId
  FROM Adobe_AdditionalMetadata
  WHERE typeof(image) = 'integer'
  GROUP BY image HAVING COUNT(*) = 1
) packet ON packet.image = i.id_local` : '';

  return `
SELECT
  ${fields.join(',\n  ')}
FROM Adobe_images i
${fileJoin}
LEFT JOIN AgHarvestedExifMetadata e ON e.image = i.id_local
LEFT JOIN AgHarvestedIptcMetadata iptc ON iptc.image = i.id_local
${devJoin}
${dngJoin}
${damJoin}
${assetJoin}
${attributesJoin}
${packetJoin}
`.trim();
}
