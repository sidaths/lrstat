import type { IngestProgress, LensProfile, WorkspaceConfig } from '../types/photo';
import type { IngestWorkerRequest, IngestWorkerResponse } from '../workers/lrcatWorker';
import type { DuckDbEngine } from './duckdbEngine';
import { lensProfileFor, snapshotFingerprint } from './lensProfiles';
import type { StoredSnapshot } from './snapshotStore';

export interface Catalog extends StoredSnapshot {
  id: string;
  sample: boolean;
  source: CatalogSource['kind'] | 'googleDrive';
  scanAt?: string;
}

type Report = (progress: IngestProgress) => void;
export type CatalogFile =
  | { kind: 'snapshot'; file: File; origin?: 'googleDrive' }
  | { kind: 'lightroom'; file: File; enableOfflineGps: boolean };

export type CatalogSource =
  | { kind: 'restore'; cached: StoredSnapshot; progress: Parameters<DuckDbEngine['loadFromParquet']>[2] }
  | { kind: 'sample' }
  | (CatalogFile & { progress: Report });

export function decisionsFor(catalog: Catalog | null, profiles: LensProfile[] | undefined) {
  return lensProfileFor(profiles, catalog?.id ?? '', catalog?.metadata.catalogId)?.decisions ?? [];
}

async function scan(file: File, enableOfflineGps: boolean, progress: Report) {
  progress({ stage: 'opening', percent: null, message: 'Starting the catalog reader…' });
  const worker = new Worker(new URL('../workers/lrcatWorker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<Extract<IngestWorkerResponse, { type: 'complete' }>>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<IngestWorkerResponse>) => {
        if (data.type === 'progress') progress(data.progress);
        else if (data.type === 'complete') resolve(data);
        else reject(new Error(data.error));
      };
      worker.onerror = ev => reject(new Error(ev.message || 'Catalog worker crashed'));
      worker.postMessage({ type: 'ingest', file, enableOfflineGps } satisfies IngestWorkerRequest);
    });
  } finally {
    // The Arrow buffer has been transferred. Release SQLite before building Parquet.
    worker.terminate();
  }
}

async function fromLightroom(
  engine: DuckDbEngine, { file, progress, enableOfflineGps }: Extract<CatalogSource, { kind: 'lightroom' }>,
  workspace: WorkspaceConfig
): Promise<Catalog> {
  const result = await scan(file, enableOfflineGps, progress);
  const { totalRows, photoCount, videoCount, withGpsCount } = result;
  const reportBuilding = (message: string) => progress({
    stage: 'building_parquet', percent: null, message,
    rowsProcessed: totalRows, totalRows, scanStats: { photoCount, videoCount, withGpsCount },
  });
  const embedded = {
    schemaVersion: 2, sourceFileName: file.name, sourceFileSizeBytes: file.size,
    ingestedAt: new Date().toISOString(), scanDurationMs: result.scanDurationMs,
    bytesReadFromDisk: result.bytesReadFromDisk, withGpsCount: result.withGpsCount,
    withoutGpsCount: result.withoutGpsCount, lightroomLocationCount: result.lightroomLocationCount,
    offlineGpsFilled: result.offlineGpsFilled, catalogDbVersion: result.catalogDbVersion,
    catalogId: result.catalogId,
  };
  reportBuilding('Building analytics tables and applying cleanup rules…');
  // We can apply a known profile on the first pass, before compression.
  const linked = result.catalogId ? workspace.lensProfiles?.find(p => p.catalogId === result.catalogId) : undefined;
  await engine.loadFromArrowIPC(
    new Uint8Array(result.ipcBuffer), workspace.cleanupRules, embedded, workspace.lensSpecs, linked?.decisions
  );
  // Lightroom imports only acquire a fingerprint once the snapshot exists.
  reportBuilding('Compressing the .lrstat snapshot…');
  const bytes = await engine.exportCurrentParquet();
  const id = await snapshotFingerprint(bytes);
  const profile = lensProfileFor(workspace.lensProfiles, id, result.catalogId);
  if (profile !== linked) {
    reportBuilding('Applying saved lens decisions…');
    await engine.applyCleanupRules(workspace.cleanupRules, profile?.decisions, undefined, workspace.lensSpecs);
  }
  const metadata = { ...embedded, totalRows, photoCount, videoCount, parquetBytes: bytes.byteLength };
  return {
    bytes, metadata, id, sample: false, source: 'lightroom', scanAt: embedded.ingestedAt,
  };
}

async function readSnapshot(source: Exclude<CatalogSource, { kind: 'lightroom' }>) {
  if (source.kind === 'restore') {
    return { bytes: source.cached.bytes, name: source.cached.metadata.sourceFileName };
  }
  if (source.kind === 'sample') {
    const url = new URL('sample.lrstat', new URL(import.meta.env.BASE_URL, location.href));
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load sample catalog (HTTP ${response.status})`);
    return { bytes: new Uint8Array(await response.arrayBuffer()), name: 'LRStat-Sample-Catalog.lrcat' };
  }
  source.progress({ stage: 'opening', percent: null, message: 'Reading the snapshot file…' });
  return { bytes: new Uint8Array(await source.file.arrayBuffer()), name: source.file.name };
}

/** Only populate the candidate. Publication and persistence belong to the session. */
export async function prepareCatalog(
  engine: DuckDbEngine, source: CatalogSource, workspace: WorkspaceConfig
): Promise<Catalog> {
  if (source.kind === 'lightroom') return fromLightroom(engine, source, workspace);
  const { bytes, name } = await readSnapshot(source);
  const id = await snapshotFingerprint(bytes);
  const restore = source.kind === 'restore' ? source : undefined;
  const onProgress: Parameters<DuckDbEngine['loadFromParquet']>[2] = source.kind === 'snapshot'
    ? (_, percent, message) => {
      // A manual import still has to publish the cache after the engine is ready.
      if (percent < 100) source.progress({ stage: 'building_parquet', percent, message });
    }
    : restore?.progress;
  const { embeddedMetadata, ...counts } = await engine.loadFromParquet(
    bytes, workspace.cleanupRules, onProgress,
    meta => lensProfileFor(workspace.lensProfiles, id, source.kind === 'sample' ? undefined : meta?.catalogId)?.decisions ?? [],
    workspace.lensSpecs
  );
  if (embeddedMetadata && embeddedMetadata.schemaVersion !== 2) {
    throw new Error('Unsupported snapshot version.');
  }
  // Counts from the actual rows take precedence over cached or embedded totals.
  const metadata = {
    schemaVersion: 2, sourceFileName: name, ingestedAt: new Date().toISOString(),
    ...restore?.cached.metadata, ...embeddedMetadata, ...counts, parquetBytes: bytes.byteLength,
    // Only the actual snapshot can establish its catalog identity.
    catalogId: source.kind === 'sample' ? undefined : embeddedMetadata?.catalogId,
  };
  return {
    bytes, metadata, id, sample: source.kind === 'sample',
    source: source.kind === 'snapshot' ? source.origin ?? 'snapshot' : source.kind,
    // Old snapshots without embedded metadata have no recorded scan date.
    scanAt: embeddedMetadata?.ingestedAt,
  };
}
