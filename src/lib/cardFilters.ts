import type { GlobalFilters } from '../types/photo';
import { createDefaultFilters } from './catalogFilters';
import { filterKey, readSelectionFilters } from './urlState';

// The same groups as the global filter bar. Keeping coupled fields together
// preserves unions (brands and models), exclusions and explicit empty sets.
export const CARD_FILTER_GROUPS = {
  dates: ['datePreset', 'years', 'yearFrom', 'yearTo', 'dateFrom', 'dateTo'],
  camera: ['cameraBrands', 'cameras', 'excludedCameras', 'camerasMatchNone'],
  cameraSpecs: ['sensorFormats', 'sensorFormatsMatchNone', 'cameraTypes', 'cameraTypesMatchNone',
    'cameraMounts', 'cameraMountsMatchNone'],
  lens: ['lensBrands', 'lenses', 'excludedLenses', 'lensesMatchNone'],
  lensSpecs: ['lensTypes', 'lensTypesMatchNone', 'lensSpeedClasses', 'lensSpeedClassesMatchNone',
    'lensApertureTypes', 'lensApertureTypesMatchNone', 'lensFocalClasses', 'lensFocalClassesMatchNone',
    'lensFocalCoverages', 'lensFocalCoveragesMatchNone', 'lensTraits', 'lensTraitsMatchNone',
    'focalLengthBucket', 'focalLength35mmBuckets', 'focalLength35mmBucketsMatchNone'],
  exposure: ['apertureBuckets', 'apertureBucketsMatchNone', 'isoBuckets', 'isoBucketsMatchNone',
    'shutterBuckets', 'shutterBucketsMatchNone'],
  locations: ['countries', 'countriesMatchNone', 'cities', 'citiesMatchNone', 'locationBounds', 'gps', 'includeOfflineGps'],
  ratings: ['minRating', 'ratings', 'ratingsMatchNone', 'pick', 'picks', 'picksMatchNone',
    'colorLabels', 'colorLabelsMatchNone', 'keywords', 'collection'],
  edits: ['editStatus', 'editFeatures', 'editFeaturesMatchNone', 'developKpis', 'onlyHdr', 'onlyBw'],
  media: ['media', 'fileFormats', 'fileFormatsMatchNone', 'excludeVirtualCopies', 'excludeInvalidDates',
    'includeSuspectedClockResets', 'shootNames'],
} satisfies Record<string, (keyof GlobalFilters)[]>;

export type CardFilterGroup = keyof typeof CARD_FILTER_GROUPS;

const defaults = createDefaultFilters();
const groups = Object.keys(CARD_FILTER_GROUPS) as CardFilterGroup[];

export function activeCardFilterGroups(filters: GlobalFilters) {
  return groups.filter(group => CARD_FILTER_GROUPS[group].some(key => {
    const value = filters[key];
    return Array.isArray(value) ? value.length > 0 : value !== defaults[key];
  }));
}

function copyGroup(destination: GlobalFilters, group: CardFilterGroup, source: GlobalFilters) {
  function copy<K extends keyof GlobalFilters>(key: K) {
    destination[key] = source[key];
  }
  CARD_FILTER_GROUPS[group].forEach(copy);
}

export function resolveCardFilters(global: GlobalFilters, fixed: GlobalFilters | null) {
  if (!fixed) return global;
  const effective = { ...global };
  for (const group of activeCardFilterGroups(fixed)) copyGroup(effective, group, fixed);
  return effective;
}

export function fixedFilterGroupKey(group: CardFilterGroup, filters: GlobalFilters) {
  const isolated = createDefaultFilters();
  copyGroup(isolated, group, filters);
  return filterKey(isolated);
}

export function changeFixedFilterGroup(fixed: GlobalFilters | null, group: CardFilterGroup, source = defaults) {
  const next = { ...(fixed ?? defaults) };
  copyGroup(next, group, source);
  return filterKey(next) || undefined;
}

export function canCrossFilterCard(fixed: GlobalFilters | null, patch: Partial<GlobalFilters>) {
  return !fixed || !activeCardFilterGroups(fixed).some(group => CARD_FILTER_GROUPS[group].some(key => key in patch));
}

export function readCardFilters(key: unknown) {
  return typeof key === 'string' && key ? readSelectionFilters(key) : null;
}
