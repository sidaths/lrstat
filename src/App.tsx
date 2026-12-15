import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { CacheBootPanel, type BootLoadState } from './components/CacheBootPanel';
import { Footer } from './components/Footer';
import { Header, type ActiveTab } from './components/Header';
import { GlobalFilterBar } from './components/GlobalFilterBar';
import { ImportDialog } from './components/ImportDialog';
import { CatalogInfoDialog } from './components/CatalogInfoDialog';
import { WelcomeView } from './components/WelcomeView';
import { OverviewDashboard } from './components/dashboards/OverviewDashboard';
import { createEmptyFilterOptions, duckdbEngine, type FilterOptions } from './lib/duckdbEngine';
import {
  createDefaultCleanupRules,
  normalizeCleanupRules,
} from './lib/defaultCleanupRules';
import { createDefaultFilters } from './lib/sqlQueryBuilder';
import { normalizeLensProfiles, snapshotFingerprint } from './lib/lensProfiles';
import { isPerfOverlayEnabled, perfMonitor } from './lib/perfMonitor';

const GearDashboard = lazy(() =>
  import('./components/dashboards/GearDashboard').then((m) => ({ default: m.GearDashboard }))
);
const TravelDashboard = lazy(() =>
  import('./components/dashboards/TravelDashboard').then((m) => ({ default: m.TravelDashboard }))
);
const CullingDashboard = lazy(() =>
  import('./components/dashboards/CullingDashboard').then((m) => ({ default: m.CullingDashboard }))
);
const DevelopDashboard = lazy(() =>
  import('./components/dashboards/DevelopDashboard').then((m) => ({ default: m.DevelopDashboard }))
);
const ExplorerView = lazy(() =>
  import('./components/ExplorerView').then((m) => ({ default: m.ExplorerView }))
);
const CustomDashboardView = lazy(() =>
  import('./components/CustomDashboardView').then((m) => ({ default: m.CustomDashboardView }))
);
const CleanupManagerView = lazy(() =>
  import('./components/CleanupManagerView').then((m) => ({ default: m.CleanupManagerView }))
);
const PerfDebugPanel = lazy(() =>
  import('./components/PerfDebugPanel').then((m) => ({ default: m.PerfDebugPanel }))
);
import { downloadBytesAsFile, localSnapshotStore } from './lib/snapshotStore';
import { buildLrstatDownloadFilename } from './lib/snapshotMeta';
import {
  applyThemeToDocument,
  getSystemTheme,
  parseThemePreference,
  resolveTheme,
  subscribeSystemTheme,
  WORKSPACE_STORAGE_KEY,
} from './lib/theme';
import {
  exportWorkspaceJson,
  loadWorkspace,
  saveWorkspace,
  WORKSPACE_VERSION,
} from './lib/workspaceStore';
import type {
  EmbeddedSnapshotMetadata,
  ExplorerChartConfig,
  GlobalFilters,
  IngestProgress,
  LensProfile,
  ResolvedTheme,
  SnapshotMetadata,
  WorkspaceConfig,
} from './types/photo';
import type { IngestWorkerResponse } from './workers/lrcatWorker';

const EMPTY_OPTIONS: FilterOptions = createEmptyFilterOptions();

export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceConfig>(() => loadWorkspace());
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [metadata, setMetadata] = useState<SnapshotMetadata | null>(null);
  const [parquetBytes, setParquetBytes] = useState<Uint8Array | null>(null);
  const [snapshotId, setSnapshotId] = useState('');
  const [filters, setFilters] = useState<GlobalFilters>(() => createDefaultFilters());
  const [filterOptions, setFilterOptions] = useState<FilterOptions>(EMPTY_OPTIONS);
  const [importOpen, setImportOpen] = useState(false);
  const [catalogInfoOpen, setCatalogInfoOpen] = useState(false);
  const [ingestProgress, setIngestProgress] = useState<IngestProgress | null>(null);
  const [ingestBusy, setIngestBusy] = useState(false);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootState, setBootState] = useState<BootLoadState>({
    phase: 'searching',
    percent: null,
    statusMessage: 'Searching browser cache for saved snapshot...',
  });
  const [isSampleCatalog, setIsSampleCatalog] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [explorerSeed, setExplorerSeed] = useState<ExplorerChartConfig | null>(null);
  const [cleanupVersion, setCleanupVersion] = useState(0);
  const cleanupApplySeqRef = useRef(0);

  const resolvedTheme = resolveTheme(workspace.theme, systemTheme);

  function decisionsFor(id: string, profiles = workspace.lensProfiles) {
    return profiles?.find(profile => profile.snapshotId === id)?.decisions ?? [];
  }

  // Choose the profile before creating photos_clean, including during boot.
  // The digest is local. A same-named file with different content starts fresh.
  async function openSnapshot(bytes: Uint8Array, progress?: Parameters<typeof duckdbEngine.loadFromParquet>[2]) {
    const id = await snapshotFingerprint(bytes);
    const loaded = await duckdbEngine.loadFromParquet(bytes, workspace.cleanupRules, progress, decisionsFor(id));
    return { loaded, id };
  }

  useEffect(() => subscribeSystemTheme(setSystemTheme), []);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== WORKSPACE_STORAGE_KEY || !ev.newValue) return;
      try {
        const parsed = JSON.parse(ev.newValue) as Partial<WorkspaceConfig>;
        const nextTheme = parseThemePreference(parsed.theme, 'system');
        setWorkspace((prev) => (prev.theme === nextTheme ? prev : { ...prev, theme: nextTheme }));
      } catch {
        // Ignore malformed storage updates
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    applyThemeToDocument(workspace.theme);
  }, [workspace.theme]);

  useEffect(() => {
    saveWorkspace(workspace);
  }, [workspace]);

  const inCleanup = activeTab === 'cleanup';
  // The filter bar is hidden during cleanup. Refresh once on return, and
  // discard any query that was started with an older lens assignment.
  useEffect(() => {
    if (!metadata || inCleanup) return;
    let cancelled = false;
    (async () => {
      try {
        const opts = await perfMonitor.measureAsync('boot', 'effect:queryFilterOptions', () =>
          duckdbEngine.queryFilterOptions(filters)
        );
        if (!cancelled) setFilterOptions(opts);
      } catch (err) {
        console.warn('Failed to refresh faceted filter options:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filters, metadata, cleanupVersion, inCleanup]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cached = await perfMonitor.measureAsync('storage', 'boot:loadSnapshot', () =>
          localSnapshotStore.loadSnapshot((ev) => {
            if (cancelled) return;
            if (ev.phase === 'searching') {
              setBootState({
                phase: 'searching',
                percent: null,
                statusMessage: 'Searching browser cache for saved snapshot...',
              });
            } else if (ev.phase === 'found') {
              setBootState({
                phase: 'found',
                percent: 12,
                statusMessage: 'Cached snapshot found',
                metadata: ev.metadata,
              });
            } else if (ev.phase === 'reading') {
              const ratio =
                ev.bytesTotal && ev.bytesTotal > 0
                  ? Math.min(1, (ev.bytesLoaded ?? 0) / ev.bytesTotal)
                  : 1;
              const percent = 15 + Math.round(ratio * 23);
              setBootState({
                phase: 'reading_cache',
                percent,
                statusMessage: 'Reading cached snapshot from browser...',
                metadata: ev.metadata,
              });
            }
          })
        );
        if (!cached || cancelled) return;
        if (cached.metadata.schemaVersion !== 2 || cached.bytes.byteLength === 0) {
          await localSnapshotStore.clearSnapshot();
          return;
        }
        const { loaded, id } = await openSnapshot(
          cached.bytes,
          (stage, pct, message) => {
            if (cancelled) return;
            setBootState((prev) => ({
              ...prev,
              phase: stage,
              percent: pct,
              statusMessage: message,
            }));
          }
        );
        if (cancelled) return;
        const emb = loaded.embeddedMetadata;
        const snapshotByteLength = cached.metadata.parquetBytes || cached.bytes.byteLength;
        const hydratedMeta: SnapshotMetadata = emb
          ? {
              ...cached.metadata,
              sourceFileName: /\.(lrstat|parquet)$/i.test(cached.metadata.sourceFileName)
                ? emb.sourceFileName
                : cached.metadata.sourceFileName || emb.sourceFileName,
              sourceFileSizeBytes: cached.metadata.sourceFileSizeBytes ?? emb.sourceFileSizeBytes,
              ingestedAt: cached.metadata.ingestedAt || emb.ingestedAt,
              scanDurationMs: cached.metadata.scanDurationMs ?? emb.scanDurationMs,
              bytesReadFromDisk: cached.metadata.bytesReadFromDisk ?? emb.bytesReadFromDisk,
              withGpsCount: loaded.withGpsCount,
              withoutGpsCount: loaded.withoutGpsCount,
              lightroomLocationCount: loaded.lightroomLocationCount,
              offlineGpsFilled: loaded.offlineGpsFilled,
              parquetBytes: snapshotByteLength,
              catalogDbVersion: cached.metadata.catalogDbVersion ?? emb.catalogDbVersion,
            }
          : {
              ...cached.metadata,
              withGpsCount: loaded.withGpsCount,
              withoutGpsCount: loaded.withoutGpsCount,
              lightroomLocationCount: loaded.lightroomLocationCount,
              offlineGpsFilled: loaded.offlineGpsFilled,
              parquetBytes: snapshotByteLength,
            };
        setIsSampleCatalog(false);
        setSnapshotId(id);
        setParquetBytes(cached.bytes);
        setMetadata(hydratedMeta);
      } catch (err) {
        console.warn('Failed to restore cached snapshot:', err);
      } finally {
        if (!cancelled) {
          perfMonitor.mark('boot', 'boot:setBootingFalse');
          setBooting(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectLrcat = async (file: File, enableOfflineGps: boolean) => {
    setIngestBusy(true);
    setIngestError(null);
    setIngestProgress({
      stage: 'opening',
      percent: 2,
      message: `Starting worker for ${file.name}...`,
    });

    const worker = new Worker(new URL('./workers/lrcatWorker.ts', import.meta.url), {
      type: 'module',
    });

    try {
      const result = await new Promise<Extract<IngestWorkerResponse, { type: 'complete' }>>(
        (resolve, reject) => {
          worker.onmessage = (ev: MessageEvent<IngestWorkerResponse>) => {
            const msg = ev.data;
            if (msg.type === 'progress') {
              setIngestProgress(msg.progress);
            } else if (msg.type === 'complete') {
              resolve(msg);
            } else if (msg.type === 'error') {
              reject(new Error(msg.error));
            }
          };
          worker.onerror = (ev) => {
            reject(new Error(ev.message || 'Catalog worker crashed'));
          };
          worker.postMessage({ type: 'ingest', file, enableOfflineGps });
        }
      );

      setIngestProgress({
        stage: 'building_parquet',
        percent: 93,
        message: 'Loading DuckDB-WASM and compressing Parquet snapshot...',
      });

      const ingestedAt = new Date().toISOString();
      const embeddedMeta: EmbeddedSnapshotMetadata = {
        schemaVersion: 2,
        sourceFileName: file.name,
        sourceFileSizeBytes: file.size,
        ingestedAt,
        scanDurationMs: result.scanDurationMs,
        bytesReadFromDisk: result.bytesReadFromDisk,
        withGpsCount: result.withGpsCount,
        withoutGpsCount: result.withoutGpsCount,
        lightroomLocationCount: result.lightroomLocationCount,
        offlineGpsFilled: result.offlineGpsFilled,
        catalogDbVersion: result.catalogDbVersion,
      };

      await duckdbEngine.loadFromArrowIPC(
        new Uint8Array(result.ipcBuffer),
        workspace.cleanupRules,
        embeddedMeta
      );
      const pqBytes = await duckdbEngine.exportCurrentParquet();
      const id = await snapshotFingerprint(pqBytes);
      const decisions = decisionsFor(id);
      if (decisions.length) await duckdbEngine.applyCleanupRules(workspace.cleanupRules, decisions);

      const meta: SnapshotMetadata = {
        schemaVersion: 2,
        sourceFileName: file.name,
        sourceFileSizeBytes: file.size,
        ingestedAt,
        scanDurationMs: result.scanDurationMs,
        bytesReadFromDisk: result.bytesReadFromDisk,
        totalRows: result.totalRows,
        photoCount: result.photoCount,
        videoCount: result.videoCount,
        withGpsCount: result.withGpsCount,
        withoutGpsCount: result.withoutGpsCount,
        lightroomLocationCount: result.lightroomLocationCount,
        offlineGpsFilled: result.offlineGpsFilled,
        parquetBytes: pqBytes.byteLength,
        catalogDbVersion: result.catalogDbVersion,
      };

      await localSnapshotStore.saveSnapshot(pqBytes, meta);
      const nextFilters = createDefaultFilters();
      setIsSampleCatalog(false);
      setSampleError(null);
      setSnapshotId(id);
      setParquetBytes(pqBytes);
      setMetadata(meta);
      setFilters(nextFilters);
      setIngestProgress({
        stage: 'done',
        percent: 100,
        message: `Loaded ${meta.totalRows.toLocaleString()} items (${(pqBytes.byteLength / (1024 * 1024)).toFixed(2)} MB .lrstat).`,
      });
      setImportOpen(false);
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : String(err));
    } finally {
      worker.terminate();
      setIngestBusy(false);
    }
  };

  const handleSelectParquet = async (file: File) => {
    setIngestBusy(true);
    setIngestError(null);
    setIngestProgress({
      stage: 'building_parquet',
      percent: 45,
      message: `Loading ${file.name}...`,
    });

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { loaded, id } = await openSnapshot(bytes);
      const emb = loaded.embeddedMetadata;
      const meta: SnapshotMetadata = {
        schemaVersion: emb?.schemaVersion ?? 2,
        sourceFileName: emb?.sourceFileName || file.name,
        sourceFileSizeBytes: emb?.sourceFileSizeBytes,
        ingestedAt: emb?.ingestedAt || new Date().toISOString(),
        scanDurationMs: emb?.scanDurationMs,
        bytesReadFromDisk: emb?.bytesReadFromDisk,
        totalRows: loaded.totalRows,
        photoCount: loaded.photoCount,
        videoCount: loaded.videoCount,
        withGpsCount: loaded.withGpsCount,
        withoutGpsCount: loaded.withoutGpsCount,
        lightroomLocationCount: loaded.lightroomLocationCount,
        offlineGpsFilled: loaded.offlineGpsFilled,
        parquetBytes: bytes.byteLength,
        catalogDbVersion: emb?.catalogDbVersion,
      };
      await localSnapshotStore.saveSnapshot(bytes, meta);
      const nextFilters = createDefaultFilters();
      setIsSampleCatalog(false);
      setSampleError(null);
      setSnapshotId(id);
      setParquetBytes(bytes);
      setMetadata(meta);
      setFilters(nextFilters);
      setImportOpen(false);
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : String(err));
    } finally {
      setIngestBusy(false);
      setIngestProgress(null);
    }
  };

  const handleLoadSampleCatalog = async () => {
    setSampleLoading(true);
    setSampleError(null);
    try {
      const base = import.meta.env.BASE_URL || '/';
      const sampleUrl = `${base.endsWith('/') ? base : `${base}/`}sample.lrstat`;
      const res = await fetch(sampleUrl);
      if (!res.ok) {
        throw new Error(`Could not load sample catalog (HTTP ${res.status})`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const { loaded, id } = await openSnapshot(bytes);
      const emb = loaded.embeddedMetadata;
      const meta: SnapshotMetadata = {
        schemaVersion: emb?.schemaVersion ?? 2,
        sourceFileName: emb?.sourceFileName || 'LRStat-Sample-Catalog.lrcat',
        sourceFileSizeBytes: emb?.sourceFileSizeBytes,
        ingestedAt: emb?.ingestedAt || new Date().toISOString(),
        scanDurationMs: emb?.scanDurationMs,
        bytesReadFromDisk: emb?.bytesReadFromDisk,
        totalRows: loaded.totalRows,
        photoCount: loaded.photoCount,
        videoCount: loaded.videoCount,
        withGpsCount: loaded.withGpsCount,
        withoutGpsCount: loaded.withoutGpsCount,
        lightroomLocationCount: loaded.lightroomLocationCount,
        offlineGpsFilled: loaded.offlineGpsFilled,
        parquetBytes: bytes.byteLength,
        catalogDbVersion: emb?.catalogDbVersion,
      };
      setIsSampleCatalog(true);
      setSnapshotId(id);
      setParquetBytes(bytes);
      setMetadata(meta);
      setFilters(createDefaultFilters());
      setActiveTab('overview');
    } catch (err) {
      setSampleError(err instanceof Error ? err.message : String(err));
    } finally {
      setSampleLoading(false);
    }
  };

  const handleDownloadParquet = async () => {
    const bytes =
      parquetBytes && parquetBytes.byteLength > 0
        ? parquetBytes
        : await duckdbEngine.exportCurrentParquet();
    downloadBytesAsFile(bytes, buildLrstatDownloadFilename(metadata?.sourceFileName));
  };

  const handleClearCachedCatalog = async () => {
    if (!isSampleCatalog) {
      const ok = window.confirm(
        'Remove the cached catalog from this browser? Your original .lrcat file is untouched and you can re-import anytime.'
      );
      if (!ok) return;
      await localSnapshotStore.clearSnapshot();
    }
    await duckdbEngine.clear();
    setMetadata(null);
    setSnapshotId('');
    setParquetBytes(null);
    setIsSampleCatalog(false);
    setFilters(createDefaultFilters());
    setFilterOptions(EMPTY_OPTIONS);
    setCatalogInfoOpen(false);
    setActiveTab('overview');
  };

  const handleImportWorkspace = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Partial<WorkspaceConfig>;
      const next: WorkspaceConfig = {
        ...workspace,
        lensProfiles: parsed.lensProfiles === undefined
          ? workspace.lensProfiles : normalizeLensProfiles(parsed.lensProfiles),
        theme: parseThemePreference(parsed.theme, workspace.theme),
        cleanupRules:
          parsed.cleanupRules && (parsed.version ?? 0) >= WORKSPACE_VERSION
            ? normalizeCleanupRules(parsed.cleanupRules)
            : createDefaultCleanupRules(),
        savedCharts: Array.isArray(parsed.savedCharts)
          ? parsed.savedCharts
          : workspace.savedCharts,
      };
      if (metadata) {
        await duckdbEngine.applyCleanupRules(next.cleanupRules, decisionsFor(snapshotId, next.lensProfiles));
      }
      if (!saveWorkspace(next)) {
        if (metadata) await duckdbEngine.applyCleanupRules(workspace.cleanupRules, decisionsFor(snapshotId));
        throw new Error('Insufficient browser storage. The original workspace is still active.');
      }
      setCleanupVersion(v => v + 1);
      setWorkspace(next);
    } catch (err) {
      alert(`Failed to import workspace JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const changeLensProfile = async (profile: LensProfile) => {
    if (!snapshotId || profile.snapshotId !== snapshotId) throw new Error('The active snapshot has changed.');
    const lensProfiles = normalizeLensProfiles([
      ...(workspace.lensProfiles ?? []).filter(p => p.snapshotId !== snapshotId),
      ...(profile.decisions.length ? [profile] : []),
    ]);
    await duckdbEngine.applyCleanupRules(workspace.cleanupRules, profile.decisions);
    if (!saveWorkspace({ ...workspace, lensProfiles })) {
      await duckdbEngine.applyCleanupRules(workspace.cleanupRules, decisionsFor(snapshotId));
      throw new Error('Could not save the lens profile. Check available browser storage.');
    }
    setWorkspace(w => ({ ...w, lensProfiles }));
    setCleanupVersion(v => v + 1);
  };

  const handleCrossFilter = (patch: Partial<GlobalFilters>) => {
    setFilters((prev) => {
      const next: GlobalFilters = { ...prev, ...patch };
      if ('cameras' in patch) {
        next.camerasMatchNone = false;
        next.cameraBrands = [];
      }
      if ('cameraBrands' in patch) {
        next.cameras = [];
        next.camerasMatchNone = false;
      }
      if ('sensorFormats' in patch) {
        next.sensorFormatsMatchNone = false;
      }
      if ('cameraTypes' in patch) {
        next.cameraTypesMatchNone = false;
      }
      if ('cameraMounts' in patch) {
        next.cameraMountsMatchNone = false;
      }
      if ('lenses' in patch) {
        next.lensesMatchNone = false;
        next.lensBrands = [];
      }
      if ('lensBrands' in patch) {
        next.lenses = [];
        next.lensesMatchNone = false;
      }
      if ('countries' in patch) {
        next.countriesMatchNone = false;
      }
      if ('minRating' in patch) {
        next.ratings = [];
        next.ratingsMatchNone = false;
      }
      if ('pick' in patch) {
        next.picks = [];
        next.picksMatchNone = false;
      }
      if ('colorLabels' in patch) {
        next.colorLabelsMatchNone = false;
      }
      if ('onlyEdited' in patch) {
        next.editStatus = 'all';
        next.editFeatures = [];
        next.editFeaturesMatchNone = false;
      }
      return next;
    });
  };

  const handleOpenInExplorer = (config: ExplorerChartConfig) => {
    setExplorerSeed(config);
    setActiveTab('explorer');
  };

  // Do not silently broaden a selection when cleanup renames a filtered
  // lens. Keep the selection visible and offer to clear just that facet.
  const missingLensFilter = cleanupVersion > 0 && (
    filters.lenses.some(value => !filterOptions.lenses.some(l => l.value === value)) ||
    filters.lensBrands.some(value => !filterOptions.lensBrands.some(b => b.value === value))
  );

  return (
    <div className="app-shell">
      <Header
        activeTab={activeTab}
        onSelectTab={(tab) => {
          perfMonitor.mark('ui', `tab:select:${tab}`);
          setActiveTab(tab);
        }}
        metadata={metadata}
        isSampleCatalog={isSampleCatalog}
        themePreference={workspace.theme}
        systemTheme={systemTheme}
        onChangeTheme={(theme) => setWorkspace((w) => ({ ...w, theme }))}
        onOpenImport={() => {
          setIngestError(null);
          setIngestProgress(null);
          setImportOpen(true);
        }}
        onOpenCatalogInfo={() => setCatalogInfoOpen(true)}
        onDownloadParquet={() => void handleDownloadParquet()}
        onClearSnapshot={() => void handleClearCachedCatalog()}
        onExportWorkspace={() => exportWorkspaceJson(workspace)}
        onImportWorkspace={(f) => void handleImportWorkspace(f)}
      />

      <main className="app-main">
        {booting ? (
          <CacheBootPanel state={bootState} />
        ) : !metadata ? (
          <WelcomeView
            theme={resolvedTheme}
            onOpenImport={() => {
              setIngestError(null);
              setIngestProgress(null);
              setImportOpen(true);
            }}
            onLoadSample={() => void handleLoadSampleCatalog()}
            sampleLoading={sampleLoading}
            sampleError={sampleError}
          />
        ) : (
          <>
            {isSampleCatalog && (
              <div className="sample-banner" role="region" aria-label="Sample catalog notice">
                <div className="sample-banner-text">
                  <span className="badge badge-sample">Sample Catalog</span>
                  <span>
                    Exploring {metadata.totalRows.toLocaleString()} synthetic items — your browser
                    cache is untouched.
                  </span>
                </div>
                <div className="sample-banner-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setIngestError(null);
                      setIngestProgress(null);
                      setImportOpen(true);
                    }}
                  >
                    Import Your Catalog
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleClearCachedCatalog()}
                  >
                    Exit Sample
                  </button>
                </div>
              </div>
            )}
            {activeTab !== 'cleanup' && (
              <GlobalFilterBar
                filters={filters}
                options={filterOptions}
                onChange={setFilters}
              />
            )}
            {!inCleanup && missingLensFilter && (
              <div className="sample-banner" role="status">
                A selected lens or brand is no longer available in this population.
                <button className="btn btn-sm" onClick={() => handleCrossFilter({ lenses: [] })}>
                  Clear lens filter
                </button>
              </div>
            )}
            {activeTab === 'overview' && (
              <OverviewDashboard
                key={cleanupVersion}
                filters={filters}
                theme={resolvedTheme}
                metadata={metadata}
                onCrossFilter={handleCrossFilter}
                onOpenInExplorer={handleOpenInExplorer}
              />
            )}
            {activeTab !== 'overview' && (
              <Suspense
                key={activeTab === 'cleanup' ? 'cleanup' : cleanupVersion}
                fallback={
                  <div className="empty-hero">
                    <p>Loading view...</p>
                  </div>
                }
              >
                {activeTab === 'gear' && (
                  <GearDashboard
                    filters={filters}
                    theme={resolvedTheme}
                    onCrossFilter={handleCrossFilter}
                    onOpenInExplorer={handleOpenInExplorer}
                  />
                )}
                {activeTab === 'travel' && (
                  <TravelDashboard
                    filters={filters}
                    theme={resolvedTheme}
                    onCrossFilter={handleCrossFilter}
                    onOpenInExplorer={handleOpenInExplorer}
                  />
                )}
                {activeTab === 'culling' && (
                  <CullingDashboard
                    filters={filters}
                    theme={resolvedTheme}
                    onCrossFilter={handleCrossFilter}
                    onOpenInExplorer={handleOpenInExplorer}
                  />
                )}
                {activeTab === 'develop' && (
                  <DevelopDashboard
                    filters={filters}
                    theme={resolvedTheme}
                    onCrossFilter={handleCrossFilter}
                    onOpenInExplorer={handleOpenInExplorer}
                  />
                )}
                {activeTab === 'explorer' && (
                  <ExplorerView
                    filters={filters}
                    theme={resolvedTheme}
                    seedConfig={explorerSeed}
                    onSaveChart={(chart) =>
                      setWorkspace((w) => ({ ...w, savedCharts: [...w.savedCharts, chart] }))
                    }
                  />
                )}
                {activeTab === 'custom' && (
                  <CustomDashboardView
                    charts={workspace.savedCharts}
                    filters={filters}
                    theme={resolvedTheme}
                    onUpdateCharts={(savedCharts) =>
                      setWorkspace((w) => ({ ...w, savedCharts }))
                    }
                    onEditInExplorer={handleOpenInExplorer}
                  />
                )}
                {activeTab === 'cleanup' && (
                  <CleanupManagerView
                    rules={workspace.cleanupRules}
                    cleanupVersion={cleanupVersion}
                    lensReview={{
                      snapshotId, profiles: workspace.lensProfiles ?? [],
                      defaultName: metadata.sourceFileName || 'My lenses', onChange: changeLensProfile,
                    }}
                    onChangeRules={async (cleanupRules) => {
                      const seq = ++cleanupApplySeqRef.current;
                      await duckdbEngine.applyCleanupRules(cleanupRules, decisionsFor(snapshotId));
                      if (seq === cleanupApplySeqRef.current) {
                        setWorkspace((w) => ({ ...w, cleanupRules }));
                        setCleanupVersion((v) => v + 1);
                      }
                    }}
                  />
                )}
              </Suspense>
            )}
          </>
        )}
      </main>

      <Footer />

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSelectLrcat={handleSelectLrcat}
        onSelectParquet={handleSelectParquet}
        progress={ingestProgress}
        busy={ingestBusy}
        error={ingestError}
      />

      <CatalogInfoDialog
        open={catalogInfoOpen}
        onClose={() => setCatalogInfoOpen(false)}
        metadata={metadata}
        isSampleCatalog={isSampleCatalog}
        onDownloadParquet={() => void handleDownloadParquet()}
        onClearSnapshot={() => void handleClearCachedCatalog()}
      />

      {isPerfOverlayEnabled() && (
        <Suspense fallback={null}>
          <PerfDebugPanel />
        </Suspense>
      )}
    </div>
  );
}
