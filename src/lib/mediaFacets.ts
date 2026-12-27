import type { GlobalFilters, MediaFilter } from '../types/photo';
import { ALL_VIDEO_FORMATS, canFilterClockResets } from './catalogFilters';

export interface MediaFacetRow {
  format: string;
  shootName: string;
  isVideo: boolean;
  isVirtualCopy: boolean;
  dateValid: boolean;
  clockReset: boolean;
  count: number;
}

type MediaSelection = Pick<GlobalFilters,
  'media' | 'excludeInvalidDates' | 'excludeVirtualCopies' | 'includeSuspectedClockResets'
  | 'fileFormats' | 'fileFormatsMatchNone' | 'shootNames'
>;

function sortedOptions(counts: Map<string, number>) {
  return [...counts].map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

export function deriveMediaCounts(
  rows: readonly MediaFacetRow[], filters: MediaSelection, keepVideoAggregate = false,
) {
  const selectedFormats = new Set(filters.fileFormats);
  const selectedShoots = new Set(filters.shootNames);
  const allVideosSelected = selectedFormats.delete(ALL_VIDEO_FORMATS);
  const shootCounts = new Map<string, number>();
  const formatCounts = new Map<string, number>();
  const mediaCounts: Record<MediaFilter, number> = { photos: 0, videos: 0, all: 0 };
  const showClockResets = canFilterClockResets(filters);
  let suspectedClockResetCount = 0;
  let virtualCopyCount = 0;
  let invalidDateCount = 0;
  let allVideoFormatCount = 0;
  let videoVirtualCopiesExcluded = 0;
  let videosWithInvalidDatesExcluded = 0;
  let videosWithClockResetsExcluded = 0;

  for (const row of rows) {
    const media = row.isVideo ? 'videos' : 'photos';
    const matchesMedia = filters.media === 'all' || filters.media === media;
    const matchesCopyPolicy = !row.isVirtualCopy || !filters.excludeVirtualCopies;
    const matchesValidDatePolicy = row.dateValid && (!row.clockReset || filters.includeSuspectedClockResets);
    const matchesDatePolicy = !filters.excludeInvalidDates || matchesValidDatePolicy;

    const matchesShoot = selectedShoots.size === 0 || selectedShoots.has(row.shootName);
    const matchesFormat = !filters.fileFormatsMatchNone && (
      filters.fileFormats.length === 0 || selectedFormats.has(row.format) ||
      (allVideosSelected && row.isVideo)
    );

    // Each list omits its own selection but respects the other draft
    // choices. Keep eligible alternatives even when their count is zero.
    if (matchesCopyPolicy && matchesDatePolicy) {
      const count = matchesMedia ? row.count : 0;
      formatCounts.set(row.format, (formatCounts.get(row.format) ?? 0) + (matchesShoot ? count : 0));
      if (matchesShoot && row.isVideo) allVideoFormatCount += count;
      if (row.shootName) {
        const previous = shootCounts.get(row.shootName) ?? 0;
        shootCounts.set(row.shootName, previous + (matchesFormat ? count : 0));
      }
    }

    if (!matchesFormat || !matchesShoot) continue;
    if (row.isVideo) {
      // Count each excluded item once, even if a copy also has a date issue.
      if (!matchesCopyPolicy) videoVirtualCopiesExcluded += row.count;
      else if (!matchesDatePolicy) {
        if (row.dateValid && row.clockReset) videosWithClockResetsExcluded += row.count;
        else videosWithInvalidDatesExcluded += row.count;
      }
    }
    if (matchesCopyPolicy && matchesDatePolicy) mediaCounts[media] += row.count;
    if (matchesMedia && matchesDatePolicy && row.isVirtualCopy) virtualCopyCount += row.count;
    if (matchesMedia && matchesCopyPolicy && !matchesValidDatePolicy) invalidDateCount += row.count;
    if (matchesMedia && matchesCopyPolicy && showClockResets && row.dateValid && row.clockReset) {
      suspectedClockResetCount += row.count;
    }
  }

  mediaCounts.all = mediaCounts.photos + mediaCounts.videos;
  // Show this overlapping option only when editing an existing aggregate selection.
  if (allVideosSelected || keepVideoAggregate) formatCounts.set(ALL_VIDEO_FORMATS, allVideoFormatCount);
  return {
    fileFormats: sortedOptions(formatCounts),
    shoots: sortedOptions(shootCounts),
    mediaCounts, suspectedClockResetCount, virtualCopyCount, invalidDateCount,
    videoVirtualCopiesExcluded, videosWithInvalidDatesExcluded, videosWithClockResetsExcluded,
  };
}
