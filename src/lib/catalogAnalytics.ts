import type { DuckDbEngine } from './duckdbEngine';
import { indexGearBrands } from './gearBrands';

let engine: DuckDbEngine | undefined;
const empty = indexGearBrands([]);

// Navigation exists before the first catalog. Read the live index when
// binding a link, after the engine has committed the new catalog or rules.
export const catalogGearSource = {
  get gearBrands() {
    return engine?.gearBrands ?? empty;
  },
};

export async function loadCatalogEngine() {
  if (!engine) {
    try {
      engine = (await import('./duckdbEngine')).duckdbEngine;
    } catch (cause) {
      throw new Error('Could not load catalog analytics. Please try again.', { cause });
    }
  }
  return engine;
}
