import { LENS_TRAIT_LABELS } from './lensSpecsParser';
import type { LensReference } from './lensSuggestions';

const VERSION = 1;
const TIMEOUT_MS = 3000;
const PROJECTIONS = new Set([
  'fisheye', 'panoramic', 'equirectangular', 'orthographic',
  'stereographic', 'equisolid', 'fisheye_thoby',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositive(value: unknown, max = Infinity): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max;
}

function isPair(pair: unknown, max: number): boolean {
  return Array.isArray(pair) && pair.length === 2 &&
    isPositive(pair[0], max) && isPositive(pair[1], max) && pair[0] <= pair[1];
}

function isLensReference(row: unknown): row is LensReference {
  return isRecord(row) && isText(row.brand) && isText(row.model) &&
    Array.isArray(row.mounts) && row.mounts.length > 0 && row.mounts.every(isText) &&
    (row.english === undefined || isText(row.english)) &&
    (row.marketed === undefined ||
      (typeof row.marketed === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(row.marketed))) &&
    (row.type === undefined || (typeof row.type === 'string' && PROJECTIONS.has(row.type))) &&
    (row.crop === undefined || isPositive(row.crop)) &&
    (row.focal === undefined || isPair(row.focal, 2000)) &&
    (row.maxAp === undefined || isPair(row.maxAp, 32)) &&
    (row.traits === undefined || (Array.isArray(row.traits) &&
      row.traits.every(trait => typeof trait === 'string' && Object.hasOwn(LENS_TRAIT_LABELS, trait))));
}

export function readLensReferenceDb(data: unknown): readonly LensReference[] {
  if (!isRecord(data) || data.version !== VERSION || !Array.isArray(data.lenses) ||
      !data.lenses.length || !data.lenses.every(isLensReference)) {
    throw new Error('Unsupported or invalid Lensfun reference data');
  }
  return data.lenses;
}

let cachedAttempt: Promise<readonly LensReference[] | null> | undefined;

export function loadLensDb(): Promise<readonly LensReference[] | null> {
  if (cachedAttempt) return cachedAttempt;
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error('Lensfun reference request timed out'));
    }, TIMEOUT_MS);
  });
  const request = async () => {
    const response = await fetch(import.meta.env.BASE_URL + 'lensfun.json', { signal: controller.signal });
    if (!response.ok) throw new Error('Lensfun reference HTTP ' + response.status);
    return readLensReferenceDb(await response.json());
  };
  cachedAttempt = Promise.race([request(), deadline]).catch(error => {
    cachedAttempt = undefined;
    console.warn('Could not load Lensfun reference data:', error);
    return null;
  }).finally(() => clearTimeout(timeout));
  return cachedAttempt;
}
