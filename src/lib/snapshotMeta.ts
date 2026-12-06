import type { EmbeddedSnapshotMetadata } from '../types/photo';

/**
 * Formats a `.shotstats` download filename with the local YYYY-MM-DD date suffix.
 * Only strips an existing `-YYYY-MM-DD` suffix when the input already ended in
 * `.shotstats` or `.parquet`, so date-stamped `.lrcat` names keep their catalog date.
 */
export function buildShotstatsDownloadFilename(
  sourceFileName: string | undefined,
  now: Date = new Date()
): string {
  const raw = (sourceFileName ?? '').trim();
  const isSnapshotExt = /\.(shotstats|parquet)$/i.test(raw);
  let base = raw.replace(/\.(lrcat|shotstats|parquet)$/i, '').trim();
  if (isSnapshotExt) {
    base = base.replace(/-\d{4}-\d{2}-\d{2}$/, '').trim();
  }
  if (!base) {
    base = 'shotstats';
  }

  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${base}-${yyyy}-${mm}-${dd}.shotstats`;
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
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
      catalogDbVersion:
        typeof obj.catalogDbVersion === 'string' && obj.catalogDbVersion
          ? obj.catalogDbVersion
          : undefined,
    };
  } catch {
    return null;
  }
}
