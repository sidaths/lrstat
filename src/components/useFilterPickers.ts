import { useCallback, useMemo } from 'react';
import type { ModelBrands } from '../lib/gearBrands';
import { duckdbEngine, type FilterOptions } from '../lib/duckdbEngine';
import {
  checkboxValue,
  sectionCountsCurrent,
  gearSelection,
  resolveCheckbox,
  type CheckboxSectionConfig,
  type FilterDropdownValue,
  type FilterSectionConfig,
} from '../lib/filterDropdownState';
import type { FilterSearchTerms } from '../lib/filterSearchTerms';
import {
  createDateFilters, formatDateFilter, formatIsoYear, yearSetFilter,
} from '../lib/dateFilters';
import { formatBoundsShort } from '../lib/gpsMapUtils';
import type { GlobalFilters, GpsFilter, PickFilter } from '../types/photo';
import { useExposurePicker } from './ExposureFilter';
import { catalogCheckboxSection, catalogRadioSection, resolveCatalogRadio } from './catalogSections';
import { editPicker } from './editPicker';
import type { FilterPicker } from './filterPicker';
import { mediaPicker } from './mediaPicker';
import type { DraftOptions } from './SearchableFilterDropdown';
import {
  describeCameraSpecs, describeGear, describeLensSpecs, describeLocation, describeRating,
  PICK_OPTIONS, RATING_DEFAULT_SUMMARY,
} from './filterDescriptions';

export type FilterCountsStatus = 'pending' | 'failed' | 'ready';

const STAR_VALUES = [5, 4, 3, 2, 1, 0] as const;

function gearPicker(
  gear: 'camera' | 'lens',
  brandOptions: FilterOptions['cameraBrands'],
  modelOptions: FilterOptions['cameras'],
  modelBrands: ModelBrands,
  searchTerms: FilterSearchTerms,
  brands: string[],
  models: string[],
  excluded: string[],
  matchNone: boolean
) {
  const label = gear === 'camera' ? 'Camera Models' : 'Lens Models';
  const fields = GEAR_FILTER_FIELDS[gear];
  const brandTerms = searchTerms[fields.brands];
  const modelTerms = searchTerms[fields.models];
  const sections: FilterSectionConfig[] = [
    {
      id: 'brands', kind: 'checkbox', gear: 'brand', label: 'Brands',
      options: brandOptions.map(b => ({ ...b, label: b.value, keywords: brandTerms.get(b.value) })),
    },
    {
      id: 'models', kind: 'checkbox', gear: 'model', label, modelBrands,
      options: modelOptions.map(m => ({ ...m, label: m.value, keywords: modelTerms.get(m.value) })),
    },
  ];
  const value: FilterDropdownValue = {
    brands: checkboxValue(brands, false),
    models: { ...checkboxValue(models, matchNone && models.length === 0), excluded },
  };
  const { summary, defaultSummary } = describeGear(gear, brands, models, excluded, matchNone);
  return { sections, value, summary, defaultSummary };
}

export const GEAR_FILTER_FIELDS = {
  camera: { models: 'cameras', brands: 'cameraBrands', exclusions: 'excludedCameras' },
  lens: { models: 'lenses', brands: 'lensBrands', exclusions: 'excludedLenses' },
} as const;

export function useFilterPickers(
  filters: GlobalFilters,
  options: FilterOptions,
  countsStatus: FilterCountsStatus,
  revision?: number,
): FilterPicker[] {
  // 1. Dates
  const dateSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'dates',
        kind: 'date-range',
        label: 'Date Range',
        minDate: options.minDate,
        maxDate: options.maxDate,
        availableYears: options.years,
        relativePresets: true,
      },
    ],
    [options.minDate, options.maxDate, options.years]
  );

  const dateValue = useMemo<FilterDropdownValue>(() => {
    if (filters.datePreset) {
      return { dates: { kind: 'date-range', from: null, to: null, datePreset: filters.datePreset } };
    }
    if (filters.years.length > 0) {
      return {
        dates: { kind: 'date-range', from: null, to: null, years: filters.years },
      };
    }
    const from =
      filters.dateFrom ??
      (filters.yearFrom !== null ? `${formatIsoYear(filters.yearFrom)}-01-01` : null);
    const to =
      filters.dateTo ??
      (filters.yearTo !== null ? `${formatIsoYear(filters.yearTo)}-12-31` : null);
    return {
      dates: { kind: 'date-range', from, to },
    };
  }, [filters.datePreset, filters.dateFrom, filters.dateTo, filters.yearFrom, filters.yearTo, filters.years]);

  const applyDateDraft = (draft: FilterDropdownValue, base = filters): GlobalFilters => {
    const r = draft.dates;
    if (r?.kind !== 'date-range') return { ...base, ...createDateFilters() };
    if (r.datePreset) return { ...base, ...createDateFilters({ datePreset: r.datePreset }) };
    if (r.years?.length) return { ...base, ...yearSetFilter(r.years) };
    const { from, to } = r;
    const isFullYearSpan =
      (!from || /^\d{4}-01-01$/.test(from)) &&
      (!to || /^\d{4}-12-31$/.test(to));
    const fields = isFullYearSpan
      ? {
          yearFrom: from ? Number(from.slice(0, 4)) : null,
          yearTo: to ? Number(to.slice(0, 4)) : null,
        }
      : { dateFrom: from, dateTo: to };
    return { ...base, ...createDateFilters(fields) };
  };

  const dateSummary = formatDateFilter(filters);

  // 2. Camera Specs (Sensor Format + Camera Type + Lens Mount)
  const cameraSpecsSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'sensorFormats',
        kind: 'checkbox',
        label: 'Sensor Format',
        unrestricted: { label: 'All sensor formats' },
        options: options.sensorFormats.map((s) => ({
          value: s.value,
          label: s.value,
          count: s.count,
        })),
      },
      {
        id: 'cameraTypes',
        kind: 'checkbox',
        label: 'Camera Type',
        unrestricted: { label: 'All camera types' },
        options: options.cameraTypes.map((t) => ({
          value: t.value,
          label: t.value,
          count: t.count,
        })),
      },
      {
        id: 'cameraMounts',
        kind: 'checkbox',
        label: 'Lens Mount',
        unrestricted: { label: 'All lens mounts' },
        options: options.cameraMounts.map((m) => ({
          value: m.value,
          label: m.value,
          count: m.count,
        })),
      },
    ],
    [options.cameraMounts, options.cameraTypes, options.sensorFormats]
  );

  const cameraSpecsValue = useMemo<FilterDropdownValue>(() => {
    return {
      sensorFormats: checkboxValue(filters.sensorFormats, filters.sensorFormatsMatchNone),
      cameraTypes: checkboxValue(filters.cameraTypes, filters.cameraTypesMatchNone),
      cameraMounts: checkboxValue(filters.cameraMounts, filters.cameraMountsMatchNone),
    };
  }, [
    filters.cameraMounts,
    filters.cameraMountsMatchNone,
    filters.cameraTypes,
    filters.cameraTypesMatchNone,
    filters.sensorFormats,
    filters.sensorFormatsMatchNone,
  ]);

  const applyCameraSpecsDraft = (draft: FilterDropdownValue, base = filters): GlobalFilters => {
    const sf = resolveCheckbox(draft.sensorFormats);
    const ct = resolveCheckbox(draft.cameraTypes);
    const cm = resolveCheckbox(draft.cameraMounts);
    return {
      ...base,
      sensorFormats: sf.selected,
      sensorFormatsMatchNone: sf.matchNone,
      cameraTypes: ct.selected,
      cameraTypesMatchNone: ct.matchNone,
      cameraMounts: cm.selected,
      cameraMountsMatchNone: cm.matchNone,
    };
  };

  const cameraSpecsSummary = describeCameraSpecs(filters);

  // 3. Lens Specs
  const lensSpecsSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'lensTypes',
        kind: 'checkbox',
        label: 'Lens Type',
        unrestricted: { label: 'All lens types' },
        options: options.lensTypes.map((o) => ({
          value: o.value,
          label: o.value,
          count: o.count,
        })),
      },
      {
        id: 'lensSpeedClasses',
        kind: 'checkbox',
        label: 'Max Aperture',
        unrestricted: { label: 'All maximum apertures' },
        options: options.lensSpeedClasses.map((o) => ({
          value: o.value,
          label: o.value,
          count: o.count,
        })),
      },
      {
        id: 'lensApertureTypes',
        kind: 'checkbox',
        label: 'Aperture Type',
        unrestricted: { label: 'All aperture types' },
        options: options.lensApertureTypes.map((o) => ({
          value: o.value,
          label: o.value,
          count: o.count,
        })),
      },
      {
        id: 'focalLength35mmBuckets',
        kind: 'checkbox',
        label: 'Primary Focal Class (35mm equiv.)',
        unrestricted: { label: 'All 35mm-equivalent ranges' },
        options: options.focalLength35mmBuckets.map(o => ({ ...o, label: o.value })),
      },
      ...(filters.lensFocalClasses.length || filters.lensFocalClassesMatchNone ? [{
        id: 'lensFocalClasses',
        kind: 'checkbox' as const,
        label: 'Saved Primary Lens Class',
        unrestricted: { label: 'All lens classes' },
        options: options.lensFocalClasses
          .filter(o => filters.lensFocalClasses.includes(o.value))
          .map(o => ({ ...o, label: o.value })),
      }] : []),
      ...(filters.focalLengthBucket ? [{
        id: 'focalLengthBucket',
        kind: 'toggle' as const,
        label: 'Actual Focal Length',
        optionLabel: filters.focalLengthBucket,
        defaultChecked: false,
      }] : []),
      {
        id: 'lensFocalCoverages',
        kind: 'checkbox',
        label: 'Focal Coverage (Overlap)',
        unrestricted: { label: 'All focal coverages' },
        options: options.lensFocalCoverages.map((o) => ({
          value: o.value,
          label: o.value,
          count: o.count,
        })),
      },
      {
        id: 'lensTraits',
        kind: 'checkbox',
        label: 'Special Traits',
        unrestricted: { label: 'All traits' },
        options: options.lensTraits.map((o) => ({
          value: o.value,
          label: o.value,
          count: o.count,
        })),
      },
    ],
    [
      filters.focalLengthBucket,
      filters.lensFocalClasses,
      filters.lensFocalClassesMatchNone,
      options.focalLength35mmBuckets,
      options.lensApertureTypes,
      options.lensFocalClasses,
      options.lensFocalCoverages,
      options.lensSpeedClasses,
      options.lensTraits,
      options.lensTypes,
    ]
  );

  const lensSpecsValue = useMemo<FilterDropdownValue>(() => {
    return {
      lensTypes: checkboxValue(filters.lensTypes, filters.lensTypesMatchNone),
      lensSpeedClasses: checkboxValue(filters.lensSpeedClasses, filters.lensSpeedClassesMatchNone),
      lensApertureTypes: checkboxValue(filters.lensApertureTypes, filters.lensApertureTypesMatchNone),
      focalLength35mmBuckets: checkboxValue(filters.focalLength35mmBuckets, filters.focalLength35mmBucketsMatchNone),
      focalLengthBucket: { kind: 'toggle', checked: Boolean(filters.focalLengthBucket) },
      lensFocalClasses: checkboxValue(filters.lensFocalClasses, filters.lensFocalClassesMatchNone),
      lensFocalCoverages: checkboxValue(filters.lensFocalCoverages, filters.lensFocalCoveragesMatchNone),
      lensTraits: checkboxValue(filters.lensTraits, filters.lensTraitsMatchNone),
    };
  }, [
    filters.focalLength35mmBuckets,
    filters.focalLength35mmBucketsMatchNone,
    filters.focalLengthBucket,
    filters.lensApertureTypes,
    filters.lensApertureTypesMatchNone,
    filters.lensFocalClasses,
    filters.lensFocalClassesMatchNone,
    filters.lensFocalCoverages,
    filters.lensFocalCoveragesMatchNone,
    filters.lensSpeedClasses,
    filters.lensSpeedClassesMatchNone,
    filters.lensTraits,
    filters.lensTraitsMatchNone,
    filters.lensTypes,
    filters.lensTypesMatchNone,
  ]);

  const applyLensSpecsDraft = (draft: FilterDropdownValue, base = filters): GlobalFilters => {
    const lt = resolveCheckbox(draft.lensTypes);
    const ls = resolveCheckbox(draft.lensSpeedClasses);
    const la = resolveCheckbox(draft.lensApertureTypes);
    const equivalent = resolveCheckbox(draft.focalLength35mmBuckets);
    const actual = draft.focalLengthBucket;
    const lf = resolveCheckbox(draft.lensFocalClasses);
    const lc = resolveCheckbox(draft.lensFocalCoverages);
    const tr = resolveCheckbox(draft.lensTraits);
    return {
      ...base,
      lensTypes: lt.selected,
      lensTypesMatchNone: lt.matchNone,
      lensSpeedClasses: ls.selected,
      lensSpeedClassesMatchNone: ls.matchNone,
      lensApertureTypes: la.selected,
      lensApertureTypesMatchNone: la.matchNone,
      focalLength35mmBuckets: equivalent.selected,
      focalLength35mmBucketsMatchNone: equivalent.matchNone,
      focalLengthBucket: actual?.kind === 'toggle' && actual.checked ? base.focalLengthBucket : null,
      lensFocalClasses: lf.selected,
      lensFocalClassesMatchNone: lf.matchNone,
      lensFocalCoverages: lc.selected,
      lensFocalCoveragesMatchNone: lc.matchNone,
      lensTraits: tr.selected,
      lensTraitsMatchNone: tr.matchNone,
    };
  };

  const lensSpecsSummary = describeLensSpecs(filters);

  // 4. A brand follows new catalog members. An explicit model list stays fixed.
  const { gearBrands, filterSearchTerms } = duckdbEngine;
  const camera = useMemo(() => gearPicker(
    'camera', options.cameraBrands, options.cameras, gearBrands.cameras, filterSearchTerms, filters.cameraBrands,
    filters.cameras, filters.excludedCameras, filters.camerasMatchNone
  ), [options.cameraBrands, options.cameras, gearBrands.cameras, filterSearchTerms, filters.cameraBrands,
    filters.cameras, filters.excludedCameras, filters.camerasMatchNone]);

  const lens = useMemo(() => gearPicker(
    'lens', options.lensBrands, options.lenses, gearBrands.lenses, filterSearchTerms, filters.lensBrands,
    filters.lenses, filters.excludedLenses, filters.lensesMatchNone
  ), [options.lensBrands, options.lenses, gearBrands.lenses, filterSearchTerms, filters.lensBrands,
    filters.lenses, filters.excludedLenses, filters.lensesMatchNone]);

  const applyCameraDraft = (draft: FilterDropdownValue, base = filters): GlobalFilters => {
    const { brands, models, excluded, matchNone } = gearSelection(draft);
    return {
      ...base, cameras: models, cameraBrands: brands,
      excludedCameras: excluded, camerasMatchNone: matchNone,
    };
  };

  const applyLensDraft = (draft: FilterDropdownValue, base = filters): GlobalFilters => {
    const { brands, models, excluded, matchNone } = gearSelection(draft);
    return {
      ...base, lenses: models, lensBrands: brands,
      excludedLenses: excluded, lensesMatchNone: matchNone,
    };
  };

  // 4. Locations
  const locationSections = useMemo<FilterSectionConfig[]>(() => {
    const secs: FilterSectionConfig[] = [
      {
        id: 'countries',
        kind: 'checkbox',
        label: 'Countries',
        unrestricted: { label: 'All countries' },
        options: options.countries.map((c) => ({
          ...c,
          label: c.value,
          keywords: filterSearchTerms.countries.get(c.value),
        })),
      },
      {
        id: 'cities',
        kind: 'checkbox',
        label: 'Cities',
        optionPageSize: 20,
        unrestricted: { label: 'All cities' },
        singleSectionSearch: true,
        options: [],
      },
      {
        id: 'gps',
        kind: 'radio',
        label: 'GPS Coordinates',
        defaultValue: 'all',
        options: [
          { value: 'all', label: 'Any GPS status', count: options.gpsCounts.all },
          {
            value: 'with_gps',
            label: 'GPS available',
            count: options.gpsCounts.withGps,
            keywords: ['has gps', 'with gps'],
          },
          {
            value: 'without_gps',
            label: 'No GPS',
            count: options.gpsCounts.withoutGps,
            keywords: ['missing gps', 'without gps'],
          },
        ],
      },
      {
        id: 'offlineGps',
        kind: 'toggle',
        label: 'Offline Lookup',
        optionLabel: 'Include offline GPS countries',
        count: options.gpsCounts.offlineGps,
        defaultChecked: true,
      },
    ];
    if (filters.locationBounds) {
      secs.push({
        id: 'customArea',
        kind: 'toggle',
        label: 'Map Area',
        optionLabel: `Custom (${formatBoundsShort(filters.locationBounds)})`,
        defaultChecked: false,
      });
    }
    return secs;
  }, [filterSearchTerms.countries, filters.locationBounds, options.countries, options.gpsCounts]);

  const locationValue = useMemo<FilterDropdownValue>(() => {
    const val: FilterDropdownValue = {
      gps: { kind: 'radio', value: filters.gps },
      countries: checkboxValue(filters.countries, filters.countriesMatchNone),
      cities: checkboxValue(filters.cities, filters.citiesMatchNone),
      offlineGps: { kind: 'toggle', checked: filters.includeOfflineGps },
    };
    if (filters.locationBounds) {
      val.customArea = { kind: 'toggle', checked: true };
    }
    return val;
  }, [
    filters.cities,
    filters.citiesMatchNone,
    filters.countries,
    filters.countriesMatchNone,
    filters.gps,
    filters.includeOfflineGps,
    filters.locationBounds,
  ]);

  const loadLocationOptions = useCallback<() => Promise<DraftOptions>>(async () => {
    const cities = (await duckdbEngine.queryCityOptions(filters))
      .map(city => ({ ...city, label: city.value }));
    return (draft, base) => ({
      sections: base.sections.map(section => {
        if (section.kind !== 'checkbox' && section.kind !== 'radio') return section;
        const options = section.id === 'cities' ? cities : section.options;
        const current = (section.id === 'cities' || base.countsReady) &&
          sectionCountsCurrent(section, draft, base.applied);
        return { ...section, options: current ? options : options.map(({ count, ...option }) => option) };
      }),
    });
  }, [filters, revision]);

  const applyLocationDraft = (draft: FilterDropdownValue, base = filters): GlobalFilters => {
    const g = draft.gps;
    const off = draft.offlineGps;
    const area = draft.customArea;
    const gps: GpsFilter = g?.kind === 'radio' ? (g.value as GpsFilter) : 'all';
    const { selected: countries, matchNone: countriesMatchNone } = resolveCheckbox(draft.countries);
    const { selected: cities, matchNone: citiesMatchNone } = resolveCheckbox(draft.cities);
    const includeOfflineGps = off?.kind === 'toggle' ? off.checked : true;
    const locationBounds =
      area?.kind === 'toggle' && area.checked ? base.locationBounds : null;
    return {
      ...base,
      gps,
      countries,
      countriesMatchNone,
      cities,
      citiesMatchNone,
      includeOfflineGps,
      locationBounds,
    };
  };

  const locationSummary = describeLocation(filters);

  // 5. Ratings & Tags
  const showColors = options.colorLabels.length > 0 || filters.colorLabels.length > 0 || filters.colorLabelsMatchNone;
  const ratingCheckboxes = useMemo<CheckboxSectionConfig[]>(() => {
    const secs: CheckboxSectionConfig[] = [
      {
        id: 'stars',
        kind: 'checkbox',
        label: 'Star Rating',
        unrestricted: { label: 'All ratings' },
        options: STAR_VALUES.map((r) => ({
          value: String(r),
          label: r === 0 ? 'Unrated' : `${r} ★`,
          count: options.ratingCounts[r] ?? 0,
          keywords: r === 0 ? ['0', 'none'] : [`${r} star`, `${r} stars`],
        })),
      },
      {
        id: 'flags',
        kind: 'checkbox',
        label: 'Pick Flag',
        unrestricted: { label: 'All flags' },
        options: PICK_OPTIONS.map((p) => ({
          value: p.value,
          label: p.label,
          count: options.pickCounts[p.value] ?? 0,
        })),
      },
    ];

    if (showColors) {
      secs.push({
        id: 'colorLabels',
        kind: 'checkbox',
        label: 'Color Labels',
        unrestricted: { label: 'All color labels' },
        options: options.colorLabels.map((cl) => ({
          value: cl.value,
          label: cl.value,
          count: cl.count,
        })),
      });
    }
    return secs;
  }, [options.colorLabels, options.pickCounts, options.ratingCounts, showColors]);

  // Inline reset and the active summary work before opening the picker.
  const ratingSections = useMemo(() => [
    ...ratingCheckboxes,
    catalogCheckboxSection('keywords', 'Keywords', [], false),
    catalogRadioSection('collections', 'Collections', [], false),
  ], [ratingCheckboxes]);

  const ratingValue = useMemo<FilterDropdownValue>(() => {
    const hasMinimum = filters.ratings.length === 0 && filters.minRating > 0;
    const ratings = hasMinimum
      ? STAR_VALUES.filter(rating => rating >= filters.minRating)
      : filters.ratings;
    const ratingsMatchNone = filters.ratingsMatchNone || (hasMinimum && ratings.length === 0);
    const picks = filters.picks.length > 0 || filters.pick === 'all' ? filters.picks : [filters.pick];
    const res: FilterDropdownValue = {
      stars: checkboxValue(ratings.map(String), ratingsMatchNone),
      flags: checkboxValue(picks, filters.picksMatchNone),
      keywords: checkboxValue(filters.keywords, false),
      collections: { kind: 'radio', value: filters.collection ?? '' },
    };
    if (showColors) {
      res.colorLabels = checkboxValue(filters.colorLabels, filters.colorLabelsMatchNone);
    }
    return res;
  }, [
    filters.collection,
    filters.colorLabels,
    filters.colorLabelsMatchNone,
    filters.keywords,
    filters.minRating,
    filters.pick,
    filters.picks,
    filters.picksMatchNone,
    filters.ratings,
    filters.ratingsMatchNone,
    showColors,
  ]);

  const loadRatingOptions = useCallback<() => Promise<DraftOptions>>(async () => {
    // Ratings and existing choices remain editable if the tag lists fail.
    const tags = await duckdbEngine.queryTagOptions(filters).catch(() => null);
    return (draft, base) => {
      // The footer previews the whole draft. Suppress counts for a field
      // when a sibling changed since the options were queried.
      const sections = base.sections
        .filter(section => section.id !== 'keywords' && section.id !== 'collections')
        .map(section => {
          if (section.kind !== 'checkbox' || (base.countsReady && sectionCountsCurrent(section, draft, base.applied))) {
            return section;
          }
          return { ...section, options: section.options.map(opt => ({ ...opt, count: undefined })) };
        });
      if (tags?.keywords.length || filters.keywords.length) {
        sections.push(catalogCheckboxSection(
          'keywords', 'Keywords', tags?.keywords ?? filters.keywords.map(value => ({ value })),
          sectionCountsCurrent({ id: 'keywords' }, draft, base.applied),
        ));
      }
      if (tags?.collections.length || filters.collection) {
        sections.push(catalogRadioSection(
          'collections', 'Collections', tags?.collections ?? (filters.collection ? [{ value: filters.collection }] : []),
          sectionCountsCurrent({ id: 'collections' }, draft, base.applied),
        ));
      }
      return {
        sections,
        warning: tags ? undefined : 'Could not load keywords and collections. Reopen the filter to try again.',
      };
    };
  }, [filters]);

  const applyRatingDraft = (draft: FilterDropdownValue, base = filters): GlobalFilters => {
    const stars = resolveCheckbox(draft.stars);
    const flags = resolveCheckbox(draft.flags);
    const { selected: colorLabels, matchNone: colorLabelsMatchNone } = resolveCheckbox(draft.colorLabels);
    const ratings = stars.selected.map(Number).filter(Number.isFinite);
    const picks = flags.selected as Exclude<PickFilter, 'all'>[];

    return {
      ...base,
      minRating: 0,
      // Only these two facets have a fixed, exhaustive set of choices.
      ratings: STAR_VALUES.every(r => ratings.includes(r)) ? [] : ratings,
      ratingsMatchNone: stars.matchNone,
      // The pie chart toggles the same single flag before and after a reload.
      pick: picks.length === 1 ? picks[0] : 'all',
      picks: picks.length === 1 || PICK_OPTIONS.every(p => picks.includes(p.value)) ? [] : picks,
      picksMatchNone: flags.matchNone,
      colorLabels,
      colorLabelsMatchNone,
      keywords: resolveCheckbox(draft.keywords).selected,
      collection: resolveCatalogRadio(draft.collections),
    };
  };

  const ratingSummary = describeRating(filters, true);

  const edits = useMemo(
    () => editPicker(filters, options.editCounts, countsStatus === 'ready'),
    [filters, options.editCounts, countsStatus]
  );

  const media = useMemo(
    () => mediaPicker(filters, options, countsStatus === 'ready'),
    [filters, options, countsStatus]
  );

  const exposure = useExposurePicker(filters);

  return [
    {
      id: 'years',
      group: 'dates',
      label: 'Dates',
      defaultSummary: 'All dates',
      summary: dateSummary,
      wrapSummaryAt: ' → ',
      sections: dateSections,
      value: dateValue,
      searchPlaceholder: 'Search ranges, years or decades...',
      apply: applyDateDraft,
    },
    {
      id: 'camera-specs',
      group: 'cameraSpecs',
      label: 'Camera Specs',
      defaultSummary: 'All specs',
      summary: cameraSpecsSummary,
      sections: cameraSpecsSections,
      value: cameraSpecsValue,
      searchPlaceholder: 'Search format, type, or mount...',
      apply: applyCameraSpecsDraft,
    },
    {
      ...camera,
      id: 'camera',
      group: 'camera',
      label: 'Camera Models',
      searchPlaceholder: 'Search camera brands or models...',
      apply: applyCameraDraft,
    },
    {
      id: 'lens-specs',
      group: 'lensSpecs',
      label: 'Lens Specs',
      defaultSummary: 'All specs',
      summary: lensSpecsSummary,
      sections: lensSpecsSections,
      value: lensSpecsValue,
      searchPlaceholder: 'Search prime/zoom, speed, focal class, or trait...',
      apply: applyLensSpecsDraft,
    },
    {
      ...lens,
      id: 'lens',
      group: 'lens',
      label: 'Lenses',
      searchPlaceholder: 'Search brands or lenses...',
      apply: applyLensDraft,
    },
    exposure,
    {
      id: 'location',
      group: 'locations',
      label: 'Locations',
      defaultSummary: 'All locations',
      summary: locationSummary,
      sections: locationSections,
      value: locationValue,
      loadDraftOptions: loadLocationOptions,
      searchPlaceholder: 'Search cities, countries or GPS...',
      apply: applyLocationDraft,
    },
    {
      id: 'rating',
      group: 'ratings',
      label: 'Ratings & Tags',
      defaultSummary: RATING_DEFAULT_SUMMARY,
      summary: ratingSummary,
      sections: ratingSections,
      value: ratingValue,
      loadDraftOptions: loadRatingOptions,
      searchPlaceholder: 'Search ratings or tags...',
      apply: applyRatingDraft,
    },
    {
      id: 'edits',
      group: 'edits',
      label: 'Edits',
      defaultSummary: 'All edits',
      summary: edits.summary,
      sections: edits.sections,
      value: edits.value,
      deriveDraft: draft => ({ sections: edits.sectionsFor(draft) }),
      searchPlaceholder: 'Search edits...',
      apply: edits.apply,
    },
    {
      ...media,
      id: 'media',
      group: 'media',
      label: 'Media',
      defaultSummary: 'Photos only',
      searchPlaceholder: 'Search formats or folders...',
    },
  ];
}
