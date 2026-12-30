import type { CleanupRules, LensDecision } from '../types/photo';
import { cameraValuesChanged, projectCameraAttributes, type CameraValue } from './cameraPreview';
import { canRenameCountry, countryMapRegion, projectCountryAliases, type CountryValue } from './countryPreview';
import { parseCropFactorValue, withExactMapping } from './defaultCleanupRules';
import type { DuckDbEngine, LensReviewInput } from './duckdbEngine';
import { projectLensBrands, type LensBrandValue } from './lensBrandPreview';
import { lensGroupId } from './lensQueue';

export type ReviewField = keyof CleanupRules;

// Identity stays tied to what was recorded. Neither the current display
// name nor a mapping key is unique, and both can change on the next save.
export interface ReviewRow {
  id: string;
  raw: string;
  key: string;
  name: string;
  count: number;
  mapRegion?: string;
  camera?: CameraValue;
  lens?: LensBrandValue;
  /** The global rule stages before lens identification and personal decisions. */
  lensName?: LensReviewInput;
}

// Filters and sorting use the same precision as the review UI. Keep the
// unrounded factor on the camera for previews and equivalent focal length.
export const reviewCrop = (value: number | null) => value === null ? null : Number(value.toFixed(3));

function cameraRow(field: ReviewField, camera: CameraValue): ReviewRow {
  const { raw, name, key, brand, crop, count } = camera;
  const base = { id: raw, raw, count, camera };
  if (field === 'cameraBrand') return { ...base, key: name, name: brand };
  if (field === 'cropFactor') return { ...base, key: raw.trim(), name: String(reviewCrop(crop) ?? '') };
  return { ...base, key, name };
}

function countryRow({ raw, key, name, count }: CountryValue): ReviewRow {
  return { id: raw, raw, key, name, count, mapRegion: countryMapRegion(name) };
}

async function lensRows(
  engine: DuckDbEngine, field: 'lens' | 'lensBrand', inputs: LensReviewInput[],
  rules: CleanupRules, decisions: readonly LensDecision[],
): Promise<ReviewRow[]> {
  const values = await engine.labelLenses(projectLensBrands(inputs, rules, decisions), rules);
  return values.map((lens, i) => ({
    id: lensGroupId(lens.input), raw: lens.input.lensRaw, count: lens.input.count,
    key: field === 'lens' ? inputs[i].key : lens.evidence.key,
    name: field === 'lens' ? lens.chartName : lens.brand,
    lens, lensName: inputs[i],
  }));
}

export async function queryReviewValues(
  engine: DuckDbEngine, field: ReviewField, rules: CleanupRules, decisions: readonly LensDecision[],
): Promise<ReviewRow[]> {
  if (field === 'country') return (await engine.queryCountryValues(rules)).map(countryRow);
  if (field === 'lens' || field === 'lensBrand') {
    return lensRows(engine, field, await engine.queryLensBrandInputs(rules), rules, decisions);
  }
  return (await engine.queryCameraValues()).map(v => cameraRow(field, v));
}

export function reviewChanged(field: ReviewField, before: ReviewRow, after: ReviewRow) {
  if (field === 'camera') return cameraValuesChanged(before.camera!, after.camera!);
  if (field === 'cropFactor') return before.camera!.crop !== after.camera!.crop ||
    before.camera!.source !== after.camera!.source;
  return before.name !== after.name || before.lens?.brand !== after.lens?.brand ||
    before.lens?.chartName !== after.lens?.chartName ||
    before.lens?.model !== after.lens?.model;
}

export interface ReviewPreview {
  rules: CleanupRules;
  changes: { before: ReviewRow; after: ReviewRow }[];
  matched: number;
  changed: number;
  willMerge: boolean;
  merged: ReviewRow[];
}

function matches(field: ReviewField, row: ReviewRow, key: string) {
  if (field === 'country') return canRenameCountry(row) && row.key === key;
  if (field === 'cropFactor') return row.key === key || row.camera!.name.trim() === key;
  if (field === 'lensBrand') return row.key === key || row.lens!.input.model === key;
  return row.key === key;
}

// Brand qualification can keep identical model names in distinct chart
// groups. Conversely, two different identifications of one spelling can
// converge on a label nobody used before. Compare actual chart labels.
function nameMerges(rows: ReviewRow[], projected: ReviewRow[]) {
  const origins = new Map<string, string>();
  const destinations = new Set<string>();
  projected.forEach(({ name }, i) => {
    if (origins.has(name) && origins.get(name) !== rows[i].name) destinations.add(name);
    origins.set(name, rows[i].name);
  });
  const merged = rows.filter((r, i) => r.name === projected[i].name && destinations.has(r.name));
  return { willMerge: destinations.size > 0, merged };
}

export async function previewReview(
  engine: DuckDbEngine, field: ReviewField, rules: CleanupRules, rows: ReviewRow[],
  decisions: readonly LensDecision[], key: string, value: string,
): Promise<ReviewPreview> {
  if (field === 'camera') {
    const preview = await engine.previewCameraRename(rules, rows.map(r => r.camera!), key, value);
    return {
      ...preview, merged: preview.merged.map(v => cameraRow(field, v)),
      changes: preview.changes.map(({ before, after }) => ({
        before: cameraRow(field, before), after: cameraRow(field, after),
      })),
    };
  }

  const to = field === 'cropFactor' ? parseCropFactorValue(value) : value.trim();
  if (to === null) throw new Error('Enter a crop factor greater than 0.1 and at most 30, such as 1.5×.');
  if (!key.trim() || !to) throw new Error('Choose an exact match and a new value.');
  if (field === 'lens' && key === 'Unknown') throw new Error('Choose a recorded lens to rename.');
  const mid = String(to);
  const draft = withExactMapping(rules, field, key, mid);
  // These projections preserve input order and reuse the original pattern
  // results. Never limit them to the visible rows or the selected body.
  let projected: ReviewRow[];
  if (field === 'lens') {
    const formatted = await engine.previewLensName(draft, mid);
    const inputs = rows.map(row => row.key === key ? { ...row.lensName!, mid, ...formatted } : row.lensName!);
    projected = await lensRows(engine, field, inputs, draft, decisions);
  } else if (field === 'lensBrand') {
    projected = await lensRows(engine, field, rows.map(r => r.lensName!), draft, decisions);
  } else if (field === 'country') {
    projected = projectCountryAliases(draft, rows).map(countryRow);
  } else {
    projected = projectCameraAttributes(draft, rows.map(r => r.camera!)).map(v => cameraRow(field, v));
  }
  const changes: ReviewPreview['changes'] = [];
  let matched = 0;
  let changed = 0;
  rows.forEach((before, i) => {
    const after = projected[i];
    const targeted = matches(field, before, key);
    const affected = reviewChanged(field, before, after);
    if (targeted) matched += before.count;
    if (affected) changed += before.count;
    if (targeted || affected) changes.push({ before, after });
  });
  const merges = field === 'country' || field === 'lens'
    ? nameMerges(rows, projected) : { willMerge: false, merged: [] };
  return { rules: draft, changes, matched, changed, ...merges };
}
