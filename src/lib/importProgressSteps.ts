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
  activeStepIndex: number;
  steps: ImportProgressStep[];
}

const LIGHTROOM_STEPS = [
  'Opening Lightroom catalog',
  'Reading camera, lens & location tables',
  'Extracting photo & develop metadata',
  'Normalizing metadata & offline GPS',
  'Building snapshot & loading DuckDB',
] as const;

const SNAPSHOT_STEPS = [
  'Reading snapshot file',
  'Loading snapshot & DuckDB engine',
] as const;

function getActiveStepIndex(stage: IngestProgress['stage'], kind: ImportKind): number {
  if (kind === 'snapshot') {
    switch (stage) {
      case 'opening':
      case 'reading_lookups':
      case 'querying_photos':
      case 'normalizing':
        return 0;
      case 'building_parquet':
      case 'done':
        return 1;
    }
  }

  switch (stage) {
    case 'opening':
      return 0;
    case 'reading_lookups':
      return 1;
    case 'querying_photos':
      return 2;
    case 'normalizing':
      return 3;
    case 'building_parquet':
    case 'done':
      return 4;
  }
}

function normalizePercent(percent: number | null): number | null {
  if (percent === null || !Number.isFinite(percent)) return null;
  return Math.min(100, Math.max(0, Math.round(percent)));
}

export function getImportProgressView(
  progress: IngestProgress,
  kind: ImportKind
): ImportProgressView {
  const labels = kind === 'snapshot' ? SNAPSHOT_STEPS : LIGHTROOM_STEPS;
  const title = kind === 'snapshot' ? 'Opening Snapshot' : 'Importing Lightroom Catalog';
  const isDone = progress.stage === 'done';
  const activeStepIndex = isDone ? labels.length - 1 : getActiveStepIndex(progress.stage, kind);
  const roundedPercent = isDone ? 100 : normalizePercent(progress.percent);

  const steps: ImportProgressStep[] = labels.map((label, idx) => ({
    label,
    status: isDone || idx < activeStepIndex ? 'done' : idx === activeStepIndex ? 'active' : 'pending',
  }));

  return {
    title,
    roundedPercent,
    activeStepIndex,
    steps,
  };
}
