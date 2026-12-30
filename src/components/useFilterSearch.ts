import { useEffect, useMemo, useState } from 'react';
import type { GlobalFilters } from '../types/photo';
import { duckdbEngine, type FilterOptions, type FilterSearchValueField } from '../lib/duckdbEngine';
import { withMissingSelections, type FilterDropdownValue, type FilterSectionConfig } from '../lib/filterDropdownState';
import { useExposurePicker } from './ExposureFilter';
import { catalogCheckboxSection, catalogRadioSection } from './catalogSections';
import { useFilterPickers, type FilterCountsStatus } from './useFilterPickers';
import { describeFilterGroup } from './filterDescriptions';
import type { FilterPicker } from './filterPicker';

interface Lists {
  population: GlobalFilters;
  exposure?: FilterSectionConfig[];
  cities?: FilterSectionConfig;
  keywords?: FilterSectionConfig;
  collections?: FilterSectionConfig;
  refreshed?: FilterOptions;
  failed: string[];
  loading: boolean;
}

const names = { cities: 'Cities', collections: 'Collections', keywords: 'Keywords' } as const;

// A date or copy policy change can expose new values. Other selections change
// photo counts only, so keep their option lists and search indexes intact.
function useSearchLists(filters: GlobalFilters, pending: GlobalFilters) {
  const { excludeInvalidDates, excludeVirtualCopies, includeSuspectedClockResets } = pending;
  const population = useMemo(() =>
    filters.excludeInvalidDates === excludeInvalidDates && filters.excludeVirtualCopies === excludeVirtualCopies &&
      filters.includeSuspectedClockResets === includeSuspectedClockResets ? filters
      : { ...filters, excludeInvalidDates, excludeVirtualCopies, includeSuspectedClockResets },
  [filters, excludeInvalidDates, excludeVirtualCopies, includeSuspectedClockResets]);
  const [loaded, setLoaded] = useState<Lists>({ population, failed: [], loading: true });
  const { loadDraftOptions, value } = useExposurePicker(population);

  useEffect(() => {
    let current = true;
    async function load<T>(label: string, request: Promise<T>, convert: (data: T) => Partial<Lists>) {
      try {
        const data = await request;
        if (!current) return;
        const update = convert(data);
        setLoaded(previous => ({ ...previous, ...update }));
      } catch {
        if (current) setLoaded(previous => ({ ...previous, failed: [...previous.failed, label] }));
      }
    }
    setLoaded({ population, failed: [], loading: true });
    // Coalesce changes to the inclusion policies before refreshing the
    // catalog. Publish each smaller list as soon as it is available.
    async function refresh() {
      const jobs = [load('Exposure', loadDraftOptions(), derive => ({ exposure: derive(value).sections }))];
      for (const id of Object.keys(names) as FilterSearchValueField[]) {
        jobs.push(load(names[id], duckdbEngine.queryFilterSearchValues(population, id), rows => ({
          [id]: id === 'collections' ? catalogRadioSection(id, names[id], rows, false)
            : catalogCheckboxSection(id, names[id], rows, false),
        })));
      }
      if (population !== filters) {
        jobs.push(load('Filter options', duckdbEngine.queryFilterOptions(population), refreshed => ({ refreshed })));
      }
      await Promise.all(jobs);
      if (current) setLoaded(previous => ({ ...previous, loading: false }));
    }
    const timer = window.setTimeout(refresh, population === filters ? 0 : 150);
    return () => { current = false; window.clearTimeout(timer); };
  }, [filters, population, loadDraftOptions, value]);

  return { population, lists: loaded.population === population ? loaded : undefined };
}

export function useFilterSearch(
  filters: GlobalFilters, pending: GlobalFilters, options: FilterOptions, countsStatus: FilterCountsStatus,
  drafts: Record<string, FilterDropdownValue>,
) {
  const { lists, population } = useSearchLists(filters, pending);
  // Keep conditional fields from the applied filters editable until Apply.
  // Only the media scope controls which policy switches the picker offers.
  const source = useMemo(() => population.media === pending.media ? population
    : { ...population, media: pending.media }, [population, pending.media]);
  const pickers = useFilterPickers(source, lists?.refreshed ?? options, 'pending');
  const choices = pickers.map((picker): FilterPicker => {
    const value = drafts[picker.id] ?? picker.value;
    let sections = picker.sections;
    if (picker.id === 'exposure' && lists?.exposure) sections = lists.exposure;
    if (picker.id === 'edits' && picker.deriveDraft) {
      sections = picker.deriveDraft(value, { sections, applied: picker.value, countsReady: false }).sections;
    }
    const filled = sections.map(section => {
      if (section.id === 'cities' || section.id === 'keywords' || section.id === 'collections') {
        return lists?.[section.id] ?? section;
      }
      return section;
    });
    const summary = drafts[picker.id] ? describeFilterGroup(picker.group, pending, true) : picker.summary;
    return { ...picker, summary, value,
      sections: lists && !lists.loading ? withMissingSelections(filled, value) : filled };
  });
  const failed = lists?.failed ?? [];
  return {
    choices,
    loading: !lists || lists.loading || countsStatus === 'pending',
    failed: countsStatus === 'failed' ? ['Filter options', ...failed] : failed,
  };
}

export function useMatchingCount(filters: GlobalFilters, pending: GlobalFilters, appliedCount?: number) {
  const [preview, setPreview] = useState<{ pending: GlobalFilters; count?: number }>();
  useEffect(() => {
    if (pending === filters) return;
    let current = true;
    const timer = window.setTimeout(() => {
      duckdbEngine.queryFilterCount(pending).then(
        count => { if (current) setPreview({ pending, count }); },
        () => { if (current) setPreview({ pending }); },
      );
    }, 120);
    return () => { current = false; window.clearTimeout(timer); };
  }, [filters, pending]);
  if (pending === filters) return appliedCount;
  return preview?.pending === pending ? preview.count ?? null : undefined;
}
