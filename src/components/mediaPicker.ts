import {
  checkboxValue, resolveCheckbox, withMissingSelections,
  type FilterDropdownValue, type FilterSectionConfig,
} from '../lib/filterDropdownState';
import type { FilterOptions } from '../lib/duckdbEngine';
import { deriveMediaCounts } from '../lib/mediaFacets';
import { ALL_VIDEO_FORMATS, canFilterClockResets } from '../lib/catalogFilters';
import type { GlobalFilters, MediaFilter } from '../types/photo';
import { catalogCheckboxSection, catalogSelectionSummary } from './catalogSections';

const mediaLabels: Record<MediaFilter, string> = {
  photos: 'Photos only', all: 'Photos + Videos', videos: 'Videos only',
};
const exclusionList = new Intl.ListFormat('en', { type: 'conjunction' });

function formatLabel(value: string) {
  return value === ALL_VIDEO_FORMATS ? 'All video formats' : value;
}

export function mediaSummary(filters: GlobalFilters, compact = false) {
  const parts = [];
  if (filters.media !== 'photos' || !filters.excludeVirtualCopies) parts.push(mediaLabels[filters.media]);
  if (!filters.excludeVirtualCopies) parts.push('Virtual copies');
  if (!filters.excludeInvalidDates) parts.push('Invalid dates');
  else if (filters.includeSuspectedClockResets) parts.push('Clock resets');
  if (filters.fileFormatsMatchNone) parts.push('No formats (0)');
  else if (filters.fileFormats.length === 1) parts.push(formatLabel(filters.fileFormats[0]));
  else if (filters.fileFormats.length > 1) parts.push(`${filters.fileFormats.length} formats`);
  if (filters.shootNames.length) parts.push(catalogSelectionSummary(filters.shootNames, 'Shoot', compact));
  return parts.join(' · ') || mediaLabels.photos;
}

export function mediaPicker(filters: GlobalFilters, options: FilterOptions, countsReady: boolean) {
  const value: FilterDropdownValue = {
    media: { kind: 'radio', value: filters.media },
    copies: { kind: 'toggle', checked: !filters.excludeVirtualCopies },
    invalidDates: { kind: 'toggle', checked: !filters.excludeInvalidDates },
    clockResets: { kind: 'toggle', checked: filters.includeSuspectedClockResets },
    formats: checkboxValue(filters.fileFormats, filters.fileFormatsMatchNone),
    shoots: checkboxValue(filters.shootNames, false),
  };

  function readDraft(draft: FilterDropdownValue, base = filters): GlobalFilters {
    const { media, copies, invalidDates, clockResets } = draft;
    const { selected, matchNone } = resolveCheckbox(draft.formats);
    return {
      ...base,
      media: media?.kind === 'radio' ? (media.value as MediaFilter) : 'photos',
      excludeVirtualCopies: !(copies?.kind === 'toggle' && copies.checked),
      excludeInvalidDates: !(invalidDates?.kind === 'toggle' && invalidDates.checked),
      includeSuspectedClockResets: clockResets?.kind === 'toggle' && clockResets.checked,
      fileFormats: selected,
      fileFormatsMatchNone: matchNone,
      shootNames: resolveCheckbox(draft.shoots).selected,
    };
  }

  function apply(draft: FilterDropdownValue, base = filters): GlobalFilters {
    const next = readDraft(draft, base);
    return canFilterClockResets(next) ? next : { ...next, includeSuspectedClockResets: false };
  }

  function sectionsFor(next: GlobalFilters, counts: Pick<FilterOptions,
    'mediaCounts' | 'virtualCopyCount' | 'invalidDateCount' | 'suspectedClockResetCount' | 'fileFormats' | 'shoots'
  >) {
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
      {
        id: 'invalidDates', kind: 'toggle', optionLabel: 'Include invalid dates', defaultChecked: false,
        count: countsReady ? counts.invalidDateCount : undefined,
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
    if (counts.shoots.length || filters.shootNames.length || next.shootNames.length) {
      sections.push(catalogCheckboxSection('shoots', 'Shoots / Folders', counts.shoots, countsReady));
    }
    return sections;
  }

  function deriveDraft(draft: FilterDropdownValue) {
    // Until Apply, keep the previous clock choice available if the date
    // policy changes back. Including invalid dates supersedes it.
    const next = readDraft(draft);
    // A legacy "All video formats" choice remains available until Apply,
    // even if the draft has just unchecked it.
    const counts = deriveMediaCounts(options.mediaFacetRows, next, filters.fileFormats.includes(ALL_VIDEO_FORMATS));
    const exclusions = [];
    if (countsReady && counts.videosWithClockResetsExcluded) {
      const n = counts.videosWithClockResetsExcluded;
      exclusions.push(`${n.toLocaleString()} possible clock ${n === 1 ? 'reset' : 'resets'}`);
    }
    if (countsReady && counts.videosWithInvalidDatesExcluded) {
      const n = counts.videosWithInvalidDatesExcluded;
      exclusions.push(`${n.toLocaleString()} invalid ${n === 1 ? 'date' : 'dates'}`);
    }
    if (countsReady && counts.videoVirtualCopiesExcluded) {
      const n = counts.videoVirtualCopiesExcluded;
      exclusions.push(`${n.toLocaleString()} virtual ${n === 1 ? 'copy' : 'copies'}`);
    }
    const warnings = [];
    if (exclusions.length) warnings.push(`Video counts exclude ${exclusionList.format(exclusions)}.`);
    if (!next.excludeInvalidDates && next.media !== 'photos') {
      warnings.push('This also includes videos with possible clock resets. Year charts can reach back to 1904 or 1970.');
    }
    return {
      warning: warnings.join(' ') || undefined,
      // Keep any format or shoot selected earlier in the draft editable.
      sections: withMissingSelections(sectionsFor(next, counts), draft),
      matching: countsReady ? counts.mediaCounts[next.media] : undefined,
    };
  }

  return { value, sections: sectionsFor(filters, options), summary: mediaSummary(filters, true), apply, deriveDraft };
}
