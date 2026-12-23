import type { GlobalFilters, MediaFilter } from '../types/photo';
import { ALL_VIDEO_FORMATS, canFilterClockResets } from './sqlQueryBuilder';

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

export function deriveMediaCounts(
  rows: readonly MediaFacetRow[], filters: MediaSelection, keepVideoAggregate = false,
) {
  const selectedFormats = new Set(filters.fileFormats);
  const allVideosSelected = selectedFormats.delete(ALL_VIDEO_FORMATS);
  const formatCounts = new Map<string, number>();
  const mediaCounts: Record<MediaFilter, number> = { photos: 0, videos: 0, all: 0 };
  const showClockResets = canFilterClockResets(filters);
  const excludesClockResets = filters.excludeInvalidDates && !filters.includeSuspectedClockResets;
  let suspectedClockResetCount = 0;
  let virtualCopyCount = 0;
  let allVideoFormatCount = 0;

  for (const row of rows) {
    const media = row.isVideo ? 'videos' : 'photos';
    const matchesMedia = filters.media === 'all' || filters.media === media;
    const matchesCopyPolicy = !row.isVirtualCopy || !filters.excludeVirtualCopies;
    const matchesClockPolicy = !row.clockReset || !excludesClockResets;

    const matchesFormat = !filters.fileFormatsMatchNone && (
      filters.fileFormats.length === 0 || selectedFormats.has(row.format) ||
      (allVideosSelected && row.isVideo)
    );

    // Count eligible alternatives without the draft format restriction.
    if (matchesCopyPolicy && matchesClockPolicy) {
      const count = matchesMedia ? row.count : 0;
      formatCounts.set(row.format, (formatCounts.get(row.format) ?? 0) + count);
      if (row.isVideo) allVideoFormatCount += count;
    }

    if (!matchesFormat) continue;
    if (matchesCopyPolicy && matchesClockPolicy) mediaCounts[media] += row.count;
    if (matchesMedia && matchesClockPolicy && row.isVirtualCopy) virtualCopyCount += row.count;
    if (matchesMedia && matchesCopyPolicy && showClockResets && row.clockReset) {
      suspectedClockResetCount += row.count;
    }
  }

  mediaCounts.all = mediaCounts.photos + mediaCounts.videos;
  // Show this overlapping option only when editing an existing aggregate selection.
  if (allVideosSelected || keepVideoAggregate) formatCounts.set(ALL_VIDEO_FORMATS, allVideoFormatCount);
  const fileFormats = [...formatCounts].map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  return { fileFormats, mediaCounts, suspectedClockResetCount, virtualCopyCount };
}
