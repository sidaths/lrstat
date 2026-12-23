import {
  checkboxValue, resolveCheckbox, withMissingSelections,
  type FilterDropdownValue, type FilterSectionConfig,
} from '../lib/filterDropdownState';
import type { FilterOptions } from '../lib/duckdbEngine';
import { deriveMediaCounts } from '../lib/mediaFacets';
import { ALL_VIDEO_FORMATS, canFilterClockResets } from '../lib/sqlQueryBuilder';
import type { GlobalFilters, MediaFilter } from '../types/photo';
import { catalogRadioSection, resolveCatalogRadio } from './catalogRadioSection';

const mediaLabels: Record<MediaFilter, string> = {
  photos: 'Photos only', all: 'Photos + Videos', videos: 'Videos only',
};

function formatLabel(value: string) {
  return value === ALL_VIDEO_FORMATS ? 'All video formats' : value;
}

function mediaSummary(filters: GlobalFilters) {
  const parts = [];
  if (filters.media !== 'photos' || !filters.excludeVirtualCopies) parts.push(mediaLabels[filters.media]);
  if (!filters.excludeVirtualCopies) parts.push('Virtual copies');
  if (filters.includeSuspectedClockResets) parts.push('Clock resets');
  if (filters.fileFormatsMatchNone) parts.push('No formats (0)');
  else if (filters.fileFormats.length === 1) parts.push(formatLabel(filters.fileFormats[0]));
  else if (filters.fileFormats.length > 1) parts.push(`${filters.fileFormats.length} formats`);
  if (filters.shootName) parts.push(`Shoot: ${filters.shootName}`);
  return parts.join(' · ') || mediaLabels.photos;
}

export function mediaPicker(filters: GlobalFilters, options: FilterOptions, countsReady: boolean) {
  const value: FilterDropdownValue = {
    media: { kind: 'radio', value: filters.media },
    copies: { kind: 'toggle', checked: !filters.excludeVirtualCopies },
    clockResets: { kind: 'toggle', checked: filters.includeSuspectedClockResets },
    formats: checkboxValue(filters.fileFormats, filters.fileFormatsMatchNone),
    shoots: { kind: 'radio', value: filters.shootName ?? '' },
  };

  function apply(draft: FilterDropdownValue): GlobalFilters {
    const { media, copies, clockResets } = draft;
    const { selected, matchNone } = resolveCheckbox(draft.formats);
    const next: GlobalFilters = {
      ...filters,
      media: media?.kind === 'radio' ? (media.value as MediaFilter) : 'photos',
      excludeVirtualCopies: !(copies?.kind === 'toggle' && copies.checked),
      includeSuspectedClockResets: clockResets?.kind === 'toggle' && clockResets.checked,
      fileFormats: selected,
      fileFormatsMatchNone: matchNone,
      shootName: resolveCatalogRadio(draft.shoots),
    };
    if (!canFilterClockResets(next)) next.includeSuspectedClockResets = false;
    return next;
  }

  function sectionsFor(next: GlobalFilters, counts: ReturnType<typeof deriveMediaCounts>) {
    const sections: FilterSectionConfig[] = [
      {
        id: 'media', kind: 'radio', label: 'Media Type', defaultValue: 'photos',
        options: (['photos', 'all', 'videos'] as const).map(value => ({
          value, label: mediaLabels[value], count: countsReady ? counts.mediaCounts[value] : undefined,
        })),
      },
      {
        id: 'copies', kind: 'toggle', optionLabel: 'Include virtual copies', defaultChecked: false,
        count: countsReady ? counts.virtualCopyCount : undefined,
      },
    ];
    if (canFilterClockResets(next)) {
      sections.push({
        id: 'clockResets', kind: 'toggle', defaultChecked: false,
        optionLabel: 'Include videos with possible clock resets (1 Jan 1904 or 1970, 00:00:00)',
        count: countsReady ? counts.suspectedClockResetCount : undefined,
      });
    }
    sections.push({
      id: 'formats', kind: 'checkbox', label: 'File Formats',
      unrestricted: { label: 'All file formats' },
      options: counts.fileFormats.map(({ value, count }) => ({
        value, label: formatLabel(value), count: countsReady ? count : undefined,
      })),
    });
    if (counts.shoots.length || filters.shootName || next.shootName) {
      sections.push(catalogRadioSection('shoots', 'Shoots / Folders', counts.shoots, countsReady));
    }
    return sections;
  }

  function deriveDraft(draft: FilterDropdownValue) {
    const next = apply(draft);
    // A legacy "All video formats" choice remains available until Apply,
    // even if the draft has just unchecked it.
    const counts = deriveMediaCounts(options.mediaFacetRows, next, filters.fileFormats.includes(ALL_VIDEO_FORMATS));
    return {
      // Keep any format or shoot selected earlier in the draft editable.
      sections: withMissingSelections(sectionsFor(next, counts), draft),
      matching: countsReady ? counts.mediaCounts[next.media] : undefined,
    };
  }

  return { value, sections: sectionsFor(filters, options), summary: mediaSummary(filters), apply, deriveDraft };
}
