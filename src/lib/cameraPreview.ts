import type { AliasRule, CleanupRules } from '../types/photo';
import { matchCropAlias, withExactMapping } from './defaultCleanupRules';

/** One recorded camera spelling, even when several share a display name. */
export interface CameraValue {
  raw: string;
  key: string;
  /** Database display name for the recorded spelling alone, even when overridden. */
  databaseName: string | null;
  /** Name selected before final replacements, and why it won. */
  mid: string;
  nameSource: 'alias' | 'normalized' | 'database' | 'recorded' | 'missing';
  name: string;
  brand: string;
  brandAliasId: string | null;
  brandPattern: string | null;
  brandPatternId: string | null;
  databaseBrand: string | null;
  crop: number | null;
  cropKey: string | null;
  cropAliasId: string | null;
  cropPattern: number | null;
  cropPatternId: string | null;
  databaseCrop: number | null;
  source: 'override' | 'database' | 'unmatched';
  count: number;
  mount: string;
  type: string;
}

type CameraEvidence = Omit<CameraValue, 'brand' | 'brandAliasId' | 'crop' | 'cropKey' | 'cropAliasId' | 'source'>;

// Exact brand and crop edits leave the name, sensor data and winning
// patterns intact. Resolve them identically for the preview and the save.
export function projectCameraAttributes(rules: CleanupRules, values: readonly CameraEvidence[]): CameraValue[] {
  const brands = new Map<string, AliasRule>();
  for (const alias of rules.cameraBrand.aliases) {
    if (alias.enabled && alias.from && alias.to && !brands.has(alias.from)) brands.set(alias.from, alias);
  }
  return values.map(row => {
    const missingName = row.name === 'Unknown';
    const mapping = missingName ? undefined : brands.get(row.name);
    const exact = row.raw && row.raw !== 'Unknown'
      ? matchCropAlias(row.raw, row.name, rules.cropFactor) : null;
    const override = exact?.value ?? row.cropPattern;
    return {
      ...row,
      brand: missingName ? 'Unknown' : mapping?.to ?? row.brandPattern ?? row.databaseBrand ?? 'Unknown',
      brandAliasId: mapping?.id ?? null,
      crop: override ?? row.databaseCrop,
      cropKey: exact?.key ?? null, cropAliasId: exact?.id ?? null,
      source: override !== null ? 'override' : row.databaseCrop !== null ? 'database' : 'unmatched',
    };
  });
}

export interface CameraRenamePreview {
  rules: CleanupRules;
  changes: { before: CameraValue; after: CameraValue }[];
  matched: number;
  changed: number;
  willMerge: boolean;
  merged: CameraValue[];
}

export function withCameraRename(rules: CleanupRules, key: string, name: string): CleanupRules {
  const to = name.trim();
  if (!key.trim() || key === 'Unknown' || !to) throw new Error('Choose a camera and a display name.');
  return withExactMapping(rules, 'camera', key, to);
}

// A different route to the same final values changes no catalog items.
// Use the same definition for draft previews and saved rule summaries.
export function cameraValuesChanged(before: CameraValue, after: CameraValue) {
  return before.name !== after.name || before.brand !== after.brand || before.crop !== after.crop ||
    before.source !== after.source || before.type !== after.type || before.mount !== after.mount;
}

export function summarizeCameraRename(
  rules: CleanupRules, values: readonly CameraValue[], key: string, projected: readonly CameraValue[]
): CameraRenamePreview {
  const targets = new Map(projected.map(row => [row.raw, row]));
  const changes: CameraRenamePreview['changes'] = [];
  const origins = new Map<string, string>();
  const mergedNames = new Set<string>();
  let matched = 0;
  let changed = 0;
  for (const before of values) {
    const after = targets.get(before.raw);
    if (!after) throw new Error('The camera list changed. Please refresh the preview.');
    const affected = cameraValuesChanged(before, after);
    if (before.key === key) matched += before.count;
    if (affected) changed += before.count;
    // Distinct display names can also converge on a brand new name if
    // two spellings already share the same intermediate key.
    if (origins.has(after.name) && origins.get(after.name) !== before.name) mergedNames.add(after.name);
    origins.set(after.name, before.name);
    if (before.key === key || affected) changes.push({ before, after });
  }
  // Search only limits the list on screen. Account for every other spelling
  // already using a destination name, including entries hidden by a search.
  const merged = values.filter(row => row.key !== key && mergedNames.has(row.name));
  return { rules, changes, matched, changed, willMerge: mergedNames.size > 0, merged };
}
