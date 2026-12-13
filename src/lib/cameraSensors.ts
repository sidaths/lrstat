export interface CameraSensorSource {
  name: string;
  url: string;
  license: string;
  entries: number;
}

export interface CameraSensorDb {
  version: number;
  generatedAt: string;
  sources: CameraSensorSource[];
  cameras: Record<string, number>;
}

const ARABIC_TO_ROMAN: Record<string, string> = {
  '2': 'ii',
  '3': 'iii',
  '4': 'iv',
  '5': 'v',
  '6': 'vi',
};

const ROMAN_TO_ARABIC: Record<string, string> = {
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
};

/** Normalizes a camera body string to lowercase alphanumeric lookup key. */
export function normalizeCameraKey(name: string): string {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function expandNormalizedVariants(norm: string): string[] {
  if (!norm) return [];
  const out = new Set<string>([norm]);

  if (norm.endsWith('digital') && norm.length > 'digital'.length) {
    out.add(norm.slice(0, -'digital'.length));
  }

  for (const base of Array.from(out)) {
    const withRoman = base.replace(
      /mark([2-6])(?=$|[^0-9])/g,
      (_, d: string) => `mark${ARABIC_TO_ROMAN[d]}`
    );
    if (withRoman !== base) out.add(withRoman);

    const withArabic = base.replace(
      /mark(iii|ii|iv|vi|v)(?=$|[^iv])/g,
      (_, r: string) => `mark${ROMAN_TO_ARABIC[r]}`
    );
    if (withArabic !== base) out.add(withArabic);
  }

  return Array.from(out);
}

/**
 * Resolves a camera body's sensor crop factor (relative to 35mm full-frame)
 * against the pruned camera sensor database using raw, cleaned, and brand-prefixed variants.
 */
export function lookupCropFactor(
  db: CameraSensorDb | null,
  cameraRaw: string,
  cameraClean?: string,
  cameraBrand?: string
): number | null {
  if (!db || !db.cameras) return null;

  const candidates: string[] = [];
  const rawTrim = (cameraRaw ?? '').trim();
  const cleanTrim = (cameraClean ?? '').trim();
  const brandTrim = (cameraBrand ?? '').trim();

  if (rawTrim && rawTrim !== 'Unknown') {
    candidates.push(rawTrim);
  }
  if (cleanTrim && cleanTrim !== 'Unknown' && cleanTrim !== rawTrim) {
    candidates.push(cleanTrim);
  }
  if (brandTrim && brandTrim !== 'Unknown') {
    if (rawTrim && rawTrim !== 'Unknown') {
      candidates.push(`${brandTrim} ${rawTrim}`);
    }
    if (cleanTrim && cleanTrim !== 'Unknown' && cleanTrim !== rawTrim) {
      candidates.push(`${brandTrim} ${cleanTrim}`);
    }
  }

  for (const candidate of candidates) {
    const norm = normalizeCameraKey(candidate);
    for (const variant of expandNormalizedVariants(norm)) {
      const cf = db.cameras[variant];
      if (typeof cf === 'number' && Number.isFinite(cf) && cf > 0) {
        return cf;
      }
    }
  }

  return null;
}

let cachedDbPromise: Promise<CameraSensorDb | null> | null = null;

function resolveDbUrl(): string {
  const base =
    typeof import.meta !== 'undefined' &&
    (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL
      ? String((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL)
      : '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}camera-sensors.json`;
}

/**
 * Fetches and memoizes `/camera-sensors.json` once per session.
 * Returns `null` without throwing if unavailable (e.g. non-browser test environments).
 */
export function loadCameraSensorDb(): Promise<CameraSensorDb | null> {
  if (cachedDbPromise) return cachedDbPromise;

  cachedDbPromise = (async () => {
    try {
      if (typeof fetch !== 'function') return null;
      const res = await fetch(resolveDbUrl());
      if (!res.ok) {
        console.warn(`Failed to load camera-sensors.json: HTTP ${res.status}`);
        return null;
      }
      const parsed = (await res.json()) as unknown;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !('cameras' in parsed) ||
        typeof (parsed as { cameras?: unknown }).cameras !== 'object' ||
        (parsed as { cameras?: unknown }).cameras === null
      ) {
        console.warn('Invalid camera-sensors.json schema');
        return null;
      }
      return parsed as CameraSensorDb;
    } catch (err) {
      console.warn('Could not load camera-sensors.json:', err);
      return null;
    }
  })();

  return cachedDbPromise;
}

/** Clears the memoized sensor DB promise (intended for unit tests). */
export function resetCameraSensorDbCache(): void {
  cachedDbPromise = null;
}
