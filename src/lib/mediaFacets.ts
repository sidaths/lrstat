import type { GlobalFilters, MediaFilter } from '../types/photo';
import { canFilterClockResets } from './sqlQueryBuilder';

export interface MediaFacetRow {
  format: string;
  isVideo: boolean;
  isVirtualCopy: boolean;
  clockReset: boolean;
  count: number;
}

type MediaSelection = Pick<GlobalFilters,
  'media' | 'excludeInvalidDates' | 'excludeVirtualCopies' | 'includeSuspectedClockResets'
  | 'fileFormats' | 'fileFormatsMatchNone'
>;

export function deriveMediaCounts(rows: readonly MediaFacetRow[], filters: MediaSelection) {
  const selectedFormats = new Set(filters.fileFormats);
  const formatCounts = new Map<string, number>();
  const mediaCounts: Record<MediaFilter, number> = { photos: 0, videos: 0, all: 0 };
  const showClockResets = canFilterClockResets(filters);
  const excludesClockResets = filters.excludeInvalidDates && !filters.includeSuspectedClockResets;
  let suspectedClockResetCount = 0;
  let virtualCopyCount = 0;

  for (const row of rows) {
    const media = row.isVideo ? 'videos' : 'photos';
    const matchesMedia = filters.media === 'all' || filters.media === media;
    const matchesCopyPolicy = !row.isVirtualCopy || !filters.excludeVirtualCopies;
    const matchesClockPolicy = !row.clockReset || !excludesClockResets;

    // Format availability follows the population. Its counts omit the format
    // selection itself and retain eligible formats with zero matches.
    if (matchesCopyPolicy && matchesClockPolicy) {
      const count = matchesMedia ? row.count : 0;
      formatCounts.set(row.format, (formatCounts.get(row.format) ?? 0) + count);
    }

    if (filters.fileFormatsMatchNone || (selectedFormats.size > 0 && !selectedFormats.has(row.format))) continue;
    if (matchesCopyPolicy && matchesClockPolicy) mediaCounts[media] += row.count;
    if (matchesMedia && matchesClockPolicy && row.isVirtualCopy) virtualCopyCount += row.count;
    if (matchesMedia && matchesCopyPolicy && showClockResets && row.clockReset) {
      suspectedClockResetCount += row.count;
    }
  }

  mediaCounts.all = mediaCounts.photos + mediaCounts.videos;
  const fileFormats = [...formatCounts].map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  return { fileFormats, mediaCounts, suspectedClockResetCount, virtualCopyCount };
}
