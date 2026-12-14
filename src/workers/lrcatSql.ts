/**
 * Pure SQL definitions and normalization helpers for reading Lightroom Classic (.lrcat) catalogs.
 * Kept free of Web Worker / DOM globals so it can be unit-tested in Node as well as in the worker.
 */

import {
  bucketAperture,
  bucketFocalLength,
  bucketIso,
  bucketShutter,
  classifyOrientation,
  decodeApexAperture,
  decodeApexShutter,
  extractShootName,
  formatShutterLabel,
  parseCaptureTime,
} from '../lib/exifFormat';
import { lookupCountryMatch } from '../lib/geoLookup';
import type { LocationSource } from '../types/photo';

export interface CatalogLookups {
  cameras: Map<number, string>;
  cameraSNs: Map<number, string>;
  lenses: Map<number, string>;
  countries: Map<number, string>;
  isoCountryCodes: Map<number, string>;
  states: Map<number, string>;
  cities: Map<number, string>;
  subLocations: Map<number, string>;
  folders: Map<number, { pathFromRoot: string; rootFolderId: number | null }>;
  rootFolders: Map<number, string>;
  keywordsByImage: Map<number, string[]>;
  collectionsByImage: Map<number, string[]>;
  faceCountsByImage: Map<number, number>;
  videoDurationsByImage: Map<number, number>;
}

export const LOOKUP_QUERIES = {
  cameras: 'SELECT id_local, value FROM AgInternedExifCameraModel',
  cameraSNs: 'SELECT id_local, value FROM AgInternedExifCameraSN',
  lenses: 'SELECT id_local, value FROM AgInternedExifLens',
  countries: 'SELECT id_local, value FROM AgInternedIptcCountry',
  isoCountryCodes: 'SELECT id_local, value FROM AgInternedIptcIsoCountryCode',
  states: 'SELECT id_local, value FROM AgInternedIptcState',
  cities: 'SELECT id_local, value FROM AgInternedIptcCity',
  subLocations: 'SELECT id_local, value FROM AgInternedIptcLocation',
  rootFolders: 'SELECT id_local, name FROM AgLibraryRootFolder',
  folders: 'SELECT id_local, pathFromRoot, rootFolder FROM AgLibraryFolder',
  keywords: 'SELECT id_local, name FROM AgLibraryKeyword',
  keywordImages: 'SELECT image, tag FROM AgLibraryKeywordImage',
  collections: 'SELECT id_local, name FROM AgLibraryCollection',
  collectionImages: 'SELECT image, collection FROM AgLibraryCollectionImage',
  faceCounts: 'SELECT image, COUNT(*) FROM AgLibraryFace GROUP BY image',
  videoDurations: 'SELECT image, duration FROM AgVideoInfo',
} as const;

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
  focalLength35mmCol?: string | null;
}

/**
 * Builds the main metadata extraction query.
 * - LEFT JOINs everywhere so videos, scans, and manual lenses are never dropped.
 * - Joins Adobe_imageDevelopSettings 1:1 via d.id_local = i.developSettingsIDCache.
 * - Joins AgHarvestedDNGMetadata (HDR/Pano merge) and AgDevelopAdditionalMetadata (Enhance).
 * - Never touches Adobe_imageDevelopSettings.text or Adobe_AdditionalMetadata.xmp overflow pages.
 */
export function buildMainPhotoQuery(devCols: DevelopColumnAvailability): string {
  const devSelect = devCols.hasTable
    ? [
        devCols.hasDevelopAdjustmentsEx ? 'd.hasDevelopAdjustmentsEx' : 'NULL AS hasDevelopAdjustmentsEx',
        devCols.hasGrayscale ? 'd.grayscale' : 'NULL AS grayscale',
        devCols.hasIsHdrEditMode ? 'd.isHdrEditMode' : 'NULL AS isHdrEditMode',
        devCols.hasMasks ? 'd.hasMasks' : 'NULL AS hasMasks',
        devCols.hasAIMasks ? 'd.hasAIMasks' : 'NULL AS hasAIMasks',
        devCols.hasCroppedWidth ? 'd.croppedWidth' : 'NULL AS croppedWidth',
        devCols.hasCroppedHeight ? 'd.croppedHeight' : 'NULL AS croppedHeight',
        devCols.hasLensBlur ? 'd.hasLensBlur' : 'NULL AS hasLensBlur',
        devCols.hasPointColor ? 'd.hasPointColor' : 'NULL AS hasPointColor',
        devCols.hasRetouch ? 'd.hasRetouch' : 'NULL AS hasRetouch',
        devCols.hasProfileCorrections ? 'd.profileCorrections' : 'NULL AS profileCorrections',
        devCols.hasRemoveChromaticAberration ? 'd.removeChromaticAberration' : 'NULL AS removeChromaticAberration',
        devCols.hasProcessVersion ? 'd.processVersion' : 'NULL AS processVersion',
        devCols.hasWhiteBalance ? 'd.whiteBalance' : 'NULL AS whiteBalance',
        devCols.hasAiEditStatus ? 'd.aiEditStatus' : 'NULL AS aiEditStatus',
      ].join(',\n  ')
    : [
        'NULL AS hasDevelopAdjustmentsEx',
        'NULL AS grayscale',
        'NULL AS isHdrEditMode',
        'NULL AS hasMasks',
        'NULL AS hasAIMasks',
        'NULL AS croppedWidth',
        'NULL AS croppedHeight',
        'NULL AS hasLensBlur',
        'NULL AS hasPointColor',
        'NULL AS hasRetouch',
        'NULL AS profileCorrections',
        'NULL AS removeChromaticAberration',
        'NULL AS processVersion',
        'NULL AS whiteBalance',
        'NULL AS aiEditStatus',
      ].join(',\n  ');

  const dngSelect = devCols.hasDngMetadataTable
    ? [
        devCols.hasDngIsHdr ? 'dng.isHDR' : 'NULL AS isHDR',
        devCols.hasDngIsPano ? 'dng.isPano' : 'NULL AS isPano',
      ].join(',\n  ')
    : ['NULL AS isHDR', 'NULL AS isPano'].join(',\n  ');

  const enhanceSelect =
    devCols.hasDevelopAdditionalTable && devCols.hasEnhanceCol
      ? 'dam.hasEnhance'
      : 'NULL AS hasEnhance';

  const fl35Select = devCols.focalLength35mmCol
    ? `e.${devCols.focalLength35mmCol} AS focalLength35mm`
    : 'NULL AS focalLength35mm';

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
  i.id_local,
  i.captureTime,
  i.fileFormat,
  i.rating,
  i.pick,
  i.colorLabels,
  i.fileWidth,
  i.fileHeight,
  i.masterImage,
  f.folder,
  e.cameraModelRef,
  e.cameraSNRef,
  e.lensRef,
  e.focalLength,
  e.aperture,
  e.shutterSpeed,
  e.isoSpeedRating,
  e.flashFired,
  e.hasGPS,
  e.gpsLatitude,
  e.gpsLongitude,
  iptc.countryRef,
  iptc.isoCountryCodeRef,
  iptc.stateRef,
  iptc.cityRef,
  iptc.locationRef,
  ${devSelect},
  ${dngSelect},
  ${enhanceSelect},
  f.baseName,
  ${fl35Select}
FROM Adobe_images i
LEFT JOIN AgLibraryFile f ON f.id_local = i.rootFile
LEFT JOIN AgHarvestedExifMetadata e ON e.image = i.id_local
LEFT JOIN AgHarvestedIptcMetadata iptc ON iptc.image = i.id_local
${devJoin}
${dngJoin}
${damJoin}
`.trim();
}

export interface NormalizedPhotoRow {
  id: number;
  capture_time: string | null;
  year: number | null;
  month: number | null;
  day: number | null;
  hour: number | null;
  day_of_week: number | null;
  date_valid: boolean;
  camera_raw: string;
  camera_sn: string;
  lens_raw: string;
  focal_length: number | null;
  focal_length_bucket: string;
  focal_length_35mm_raw: number | null;
  aperture: number | null;
  aperture_bucket: string;
  shutter_seconds: number | null;
  shutter_label: string;
  shutter_bucket: string;
  iso: number | null;
  iso_bucket: string;
  flash_fired: boolean;
  has_gps: boolean;
  lat: number | null;
  lon: number | null;
  country_raw: string;
  iso_country_code: string;
  state: string;
  city: string;
  sub_location: string;
  location_source: LocationSource;
  rating: number;
  pick: number;
  color_label: string;
  file_format: string;
  is_virtual_copy: boolean;
  is_video: boolean;
  video_duration: number | null;
  width: number | null;
  height: number | null;
  megapixels: number | null;
  aspect_ratio: number | null;
  orientation: string;
  crop_ratio: number | null;
  is_edited: boolean;
  edit_state: 'Adjusted' | 'Reset' | 'Untouched';
  is_cropped: boolean;
  is_bw: boolean;
  is_hdr: boolean;
  has_masks: boolean;
  has_ai_masks: boolean;
  has_point_color: boolean;
  has_lens_blur: boolean;
  has_profile_corrections: boolean;
  has_ca_removal: boolean;
  process_version: string;
  white_balance: string;
  has_retouch: boolean;
  has_heal: boolean;
  has_clone: boolean;
  has_content_aware_remove: boolean;
  has_generative_remove: boolean;
  is_hdr_merge: boolean;
  is_pano: boolean;
  is_ai_denoise: boolean;
  is_super_res: boolean;
  is_raw_details: boolean;
  is_external_edit: boolean;
  face_count: number;
  root_folder: string;
  folder_path: string;
  shoot_name: string;
  keywords: string[];
  collections: string[];
}

function asNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function asStr(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

export function normalizeCatalogRow(
  row: unknown[],
  lookups: CatalogLookups,
  enableOfflineGps: boolean
): NormalizedPhotoRow {
  const id = Number(row[0]);
  const parsedTime = parseCaptureTime(row[1] as string | null);
  const fileFormat = asStr(row[2]) || 'UNKNOWN';
  const ratingRaw = asNum(row[3]);
  const rating = ratingRaw !== null ? Math.max(0, Math.min(5, Math.round(ratingRaw))) : 0;
  const pickRaw = asNum(row[4]);
  const pick = pickRaw !== null ? Math.round(pickRaw) : 0;
  const colorLabel = asStr(row[5]);

  const widthRaw = asNum(row[6]);
  const heightRaw = asNum(row[7]);
  const width = widthRaw !== null && widthRaw > 0 ? Math.round(widthRaw) : null;
  const height = heightRaw !== null && heightRaw > 0 ? Math.round(heightRaw) : null;
  const isVirtualCopy = row[8] !== null && row[8] !== undefined;

  const folderId = asNum(row[9]);
  const folderEntry = folderId !== null ? lookups.folders.get(folderId) : undefined;
  const rootFolder =
    folderEntry?.rootFolderId !== null && folderEntry?.rootFolderId !== undefined
      ? lookups.rootFolders.get(folderEntry.rootFolderId) ?? ''
      : '';
  const folderPath = folderEntry?.pathFromRoot ?? '';
  const shootName = extractShootName(rootFolder, folderPath);

  const cameraRef = asNum(row[10]);
  const cameraSnRef = asNum(row[11]);
  const lensRef = asNum(row[12]);
  const cameraRaw = (cameraRef !== null ? lookups.cameras.get(cameraRef) : undefined) || 'Unknown';
  const cameraSn = (cameraSnRef !== null ? lookups.cameraSNs.get(cameraSnRef) : undefined) || '';
  const lensRaw = (lensRef !== null ? lookups.lenses.get(lensRef) : undefined) || 'Unknown';

  const focalRaw = asNum(row[13]);
  const focalLength = focalRaw !== null && focalRaw > 0 ? Math.round(focalRaw * 10) / 10 : null;
  const focal35Raw = asNum(row[45]);
  const focalLength35mmRaw =
    focal35Raw !== null && focal35Raw > 0 ? Math.round(focal35Raw * 10) / 10 : null;
  const aperture = decodeApexAperture(asNum(row[14]));
  const shutterSeconds = decodeApexShutter(asNum(row[15]));
  const isoRaw = asNum(row[16]);
  const iso = isoRaw !== null && isoRaw > 0 ? Math.round(isoRaw) : null;
  const flashFired = Number(row[17] ?? 0) === 1;

  const lat = asNum(row[19]);
  const lon = asNum(row[20]);
  const hasGps =
    lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 &&
    (Number(row[18] ?? 0) === 1 || Math.abs(lat) > 1e-6 || Math.abs(lon) > 1e-6);

  const countryRef = asNum(row[21]);
  const isoCountryRef = asNum(row[22]);
  const stateRef = asNum(row[23]);
  const cityRef = asNum(row[24]);
  const subLocationRef = asNum(row[25]);

  let countryRaw = (countryRef !== null ? lookups.countries.get(countryRef) : undefined) || '';
  const isoCountryCode = (isoCountryRef !== null ? lookups.isoCountryCodes.get(isoCountryRef) : undefined) || '';
  const state = (stateRef !== null ? lookups.states.get(stateRef) : undefined) || '';
  const city = (cityRef !== null ? lookups.cities.get(cityRef) : undefined) || '';
  const subLocation = (subLocationRef !== null ? lookups.subLocations.get(subLocationRef) : undefined) || '';

  let locationSource: LocationSource = 'none';
  if (countryRaw) {
    locationSource = 'lightroom';
  } else if (enableOfflineGps && hasGps && lat !== null && lon !== null) {
    const inferred = lookupCountryMatch(lat, lon);
    if (inferred) {
      countryRaw = inferred.country;
      locationSource = inferred.source === 'polygon' ? 'gps_polygon' : 'gps_coastal';
    }
  }
  if (locationSource === 'none' && (state || city || subLocation)) {
    locationSource = 'lightroom';
  }
  if (!countryRaw) {
    countryRaw = 'Unknown';
  }

  const devEx = asNum(row[26]);
  const isEdited = devEx === 1;
  const editState: 'Adjusted' | 'Reset' | 'Untouched' =
    devEx === 1 ? 'Adjusted' : devEx === 0 ? 'Reset' : 'Untouched';
  const isBw = Number(row[27] ?? 0) === 1;
  const isHdr = Number(row[28] ?? 0) === 1;
  const hasMasks = Number(row[29] ?? 0) === 1;
  const hasAiMasks = Number(row[30] ?? 0) === 1;

  const croppedW = asNum(row[31]);
  const croppedH = asNum(row[32]);
  const cropRatio =
    width && height && croppedW && croppedH && croppedW > 0 && croppedH > 0
      ? Math.min(1, Math.round(((croppedW * croppedH) / (width * height)) * 1000) / 1000)
      : null;
  const isCropped = cropRatio !== null && cropRatio < 0.99;

  const hasLensBlur = Number(row[33] ?? 0) === 1;
  const hasPointColor = Number(row[34] ?? 0) === 1;
  const retouchStr = asStr(row[35]);
  const hasRetouch = retouchStr.includes('1');
  const hasHeal = retouchStr.length >= 1 && retouchStr[0] === '1';
  const hasClone = retouchStr.length >= 2 && retouchStr[1] === '1';
  const hasContentAwareRemove = retouchStr.length >= 4 && retouchStr[3] === '1';
  const hasGenerativeRemove = retouchStr.length >= 5 && retouchStr[4] === '1';

  const hasProfileCorrections = Number(row[36] ?? 0) === 1;
  const hasCaRemoval = Number(row[37] ?? 0) === 1;
  const processVersion = asStr(row[38]) || 'Unknown';
  const whiteBalance = asStr(row[39]) || 'Unknown';
  const aiEditStatus = asStr(row[40]);

  const isHdrMerge = Number(row[41] ?? 0) === 1;
  const isPano = Number(row[42] ?? 0) === 1;

  const enhanceStr = asStr(row[43]);
  const dngAiDenoise = enhanceStr.length >= 3 && enhanceStr[2] === '1';
  const nonDestructiveAiDenoise = aiEditStatus.length >= 3 && aiEditStatus[2] === '1';
  const isAiDenoise = dngAiDenoise || nonDestructiveAiDenoise;
  const isSuperRes = enhanceStr.length >= 2 && enhanceStr[1] === '1';
  const isRawDetails = enhanceStr === '100';

  const baseName = asStr(row[44]);
  const isExternalEdit =
    /(?:^|[-_])Edit(?:\b|[-_]|$)/i.test(baseName) ||
    fileFormat.toUpperCase() === 'PSD';

  const megapixels = width && height ? Math.round(((width * height) / 1_000_000) * 100) / 100 : null;
  const aspectRatio = width && height ? Math.round((width / height) * 1000) / 1000 : null;
  const orientation = classifyOrientation(width, height);

  const isVideo = fileFormat.toUpperCase() === 'VIDEO';
  const videoDuration = lookups.videoDurationsByImage.get(id) ?? null;
  const faceCount = lookups.faceCountsByImage.get(id) ?? 0;

  return {
    id,
    capture_time: parsedTime.captureTime,
    year: parsedTime.year,
    month: parsedTime.month,
    day: parsedTime.day,
    hour: parsedTime.hour,
    day_of_week: parsedTime.dayOfWeek,
    date_valid: parsedTime.dateValid,
    camera_raw: cameraRaw,
    camera_sn: cameraSn,
    lens_raw: lensRaw,
    focal_length: focalLength,
    focal_length_bucket: bucketFocalLength(focalLength),
    focal_length_35mm_raw: focalLength35mmRaw,
    aperture,
    aperture_bucket: bucketAperture(aperture),
    shutter_seconds: shutterSeconds,
    shutter_label: formatShutterLabel(shutterSeconds),
    shutter_bucket: bucketShutter(shutterSeconds),
    iso,
    iso_bucket: bucketIso(iso),
    flash_fired: flashFired,
    has_gps: hasGps,
    lat: hasGps ? lat : null,
    lon: hasGps ? lon : null,
    country_raw: countryRaw,
    iso_country_code: isoCountryCode,
    state,
    city,
    sub_location: subLocation,
    location_source: locationSource,
    rating,
    pick,
    color_label: colorLabel || 'None',
    file_format: fileFormat,
    is_virtual_copy: isVirtualCopy,
    is_video: isVideo,
    video_duration: videoDuration,
    width,
    height,
    megapixels,
    aspect_ratio: aspectRatio,
    orientation,
    crop_ratio: cropRatio,
    is_edited: isEdited,
    edit_state: editState,
    is_cropped: isCropped,
    is_bw: isBw,
    is_hdr: isHdr,
    has_masks: hasMasks,
    has_ai_masks: hasAiMasks,
    has_point_color: hasPointColor,
    has_lens_blur: hasLensBlur,
    has_profile_corrections: hasProfileCorrections,
    has_ca_removal: hasCaRemoval,
    process_version: processVersion,
    white_balance: whiteBalance,
    has_retouch: hasRetouch,
    has_heal: hasHeal,
    has_clone: hasClone,
    has_content_aware_remove: hasContentAwareRemove,
    has_generative_remove: hasGenerativeRemove,
    is_hdr_merge: isHdrMerge,
    is_pano: isPano,
    is_ai_denoise: isAiDenoise,
    is_super_res: isSuperRes,
    is_raw_details: isRawDetails,
    is_external_edit: isExternalEdit,
    face_count: faceCount,
    root_folder: rootFolder || 'Unknown',
    folder_path: folderPath,
    shoot_name: shootName,
    keywords: lookups.keywordsByImage.get(id) ?? [],
    collections: lookups.collectionsByImage.get(id) ?? [],
  };
}
