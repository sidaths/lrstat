import type { Orientation } from '../types/photo';

export const COMPENSATION_ORDER = ['Negative EV', '0 EV', 'Positive EV', 'Unknown'] as const;

// EXIF 34850 and 37383. Preserve unrecognized codes in photos_raw only.
export const EXPOSURE_PROGRAMS = {
  0: 'Undefined', 1: 'Manual', 2: 'Normal program', 3: 'Aperture priority',
  4: 'Shutter priority', 5: 'Creative program', 6: 'Action program',
  7: 'Portrait', 8: 'Landscape',
};
export const METERING_MODES = {
  1: 'Average', 2: 'Center-weighted average', 3: 'Spot', 4: 'Multi-spot',
  5: 'Pattern', 6: 'Partial', 255: 'Other metering',
};

// Store the inclusive upper limits alongside the labels. The chart uses
// these same limits when mapping exact medians inside their buckets.
export type BucketLimits = readonly (readonly [string, number])[];

function bucketByLimit(value: number, limits: BucketLimits): string {
  for (let i = 0; i < limits.length; i++) {
    if (value <= limits[i][1]) return limits[i][0];
  }
  return 'Unknown';
}

// Focal lengths are rounded to the nearest mm before classification.
export const FOCAL_LENGTH_BUCKET_LIMITS = [
  ['0–14 mm', 14],
  ['15–24 mm', 24],
  ['25–34 mm', 34],
  ['35–49 mm', 49],
  ['50–69 mm', 69],
  ['70–99 mm', 99],
  ['100–150 mm', 150],
  ['151–200 mm', 200],
  ['201–300 mm', 300],
  ['301–400 mm', 400],
  ['400+ mm', Infinity],
] as const;

export const FOCAL_LENGTH_BUCKET_ORDER = [
  ...FOCAL_LENGTH_BUCKET_LIMITS.map(([label]) => label),
  'Unknown',
] as const;

export const APERTURE_BUCKET_LIMITS = [
  ['<=f/1.4', 1.55],
  ['f/1.8–2.0', 2.1],
  ['f/2.2–2.8', 3],
  ['f/3.2–4.0', 4.2],
  ['f/4.5–5.6', 5.9],
  ['f/6.3–8.0', 8.5],
  ['f/9–11', 12],
  ['f/13–16', 17],
  ['f/18+', Infinity],
] as const;

export const APERTURE_BUCKET_ORDER = [
  ...APERTURE_BUCKET_LIMITS.map(([label]) => label),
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

export const ISO_BUCKET_LIMITS = [
  ['<=100', 100],
  ['125–200', 200],
  ['250–400', 400],
  ['500–800', 800],
  ['1000–1600', 1600],
  ['2000–3200', 3200],
  ['4000–6400', 6400],
  ['8000+', Infinity],
] as const;

export const ISO_BUCKET_ORDER = [
  ...ISO_BUCKET_LIMITS.map(([label]) => label),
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
  return bucketByLimit(fStop, APERTURE_BUCKET_LIMITS);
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
  return bucketByLimit(Math.round(mm), FOCAL_LENGTH_BUCKET_LIMITS);
}

export function bucketIso(iso: number | null | undefined): string {
  if (iso === null || iso === undefined || !Number.isFinite(iso) || iso <= 0) return 'Unknown';
  return bucketByLimit(iso, ISO_BUCKET_LIMITS);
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

export function parseCaptureTime(raw: string | null | undefined, isVideo = false): ParsedCaptureTime {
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

  // Media can opt into both video reset dates. Preserve their calendar
  // fields so the selected videos plot at the time recorded by Lightroom.
  if (!isVideo && dateText === CAPTURE_CLOCK_SENTINEL_DATE && clock && !/[1-9]/.test(clock)) {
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
 * For a path such as "Events/Field trip/2026-05-03/", use "Field trip".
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
