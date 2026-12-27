import type { CleanupRules } from '../types/photo';
import type { CameraValue } from './cameraPreview';
import { canRenameCountry, type CountryValue } from './countryPreview';
import { isPlaceholderLensLabel } from './lensEvidence';
import { lensGroupId, pendingLenses } from './lensQueue';
import type { LensReviewRow } from './lensReview';
import atlasCountryNames from './atlasCountryNames.json';

// These are review row IDs, not photo counts. A lens can appear in two
// categories and a single global mapping can resolve several rows.
export type CleanupNeeds = Record<keyof CleanupRules, ReadonlySet<string>>;
type Lens = Pick<LensReviewRow, 'cameraRaw' | 'lensRaw' | 'decisionId' | 'model' | 'modelSource'
  | 'brandSource' | 'maker' | 'specs'>;

// The renderer matches these exact labels. Keep the small list in sync
// with buildWorldGeoJson via worldMapTiles.test without loading geometry
// on catalog open.
const mappedCountries = new Set(atlasCountryNames);

export function buildCleanupNeeds(
  cameras: readonly CameraValue[] = [],
  lenses: readonly Lens[] = [],
  countries: readonly Pick<CountryValue, 'raw' | 'name'>[] = [],
): CleanupNeeds {
  const needs = {
    camera: new Set<string>(), cameraBrand: new Set<string>(), cropFactor: new Set<string>(),
    lens: new Set<string>(), lensBrand: new Set<string>(), country: new Set<string>(),
  };
  const mounts = new Map<string, string>();
  const byName = new Map<string, CameraValue[]>();
  for (const row of cameras) {
    mounts.set(row.raw, row.mount);
    if (!row.raw.trim() || row.raw.trim() === 'Unknown') continue;
    if (row.crop === null) needs.cropFactor.add(row.raw);
    if (!row.name.trim() || row.name === 'Unknown') continue;
    if (row.brand === 'Unknown' && !row.brandAliasId) needs.cameraBrand.add(row.raw);
    const group = byName.get(row.name) ?? [];
    group.push(row);
    byName.set(row.name, group);
  }

  // Sharing a name is normal. Flag the merge only when known attributes
  // disagree. A missing attribute has its own category above.
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    const conflict = (['brand', 'crop', 'type', 'mount'] as const).some(field => {
      const values = group.map(row => row[field]).filter(v => v !== 'Unknown' && v != null);
      return new Set(values).size > 1;
    });
    if (conflict) {
      for (const row of group) if (row.key !== 'Unknown') needs.camera.add(row.raw);
    }
  }

  // Use exactly the queue's eligibility rules, without loading serials,
  // dates, candidate models or the optional reference catalog.
  const reports = lenses.map(lens => ({ ...lens, mount: mounts.get(lens.cameraRaw) ?? 'Unknown' }));
  for (const row of pendingLenses(reports)) needs.lens.add(lensGroupId(row));

  // A recorded lens can support a global brand mapping even when its identity and specifications need no review.
  for (const row of lenses) {
    if (!row.decisionId && row.brandSource === 'unresolved' &&
      !isPlaceholderLensLabel(row.lensRaw) && !isPlaceholderLensLabel(row.model)) {
      needs.lensBrand.add(lensGroupId(row));
    }
  }
  for (const { raw, name } of countries) {
    if (canRenameCountry({ raw, key: name }) && !mappedCountries.has(name)) needs.country.add(raw);
  }
  return needs;
}
