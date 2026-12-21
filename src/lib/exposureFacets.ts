import type { GlobalFilters } from '../types/photo';
import { APERTURE_BUCKET_ORDER, ISO_BUCKET_ORDER, SHUTTER_BUCKET_ORDER } from './exifFormat';

export type ExposureFilterKey = 'isoBucket' | 'apertureBucket' | 'shutterBucket';
export type ExposureSelection = Pick<GlobalFilters, ExposureFilterKey>;
export type ExposureDistributionRow = ExposureSelection & { count: number };

type BucketCounts = Map<string | null, number>;

function addCount(counts: BucketCounts, bucket: string | null, count: number) {
  counts.set(bucket, (counts.get(bucket) ?? 0) + count);
}

function facet(counts: BucketCounts, order: readonly string[]) {
  const positions = new Map(order.map((value, index) => [value, index]));
  const all = [...counts.values()].reduce((total, count) => total + count, 0);
  const buckets = [...counts].flatMap(([value, count]) => value ? [{ value, count }] : []);
  buckets.sort((a, b) =>
    (positions.get(a.value) ?? order.length) - (positions.get(b.value) ?? order.length)
    || a.value.localeCompare(b.value)
  );
  return { all, buckets };
}

// Each field counts the draft's other two selections. Keep observed buckets
// with zero matches, and include missing metadata when clearing a field.
export function deriveExposureFacets(
  distribution: readonly ExposureDistributionRow[],
  selection: ExposureSelection,
) {
  const iso = new Map<string | null, number>();
  const aperture = new Map<string | null, number>();
  const shutter = new Map<string | null, number>();
  for (const row of distribution) {
    const matchesIso = !selection.isoBucket || row.isoBucket === selection.isoBucket;
    const matchesAperture = !selection.apertureBucket || row.apertureBucket === selection.apertureBucket;
    const matchesShutter = !selection.shutterBucket || row.shutterBucket === selection.shutterBucket;
    addCount(iso, row.isoBucket, matchesAperture && matchesShutter ? row.count : 0);
    addCount(aperture, row.apertureBucket, matchesIso && matchesShutter ? row.count : 0);
    addCount(shutter, row.shutterBucket, matchesIso && matchesAperture ? row.count : 0);
  }
  return {
    isoBucket: facet(iso, ISO_BUCKET_ORDER),
    apertureBucket: facet(aperture, APERTURE_BUCKET_ORDER),
    shutterBucket: facet(shutter, SHUTTER_BUCKET_ORDER),
  };
}
