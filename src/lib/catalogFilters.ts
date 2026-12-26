import type { GlobalFilters } from '../types/photo';
import { createDateFilters } from './dateFilters';

// Existing file=VIDEO links select the aggregate, independently of extension.
export const ALL_VIDEO_FORMATS = 'VIDEO';
export const UNKNOWN_VIDEO_FORMAT = 'Video (extension unavailable)';

export function createDefaultFilters(): GlobalFilters {
  return {
    ...createDateFilters(),
    cameras: [],
    excludedCameras: [],
    camerasMatchNone: false,
    cameraBrands: [],
    sensorFormats: [],
    sensorFormatsMatchNone: false,
    cameraTypes: [],
    cameraTypesMatchNone: false,
    cameraMounts: [],
    cameraMountsMatchNone: false,
    lenses: [],
    excludedLenses: [],
    lensesMatchNone: false,
    lensBrands: [],
    lensTypes: [],
    lensTypesMatchNone: false,
    lensSpeedClasses: [],
    lensSpeedClassesMatchNone: false,
    lensApertureTypes: [],
    lensApertureTypesMatchNone: false,
    lensFocalClasses: [],
    lensFocalClassesMatchNone: false,
    lensFocalCoverages: [],
    lensFocalCoveragesMatchNone: false,
    lensTraits: [],
    lensTraitsMatchNone: false,
    countries: [],
    countriesMatchNone: false,
    cities: [],
    citiesMatchNone: false,
    fileFormats: [],
    fileFormatsMatchNone: false,
    media: 'photos',
    minRating: 0,
    ratings: [],
    ratingsMatchNone: false,
    pick: 'all',
    picks: [],
    picksMatchNone: false,
    gps: 'all',
    colorLabels: [],
    colorLabelsMatchNone: false,
    editStatus: 'all',
    editFeatures: [],
    editFeaturesMatchNone: false,
    developKpis: [],
    onlyHdr: false,
    onlyBw: false,
    includeOfflineGps: true,
    excludeInvalidDates: true,
    includeSuspectedClockResets: false,
    excludeVirtualCopies: true,
    locationBounds: null,
    focalLengthBucket: null,
    focalLength35mmBuckets: [],
    focalLength35mmBucketsMatchNone: false,
    apertureBuckets: [],
    apertureBucketsMatchNone: false,
    isoBuckets: [],
    isoBucketsMatchNone: false,
    shutterBuckets: [],
    shutterBucketsMatchNone: false,
    keyword: null,
    collection: null,
    shootName: null,
  };
}

export function canFilterClockResets(
  filters: Pick<GlobalFilters, 'media' | 'excludeInvalidDates'>
): boolean {
  return filters.media !== 'photos' && filters.excludeInvalidDates;
}
