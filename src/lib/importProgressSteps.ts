import type { IngestProgress } from '../types/photo';

export type ImportKind = 'lightroom' | 'snapshot';

export type ImportStepStatus = 'done' | 'active' | 'pending';

export interface ImportProgressStep {
  label: string;
  status: ImportStepStatus;
}

export interface ImportProgressView {
  title: string;
  roundedPercent: number | null;
  scanEta: string | null;
  activeStepIndex: number;
  steps: ImportProgressStep[];
}

const LIGHTROOM_STEPS = [
  'Opening Lightroom catalog',
  'Preparing metadata lookups',
  'Scanning photos and videos',
  'Building analytics and snapshot',
  'Saving to this browser',
] as const;

const SNAPSHOT_STEPS = [
  'Reading snapshot file',
  'Preparing analytics',
  'Saving to this browser',
] as const;

function getActiveStepIndex(stage: IngestProgress['stage'], kind: ImportKind): number {
  if (kind === 'snapshot') {
    switch (stage) {
      case 'opening':
      case 'reading_lookups':
      case 'querying_photos':
        return 0;
      case 'building_parquet':
        return 1;
      case 'saving_snapshot':
      case 'done':
        return 2;
    }
  }

  switch (stage) {
    case 'opening':
      return 0;
    case 'reading_lookups':
      return 1;
    case 'querying_photos':
      return 2;
    case 'building_parquet':
      return 3;
    case 'saving_snapshot':
    case 'done':
      return 4;
  }
}

function normalizePercent(percent: number | null): number | null {
  if (percent === null || !Number.isFinite(percent)) return null;
  return Math.min(100, Math.max(0, Math.round(percent)));
}

function getScanEta(progress: IngestProgress): string | null {
  const { rowsProcessed = 0, totalRows = 0, scanElapsedMs = 0 } = progress;
  if (!Number.isSafeInteger(rowsProcessed) || !Number.isSafeInteger(totalRows) ||
      !Number.isFinite(scanElapsedMs) || scanElapsedMs < 2000 ||
      rowsProcessed <= 0 || rowsProcessed >= totalRows) return null;

  // Estimate only the scan, since other steps don't report units of work.
  const secondsLeft = scanElapsedMs / 1000 * (totalRows - rowsProcessed) / rowsProcessed;
  if (!Number.isFinite(secondsLeft)) return null;
  if (secondsLeft < 5) return 'A few seconds left to scan';
  const roundedSeconds = Math.round(secondsLeft / 5) * 5;
  if (roundedSeconds < 60) return `About ${roundedSeconds} sec left to scan`;
  const minutes = Math.round(secondsLeft / 60);
  if (minutes < 60) return `About ${minutes} min left to scan`;
  return `About ${Math.round(minutes / 60)} hr left to scan`;
}

export function getImportProgressView(
  progress: IngestProgress,
  kind: ImportKind
): ImportProgressView {
  const labels = kind === 'snapshot' ? SNAPSHOT_STEPS : LIGHTROOM_STEPS;
  const title = kind === 'snapshot' ? 'Opening Snapshot' : 'Importing Lightroom Catalog';
  const isDone = progress.stage === 'done';
  const isScanning = kind === 'lightroom' && progress.stage === 'querying_photos';
  const activeStepIndex = isDone ? labels.length - 1 : getActiveStepIndex(progress.stage, kind);
  let roundedPercent = isDone ? 100 : normalizePercent(progress.percent);
  if (isScanning && roundedPercent === 100 &&
      (progress.rowsProcessed ?? 0) < (progress.totalRows ?? 0)) roundedPercent = 99;
  const scanEta = isScanning && roundedPercent !== null ? getScanEta(progress) : null;

  const steps: ImportProgressStep[] = labels.map((label, idx) => ({
    label,
    status: isDone || idx < activeStepIndex ? 'done' : idx === activeStepIndex ? 'active' : 'pending',
  }));

  return {
    title,
    roundedPercent,
    scanEta,
    activeStepIndex,
    steps,
  };
}
