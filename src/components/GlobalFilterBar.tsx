import { useId, useMemo } from 'react';
import { X } from 'lucide-react';
import {
  formatActiveFilterMergeWarning,
  type FilterGain,
} from '../lib/cleanupFilterImpact';
import type { ModelBrands } from '../lib/gearBrands';
import { duckdbEngine, type FilterOptions } from '../lib/duckdbEngine';
import {
  gearSelection,
  isDropdownValueActive,
  type CheckboxSectionValue,
  type FilterDropdownValue,
  type FilterSectionConfig,
} from '../lib/filterDropdownState';
import { createDefaultFilters, EDIT_FEATURE_DEFS } from '../lib/sqlQueryBuilder';
import {
  createDateFilters, formatDateFilter, formatIsoYear, yearSetFilter,
} from '../lib/dateFilters';
import { formatBoundsShort } from '../lib/gpsMapUtils';
import type {
  EditFeatureKey,
  EditStatusFilter,
  GlobalFilters,
  GpsFilter,
  MediaFilter,
  PickFilter,
} from '../types/photo';
import { ExposureFilter, exposureSummary } from './ExposureFilter';
import { FilterBarLayout, type FilterSelection } from './FilterBarLayout';
import { SearchableFilterDropdown } from './SearchableFilterDropdown';

interface GlobalFilterBarProps {
  filters: GlobalFilters;
  options: FilterOptions;
  countsStatus: 'pending' | 'failed' | 'ready';
  onChange: (next: GlobalFilters) => void;
  cleanupMergeImpact?: { revision: number; gains: FilterGain[] };
  onDismissCleanupMergeImpact?: (revision: number) => void;
}

const STAR_VALUES = [5, 4, 3, 2, 1, 0] as const;

const PICK_OPTIONS: { value: Exclude<PickFilter, 'all'>; label: string }[] = [
  { value: 'picked', label: 'Picked' },
  { value: 'unflagged', label: 'Unflagged' },
  { value: 'rejected', label: 'Rejected' },
];

function gearPicker(
  gear: 'camera' | 'lens',
  brandOptions: FilterOptions['cameraBrands'],
  modelOptions: FilterOptions['cameras'],
  modelBrands: ModelBrands,
  brands: string[],
  models: string[],
  excluded: string[],
  matchNone: boolean
) {
  const label = gear === 'camera' ? 'Camera Models' : 'Lens Models';
  const sections: FilterSectionConfig[] = [
    {
      id: 'brands', kind: 'checkbox', gear: 'brand', label: 'Brands',
      options: brandOptions.map(b => ({ ...b, label: b.value })),
    },
    {
      id: 'models', kind: 'checkbox', gear: 'model', label, modelBrands,
      options: modelOptions.map(m => ({ ...m, label: m.value })),
    },
  ];
  const value: FilterDropdownValue = {
    brands: { kind: 'checkbox', mode: brands.length ? 'custom' : 'all', selected: brands },
    models: {
      kind: 'checkbox', mode: models.length || matchNone ? 'custom' : 'all',
      selected: models, excluded,
    },
  };
  const noun = gear === 'camera' ? 'camera models' : 'lenses';
  const parts = [];
  if (brands.length) parts.push(brands.length === 1 ? brands[0] : `${brands.length} brands`);
  if (models.length) parts.push(models.length === 1 ? models[0] : `${models.length} ${noun}`);
  const defaultSummary = gear === 'camera' ? 'All cameras' : 'All lenses';
  const included = parts.join(' + ') || defaultSummary;
  const summary = matchNone ? `No ${noun} (0)`
    : excluded.length ? `${included} · ${excluded.length} excluded` : included;
  return { sections, value, summary, defaultSummary };
}

const GEAR_FILTER_FIELDS = {
  camera: { models: 'cameras', brands: 'cameraBrands', exclusions: 'excludedCameras' },
  lens: { models: 'lenses', brands: 'lensBrands', exclusions: 'excludedLenses' },
} as const;

// Links target display names. Check the complete catalog so a selection
// with zero matches in the current population can remain in the link.
function MissingGearFilters({ gear, filters, onChange }: Pick<GlobalFilterBarProps, 'filters' | 'onChange'> & {
  gear: keyof typeof GEAR_FILTER_FIELDS;
}) {
  const { models, brands, exclusions } = GEAR_FILTER_FIELDS[gear];
  const selectedModels = filters[models];
  const selectedBrands = filters[brands];
  const excludedModels = filters[exclusions];
  if (!selectedModels.length && !selectedBrands.length && !excludedModels.length) return null;

  const index = duckdbEngine.gearBrands[models];
  const availableBrands = new Set(selectedBrands.length ? [...index.values()].flat() : []);
  const missing = [
    ...selectedBrands.filter(brand => !availableBrands.has(brand)),
    ...selectedModels.filter(model => !index.has(model)),
  ];
  const missingExclusions = excludedModels.filter(model => !index.has(model));
  if (!missing.length && !missingExclusions.length) return null;

  return <div className="sample-banner" role="status">
    <span style={{ overflowWrap: 'anywhere' }}>
      {!!missing.length && <>Selected {models} or brands missing from this catalog — {missing.join(', ')}. </>}
      {!!missingExclusions.length && <>These {gear} exclusions have no effect — {missingExclusions.join(', ')}.</>}
    </span>
    <button type="button" className="btn btn-sm" onClick={() => onChange({
      ...filters,
      [models]: selectedModels.filter(model => index.has(model)),
      [brands]: selectedBrands.filter(brand => availableBrands.has(brand)),
      [exclusions]: excludedModels.filter(model => index.has(model)),
    })}>Remove missing {gear} filters</button>
  </div>;
}

function CleanupMergeFilterWarning({
  cleanupMergeImpact,
  onDismiss,
}: {
  cleanupMergeImpact?: { revision: number; gains: FilterGain[] };
  onDismiss?: (revision: number) => void;
}) {
  if (!cleanupMergeImpact) return null;
  return (
    <div className="sample-banner" role="status">
      <span style={{ overflowWrap: 'anywhere' }}>
        {formatActiveFilterMergeWarning(cleanupMergeImpact.gains)}
      </span>
      {onDismiss && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onDismiss(cleanupMergeImpact.revision)}
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function GlobalFilterBar({
  filters,
  options,
  countsStatus,
  onChange,
  cleanupMergeImpact,
  onDismissCleanupMergeImpact,
}: GlobalFilterBarProps) {
  const controlsId = useId();
  const patch = (partial: Partial<GlobalFilters>) => onChange({ ...filters, ...partial });

  // 1. Dates
  const dateSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'dates',
        kind: 'date-range',
        label: 'Date Range',
        fromLabel: 'Start date',
        toLabel: 'End date',
        minDate: options.minDate,
        maxDate: options.maxDate,
        availableYears: options.years,
      },
    ],
    [options.minDate, options.maxDate, options.years]
  );

  const dateValue = useMemo<FilterDropdownValue>(() => {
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
  }, [filters.dateFrom, filters.dateTo, filters.yearFrom, filters.yearTo, filters.years]);

  const applyDateDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const r = draft.dates;
    if (r?.kind !== 'date-range') return { ...filters, ...createDateFilters() };
    if (r.years?.length) return { ...filters, ...yearSetFilter(r.years) };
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
    return { ...filters, ...createDateFilters(fields) };
  };

  const dateSummary = formatDateFilter(filters);

  // 2. Camera Specs (Sensor Format + Camera Type + Lens Mount)
  const cameraSpecsSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'sensorFormats',
        kind: 'checkbox',
        label: 'Sensor Format',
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
    const toSectionState = (
      selected: readonly string[],
      matchNone: boolean
    ): CheckboxSectionValue =>
      matchNone
        ? { kind: 'checkbox', mode: 'custom', selected: [] }
        : selected.length > 0
          ? { kind: 'checkbox', mode: 'custom', selected: [...selected] }
          : { kind: 'checkbox', mode: 'all', selected: [] };
    return {
      sensorFormats: toSectionState(filters.sensorFormats, filters.sensorFormatsMatchNone),
      cameraTypes: toSectionState(filters.cameraTypes, filters.cameraTypesMatchNone),
      cameraMounts: toSectionState(filters.cameraMounts, filters.cameraMountsMatchNone),
    };
  }, [
    filters.cameraMounts,
    filters.cameraMountsMatchNone,
    filters.cameraTypes,
    filters.cameraTypesMatchNone,
    filters.sensorFormats,
    filters.sensorFormatsMatchNone,
  ]);

  const applyCameraSpecsDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const resolveCheckbox = (sec: FilterDropdownValue[string]) => {
      if (sec?.kind !== 'checkbox' || sec.mode === 'all') {
        return { selected: [] as string[], matchNone: false };
      }
      if (sec.selected.length === 0) {
        return { selected: [] as string[], matchNone: true };
      }
      return { selected: sec.selected, matchNone: false };
    };
    const sf = resolveCheckbox(draft.sensorFormats);
    const ct = resolveCheckbox(draft.cameraTypes);
    const cm = resolveCheckbox(draft.cameraMounts);
    return {
      ...filters,
      sensorFormats: sf.selected,
      sensorFormatsMatchNone: sf.matchNone,
      cameraTypes: ct.selected,
      cameraTypesMatchNone: ct.matchNone,
      cameraMounts: cm.selected,
      cameraMountsMatchNone: cm.matchNone,
    };
  };

  const cameraSpecsSummary = useMemo(() => {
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
  }, [
    filters.cameraMounts,
    filters.cameraMountsMatchNone,
    filters.cameraTypes,
    filters.cameraTypesMatchNone,
    filters.sensorFormats,
    filters.sensorFormatsMatchNone,
  ]);

  // 3. Lens Specs (Lens Type + Max Aperture + Aperture Type + Primary Focal Class + Focal Coverage + Special Traits)
  const lensSpecsSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'lensTypes',
        kind: 'checkbox',
        label: 'Lens Type',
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
        options: options.lensApertureTypes.map((o) => ({
          value: o.value,
          label: o.value,
          count: o.count,
        })),
      },
      {
        id: 'lensFocalClasses',
        kind: 'checkbox',
        label: 'Primary Focal Class',
        options: options.lensFocalClasses.map((o) => ({
          value: o.value,
          label: o.value,
          count: o.count,
        })),
      },
      {
        id: 'lensFocalCoverages',
        kind: 'checkbox',
        label: 'Focal Coverage (Overlap)',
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
        options: options.lensTraits.map((o) => ({
          value: o.value,
          label: o.value,
          count: o.count,
        })),
      },
    ],
    [
      options.lensApertureTypes,
      options.lensFocalClasses,
      options.lensFocalCoverages,
      options.lensSpeedClasses,
      options.lensTraits,
      options.lensTypes,
    ]
  );

  const lensSpecsValue = useMemo<FilterDropdownValue>(() => {
    const toSectionState = (
      selected: readonly string[],
      matchNone: boolean
    ): CheckboxSectionValue =>
      matchNone
        ? { kind: 'checkbox', mode: 'custom', selected: [] }
        : selected.length > 0
          ? { kind: 'checkbox', mode: 'custom', selected: [...selected] }
          : { kind: 'checkbox', mode: 'all', selected: [] };
    return {
      lensTypes: toSectionState(filters.lensTypes, filters.lensTypesMatchNone),
      lensSpeedClasses: toSectionState(filters.lensSpeedClasses, filters.lensSpeedClassesMatchNone),
      lensApertureTypes: toSectionState(filters.lensApertureTypes, filters.lensApertureTypesMatchNone),
      lensFocalClasses: toSectionState(filters.lensFocalClasses, filters.lensFocalClassesMatchNone),
      lensFocalCoverages: toSectionState(filters.lensFocalCoverages, filters.lensFocalCoveragesMatchNone),
      lensTraits: toSectionState(filters.lensTraits, filters.lensTraitsMatchNone),
    };
  }, [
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

  const applyLensSpecsDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const resolveCheckbox = (sec: FilterDropdownValue[string]) => {
      if (sec?.kind !== 'checkbox' || sec.mode === 'all') {
        return { selected: [] as string[], matchNone: false };
      }
      if (sec.selected.length === 0) {
        return { selected: [] as string[], matchNone: true };
      }
      return { selected: sec.selected, matchNone: false };
    };
    const lt = resolveCheckbox(draft.lensTypes);
    const ls = resolveCheckbox(draft.lensSpeedClasses);
    const la = resolveCheckbox(draft.lensApertureTypes);
    const lf = resolveCheckbox(draft.lensFocalClasses);
    const lc = resolveCheckbox(draft.lensFocalCoverages);
    const tr = resolveCheckbox(draft.lensTraits);
    return {
      ...filters,
      lensTypes: lt.selected,
      lensTypesMatchNone: lt.matchNone,
      lensSpeedClasses: ls.selected,
      lensSpeedClassesMatchNone: ls.matchNone,
      lensApertureTypes: la.selected,
      lensApertureTypesMatchNone: la.matchNone,
      lensFocalClasses: lf.selected,
      lensFocalClassesMatchNone: lf.matchNone,
      lensFocalCoverages: lc.selected,
      lensFocalCoveragesMatchNone: lc.matchNone,
      lensTraits: tr.selected,
      lensTraitsMatchNone: tr.matchNone,
    };
  };

  const lensSpecsSummary = useMemo(() => {
    if (
      filters.lensTypesMatchNone ||
      filters.lensSpeedClassesMatchNone ||
      filters.lensApertureTypesMatchNone ||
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
    if (filters.lensFocalClasses.length === 1) parts.push(`Class ${filters.lensFocalClasses[0]}`);
    else if (filters.lensFocalClasses.length > 1) parts.push(`${filters.lensFocalClasses.length} classes`);
    if (filters.lensFocalCoverages.length === 1) parts.push(`Covers ${filters.lensFocalCoverages[0]}`);
    else if (filters.lensFocalCoverages.length > 1) parts.push(`Covers ${filters.lensFocalCoverages.length} bands`);
    if (filters.lensTraits.length === 1) parts.push(filters.lensTraits[0]);
    else if (filters.lensTraits.length > 1) parts.push(`${filters.lensTraits.length} traits`);
    return parts.length > 0 ? parts.join(' · ') : 'All specs';
  }, [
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

  // 4. A brand follows new catalog members. An explicit model list stays fixed.
  const { gearBrands } = duckdbEngine;
  const camera = useMemo(() => gearPicker(
    'camera', options.cameraBrands, options.cameras, gearBrands.cameras, filters.cameraBrands,
    filters.cameras, filters.excludedCameras, filters.camerasMatchNone
  ), [options.cameraBrands, options.cameras, gearBrands.cameras, filters.cameraBrands,
    filters.cameras, filters.excludedCameras, filters.camerasMatchNone]);

  const lens = useMemo(() => gearPicker(
    'lens', options.lensBrands, options.lenses, gearBrands.lenses, filters.lensBrands,
    filters.lenses, filters.excludedLenses, filters.lensesMatchNone
  ), [options.lensBrands, options.lenses, gearBrands.lenses, filters.lensBrands,
    filters.lenses, filters.excludedLenses, filters.lensesMatchNone]);

  const applyCameraDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const { brands, models, excluded, matchNone } = gearSelection(draft);
    return {
      ...filters, cameras: models, cameraBrands: brands,
      excludedCameras: excluded, camerasMatchNone: matchNone,
    };
  };

  const applyLensDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const { brands, models, excluded, matchNone } = gearSelection(draft);
    return {
      ...filters, lenses: models, lensBrands: brands,
      excludedLenses: excluded, lensesMatchNone: matchNone,
    };
  };

  // 4. Location (Optional Custom Map Area + GPS radio + Countries checkboxes + Offline GPS toggle)
  const locationSections = useMemo<FilterSectionConfig[]>(() => {
    const secs: FilterSectionConfig[] = [];
    if (filters.locationBounds) {
      secs.push({
        id: 'customArea',
        kind: 'toggle',
        label: 'Map Area',
        optionLabel: `Custom (${formatBoundsShort(filters.locationBounds)})`,
        defaultChecked: false,
      });
    }
    secs.push(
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
        id: 'countries',
        kind: 'checkbox',
        label: 'Countries',
        options: options.countries.map((c) => ({
          value: c.value,
          label: c.value,
          count: c.count,
        })),
      },
      {
        id: 'offlineGps',
        kind: 'toggle',
        label: 'Offline Lookup',
        optionLabel: 'Include offline GPS countries',
        count: options.gpsCounts.offlineGps,
        defaultChecked: true,
      }
    );
    return secs;
  }, [filters.locationBounds, options.countries, options.gpsCounts]);

  const locationValue = useMemo<FilterDropdownValue>(() => {
    const val: FilterDropdownValue = {
      gps: { kind: 'radio', value: filters.gps },
      countries: filters.countriesMatchNone
        ? { kind: 'checkbox', mode: 'custom', selected: [] }
        : filters.countries.length > 0
          ? { kind: 'checkbox', mode: 'custom', selected: filters.countries }
          : { kind: 'checkbox', mode: 'all', selected: [] },
      offlineGps: { kind: 'toggle', checked: filters.includeOfflineGps },
    };
    if (filters.locationBounds) {
      val.customArea = { kind: 'toggle', checked: true };
    }
    return val;
  }, [
    filters.countries,
    filters.countriesMatchNone,
    filters.gps,
    filters.includeOfflineGps,
    filters.locationBounds,
  ]);

  const applyLocationDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const g = draft.gps;
    const c = draft.countries;
    const off = draft.offlineGps;
    const area = draft.customArea;
    const gps: GpsFilter = g?.kind === 'radio' ? (g.value as GpsFilter) : 'all';
    const countries = c?.kind === 'checkbox' && c.mode === 'custom' ? c.selected : [];
    const countriesMatchNone =
      c?.kind === 'checkbox' && c.mode === 'custom' && c.selected.length === 0;
    const includeOfflineGps = off?.kind === 'toggle' ? off.checked : true;
    const locationBounds =
      area?.kind === 'toggle' && area.checked ? filters.locationBounds : null;
    return {
      ...filters,
      gps,
      countries,
      countriesMatchNone,
      includeOfflineGps,
      locationBounds,
    };
  };

  const locationSummary = useMemo(() => {
    const parts: string[] = [];
    if (filters.locationBounds) parts.push('Custom area');
    if (filters.gps === 'with_gps') parts.push('GPS available');
    else if (filters.gps === 'without_gps') parts.push('No GPS');

    if (filters.countriesMatchNone) parts.push('No countries (0)');
    else if (filters.countries.length === 1) parts.push(filters.countries[0]);
    else if (filters.countries.length > 1) parts.push(`${filters.countries.length} countries`);

    if (!filters.includeOfflineGps) parts.push('Excl. offline GPS');
    return parts.length > 0 ? parts.join(' · ') : 'All locations';
  }, [
    filters.countries,
    filters.countriesMatchNone,
    filters.gps,
    filters.includeOfflineGps,
    filters.locationBounds,
  ]);

  // 5. Rating (Star ratings + Pick flags + Color labels)
  const showColors = options.colorLabels.length > 0 || filters.colorLabels.length > 0 || filters.colorLabelsMatchNone;
  const ratingSections = useMemo<FilterSectionConfig[]>(() => {
    const secs: FilterSectionConfig[] = [
      {
        id: 'stars',
        kind: 'checkbox',
        label: 'Star Rating',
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
        options: options.colorLabels.map((cl) => ({
          value: cl.value,
          label: cl.value,
          count: cl.count,
        })),
      });
    }
    return secs;
  }, [options.colorLabels, options.pickCounts, options.ratingCounts, showColors]);

  const ratingValue = useMemo<FilterDropdownValue>(() => {
    let stars: CheckboxSectionValue = { kind: 'checkbox', mode: 'all', selected: [] };
    if (filters.ratingsMatchNone) {
      stars = { kind: 'checkbox', mode: 'custom', selected: [] };
    } else if (filters.ratings.length > 0) {
      stars = { kind: 'checkbox', mode: 'custom', selected: filters.ratings.map(String) };
    } else if (filters.minRating > 0) {
      stars = {
        kind: 'checkbox',
        mode: 'custom',
        selected: [5, 4, 3, 2, 1].filter((r) => r >= filters.minRating).map(String),
      };
    }

    let flags: CheckboxSectionValue = { kind: 'checkbox', mode: 'all', selected: [] };
    if (filters.picksMatchNone) {
      flags = { kind: 'checkbox', mode: 'custom', selected: [] };
    } else if (filters.picks.length > 0) {
      flags = { kind: 'checkbox', mode: 'custom', selected: filters.picks };
    } else if (filters.pick !== 'all') {
      flags = { kind: 'checkbox', mode: 'custom', selected: [filters.pick] };
    }

    const res: FilterDropdownValue = { stars, flags };
    if (showColors) {
      res.colorLabels = filters.colorLabelsMatchNone
        ? { kind: 'checkbox', mode: 'custom', selected: [] }
        : filters.colorLabels.length > 0
          ? { kind: 'checkbox', mode: 'custom', selected: filters.colorLabels }
          : { kind: 'checkbox', mode: 'all', selected: [] };
    }
    return res;
  }, [
    filters.colorLabels,
    filters.colorLabelsMatchNone,
    filters.minRating,
    filters.pick,
    filters.picks,
    filters.picksMatchNone,
    filters.ratings,
    filters.ratingsMatchNone,
    showColors,
  ]);

  const applyRatingDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const s = draft.stars;
    const f = draft.flags;
    const cl = draft.colorLabels;

    const ratingsMatchNone =
      s?.kind === 'checkbox' && s.mode === 'custom' && s.selected.length === 0;
    const ratings =
      s?.kind === 'checkbox' && s.mode === 'custom'
        ? s.selected.map(Number).filter((n) => Number.isFinite(n))
        : [];

    const picksMatchNone =
      f?.kind === 'checkbox' && f.mode === 'custom' && f.selected.length === 0;
    const picks =
      f?.kind === 'checkbox' && f.mode === 'custom'
        ? (f.selected as Exclude<PickFilter, 'all'>[])
        : [];

    const colorLabelsMatchNone =
      cl?.kind === 'checkbox' && cl.mode === 'custom' && cl.selected.length === 0;
    const colorLabels =
      cl?.kind === 'checkbox' && cl.mode === 'custom' ? cl.selected : [];

    return {
      ...filters,
      minRating: 0,
      // Only these two facets have a fixed, exhaustive set of choices.
      ratings: STAR_VALUES.every(r => ratings.includes(r)) ? [] : ratings,
      ratingsMatchNone,
      // The pie chart toggles the same single flag before and after a reload.
      pick: picks.length === 1 ? picks[0] : 'all',
      picks: picks.length === 1 || PICK_OPTIONS.every(p => picks.includes(p.value)) ? [] : picks,
      picksMatchNone,
      colorLabels,
      colorLabelsMatchNone,
    };
  };

  const ratingSummary = useMemo(() => {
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

    return parts.length > 0 ? parts.join(' · ') : 'All ratings';
  }, [
    filters.colorLabels,
    filters.colorLabelsMatchNone,
    filters.minRating,
    filters.pick,
    filters.picks,
    filters.picksMatchNone,
    filters.ratings,
    filters.ratingsMatchNone,
  ]);

  // 6. Edits (Alternative sections: Edit status radio OR specific edit types)
  const editSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'status',
        kind: 'radio',
        label: 'Edit Status',
        defaultValue: 'all',
        clearedValue: 'all',
        alternativeToSectionIds: ['features'],
        options: [
          { value: 'all', label: 'All items', count: options.editCounts.all },
          { value: 'edited', label: 'Edited', count: options.editCounts.edited },
          {
            value: 'unedited',
            label: 'Not edited',
            count: options.editCounts.unedited,
            keywords: ['unedited', 'untouched'],
          },
        ],
      },
      {
        id: 'features',
        kind: 'checkbox',
        label: 'Edit Types',
        clearsRadioSectionIds: ['status'],
        options: EDIT_FEATURE_DEFS.map((d) => ({
          value: d.key,
          label: d.label,
          count: options.editCounts.features[d.key] ?? 0,
        })),
      },
    ],
    [options.editCounts, options.totalCount]
  );

  const editValue = useMemo<FilterDropdownValue>(() => {
    const statusVal: EditStatusFilter = filters.onlyEdited ? 'edited' : filters.editStatus;
    const featuresVal: CheckboxSectionValue = filters.editFeaturesMatchNone
      ? { kind: 'checkbox', mode: 'custom', selected: [] }
      : filters.editFeatures.length > 0
        ? { kind: 'checkbox', mode: 'custom', selected: filters.editFeatures }
        : { kind: 'checkbox', mode: 'all', selected: [] };

    return {
      status: { kind: 'radio', value: statusVal },
      features: featuresVal,
    };
  }, [filters.editFeatures, filters.editFeaturesMatchNone, filters.editStatus, filters.onlyEdited]);

  const applyEditDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const st = draft.status;
    const feat = draft.features;
    const editStatus: EditStatusFilter =
      st?.kind === 'radio' ? (st.value as EditStatusFilter) : 'all';
    const editFeaturesMatchNone =
      feat?.kind === 'checkbox' && feat.mode === 'custom' && feat.selected.length === 0;
    const editFeatures =
      feat?.kind === 'checkbox' && feat.mode === 'custom'
        ? (feat.selected as EditFeatureKey[])
        : [];
    return {
      ...filters,
      onlyEdited: false,
      editStatus,
      editFeatures,
      editFeaturesMatchNone,
    };
  };

  const editSummary = useMemo(() => {
    if (filters.editFeaturesMatchNone) return 'No edit types (0)';
    const parts: string[] = [];
    if (filters.onlyEdited || filters.editStatus === 'edited') parts.push('Edited only');
    else if (filters.editStatus === 'unedited') parts.push('Not edited');
    if (filters.editFeatures.length === 1) {
      const key = filters.editFeatures[0];
      parts.push(EDIT_FEATURE_DEFS.find(d => d.key === key)?.label ?? key);
    } else if (filters.editFeatures.length > 1) {
      parts.push(`${filters.editFeatures.length} edit types`);
    }
    return parts.join(' · ') || 'All edits';
  }, [filters.editFeatures, filters.editFeaturesMatchNone, filters.editStatus, filters.onlyEdited]);

  // 7. Media (Media radio + File formats checkboxes)
  const mediaSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'media',
        kind: 'radio',
        label: 'Media Type',
        defaultValue: 'photos',
        options: [
          { value: 'photos', label: 'Photos only', count: options.mediaCounts.photos },
          { value: 'all', label: 'Photos + Videos', count: options.mediaCounts.all },
          { value: 'videos', label: 'Videos only', count: options.mediaCounts.videos },
        ],
      },
      {
        id: 'formats',
        kind: 'checkbox',
        label: 'File Formats',
        options: options.fileFormats.map((f) => ({
          value: f.value,
          label: f.value,
          count: f.count,
        })),
      },
    ],
    [options.fileFormats, options.mediaCounts]
  );

  const mediaValue = useMemo<FilterDropdownValue>(
    () => ({
      media: { kind: 'radio', value: filters.media },
      formats: filters.fileFormatsMatchNone
        ? { kind: 'checkbox', mode: 'custom', selected: [] }
        : filters.fileFormats.length > 0
          ? { kind: 'checkbox', mode: 'custom', selected: filters.fileFormats }
          : { kind: 'checkbox', mode: 'all', selected: [] },
    }),
    [filters.fileFormats, filters.fileFormatsMatchNone, filters.media]
  );

  const applyMediaDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const m = draft.media;
    const f = draft.formats;
    const media: MediaFilter = m?.kind === 'radio' ? (m.value as MediaFilter) : 'photos';
    const fileFormatsMatchNone =
      f?.kind === 'checkbox' && f.mode === 'custom' && f.selected.length === 0;
    const fileFormats =
      f?.kind === 'checkbox' && f.mode === 'custom' ? f.selected : [];
    return {
      ...filters, media, fileFormats, fileFormatsMatchNone,
      includeSuspectedClockResets: media !== 'photos' && filters.includeSuspectedClockResets,
    };
  };

  const mediaSummary = useMemo(() => {
    const parts: string[] = [];
    if (filters.media === 'all') parts.push('Photos + Videos');
    else if (filters.media === 'videos') parts.push('Videos only');

    if (filters.fileFormatsMatchNone) parts.push('No formats (0)');
    else if (filters.fileFormats.length === 1) parts.push(filters.fileFormats[0]);
    else if (filters.fileFormats.length > 1) parts.push(`${filters.fileFormats.length} formats`);

    return parts.length > 0 ? parts.join(' · ') : 'Photos only';
  }, [filters.fileFormats, filters.fileFormatsMatchNone, filters.media]);

  const showClockResets = filters.media !== 'photos' && filters.excludeInvalidDates
    && (options.suspectedClockResetCount > 0 || filters.includeSuspectedClockResets);

  // Filters without a permanent picker and model exclusions.
  const crossFilterChips: (FilterSelection & { clear: () => void; inPicker?: boolean })[] = [];
  if (!filters.excludeInvalidDates) {
    crossFilterChips.push({
      icon: 'years', label: 'Include invalid dates',
      clear: () => patch({ excludeInvalidDates: true }),
    });
  }
  if (!filters.excludeVirtualCopies) {
    crossFilterChips.push({
      icon: 'copies', label: 'Include virtual copies',
      clear: () => patch({ excludeVirtualCopies: true }),
    });
  }
  for (const name of filters.excludedCameras) {
    crossFilterChips.push({
      icon: 'camera', label: `Exclude camera · ${name}`,
      inPicker: true,
      clear: () => patch({ excludedCameras: filters.excludedCameras.filter(c => c !== name) }),
    });
  }
  for (const name of filters.excludedLenses) {
    crossFilterChips.push({
      icon: 'lens', label: `Exclude lens · ${name}`,
      inPicker: true,
      clear: () => patch({ excludedLenses: filters.excludedLenses.filter(l => l !== name) }),
    });
  }
  if (filters.focalLength35mmBucket) {
    crossFilterChips.push({
      icon: 'lens-specs', label: `Focal (35mm): ${filters.focalLength35mmBucket}`,
      clear: () => patch({ focalLength35mmBucket: null }),
    });
  }
  if (filters.focalLengthBucket) {
    crossFilterChips.push({
      icon: 'lens-specs', label: `Focal (Actual): ${filters.focalLengthBucket}`,
      clear: () => patch({ focalLengthBucket: null }),
    });
  }
  if (filters.keyword) {
    crossFilterChips.push({
      icon: 'keyword', label: `Keyword: ${filters.keyword}`,
      clear: () => patch({ keyword: null }),
    });
  }
  if (filters.collection) {
    crossFilterChips.push({
      icon: 'collection', label: `Collection: ${filters.collection}`,
      clear: () => patch({ collection: null }),
    });
  }
  if (filters.shootName) {
    crossFilterChips.push({
      icon: 'location', label: `Shoot: ${filters.shootName}`,
      clear: () => patch({ shootName: null }),
    });
  }
  if (filters.onlyHdr) {
    crossFilterChips.push({
      icon: 'edits', label: 'HDR only',
      inPicker: filters.editFeatures.length === 1 && filters.editFeatures[0] === 'hdr_edit',
      clear: () => patch({ onlyHdr: false }),
    });
  }
  if (filters.onlyBw) {
    crossFilterChips.push({
      icon: 'edits', label: 'B&W only',
      inPicker: filters.editFeatures.length === 1 && filters.editFeatures[0] === 'bw',
      clear: () => patch({ onlyBw: false }),
    });
  }

  // Keep one icon and count per active picker. A label can itself contain
  // several values, and some chips repeat an exclusion already in a picker.
  const selections: FilterSelection[] = [];
  const addPicker = (
    icon: string, sections: FilterSectionConfig[], value: FilterDropdownValue, label: string
  ) => {
    if (isDropdownValueActive(sections, value)) selections.push({ icon, label });
  };
  addPicker('years', dateSections, dateValue, dateSummary);
  addPicker('camera-specs', cameraSpecsSections, cameraSpecsValue, cameraSpecsSummary);
  addPicker('camera', camera.sections, camera.value, camera.summary);
  addPicker('lens-specs', lensSpecsSections, lensSpecsValue, lensSpecsSummary);
  addPicker('lens', lens.sections, lens.value, lens.summary);
  const exposure = exposureSummary(filters);
  if (exposure) selections.push({ icon: 'exposure', label: exposure });
  addPicker('location', locationSections, locationValue, locationSummary);
  addPicker('rating', ratingSections, ratingValue, ratingSummary);
  addPicker('edits', editSections, editValue, editSummary);
  addPicker('media', mediaSections, mediaValue, mediaSummary);
  if (showClockResets && filters.includeSuspectedClockResets) {
    selections.push({ icon: 'clock', label: 'Include possible clock resets' });
  }
  selections.push(...crossFilterChips.filter(chip => !chip.inPicker));

  return (
    <FilterBarLayout
      selections={selections}
      media={filters.media}
      counts={countsStatus === 'ready' ? {
        matching: options.mediaCounts[filters.media],
        eligible: options.mediaTotals[filters.media],
      } : countsStatus}
      controlsId={controlsId}
      onReset={() => onChange(createDefaultFilters())}
      extras={
        <>
          {(showClockResets || crossFilterChips.length > 0) && (
            <div className="filter-chips">
              {showClockResets && (
                <label className="filter-toggle">
                  <input
                    type="checkbox"
                    checked={filters.includeSuspectedClockResets}
                    onChange={e => patch({ includeSuspectedClockResets: e.target.checked })}
                  />
                  <span>
                    Include videos with possible clock resets (1 Jan 1970, 00:00:00) ·{' '}
                    <strong role="status">
                      {options.suspectedClockResetCount.toLocaleString()}{' '}
                      {filters.includeSuspectedClockResets ? 'included' : 'excluded'}
                    </strong>
                  </span>
                </label>
              )}
              {crossFilterChips.map((chip) => (
                <span key={chip.label} className="chip">
                  <span>{chip.label}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${chip.label} filter`}
                    onClick={chip.clear}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <MissingGearFilters gear="camera" filters={filters} onChange={onChange} />
          <MissingGearFilters gear="lens" filters={filters} onChange={onChange} />
          <CleanupMergeFilterWarning
            cleanupMergeImpact={cleanupMergeImpact}
            onDismiss={onDismissCleanupMergeImpact}
          />
        </>
      }
    >
      <SearchableFilterDropdown
        id="years"
        label="Dates"
        headerLabel="Dates"
        defaultSummary="All dates"
        summary={dateSummary}
        sections={dateSections}
        value={dateValue}
        searchPlaceholder="Search year or decade..."
        popoverWidth={360}
        onApply={(d) => onChange(applyDateDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyDateDraft(d))}
      />

      <SearchableFilterDropdown
        id="camera-specs"
        label="Camera Specs"
        headerLabel="Camera Specs"
        defaultSummary="All specs"
        summary={cameraSpecsSummary}
        sections={cameraSpecsSections}
        value={cameraSpecsValue}
        searchPlaceholder="Search format, type, or mount..."
        onApply={(d) => onChange(applyCameraSpecsDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyCameraSpecsDraft(d))}
      />

      <SearchableFilterDropdown
        id="camera"
        label="Camera Models"
        headerLabel="Camera Models"
        defaultSummary={camera.defaultSummary}
        summary={camera.summary}
        sections={camera.sections}
        value={camera.value}
        searchPlaceholder="Search camera brands or models..."
        onApply={(d) => onChange(applyCameraDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyCameraDraft(d))}
      />

      <SearchableFilterDropdown
        id="lens-specs"
        label="Lens Specs"
        headerLabel="Lens Specs"
        defaultSummary="All specs"
        summary={lensSpecsSummary}
        sections={lensSpecsSections}
        value={lensSpecsValue}
        searchPlaceholder="Search prime/zoom, speed, focal class, or trait..."
        onApply={(d) => onChange(applyLensSpecsDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyLensSpecsDraft(d))}
      />

      <SearchableFilterDropdown
        id="lens"
        label="Lenses"
        headerLabel="Lenses"
        defaultSummary={lens.defaultSummary}
        summary={lens.summary}
        sections={lens.sections}
        value={lens.value}
        searchPlaceholder="Search brands or lenses..."
        onApply={(d) => onChange(applyLensDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyLensDraft(d))}
      />

      <ExposureFilter filters={filters} options={options.exposure} onChange={onChange} />

      <SearchableFilterDropdown
        id="location"
        label="Locations"
        headerLabel="Locations"
        defaultSummary="All locations"
        summary={locationSummary}
        sections={locationSections}
        value={locationValue}
        searchPlaceholder="Search GPS or countries..."
        onApply={(d) => onChange(applyLocationDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyLocationDraft(d))}
      />

      <SearchableFilterDropdown
        id="rating"
        label="Ratings"
        headerLabel="Ratings"
        defaultSummary="All ratings"
        summary={ratingSummary}
        sections={ratingSections}
        value={ratingValue}
        searchPlaceholder="Search ratings, flags, or labels..."
        onApply={(d) => onChange(applyRatingDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyRatingDraft(d))}
      />

      <SearchableFilterDropdown
        id="edits"
        label="Edits"
        headerLabel="Edits"
        defaultSummary="All edits"
        summary={editSummary}
        sections={editSections}
        value={editValue}
        searchPlaceholder="Search edit status or type..."
        onApply={(d) => onChange(applyEditDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyEditDraft(d))}
      />

      <SearchableFilterDropdown
        id="media"
        label="Media"
        headerLabel="Media"
        defaultSummary="Photos only"
        summary={mediaSummary}
        sections={mediaSections}
        value={mediaValue}
        searchPlaceholder="Search media or file formats..."
        onApply={(d) => onChange(applyMediaDraft(d))}
        getDraftCount={(d) => duckdbEngine.queryFilterCount(applyMediaDraft(d))}
      />
    </FilterBarLayout>
  );
}
