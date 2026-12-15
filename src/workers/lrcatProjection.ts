export interface DevelopColumnAvailability {
  hasTable: boolean;
  hasDevelopAdjustmentsEx: boolean;
  hasGrayscale: boolean;
  hasIsHdrEditMode: boolean;
  hasMasks: boolean;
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
}

// wa-sqlite streams positional arrays. Define the output name, source and
// availability together so missing columns occupy NULL slots and normalization
// can index the reusable row buffer by name, without allocating per-photo maps.
type Expression = string | ((c: DevelopColumnAvailability) => string | false);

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
  folder: 'f.folder',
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
  baseName: 'f.baseName',
  focalLength35mm: c => c.focalLength35mmCol ? `e.${c.focalLength35mmCol}` : false,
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
 * - Never touches Adobe_imageDevelopSettings.text or Adobe_AdditionalMetadata.xmp overflow pages.
 */
export function buildMainPhotoQuery(devCols: DevelopColumnAvailability): string {
  const fields = photoColumnNames.map(name => {
    const source = projection[name];
    const expression = typeof source === 'string' ? source : source(devCols);
    return `${expression || 'NULL'} AS ${name}`;
  });

  const devJoin = devCols.hasTable
    ? 'LEFT JOIN Adobe_imageDevelopSettings d\n  ON d.id_local = i.developSettingsIDCache'
    : '';
  const dngJoin = devCols.hasDngMetadataTable
    ? 'LEFT JOIN AgHarvestedDNGMetadata dng\n  ON dng.image = i.id_local'
    : '';
  const damJoin = devCols.hasDevelopAdditionalTable
    ? 'LEFT JOIN AgDevelopAdditionalMetadata dam\n  ON dam.image = i.id_local'
    : '';

  return `
SELECT
  ${fields.join(',\n  ')}
FROM Adobe_images i
LEFT JOIN AgLibraryFile f ON f.id_local = i.rootFile
LEFT JOIN AgHarvestedExifMetadata e ON e.image = i.id_local
LEFT JOIN AgHarvestedIptcMetadata iptc ON iptc.image = i.id_local
${devJoin}
${dngJoin}
${damJoin}
`.trim();
}
