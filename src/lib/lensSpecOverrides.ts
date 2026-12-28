import { isCleanupTimestamp } from './cleanupTimestamps';
import { isPlaceholderLensLabel } from './lensEvidence';
import type { LensSource } from './lensReview';

export interface LensSpecOverride {
  model: string;
  maker: string;
  type?: 'Prime' | 'Zoom';
  focal?: [number, number];
  maxAp?: [number, number];
  updatedAt?: string;
}

interface LensSpecKeyInput {
  model: string;
  maker?: string | null;
  brand?: string;
  modelSource?: LensSource;
  beforeFormatting?: string | null;
  specs?: { identity?: { model: string; maker: string } };
}

const GENERIC_MODEL_WORDS = new Set([
  'af', 'mf', 'e', 'fe', 'ef', 'efs', 'efm', 'rf', 'rfs', 'l', 'm', 's', 'z', 'dx', 'fx',
  'lens', 'lenses', 'model', 'camera', 'optical', 'optics', 'kit', 'mount', 'fixed', 'manual',
  'auto', 'focus', 'zoom', 'prime', 'built', 'in', 'integrated', 'generic', 'unknown', 'unidentified',
  'unresolved', 'unspecified', 'missing', 'other', 'no', 'none', 'mm', 'f',
  'macro', 'fisheye', 'telephoto', 'wide', 'angle', 'stabilized', 'art',
]);

function identityText(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('\0') && !isPlaceholderLensLabel(value) && /\p{L}/u.test(value);
}

function hasModelDetail(unbranded: string): boolean {
  if (!identityText(unbranded)) return false;

  // An assigned name can be a model without digits. A brand, mount,
  // focal range, or aperture alone can still describe many actual lenses.
  const words = unbranded
    .replace(/\b(?:ef|rf|fe|e|z)(?:-?[sm])?(?=\s*\d+(?:\.\d+)?(?:\s*[-–—−]\s*\d+(?:\.\d+)?)?\s*(?:mm|\/))/g, ' ')
    .replace(/mm(?=f\s*\/?\s*\d)/g, 'mm ')
    .replace(/(?<!\p{L})f\s*\/?\s*\d+(?:\.\d+)?/gu, ' ')
    .match(/[\p{L}][\p{L}\d]*/gu);
  return words?.some(word => !GENERIC_MODEL_WORDS.has(word)) ?? false;
}

export function lensSpecKey(row: LensSpecKeyInput): string | null {
  if (row.modelSource === 'missing' || row.modelSource === 'unresolved') return null;
  const maker = row.specs?.identity?.maker ?? row.beforeFormatting ?? row.maker ?? row.brand;
  const name = row.specs?.identity?.model ?? row.model;
  if (!identityText(name) || !identityText(maker)) return null;
  // Reports can repeat the maker or vary only in case, dashes and spacing.
  // Retain mount, generation, converter and other identifying tokens.
  const normalize = (value: string) => value.trim().normalize().toLowerCase()
    .replace(/\s+/g, ' ').replace(/[–—−]/g, '-');
  const brand = normalize(maker);
  const full = normalize(name);
  if (full === brand) return null;
  const model = full.startsWith(brand) && /^[ :]/.test(full.slice(brand.length))
    ? full.slice(brand.length).replace(/^[ :]+/, '') : full;
  return hasModelDetail(model) ? JSON.stringify([brand, model]) : null;
}

const fields = new Set(['model', 'maker', 'type', 'focal', 'maxAp', 'updatedAt']);

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function validateRange(value: unknown, max: number, label: string): asserts value is [number, number] {
  const valid = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= max;
  if (!Array.isArray(value) || value.length !== 2 || !valid(value[0]) || !valid(value[1])) {
    throw new Error(`${label} needs two positive numbers up to ${max}.`);
  }
  if (value[0] > value[1]) throw new Error(`${label} must be entered from wide to telephoto.`);
}

export function validateLensSpecOverride(input: unknown): asserts input is LensSpecOverride {
  if (!isRecord(input) || Object.keys(input).some(key => !fields.has(key))) {
    throw new Error('Invalid lens specification fields.');
  }
  if (input.updatedAt !== undefined && !isCleanupTimestamp(input.updatedAt)) {
    throw new Error('Invalid lens specification timestamp.');
  }
  const { model, maker, type, focal, maxAp } = input;
  if (typeof model !== 'string' || typeof maker !== 'string' || !lensSpecKey({ model, maker })) {
    throw new Error('Choose a specific lens maker and model before adding specifications.');
  }
  if (type !== undefined && type !== 'Prime' && type !== 'Zoom') {
    throw new Error('Lens type must be Prime or Zoom. Leave it blank to use the automatic value.');
  }
  if (type === undefined && focal === undefined && maxAp === undefined) {
    throw new Error('Enter a lens type, focal length or maximum aperture.');
  }
  if (focal !== undefined) {
    validateRange(focal, 2000, 'Focal length (mm)');
    if (type === 'Prime' && focal[0] !== focal[1]) {
      throw new Error('A prime lens needs one fixed focal length.');
    }
    if (type === 'Zoom' && focal[0] === focal[1]) {
      throw new Error('A zoom lens needs different wide and telephoto focal lengths.');
    }
  }
  if (maxAp !== undefined) {
    validateRange(maxAp, 32, 'Maximum aperture (f-number)');
    if (maxAp[0] !== maxAp[1] && (type === 'Prime' || (focal && focal[0] === focal[1]))) {
      throw new Error('A prime lens needs one constant maximum aperture.');
    }
  }
}

export function normalizeLensSpecOverrides(
  input: unknown,
  mode: 'restore' | 'import' = 'import',
): LensSpecOverride[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    if (mode === 'restore') return [];
    throw new Error('Expected a list of lens specifications.');
  }
  const overrides = new Map<string, LensSpecOverride>();
  const seen = new Set<string>();
  for (const raw of input) {
    try {
      const value = mode === 'restore' && isRecord(raw) && !isCleanupTimestamp(raw.updatedAt)
        ? { ...raw, updatedAt: undefined } : raw;
      validateLensSpecOverride(value);
      const key = lensSpecKey(value)!;
      if (seen.has(key)) {
        // A damaged saved workspace may contain conflicting values. Leave
        // this lens automatic and recover independent, unambiguous entries.
        overrides.delete(key);
        throw new Error(`Duplicate lens specifications for ${value.maker} ${value.model}.`);
      }
      seen.add(key);
      const override: LensSpecOverride = { model: value.model.trim(), maker: value.maker.trim() };
      if (value.type) override.type = value.type;
      if (value.focal) override.focal = [...value.focal];
      if (value.maxAp) override.maxAp = [...value.maxAp];
      if (value.updatedAt) override.updatedAt = value.updatedAt;
      overrides.set(key, override);
    } catch (error) {
      if (mode === 'import') throw error;
    }
  }
  return [...overrides.values()];
}

export function updateLensSpecOverride(
  overrides: readonly LensSpecOverride[] = [], key: string, value: LensSpecOverride | null,
  updatedAt = new Date().toISOString(),
): LensSpecOverride[] {
  const previous = overrides.find(spec => lensSpecKey(spec) === key);
  const others = overrides.filter(spec => spec !== previous);
  if (!value) return others;
  const [next] = normalizeLensSpecOverrides([value]);
  if (lensSpecKey(next) !== key) throw new Error('The lens model has changed.');
  // Different reports of the same lens can vary in case or repeat the maker.
  const ratings = (spec: LensSpecOverride) => JSON.stringify([spec.type, spec.focal, spec.maxAp]);
  if (previous && ratings(previous) === ratings(next)) return [...overrides];
  return [...others, { ...next, updatedAt }];
}
