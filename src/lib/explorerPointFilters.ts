import type { ExplorerChartConfig, GlobalFilters } from '../types/photo';
import { createDateFilters, formatIsoYear, isDateFilterYear, parseIsoDate, resolveDatePreset } from './dateFilters';
import type { ExplorerRow } from './duckdbEngine';
import { coveredByBrand, type GearBrands } from './gearBrands';
import { isCullingRateStack } from './explorerRules';
import { isActivityMetric, METRIC_DEFINITIONS } from './metrics';
import { SAVED_DEVELOP_TOOLS } from './savedDevelopTools';

const savedToolsByLabel = new Map(SAVED_DEVELOP_TOOLS.map(({ id, label }) => [label, id] as const));

function narrowToYear(filters: GlobalFilters, label: string): Partial<GlobalFilters> | undefined {
  const year = Number(label);
  if (!isDateFilterYear(year) || String(year) !== label) return undefined;
  const dates = filters.datePreset ? resolveDatePreset(filters.datePreset) : filters;
  if (dates.dateFrom !== null || dates.dateTo !== null) {
    const first = `${formatIsoYear(year)}-01-01`;
    const last = `${formatIsoYear(year)}-12-31`;
    const dateFrom = dates.dateFrom && dates.dateFrom > first ? dates.dateFrom : first;
    const dateTo = dates.dateTo && dates.dateTo < last ? dates.dateTo : last;
    if (dateFrom > dateTo || (dateFrom === dates.dateFrom && dateTo === dates.dateTo)) return undefined;
    return createDateFilters({ dateFrom, dateTo });
  }
  if (filters.yearFrom === year && filters.yearTo === year) return undefined;
  return createDateFilters({ yearFrom: year, yearTo: year });
}

function narrowToDay(filters: GlobalFilters, label: string): Partial<GlobalFilters> | undefined {
  const date = parseIsoDate(label);
  if (!date) return undefined;
  const year = date.getUTCFullYear();
  const { dateFrom, dateTo } = filters.datePreset ? resolveDatePreset(filters.datePreset) : filters;
  if (!filters.datePreset && filters.years.length > 0) {
    if (!filters.years.includes(year)) return undefined;
  } else {
    if ((dateFrom ? label < dateFrom : filters.yearFrom !== null && year < filters.yearFrom) ||
        (dateTo ? label > dateTo : filters.yearTo !== null && year > filters.yearTo)) return undefined;
    if (label === dateFrom && label === dateTo) return undefined;
  }
  return createDateFilters({ dateFrom: label, dateTo: label });
}

export function explorerPointFilters(
  config: ExplorerChartConfig, rows: readonly ExplorerRow[], filters: GlobalFilters, brands: GearBrands,
): ReadonlyMap<string, Partial<GlobalFilters>> | undefined {
  const { chartType, xDim, breakdownDim, metric } = config;
  const savedTools = xDim === 'saved_develop_tool';
  const rateStack = isCullingRateStack(config);
  const singleSeries = breakdownDim === 'none' &&
    (chartType === 'bar' || chartType === 'hbar' || (savedTools && chartType === 'table'));
  // Annual rate stacks use the same gear population throughout. Other
  // segments and cumulative bars can represent a different population.
  if ((!rateStack && !singleSeries)
    // Year follows the event clock. Capture Date always follows the camera clock.
    || (xDim === 'year' && isActivityMetric(metric))
    || METRIC_DEFINITIONS[metric]?.kind === 'running'
    || (xDim !== 'camera' && xDim !== 'lens' && xDim !== 'year' && xDim !== 'capture_date' && !savedTools)) return undefined;
  if (savedTools && (filters.editStatus !== 'all' || filters.editFeaturesMatchNone)) return undefined;

  const gear = xDim === 'lens' ? 'lenses' : 'cameras';
  const selectedModels = filters[gear];
  const selectedBrands = new Set(xDim === 'lens' ? filters.lensBrands : filters.cameraBrands);
  const actions = new Map<string, Partial<GlobalFilters>>();
  for (const { x_val: name, metric_val: value, series_is_remainder } of rows) {
    if ((!rateStack && series_is_remainder) || value === null || !Number.isFinite(value) || value === 0
      || !name.trim() || name.trim().toLowerCase() === 'unknown' || name.includes('\0')) continue;
    if (xDim === 'year') {
      const patch = narrowToYear(filters, name);
      if (patch) actions.set(name, patch);
    } else if (xDim === 'capture_date') {
      const patch = narrowToDay(filters, name);
      if (patch) actions.set(name, patch);
    } else if (xDim === 'saved_develop_tool') {
      const tool = savedToolsByLabel.get(name);
      // An overlapping tool outside the union would broaden the selection
      // when replacing the applied filter. Narrow only to included tools.
      if (tool && (filters.editFeatures.length === 0 ||
        (filters.editFeatures.length > 1 && filters.editFeatures.includes(tool)))) {
        actions.set(name, { editFeatures: [tool], editFeaturesMatchNone: false });
      }
    } else {
      if (selectedModels.length === 1 && selectedModels[0] === name && selectedBrands.size === 0) continue;
      // Models and brands in a facet form a union. Replacing it with a
      // model is safe only if the entire model was already in the union.
      if (selectedBrands.size && !selectedModels.includes(name) && !coveredByBrand(name, selectedBrands, brands[gear])) {
        continue;
      }
      actions.set(name, { [gear]: [name] });
    }
  }
  return actions;
}
