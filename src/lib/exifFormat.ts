import type { Orientation } from '../types/photo';

export const FOCAL_LENGTH_BUCKET_ORDER = [
  '0–14 mm',
  '15–24 mm',
  '25–34 mm',
  '35–49 mm',
  '50–69 mm',
  '70–99 mm',
  '100–150 mm',
  '151–200 mm',
  '201–300 mm',
  '301–400 mm',
  '400+ mm',
  'Unknown',
] as const;

export const APERTURE_BUCKET_ORDER = [
  '<=f/1.4',
  'f/1.8–2.0',
  'f/2.2–2.8',
  'f/3.2–4.0',
  'f/4.5–5.6',
  'f/6.3–8.0',
  'f/9–11',
  'f/13–16',
  'f/18+',
  'Unknown',
] as const;

export const SENSOR_FORMAT_ORDER = [
  'Medium Format',
  'Full Frame',
  'APS-H',
  'APS-C',
  'Micro Four Thirds',
  '1-inch',
  'Compact / Small',
  'Unknown',
] as const;

/** Classifies a 35mm-relative sensor crop factor into a standard format bucket. */
export function classifySensorFormat(cropFactor: number | null | undefined): string {
  if (cropFactor === null || cropFactor === undefined || !Number.isFinite(cropFactor) || cropFactor <= 0) {
    return 'Unknown';
  }
  if (cropFactor < 0.9) return 'Medium Format';
  if (cropFactor <= 1.15) return 'Full Frame';
  if (cropFactor <= 1.4) return 'APS-H';
  if (cropFactor <= 1.75) return 'APS-C';
  if (cropFactor <= 2.2) return 'Micro Four Thirds';
  if (cropFactor <= 3.1) return '1-inch';
  return 'Compact / Small';
}

/** Nominal durations for the labels and chart scale. */
export const SHUTTER_BUCKET_LIMITS = [
  ['<=1/2000s', 1 / 2000],
  ['>1/2000–1/500s', 1 / 500],
  ['>1/500–1/125s', 1 / 125],
  ['>1/125–1/30s', 1 / 30],
  ['>1/30–1/4s', 1 / 4],
  ['>1/4–1s', 1],
  ['>1–10s', 10],
] as const;

// Rounding APEX Tv to six decimal places can lengthen 2^(-Tv) by up
// to half a millionth of a stop. The epsilon term covers floating-point
// error at that edge. Adjust only the comparison, never the measurement.
const SHUTTER_LIMIT_FACTOR = 2 ** 0.5e-6 + 4 * Number.EPSILON;
export const SHUTTER_BUCKET_CUTOFFS = SHUTTER_BUCKET_LIMITS.map(
  ([label, seconds]) => [label, seconds * SHUTTER_LIMIT_FACTOR] as const
);

export const SHUTTER_BUCKET_ORDER = [
  ...SHUTTER_BUCKET_LIMITS.map(([label]) => label),
  '>10s',
  'Unknown',
] as const;

export const ISO_BUCKET_ORDER = [
  '<=100',
  '125–200',
  '250–400',
  '500–800',
  '1000–1600',
  '2000–3200',
  '4000–6400',
  '8000+',
  'Unknown',
] as const;

/** Decode Lightroom APEX Av value to standard f-stop number (e.g. 2.97 -> 2.8). */
export function decodeApexAperture(av: number | null | undefined): number | null {
  if (av === null || av === undefined || !Number.isFinite(av)) return null;
  const val = Math.pow(2, av / 2);
  if (!Number.isFinite(val) || val <= 0 || val > 256) return null;
  return Math.round(val * 100) / 100;
}

export function bucketAperture(fStop: number | null): string {
  if (fStop === null || !Number.isFinite(fStop) || fStop <= 0) return 'Unknown';
  if (fStop <= 1.55) return '<=f/1.4';
  if (fStop <= 2.1) return 'f/1.8–2.0';
  if (fStop <= 3.0) return 'f/2.2–2.8';
  if (fStop <= 4.2) return 'f/3.2–4.0';
  if (fStop <= 5.9) return 'f/4.5–5.6';
  if (fStop <= 8.5) return 'f/6.3–8.0';
  if (fStop <= 12.0) return 'f/9–11';
  if (fStop <= 17.0) return 'f/13–16';
  return 'f/18+';
}

/** Decode Lightroom APEX Tv value to exposure duration in seconds (supports long exposures > 1s). */
export function decodeApexShutter(tv: number | null | undefined): number | null {
  if (tv === null || tv === undefined || !Number.isFinite(tv)) return null;
  const seconds = Math.pow(2, -tv);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86400) return null;
  return seconds;
}

export function formatShutterLabel(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return 'Unknown';
  if (seconds >= 0.95) {
    if (seconds >= 10) return `${Math.round(seconds)}s`;
    const rounded = Math.round(seconds * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}s`;
  }
  if (seconds >= 0.28) {
    return `${(Math.round(seconds * 10) / 10).toFixed(1)}s`;
  }
  const denom = Math.max(1, Math.round(1 / seconds));
  return `1/${denom}s`;
}

export function bucketShutter(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return 'Unknown';
  for (const [label, maxSeconds] of SHUTTER_BUCKET_CUTOFFS) {
    if (seconds <= maxSeconds) return label;
  }
  return '>10s';
}

/** Matches the 11 focal-length buckets used in the user's Looker Studio report. */
export function bucketFocalLength(mm: number | null | undefined): string {
  if (mm === null || mm === undefined || !Number.isFinite(mm) || mm <= 0) return 'Unknown';
  const rounded = Math.round(mm);
  if (rounded <= 14) return '0–14 mm';
  if (rounded <= 24) return '15–24 mm';
  if (rounded <= 34) return '25–34 mm';
  if (rounded <= 49) return '35–49 mm';
  if (rounded <= 69) return '50–69 mm';
  if (rounded <= 99) return '70–99 mm';
  if (rounded <= 150) return '100–150 mm';
  if (rounded <= 200) return '151–200 mm';
  if (rounded <= 300) return '201–300 mm';
  if (rounded <= 400) return '301–400 mm';
  return '400+ mm';
}

export function bucketIso(iso: number | null | undefined): string {
  if (iso === null || iso === undefined || !Number.isFinite(iso) || iso <= 0) return 'Unknown';
  if (iso <= 100) return '<=100';
  if (iso <= 200) return '125–200';
  if (iso <= 400) return '250–400';
  if (iso <= 800) return '500–800';
  if (iso <= 1600) return '1000–1600';
  if (iso <= 3200) return '2000–3200';
  if (iso <= 6400) return '4000–6400';
  return '8000+';
}

export function classifyOrientation(width: number | null, height: number | null): Orientation {
  if (!width || !height || width <= 0 || height <= 0) return 'Unknown';
  const ratio = width / height;
  if (Math.abs(ratio - 1) <= 0.04) return 'Square';
  return width > height ? 'Landscape' : 'Portrait';
}

export interface ParsedCaptureTime {
  captureTime: string | null;
  year: number | null;
  month: number | null;
  day: number | null;
  hour: number | null;
  dayOfWeek: number | null;
  dateValid: boolean;
}

// Use the same syntax in DuckDB to restore capture dimensions from snapshots.
export const CAPTURE_TIME_PATTERN =
  String.raw`^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?)`
  + String.raw`(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$`;
export const CAPTURE_CLOCK_SENTINEL_DATE = '1904-01-01';
export const CAPTURE_MAX_YEAR = new Date().getFullYear() + 1;
const CAPTURE_TIME_RE = new RegExp(CAPTURE_TIME_PATTERN);

const DAY_OF_WEEK_CACHE_LIMIT = 50_000;
const dayOfWeekCache = new Map<number, number>();

export function parseCaptureTime(raw: string | null | undefined): ParsedCaptureTime {
  const captureTime = raw?.trim() || null;
  const invalid: ParsedCaptureTime = {
    captureTime, year: null, month: null, day: null, hour: null, dayOfWeek: null, dateValid: false,
  };
  const m = captureTime && CAPTURE_TIME_RE.exec(captureTime);
  if (!m) return invalid;

  const [, dateText, clock] = m;
  const year = Number(dateText.slice(0, 4));
  const month = Number(dateText.slice(5, 7));
  const day = Number(dateText.slice(8, 10));
  if (year === 0 || year > CAPTURE_MAX_YEAR) return invalid;

  if (dateText === CAPTURE_CLOCK_SENTINEL_DATE && clock && !/[1-9]/.test(clock)) {
    return invalid;
  }

  // UTC preserves the date on the camera, including for captures with offsets.
  const dateKey = year * 10000 + month * 100 + day;
  let dayOfWeek = dayOfWeekCache.get(dateKey);
  if (dayOfWeek === undefined) {
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      return invalid;
    }
    dayOfWeek = date.getUTCDay();
    if (dayOfWeekCache.size >= DAY_OF_WEEK_CACHE_LIMIT) dayOfWeekCache.clear();
    dayOfWeekCache.set(dateKey, dayOfWeek);
  }

  return {
    captureTime, year, month, day,
    hour: clock ? Number(clock.slice(0, 2)) : null,
    dayOfWeek,
    dateValid: true,
  };
}

/**
 * Extracts a meaningful shoot/trip label from Lightroom root folder + pathFromRoot.
 * Example: root="2026", path="2026.01.17-26 Tenerife/2026-01-23/" -> "2026.01.17-26 Tenerife"
 */
export function extractShootName(rootFolder: string, pathFromRoot: string): string {
  const parts = pathFromRoot
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return rootFolder || 'Root';
  if (parts.length >= 2 && /^\d{4}-\d{2}-\d{2}$/.test(parts[parts.length - 1])) {
    return parts[parts.length - 2];
  }
  return parts[0];
}
