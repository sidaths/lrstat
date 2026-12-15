import {
  Bool,
  Field,
  Float64,
  Int32,
  Int64,
  List,
  Table,
  Utf8,
  makeBuilder,
  tableToIPC,
} from 'apache-arrow';
import type { NormalizedPhotoRow } from './lrcatSql';

export function createPhotoArrowAccumulator(): {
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

  const bId = makeBuilder({ type: new Int64() });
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
      // SQLite keys can share the same low 32 bits. Lookup maps use JS
      // numbers, so reject IDs beyond their exact range before export.
      if (!Number.isSafeInteger(r.id)) {
        throw new Error('Lightroom image ID is outside the safe integer range.');
      }
      bId.append(BigInt(r.id));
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
