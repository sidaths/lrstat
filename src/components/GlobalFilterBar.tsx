import { useMemo } from 'react';
import { X } from 'lucide-react';
import { duckdbEngine, type FilterOptions } from '../lib/duckdbEngine';
import type {
  CheckboxSectionValue,
  FilterDropdownValue,
  FilterSectionConfig,
} from '../lib/filterDropdownState';
import { createDefaultFilters, EDIT_FEATURE_DEFS } from '../lib/sqlQueryBuilder';
import { formatBoundsShort } from '../lib/gpsMapUtils';
import type {
  EditFeatureKey,
  EditStatusFilter,
  GlobalFilters,
  GpsFilter,
  MediaFilter,
  PickFilter,
} from '../types/photo';
import { ResetArrowIcon, SearchableFilterDropdown } from './SearchableFilterDropdown';

interface GlobalFilterBarProps {
  filters: GlobalFilters;
  options: FilterOptions;
  onChange: (next: GlobalFilters) => void;
}

const STAR_VALUES = [5, 4, 3, 2, 1, 0] as const;

const PICK_OPTIONS: { value: Exclude<PickFilter, 'all'>; label: string }[] = [
  { value: 'picked', label: 'Picked' },
  { value: 'unflagged', label: 'Unflagged' },
  { value: 'rejected', label: 'Rejected' },
];

function buildBrandMembersMap(
  brands: readonly { value: string }[],
  items: readonly { value: string; brand: string }[]
): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const b of brands) {
    map[b.value] = [];
  }
  for (const item of items) {
    if (!map[item.brand]) map[item.brand] = [];
    map[item.brand].push(item.value);
  }
  return map;
}

function summarizeGroupedGear(
  gear: 'camera' | 'lens',
  selectedItems: readonly string[],
  matchNone: boolean,
  selectedBrands: readonly string[],
  brandMembers: Record<string, string[]>
): string {
  const pluralNoun = gear === 'camera' ? 'camera models' : 'lenses';
  if (matchNone) return `No ${pluralNoun} (0)`;
  if (selectedBrands.length > 0 && selectedItems.length === 0) {
    return selectedBrands.length === 1
      ? selectedBrands[0]
      : `${selectedBrands.length} ${gear} brands`;
  }
  if (selectedItems.length === 0) return `All ${pluralNoun}`;
  if (selectedItems.length === 1) return selectedItems[0];

  const selectedSet = new Set(selectedItems);
  const fullBrands = Object.entries(brandMembers)
    .filter(([, members]) => members.length > 0 && members.every((m) => selectedSet.has(m)))
    .map(([brand, members]) => ({ brand, count: members.length }));

  if (fullBrands.length === 1 && fullBrands[0].count === selectedItems.length) {
    return `${fullBrands[0].brand} (${selectedItems.length})`;
  }
  return `${selectedItems.length} ${pluralNoun}`;
}

export function GlobalFilterBar({ filters, options, onChange }: GlobalFilterBarProps) {
  const patch = (partial: Partial<GlobalFilters>) => onChange({ ...filters, ...partial });

  const cameraBrandMembers = useMemo(
    () => buildBrandMembersMap(options.cameraBrands, options.cameras),
    [options.cameraBrands, options.cameras]
  );

  const lensBrandMembers = useMemo(
    () => buildBrandMembersMap(options.lensBrands, options.lenses),
    [options.lensBrands, options.lenses]
  );

  // 1. Years
  const yearSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'years',
        kind: 'range',
        label: 'Capture Years',
        fromLabel: 'From',
        toLabel: 'To',
        // Opting out can remove the only entries in a selected year.
        availableValues: [...new Set([
          ...options.years,
          ...[filters.yearFrom, filters.yearTo].filter(year => year !== null),
        ])].sort((a, b) => a - b),
        placeholderFrom: 'Min',
        placeholderTo: 'Max',
      },
    ],
    [options.years, filters.yearFrom, filters.yearTo]
  );

  const yearValue = useMemo<FilterDropdownValue>(
    () => ({
      years: { kind: 'range', from: filters.yearFrom, to: filters.yearTo },
    }),
    [filters.yearFrom, filters.yearTo]
  );

  const applyYearDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const r = draft.years;
    if (r?.kind !== 'range') return { ...filters, yearFrom: null, yearTo: null };
    return { ...filters, yearFrom: r.from, yearTo: r.to };
  };

  const yearSummary = useMemo(() => {
    if (filters.yearFrom !== null && filters.yearTo !== null) {
      return filters.yearFrom === filters.yearTo
        ? String(filters.yearFrom)
        : `${filters.yearFrom}–${filters.yearTo}`;
    }
    if (filters.yearFrom !== null) return `From ${filters.yearFrom}`;
    if (filters.yearTo !== null) return `Up to ${filters.yearTo}`;
    return 'All years';
  }, [filters.yearFrom, filters.yearTo]);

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

  // 3. Camera (Brands + Models linked)
  const cameraSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'brands',
        kind: 'checkbox',
        label: 'Brands',
        linkedTargetSectionId: 'models',
        linkedMembersByGroup: cameraBrandMembers,
        options: options.cameraBrands.map((b) => ({
          value: b.value,
          label: b.value,
          count: b.count,
        })),
      },
      {
        id: 'models',
        kind: 'checkbox',
        label: 'Camera Models',
        options: options.cameras.map((c) => ({
          value: c.value,
          label: c.value,
          count: c.count,
          keywords: [c.brand],
        })),
      },
    ],
    [cameraBrandMembers, options.cameraBrands, options.cameras]
  );

  const cameraValue = useMemo<FilterDropdownValue>(() => {
    let modelsState: CheckboxSectionValue = { kind: 'checkbox', mode: 'all', selected: [] };
    if (filters.camerasMatchNone) {
      modelsState = { kind: 'checkbox', mode: 'custom', selected: [] };
    } else if (filters.cameras.length > 0) {
      modelsState = { kind: 'checkbox', mode: 'custom', selected: filters.cameras };
    } else if (filters.cameraBrands.length > 0) {
      const expanded = filters.cameraBrands.flatMap((b) => cameraBrandMembers[b] ?? []);
      modelsState = { kind: 'checkbox', mode: 'custom', selected: expanded };
    }
    return {
      brands: { kind: 'checkbox', mode: 'all', selected: [] },
      models: modelsState,
    };
  }, [cameraBrandMembers, filters.cameraBrands, filters.cameras, filters.camerasMatchNone]);

  const applyCameraDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const m = draft.models;
    if (m?.kind !== 'checkbox' || m.mode === 'all') {
      return { ...filters, cameras: [], camerasMatchNone: false, cameraBrands: [] };
    }
    if (m.selected.length === 0) {
      return { ...filters, cameras: [], camerasMatchNone: true, cameraBrands: [] };
    }
    return { ...filters, cameras: m.selected, camerasMatchNone: false, cameraBrands: [] };
  };

  const cameraSummary = useMemo(
    () =>
      summarizeGroupedGear(
        'camera',
        filters.cameras,
        filters.camerasMatchNone,
        filters.cameraBrands,
        cameraBrandMembers
      ),
    [cameraBrandMembers, filters.cameraBrands, filters.cameras, filters.camerasMatchNone]
  );

  // 3. Lens (Brands + Models linked)
  const lensSections = useMemo<FilterSectionConfig[]>(
    () => [
      {
        id: 'brands',
        kind: 'checkbox',
        label: 'Brands',
        linkedTargetSectionId: 'models',
        linkedMembersByGroup: lensBrandMembers,
        options: options.lensBrands.map((b) => ({
          value: b.value,
          label: b.value,
          count: b.count,
        })),
      },
      {
        id: 'models',
        kind: 'checkbox',
        label: 'Lens Models',
        options: options.lenses.map((l) => ({
          value: l.value,
          label: l.value,
          count: l.count,
          keywords: [l.brand],
        })),
      },
    ],
    [lensBrandMembers, options.lensBrands, options.lenses]
  );

  const lensValue = useMemo<FilterDropdownValue>(() => {
    let modelsState: CheckboxSectionValue = { kind: 'checkbox', mode: 'all', selected: [] };
    if (filters.lensesMatchNone) {
      modelsState = { kind: 'checkbox', mode: 'custom', selected: [] };
    } else if (filters.lenses.length > 0) {
      modelsState = { kind: 'checkbox', mode: 'custom', selected: filters.lenses };
    } else if (filters.lensBrands.length > 0) {
      const expanded = filters.lensBrands.flatMap((b) => lensBrandMembers[b] ?? []);
      modelsState = { kind: 'checkbox', mode: 'custom', selected: expanded };
    }
    return {
      brands: { kind: 'checkbox', mode: 'all', selected: [] },
      models: modelsState,
    };
  }, [filters.lensBrands, filters.lenses, filters.lensesMatchNone, lensBrandMembers]);

  const applyLensDraft = (draft: FilterDropdownValue): GlobalFilters => {
    const m = draft.models;
    if (m?.kind !== 'checkbox' || m.mode === 'all') {
      return { ...filters, lenses: [], lensesMatchNone: false, lensBrands: [] };
    }
    if (m.selected.length === 0) {
      return { ...filters, lenses: [], lensesMatchNone: true, lensBrands: [] };
    }
    return { ...filters, lenses: m.selected, lensesMatchNone: false, lensBrands: [] };
  };

  const lensSummary = useMemo(
    () =>
      summarizeGroupedGear(
        'lens',
        filters.lenses,
        filters.lensesMatchNone,
        filters.lensBrands,
        lensBrandMembers
      ),
    [filters.lensBrands, filters.lenses, filters.lensesMatchNone, lensBrandMembers]
  );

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

    if (options.colorLabels.length > 0) {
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
  }, [options.colorLabels, options.pickCounts, options.ratingCounts]);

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
    if (options.colorLabels.length > 0) {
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
    options.colorLabels.length,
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
      ratings,
      ratingsMatchNone,
      pick: 'all',
      picks,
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
    if (filters.editFeatures.length === 1) {
      return (
        EDIT_FEATURE_DEFS.find((d) => d.key === filters.editFeatures[0])?.label ??
        filters.editFeatures[0]
      );
    }
    if (filters.editFeatures.length > 1) {
      return `${filters.editFeatures.length} edit types`;
    }
    if (filters.onlyEdited || filters.editStatus === 'edited') return 'Edited only';
    if (filters.editStatus === 'unedited') return 'Not edited';
    return 'All edits';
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

  // Chart-only cross-filter chips
  const crossFilterChips: { label: string; clear: () => void }[] = [];
  if (filters.focalLength35mmBucket) {
    crossFilterChips.push({
      label: `Focal (35mm): ${filters.focalLength35mmBucket}`,
      clear: () => patch({ focalLength35mmBucket: null }),
    });
  }
  if (filters.focalLengthBucket) {
    crossFilterChips.push({
      label: `Focal (Actual): ${filters.focalLengthBucket}`,
      clear: () => patch({ focalLengthBucket: null }),
    });
  }
  if (filters.apertureBucket) {
    crossFilterChips.push({
      label: `Aperture: ${filters.apertureBucket}`,
      clear: () => patch({ apertureBucket: null }),
    });
  }
  if (filters.isoBucket) {
    crossFilterChips.push({
      label: `ISO: ${filters.isoBucket}`,
      clear: () => patch({ isoBucket: null }),
    });
  }
  if (filters.shutterBucket) {
    crossFilterChips.push({
      label: `Shutter: ${filters.shutterBucket}`,
      clear: () => patch({ shutterBucket: null }),
    });
  }
  if (filters.keyword) {
    crossFilterChips.push({
      label: `Keyword: ${filters.keyword}`,
      clear: () => patch({ keyword: null }),
    });
  }
  if (filters.collection) {
    crossFilterChips.push({
      label: `Collection: ${filters.collection}`,
      clear: () => patch({ collection: null }),
    });
  }
  if (filters.shootName) {
    crossFilterChips.push({
      label: `Shoot: ${filters.shootName}`,
      clear: () => patch({ shootName: null }),
    });
  }
  if (filters.onlyHdr) {
    crossFilterChips.push({
      label: 'HDR only',
      clear: () => patch({ onlyHdr: false }),
    });
  }
  if (filters.onlyBw) {
    crossFilterChips.push({
      label: 'B&W only',
      clear: () => patch({ onlyBw: false }),
    });
  }

  const hasAnyActiveFilter =
    yearSummary !== 'All years' ||
    cameraSpecsSummary !== 'All specs' ||
    cameraSummary !== 'All camera models' ||
    lensSummary !== 'All lenses' ||
    locationSummary !== 'All locations' ||
    ratingSummary !== 'All ratings' ||
    editSummary !== 'All edits' ||
    mediaSummary !== 'Photos only' ||
    crossFilterChips.length > 0;

  return (
    <search className="filter-bar" aria-label="Catalog filters">
      <div className="panel-corner-row">
        <div className="panel-corner-main filter-controls">
        <SearchableFilterDropdown
          id="years"
          label="Dates"
          headerLabel="Dates"
          defaultSummary="All years"
          summary={yearSummary}
          sections={yearSections}
          value={yearValue}
          searchable={false}
          popoverWidth={320}
          onApply={(d) => onChange(applyYearDraft(d))}
          getDraftCount={(d) => duckdbEngine.queryFilterCount(applyYearDraft(d))}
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
          defaultSummary="All camera models"
          summary={cameraSummary}
          sections={cameraSections}
          value={cameraValue}
          searchPlaceholder="Search camera brands or models..."
          onApply={(d) => onChange(applyCameraDraft(d))}
          getDraftCount={(d) => duckdbEngine.queryFilterCount(applyCameraDraft(d))}
        />

        <SearchableFilterDropdown
          id="lens"
          label="Lenses"
          headerLabel="Lenses"
          defaultSummary="All lenses"
          summary={lensSummary}
          sections={lensSections}
          value={lensValue}
          searchPlaceholder="Search brands or lenses..."
          onApply={(d) => onChange(applyLensDraft(d))}
          getDraftCount={(d) => duckdbEngine.queryFilterCount(applyLensDraft(d))}
        />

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
        </div>

        <div className="panel-corner-actions filter-bar-actions">
          {hasAnyActiveFilter && (
            <button
              type="button"
              className="filter-reset-btn"
              aria-label="Reset all filters"
              title="Reset all filters"
              onClick={() => onChange(createDefaultFilters())}
            >
              <ResetArrowIcon size={17} strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>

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
    </search>
  );
}
