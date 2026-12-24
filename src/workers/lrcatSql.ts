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
import { columnIndex as col } from './lrcatProjection';
import { readSavedDevelopTools } from './developSettings';
import { emptyXmp, type NormalizedPhotoRow } from './photoSchema';
import { emptyDevelopHistory } from './developHistory';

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

export function parseVideoDuration(value: unknown): number | null {
  let seconds: number;
  if (typeof value === 'string') {
    const text = value.trim();
    // Lightroom's media time uses a 64-bit hexadecimal value and timescale,
    // even when both fields happen to contain only digits.
    const ratio = /^([\da-f]{16})\/([\da-f]{16})$/i.exec(text);
    if (ratio) {
      seconds = Number.parseInt(ratio[1], 16) / Number.parseInt(ratio[2], 16);
    } else if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
      seconds = Number(text);
    } else return null;
  } else if (typeof value === 'number' || typeof value === 'bigint') {
    seconds = Number(value);
  } else return null;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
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

function packMaskTypeStatus(value: unknown): number | null {
  if (typeof value !== 'string' || value.length !== 14) return null;
  let bits = 0;
  // The leftmost status character represents bit 0. Keep every position,
  // including positions without a known Lightroom mask type.
  for (let index = 0; index < value.length; index++) {
    if (value[index] === '1') bits |= 1 << index;
    else if (value[index] !== '0') return null;
  }
  return bits;
}

const QUARTER_TURN_ORIENTATIONS = new Set(['BC', 'DA', 'AD', 'CB']);
const MAX_INT64 = (1n << 63n) - 1n;

function positiveInt64(value: unknown): bigint | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = BigInt(value);
  if (typeof value === 'string' && /^[0-9]{1,19}$/.test(value)) value = BigInt(value);
  return typeof value === 'bigint' && value > 0n && value <= MAX_INT64 ? value : null;
}

function importHashFileSize(value: unknown): bigint | null {
  if (typeof value !== 'string') return null;
  // Lightroom records time:filename:bytes. Require all three parts,
  // allowing colons in the name and checking the entire final field.
  const firstColon = value.indexOf(':');
  const lastColon = value.lastIndexOf(':');
  return firstColon > 0 && lastColon > firstColon + 1
    ? positiveInt64(value.slice(lastColon + 1))
    : null;
}

export function normalizeCatalogRow(
  row: unknown[],
  lookups: CatalogLookups,
  enableOfflineGps: boolean
): NormalizedPhotoRow {
  const id = Number(row[col.id_local]);
  const fileFormat = asStr(row[col.fileFormat]) || 'UNKNOWN';
  const isVideo = fileFormat.toUpperCase() === 'VIDEO';
  const parsedTime = parseCaptureTime(row[col.captureTime] as string | null, isVideo);
  const ratingRaw = asNum(row[col.rating]);
  const rating = ratingRaw !== null ? Math.max(0, Math.min(5, Math.round(ratingRaw))) : 0;
  const pickRaw = asNum(row[col.pick]);
  const pick = pickRaw !== null ? Math.round(pickRaw) : 0;
  const colorLabel = asStr(row[col.colorLabels]);

  const widthRaw = asNum(row[col.fileWidth]);
  const heightRaw = asNum(row[col.fileHeight]);
  const storedWidth = widthRaw !== null && widthRaw > 0 ? Math.round(widthRaw) : null;
  const storedHeight = heightRaw !== null && heightRaw > 0 ? Math.round(heightRaw) : null;
  // The original dimensions are stored before orientation, including mirrors.
  const swapsAxes = QUARTER_TURN_ORIENTATIONS.has(asStr(row[col.orientation]).toUpperCase());
  const width = swapsAxes ? storedHeight : storedWidth;
  const height = swapsAxes ? storedWidth : storedHeight;
  const isVirtualCopy = row[col.masterImage] !== null && row[col.masterImage] !== undefined;
  const rawExtension = row[col.extension];
  const extension = typeof rawExtension === 'string' ? rawExtension.trim().replace(/^\./, '') : '';
  const lastExportTime = row[col.lastExportTime];

  const folderId = asNum(row[col.folder]);
  const folderEntry = folderId !== null ? lookups.folders.get(folderId) : undefined;
  const rootFolder =
    folderEntry?.rootFolderId !== null && folderEntry?.rootFolderId !== undefined
      ? lookups.rootFolders.get(folderEntry.rootFolderId) ?? ''
      : '';
  const folderPath = folderEntry?.pathFromRoot ?? '';
  const shootName = extractShootName(rootFolder, folderPath);

  const cameraRef = asNum(row[col.cameraModelRef]);
  const cameraSnRef = asNum(row[col.cameraSNRef]);
  const lensRef = asNum(row[col.lensRef]);
  const cameraRaw = (cameraRef !== null ? lookups.cameras.get(cameraRef) : undefined) || 'Unknown';
  const cameraSn = (cameraSnRef !== null ? lookups.cameraSNs.get(cameraSnRef) : undefined) || '';
  const lensRaw = (lensRef !== null ? lookups.lenses.get(lensRef) : undefined) || 'Unknown';

  const focalRaw = asNum(row[col.focalLength]);
  const focalLength = focalRaw !== null && focalRaw > 0 ? Math.round(focalRaw * 10) / 10 : null;
  const focal35Raw = asNum(row[col.focalLength35mm]);
  const focalLength35mmRaw =
    focal35Raw !== null && focal35Raw > 0 ? Math.round(focal35Raw * 10) / 10 : null;
  const aperture = decodeApexAperture(asNum(row[col.aperture]));
  const shutterSeconds = decodeApexShutter(asNum(row[col.shutterSpeed]));
  const isoRaw = asNum(row[col.isoSpeedRating]);
  const iso = isoRaw !== null && isoRaw > 0 ? Math.round(isoRaw) : null;
  const flashFired = Number(row[col.flashFired] ?? 0) === 1;

  const lat = asNum(row[col.gpsLatitude]);
  const lon = asNum(row[col.gpsLongitude]);
  const hasGps =
    lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 &&
    (Number(row[col.hasGPS] ?? 0) === 1 || Math.abs(lat) > 1e-6 || Math.abs(lon) > 1e-6);

  const countryRef = asNum(row[col.countryRef]);
  const isoCountryRef = asNum(row[col.isoCountryCodeRef]);
  const stateRef = asNum(row[col.stateRef]);
  const cityRef = asNum(row[col.cityRef]);
  const subLocationRef = asNum(row[col.locationRef]);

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

  const devEx = asNum(row[col.hasDevelopAdjustmentsEx]);
  const isEdited = devEx === 1;
  const editState: 'Adjusted' | 'Reset' | 'Untouched' =
    devEx === 1 ? 'Adjusted' : devEx === 0 ? 'Reset' : 'Untouched';
  const isBw = Number(row[col.grayscale] ?? 0) === 1;
  const isHdr = Number(row[col.isHdrEditMode] ?? 0) === 1;
  const hasMasks = Number(row[col.hasMasks] ?? 0) === 1;
  const hasAiMasks = Number(row[col.hasAIMasks] ?? 0) === 1;

  const croppedW = asNum(row[col.croppedWidth]);
  const croppedH = asNum(row[col.croppedHeight]);
  const cropRatio =
    width && height && croppedW && croppedH && croppedW > 0 && croppedH > 0
      ? Math.min(1, Math.round(((croppedW * croppedH) / (width * height)) * 1000) / 1000)
      : null;
  const isCropped = cropRatio !== null && cropRatio < 0.99;

  const hasLensBlur = Number(row[col.hasLensBlur] ?? 0) === 1;
  const hasPointColor = Number(row[col.hasPointColor] ?? 0) === 1;
  const retouchStr = asStr(row[col.hasRetouch]);
  const hasRetouch = retouchStr.includes('1');
  const hasHeal = retouchStr.length >= 1 && retouchStr[0] === '1';
  const hasClone = retouchStr.length >= 2 && retouchStr[1] === '1';
  const hasContentAwareRemove = retouchStr.length >= 4 && retouchStr[3] === '1';
  const hasGenerativeRemove = retouchStr.length >= 5 && retouchStr[4] === '1';

  const hasProfileCorrections = Number(row[col.profileCorrections] ?? 0) === 1;
  const hasCaRemoval = Number(row[col.removeChromaticAberration] ?? 0) === 1;
  const processVersion = asStr(row[col.processVersion]) || 'Unknown';
  const whiteBalance = asStr(row[col.whiteBalance]) || 'Unknown';
  const aiEditStatus = asStr(row[col.aiEditStatus]);

  const isHdrMerge = Number(row[col.isHDR] ?? 0) === 1;
  const isPano = Number(row[col.isPano] ?? 0) === 1;

  const enhanceStr = asStr(row[col.hasEnhance]);
  const dngAiDenoise = enhanceStr.length >= 3 && enhanceStr[2] === '1';
  const nonDestructiveAiDenoise = aiEditStatus.length >= 3 && aiEditStatus[2] === '1';
  const isAiDenoise = dngAiDenoise || nonDestructiveAiDenoise;
  const isSuperRes = enhanceStr.length >= 2 && enhanceStr[1] === '1';
  const isRawDetails = enhanceStr === '100';

  const baseName = asStr(row[col.baseName]);
  const isExternalEdit =
    /(?:^|[-_])Edit(?:\b|[-_]|$)/i.test(baseName) ||
    fileFormat.toUpperCase() === 'PSD';

  const megapixels = width && height ? Math.round(((width * height) / 1_000_000) * 100) / 100 : null;
  const aspectRatio = width && height ? Math.round((width / height) * 1000) / 1000 : null;
  const orientation = classifyOrientation(width, height);

  const videoDuration = lookups.videoDurationsByImage.get(id) ?? null;
  const faceCount = lookups.faceCountsByImage.get(id) ?? 0;

  return {
    ...emptyDevelopHistory,
    ...emptyXmp,
    ...readSavedDevelopTools(isVideo ? null : row[col.developSettingsText], row[col.processVersion], fileFormat),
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
    mask_type_bits: packMaskTypeStatus(row[col.maskTypeStatus]),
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
    file_extension: /^[a-z0-9]+$/i.test(extension) ? extension.toUpperCase() : null,
    // Prefer Lightroom's direct asset measurement over the import-time size.
    file_size_bytes: positiveInt64(row[col.assetFileSize]) ?? importHashFileSize(row[col.importHash]),
    source_file_id: positiveInt64(row[col.rootFile]),
    last_export_time: typeof lastExportTime === 'string' ? lastExportTime : null,
  };
}
