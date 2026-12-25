import type { GlobalFilters, SavedSelection } from '../types/photo';
import type { ReviewField, ReviewPreview } from './cleanupReview';
import { filterKey, readSelectionFilters } from './urlState';

export interface FilterGain {
  label: string;
  name: string;
  count: number;
}

export function activeTargets(field: ReviewField, filters: GlobalFilters) {
  const targets = [];
  if (field === 'camera' || field === 'cameraBrand') {
    targets.push(
      { column: 'camera', label: 'camera', names: filters.cameras },
      { column: 'camera', label: 'excluded camera', names: filters.excludedCameras, excluded: true },
      { column: 'camera_brand', label: 'camera brand', names: filters.cameraBrands },
    );
  } else if (field === 'lens' || field === 'lensBrand') {
    targets.push(
      { column: 'lens', label: 'lens', names: filters.lenses },
      { column: 'lens', label: 'excluded lens', names: filters.excludedLenses, excluded: true },
      { column: 'lens_brand', label: 'lens brand', names: filters.lensBrands },
    );
  } else if (field === 'country') {
    targets.push({ column: 'country', label: 'country', names: filters.countries });
  }
  return targets.filter(target => target.names.length);
}

export interface CleanupSelectionFilters {
  active: GlobalFilters;
  saved: readonly SavedSelection[];
}

export function describeRenameFilterImpact(
  field: ReviewField, preview: ReviewPreview, selections: CleanupSelectionFilters,
) {
  const affected = new Map<string, Set<string>>();
  for (const { before, after } of preview.changes) {
    const pairs = [
      ['camera', before.camera?.name, after.camera?.name],
      ['camera_brand', before.camera?.brand, after.camera?.brand],
      ['lens', before.lens?.chartName, after.lens?.chartName],
      ['lens_brand', before.lens?.brand, after.lens?.brand],
      ['country', field === 'country' ? before.name : undefined, field === 'country' ? after.name : undefined],
    ] as const;
    for (const [column, from, to] of pairs) {
      if (!from || !to || from === to) continue;
      const labels = affected.get(column) ?? new Set<string>();
      labels.add(from);
      labels.add(to);
      affected.set(column, labels);
    }
  }
  function hits(filters: GlobalFilters) {
    return activeTargets(field, filters).flatMap(({ column, label, names }) =>
      names.filter(name => affected.get(column)?.has(name)).map(name => `${label} ${name}`));
  }

  return [
    { filters: selections.active },
    ...selections.saved.flatMap(saved => {
      const filters = readSelectionFilters(saved.filterKey);
      return filters ? [{ filters, saved }] : [];
    }),
  ].flatMap((scope: { filters: GlobalFilters; saved?: SavedSelection }) => {
    const labels = hits(scope.filters);
    return labels.length ? [{ ...scope, labels }] : [];
  });
}

interface RenameMapping {
  column: 'camera' | 'lens' | 'country';
  from: string;
  to: string;
}

type RepairKey = 'cameras' | 'excludedCameras' | 'lenses' | 'excludedLenses' | 'countries';
type RepairValues = Partial<Pick<GlobalFilters, RepairKey>>;
export interface ActiveFilterRepair {
  before: RepairValues;
  after: RepairValues;
}

export interface SavedFilterRepair {
  id: string;
  name: string;
  before: string;
  after: string;
}

export interface FilterRepair {
  mapping: RenameMapping;
  active?: ActiveFilterRepair;
  saved: SavedFilterRepair[];
  // Initial consent applies to the exact scope used for the count. Undo
  // and Redo validate only the repaired fields of the current scope.
  activeFilterKey?: string;
}

interface RenameScope {
  filters: GlobalFilters;
  labels: string[];
  saved?: SavedSelection;
  repair?: ActiveFilterRepair;
}

export interface RenameFilterPlan {
  mapping?: RenameMapping;
  scopes: RenameScope[];
}

export interface RenameFilterCounts {
  before: number;
  after: number;
  repaired?: number;
}

export interface RenameFilterCheck {
  mapping?: RenameMapping;
  scopes: { before: GlobalFilters; repaired?: GlobalFilters }[];
}

export class StaleRenameFilterCheck extends Error {
  constructor() {
    super('The rename would now change the matching items. Check filter matches again before repairing the filters.');
  }
}

export function planRenameFilterCheck(
  field: ReviewField, preview: ReviewPreview, selections: CleanupSelectionFilters,
): RenameFilterPlan {
  const scopes: RenameScope[] = describeRenameFilterImpact(field, preview, selections);
  if (preview.willMerge || (field !== 'camera' && field !== 'lens' && field !== 'country')) return { scopes };
  const renamed = preview.changes.filter(({ before, after }) => before.name !== after.name);
  const from = renamed[0]?.before.name;
  const to = renamed[0]?.after.name;
  if (!from || !to || from === 'Unknown' || to === 'Unknown' || renamed.some(({ before, after }) =>
    before.name !== from || after.name !== to)) return { scopes };

  const keys: RepairKey[] = field === 'camera' ? ['cameras', 'excludedCameras']
    : field === 'lens' ? ['lenses', 'excludedLenses'] : ['countries'];
  const savedDestinations = new Map(selections.saved.map(selection => [selection.id, selection.filterKey]));
  for (const scope of scopes) {
    if (keys.some(key => scope.filters[key].includes(to))) continue;
    const before: RepairValues = {};
    const after: RepairValues = {};
    for (const key of keys) {
      const values = scope.filters[key];
      if (!values.includes(from)) continue;
      before[key] = values;
      after[key] = values.map(value => value === from ? to : value).sort();
    }
    const destination = filterKey({ ...scope.filters, ...after });
    if (!Object.keys(after).length || !readSelectionFilters(destination)) continue;
    scope.repair = { before, after };
    if (scope.saved) savedDestinations.set(scope.saved.id, destination);
  }
  const duplicates = new Set<string>();
  const unique = new Set<string>();
  for (const destination of savedDestinations.values()) {
    if (unique.has(destination)) duplicates.add(destination);
    unique.add(destination);
  }
  for (const scope of scopes) {
    if (scope.saved && duplicates.has(savedDestinations.get(scope.saved.id)!)) delete scope.repair;
  }
  return { mapping: { column: field, from, to }, scopes };
}

export function applyActiveFilterRepair(filters: GlobalFilters, repair: ActiveFilterRepair): GlobalFilters {
  if (Object.entries(repair.before).some(([key, values]) =>
    JSON.stringify([...filters[key as RepairKey]].sort()) !== JSON.stringify([...values].sort()))) {
    throw new Error('The current filter names changed. Review the rename again before repairing them.');
  }
  return { ...filters, ...repair.after };
}

export function applySavedFilterRepairs(selections: SavedSelection[], repairs: SavedFilterRepair[]): SavedSelection[] {
  if (!repairs.length) return selections;
  const targets = new Map(repairs.map(repair => [repair.id, repair]));
  const review = 'Review Saved filters on a dashboard before using Rename with new filter choices.';
  const next = selections.map(selection => {
    const repair = targets.get(selection.id);
    if (!repair) return selection;
    if (selection.filterKey !== repair.before || selection.name !== repair.name) {
      throw new Error(`Saved filters for “${repair.name}” changed. ${review}`);
    }
    targets.delete(selection.id);
    return { ...selection, filterKey: repair.after };
  });
  if (targets.size) {
    const names = Array.from(targets.values(), item => `“${item.name}”`).join(', ');
    throw new Error(`Saved filters for ${names} were removed. ${review}`);
  }
  const counts = new Map<string, number>();
  for (const selection of next) counts.set(selection.filterKey, (counts.get(selection.filterKey) ?? 0) + 1);
  if (repairs.some(repair => (counts.get(repair.after) ?? 0) > 1)) {
    throw new Error('Repair would create matching saved filters. Review the selections before continuing.');
  }
  return next;
}

export function formatActiveFilterMergeWarning(gains: readonly FilterGain[]): string {
  return gains.map(({ label, name, count }) =>
    `Cleanup added ${count.toLocaleString()} ${count === 1 ? 'item' : 'items'} to the ${label} filter — ${name}.`
  ).join(' ');
}
