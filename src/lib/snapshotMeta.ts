import type { EmbeddedSnapshotMetadata } from '../types/photo';
import { isFingerprint } from './catalogIdentity';
import { formatBytes } from './fileSize';

export { formatBytes } from './fileSize';

/**
 * Formats a `.lrstat` download filename with the local YYYY-MM-DD date suffix.
 * Only strips an existing `-YYYY-MM-DD` suffix when the input already ended in
 * `.lrstat` or `.parquet`, so date-stamped `.lrcat` names keep their catalog date.
 */
export function buildLrstatDownloadFilename(
  sourceFileName: string | undefined,
  now: Date = new Date()
): string {
  const raw = (sourceFileName ?? '').trim();
  const isSnapshotExt = /\.(lrstat|parquet)$/i.test(raw);
  let base = raw.replace(/\.(lrcat|lrstat|parquet)$/i, '').trim();
  if (isSnapshotExt) {
    base = base.replace(/-\d{4}-\d{2}-\d{2}$/, '').trim();
  }
  if (!base) {
    base = 'lrstat';
  }

  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${base}-${yyyy}-${mm}-${dd}.lrstat`;
}

const PIXEL_UNITS = ['megapixel', 'gigapixel', 'terapixel', 'petapixel'];

export function formatPixelCount(megapixels: number): string {
  if (!Number.isFinite(megapixels) || megapixels < 0) return '—';
  // Round before choosing the unit so 999.9 gigapixels becomes 1 terapixel.
  let value = Number(megapixels.toPrecision(3));
  let unit = 0;
  while (value >= 1000 && unit < PIXEL_UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  const count = value.toLocaleString(undefined, { maximumSignificantDigits: 3 });
  return `${count} ${PIXEL_UNITS[unit]}${value === 1 ? '' : 's'}`;
}

/**
 * Formats `(part / total) * 100` to `sigFigs` significant digits without
 * scientific notation (e.g. `0.033%`, `0.10%`, `1.2%`, `13%`).
 */
export function formatPercentSigFigs(
  part: number | undefined,
  total: number | undefined,
  sigFigs = 2
): string | null {
  if (
    part === undefined ||
    total === undefined ||
    !Number.isFinite(part) ||
    !Number.isFinite(total) ||
    total <= 0 ||
    part < 0
  ) {
    return null;
  }
  const pct = (part / total) * 100;
  if (pct === 0) return '0%';
  const rounded = Number(pct.toPrecision(sigFigs));
  // Reserve 100% for complete coverage, even with just one missing item.
  if (part < total && rounded === 100) return `>${100 - 10 ** (2 - sigFigs)}%`;
  const exp = Math.floor(Math.log10(rounded));
  const decimals = Math.max(0, sigFigs - 1 - exp);
  return `${rounded.toFixed(decimals)}%`;
}

/**
 * Formats average bytes per catalog item (e.g. `61.8 kB / item`).
 */
export function formatBytesPerItem(
  totalBytes: number | undefined,
  itemCount: number | undefined
): string | null {
  if (
    totalBytes === undefined ||
    !Number.isFinite(totalBytes) ||
    totalBytes < 0 ||
    itemCount === undefined ||
    !Number.isFinite(itemCount) ||
    itemCount <= 0
  ) {
    return null;
  }
  return `${formatBytes(totalBytes / itemCount)} / item`;
}

export function formatDurationMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 100) return '< 0.1s';
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

export function formatEditDuration(seconds: number | null, precision: 'compact' | 'full' = 'compact'): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (precision === 'full') {
    if (seconds > 0 && seconds < 0.1) return '<0.1s';
    const tenths = Math.round(seconds * 10);
    const hours = Math.floor(tenths / 36_000);
    const minutes = Math.floor(tenths / 600) % 60;
    const remaining = tenths % 600 / 10;
    return [hours && `${hours.toLocaleString()}h`, minutes && `${minutes}m`,
      remaining && `${remaining.toLocaleString()}s`].filter(Boolean).join(' ') || '0s';
  }
  if (seconds < 3600) return formatDurationMs(seconds * 1000);
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60).toLocaleString()}h ${minutes % 60}m`;
}

export function formatProcessedTimestamp(iso: string | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function optionalFiniteNumber(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

export function parseEmbeddedSnapshotMetadata(raw: string): EmbeddedSnapshotMetadata | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.sourceFileName !== 'string' ||
      !obj.sourceFileName.trim() ||
      typeof obj.ingestedAt !== 'string' ||
      !obj.ingestedAt.trim()
    ) {
      return null;
    }

    const schemaVersion =
      typeof obj.schemaVersion === 'number' && Number.isFinite(obj.schemaVersion)
        ? obj.schemaVersion
        : 2;

    return {
      schemaVersion,
      sourceFileName: obj.sourceFileName,
      ingestedAt: obj.ingestedAt,
      sourceFileSizeBytes: optionalFiniteNumber(obj.sourceFileSizeBytes),
      scanDurationMs: optionalFiniteNumber(obj.scanDurationMs),
      bytesReadFromDisk: optionalFiniteNumber(obj.bytesReadFromDisk),
      withGpsCount: optionalFiniteNumber(obj.withGpsCount),
      withoutGpsCount: optionalFiniteNumber(obj.withoutGpsCount),
      lightroomLocationCount: optionalFiniteNumber(obj.lightroomLocationCount),
      offlineGpsFilled: optionalFiniteNumber(obj.offlineGpsFilled),
      catalogId: isFingerprint(obj.catalogId) ? obj.catalogId : undefined,
      catalogDbVersion:
        typeof obj.catalogDbVersion === 'string' && obj.catalogDbVersion
          ? obj.catalogDbVersion
          : undefined,
    };
  } catch {
    return null;
  }
}
