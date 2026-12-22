import type { GlobalFilters } from '../types/photo';
import { APERTURE_BUCKET_ORDER, ISO_BUCKET_ORDER, SHUTTER_BUCKET_ORDER } from './exifFormat';

export type ExposureFilterKey = 'isoBuckets' | 'apertureBuckets' | 'shutterBuckets';
export type ExposureSelection = Pick<GlobalFilters, ExposureFilterKey | `${ExposureFilterKey}MatchNone`>;

export interface ExposureDistributionRow {
  isoBucket: string | null;
  apertureBucket: string | null;
  shutterBucket: string | null;
  count: number;
}

type BucketCounts = Map<string | null, number>;

function addCount(counts: BucketCounts, bucket: string | null, count: number) {
  counts.set(bucket, (counts.get(bucket) ?? 0) + count);
}

function matchesBucket(bucket: string | null, selected: ReadonlySet<string>, matchNone: boolean) {
  return !matchNone && (selected.size === 0 || (bucket !== null && selected.has(bucket)));
}

function compareByOrder(order: readonly string[]) {
  const positions = new Map(order.map((value, index) => [value, index]));
  return (a: string, b: string) =>
    (positions.get(a) ?? order.length) - (positions.get(b) ?? order.length) || a.localeCompare(b);
}

// Links sort strings for stable URLs. The picker and summary should instead
// keep the numerical order of the corresponding chart, including after reload.
export const exposureOrder = {
  isoBuckets: compareByOrder(ISO_BUCKET_ORDER),
  apertureBuckets: compareByOrder(APERTURE_BUCKET_ORDER),
  shutterBuckets: compareByOrder(SHUTTER_BUCKET_ORDER),
};

function facet(counts: BucketCounts, key: ExposureFilterKey) {
  const all = [...counts.values()].reduce((total, count) => total + count, 0);
  const buckets = [...counts].flatMap(([value, count]) => value ? [{ value, count }] : []);
  buckets.sort((a, b) => exposureOrder[key](a.value, b.value));
  return { all, buckets };
}

// Each field counts the draft's other two selections. Keep observed buckets
// with zero matches, and include missing metadata when clearing a field.
export function deriveExposureFacets(
  distribution: readonly ExposureDistributionRow[],
  selection: ExposureSelection,
) {
  const selectedIso = new Set(selection.isoBuckets);
  const selectedAperture = new Set(selection.apertureBuckets);
  const selectedShutter = new Set(selection.shutterBuckets);
  const iso = new Map<string | null, number>();
  const aperture = new Map<string | null, number>();
  const shutter = new Map<string | null, number>();
  let matching = 0;
  for (const row of distribution) {
    const matchesIso = matchesBucket(row.isoBucket, selectedIso, selection.isoBucketsMatchNone);
    const matchesAperture = matchesBucket(row.apertureBucket, selectedAperture, selection.apertureBucketsMatchNone);
    const matchesShutter = matchesBucket(row.shutterBucket, selectedShutter, selection.shutterBucketsMatchNone);
    if (matchesIso && matchesAperture && matchesShutter) matching += row.count;
    addCount(iso, row.isoBucket, matchesAperture && matchesShutter ? row.count : 0);
    addCount(aperture, row.apertureBucket, matchesIso && matchesShutter ? row.count : 0);
    addCount(shutter, row.shutterBucket, matchesIso && matchesAperture ? row.count : 0);
  }
  return {
    matching,
    isoBuckets: facet(iso, 'isoBuckets'),
    apertureBuckets: facet(aperture, 'apertureBuckets'),
    shutterBuckets: facet(shutter, 'shutterBuckets'),
  };
}
