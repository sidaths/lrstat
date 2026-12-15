import type { GlobalFilters } from '../types/photo';

export type ModelBrands = ReadonlyMap<string, readonly string[]>;
export interface GearBrands {
  cameras: ModelBrands;
  lenses: ModelBrands;
}

export interface GearBrandRow {
  kind: keyof GearBrands;
  model: string;
  brand: string;
}

export function indexGearBrands(rows: GearBrandRow[]): GearBrands {
  const index = { cameras: new Map<string, string[]>(), lenses: new Map<string, string[]>() };
  for (const { kind, model, brand } of rows) {
    const brands = index[kind].get(model);
    if (!brands) index[kind].set(model, [brand]);
    else if (!brands.includes(brand)) brands.push(brand);
  }
  return index;
}

// Cleanup can give one name to models from several brands. A missing
// name has no evidence of coverage, even if it starts with the brand.
export function coveredByBrand(model: string, selected: ReadonlySet<string>, index: ModelBrands) {
  const brands = index.get(model);
  return !!brands?.length && brands.every(brand => selected.has(brand));
}

export function uncoveredModels(models: string[], brands: string[], index: ModelBrands) {
  if (!brands.length || !models.length) return models;
  const selected = new Set(brands);
  const remaining = models.filter(model => !coveredByBrand(model, selected, index));
  return remaining.length === models.length ? models : remaining;
}

export function compactGearFilters(filters: GlobalFilters, index: GearBrands): GlobalFilters {
  const cameras = uncoveredModels(filters.cameras, filters.cameraBrands, index.cameras);
  const lenses = uncoveredModels(filters.lenses, filters.lensBrands, index.lenses);
  if (cameras === filters.cameras && lenses === filters.lenses) return filters;
  return { ...filters, cameras, lenses };
}
