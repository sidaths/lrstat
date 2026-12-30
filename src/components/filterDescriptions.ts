import { catalogSelectionSummary } from './catalogSections';
import type { CardFilterGroup } from '../lib/cardFilters';

import { formatDateFilter, hasDateFilter } from '../lib/dateFilters';
import type { GlobalFilters, PickFilter } from '../types/photo';
import { editSummary } from './editPicker';
import { exposureSummary } from './ExposureFilter';
import { mediaSummary } from './mediaPicker';

export const RATING_DEFAULT_SUMMARY = 'All ratings & tags';
export const PICK_OPTIONS: { value: Exclude<PickFilter, 'all'>; label: string }[] = [
  { value: 'picked', label: 'Picked' },
  { value: 'unflagged', label: 'Unflagged' },
  { value: 'rejected', label: 'Rejected' },
];

export function describeGear(gear: 'camera' | 'lens', brands: string[], models: string[], excluded: string[], matchNone: boolean) {
  const noun = gear === 'camera' ? 'camera models' : 'lenses';
  const parts = [];
  if (brands.length) parts.push(brands.length === 1 ? brands[0] : `${brands.length} brands`);
  if (models.length) parts.push(models.length === 1 ? models[0] : `${models.length} ${noun}`);
  const defaultSummary = gear === 'camera' ? 'All cameras' : 'All lenses';
  const included = matchNone ? `No ${noun} (0)` : parts.join(' + ') || defaultSummary;
  return { defaultSummary, summary: excluded.length ? `${included} · ${excluded.length} excluded` : included };
}

export function describeCameraSpecs(filters: GlobalFilters) {
  if (
    filters.sensorFormatsMatchNone ||
    filters.cameraTypesMatchNone ||
    filters.cameraMountsMatchNone
  ) {
    return 'No specs (0)';
  }
  const parts: string[] = [];
  if (filters.sensorFormats.length === 1) parts.push(filters.sensorFormats[0]);
  else if (filters.sensorFormats.length > 1) parts.push(`${filters.sensorFormats.length} formats`);
  if (filters.cameraTypes.length === 1) parts.push(filters.cameraTypes[0]);
  else if (filters.cameraTypes.length > 1) parts.push(`${filters.cameraTypes.length} types`);
  if (filters.cameraMounts.length === 1) parts.push(filters.cameraMounts[0]);
  else if (filters.cameraMounts.length > 1) parts.push(`${filters.cameraMounts.length} mounts`);
  return parts.length > 0 ? parts.join(' · ') : 'All specs';
}

export function describeLensSpecs(filters: GlobalFilters) {
  if (
    filters.lensTypesMatchNone ||
    filters.lensSpeedClassesMatchNone ||
    filters.lensApertureTypesMatchNone ||
    filters.focalLength35mmBucketsMatchNone ||
    filters.lensFocalClassesMatchNone ||
    filters.lensFocalCoveragesMatchNone ||
    filters.lensTraitsMatchNone
  ) {
    return 'No specs (0)';
  }
  const parts: string[] = [];
  if (filters.lensTypes.length === 1) parts.push(filters.lensTypes[0]);
  else if (filters.lensTypes.length > 1) parts.push(`${filters.lensTypes.length} types`);
  if (filters.lensSpeedClasses.length === 1) parts.push(filters.lensSpeedClasses[0]);
  else if (filters.lensSpeedClasses.length > 1) parts.push(`${filters.lensSpeedClasses.length} speeds`);
  if (filters.lensApertureTypes.length === 1) parts.push(filters.lensApertureTypes[0]);
  else if (filters.lensApertureTypes.length > 1) parts.push(`${filters.lensApertureTypes.length} aperture types`);
  if (filters.focalLength35mmBuckets.length === 1) parts.push(`${filters.focalLength35mmBuckets[0]} equiv.`);
  else if (filters.focalLength35mmBuckets.length > 1) parts.push(`${filters.focalLength35mmBuckets.length} equiv. ranges`);
  if (filters.focalLengthBucket) parts.push(`Actual ${filters.focalLengthBucket}`);
  if (filters.lensFocalClasses.length === 1) parts.push(`Class ${filters.lensFocalClasses[0]}`);
  else if (filters.lensFocalClasses.length > 1) parts.push(`${filters.lensFocalClasses.length} lens classes`);
  if (filters.lensFocalCoverages.length === 1) parts.push(`Covers ${filters.lensFocalCoverages[0]}`);
  else if (filters.lensFocalCoverages.length > 1) parts.push(`Covers ${filters.lensFocalCoverages.length} bands`);
  if (filters.lensTraits.length === 1) parts.push(filters.lensTraits[0]);
  else if (filters.lensTraits.length > 1) parts.push(`${filters.lensTraits.length} traits`);
  return parts.length > 0 ? parts.join(' · ') : 'All specs';
}

export function describeLocation(filters: GlobalFilters) {
  const parts: string[] = [];
  if (filters.locationBounds) parts.push('Custom area');
  if (filters.gps === 'with_gps') parts.push('GPS available');
  else if (filters.gps === 'without_gps') parts.push('No GPS');

  if (filters.countriesMatchNone) parts.push('No countries (0)');
  else if (filters.countries.length === 1) parts.push(filters.countries[0]);
  else if (filters.countries.length > 1) parts.push(`${filters.countries.length} countries`);

  if (filters.citiesMatchNone) parts.push('No cities (0)');
  else if (filters.cities.length === 1) parts.push(filters.cities[0]);
  else if (filters.cities.length > 1) parts.push(`${filters.cities.length} cities`);

  if (!filters.includeOfflineGps) parts.push('Excl. offline GPS');
  return parts.length > 0 ? parts.join(' · ') : 'All locations';
}

export function describeRating(filters: GlobalFilters, compact = false) {
  const parts: string[] = [];
  if (filters.ratingsMatchNone) {
    parts.push('No ratings (0)');
  } else if (filters.ratings.length > 0) {
    if (filters.ratings.length === 1) {
      parts.push(filters.ratings[0] === 0 ? 'Unrated' : `${filters.ratings[0]} ★`);
    } else {
      parts.push(`${filters.ratings.length} ratings`);
    }
  } else if (filters.minRating > 0) {
    parts.push(`≥ ${filters.minRating} ★`);
  }

  if (filters.picksMatchNone) {
    parts.push('No flags (0)');
  } else if (filters.picks.length > 0) {
    if (filters.picks.length === 1) {
      const lbl = PICK_OPTIONS.find((p) => p.value === filters.picks[0])?.label ?? filters.picks[0];
      parts.push(lbl);
    } else {
      parts.push(`${filters.picks.length} flags`);
    }
  } else if (filters.pick !== 'all') {
    const lbl = PICK_OPTIONS.find((p) => p.value === filters.pick)?.label ?? filters.pick;
    parts.push(lbl);
  }

  if (filters.colorLabelsMatchNone) {
    parts.push('No colors (0)');
  } else if (filters.colorLabels.length === 1) {
    parts.push(filters.colorLabels[0]);
  } else if (filters.colorLabels.length > 1) {
    parts.push(`${filters.colorLabels.length} colors`);
  }
  if (filters.keywords.length) parts.push(catalogSelectionSummary(filters.keywords, 'Keyword', compact));
  if (filters.collection) parts.push(`Collection: ${filters.collection}`);

  return parts.length > 0 ? parts.join(' · ') : RATING_DEFAULT_SUMMARY;
}

export function selectionScope(filters: GlobalFilters) {
  const camera = describeGear('camera', filters.cameraBrands, filters.cameras,
    filters.excludedCameras, filters.camerasMatchNone);
  const lens = describeGear('lens', filters.lensBrands, filters.lenses,
    filters.excludedLenses, filters.lensesMatchNone);
  const details = [
    [describeCameraSpecs(filters), 'All specs'],
    [camera.summary, camera.defaultSummary],
    [describeLensSpecs(filters), 'All specs'],
    [lens.summary, lens.defaultSummary],
    [exposureSummary(filters), ''],
    [describeLocation(filters), 'All locations'],
    [describeRating(filters), RATING_DEFAULT_SUMMARY],
    [editSummary(filters), 'All edits'],
  ];
  const media = mediaSummary(filters);
  return [
    ...(filters.media === 'photos' && !media.startsWith('Photos only') ? ['Photos'] : []),
    media,
    ...(hasDateFilter(filters) ? [formatDateFilter(filters)] : []),
    ...details.flatMap(([label, fallback]) => label && label !== fallback ? [label] : []),
  ].join(' · ');
}

export function describeFilterGroup(group: CardFilterGroup, filters: GlobalFilters, compact = false): string {
  switch (group) {
    case 'dates': return formatDateFilter(filters);
    case 'camera': return describeGear('camera', filters.cameraBrands, filters.cameras,
      filters.excludedCameras, filters.camerasMatchNone).summary;
    case 'cameraSpecs': return describeCameraSpecs(filters);
    case 'lens': return describeGear('lens', filters.lensBrands, filters.lenses,
      filters.excludedLenses, filters.lensesMatchNone).summary;
    case 'lensSpecs': return describeLensSpecs(filters);
    case 'exposure': return exposureSummary(filters);
    case 'locations': return describeLocation(filters);
    case 'ratings': return describeRating(filters, compact);
    case 'edits': return editSummary(filters);
    case 'media': return mediaSummary(filters, compact);
  }
}
