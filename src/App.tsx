import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { CacheBootPanel, type BootLoadState } from './components/CacheBootPanel';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { GlobalFilterBar } from './components/GlobalFilterBar';
import { ImportDialog } from './components/ImportDialog';
import { ViewLinkDialog } from './components/ViewLinkDialog';
import { CatalogInfoDialog } from './components/CatalogInfoDialog';
import { WelcomeView } from './components/WelcomeView';
import { OverviewDashboard } from './components/dashboards/OverviewDashboard';
import { createEmptyFilterOptions, duckdbEngine, type DuckDbEngine, type FilterOptions } from './lib/duckdbEngine';
import { checkCleanupInput } from './lib/cleanupValidation';
import { normalizeCleanupRules } from './lib/defaultCleanupRules';
import { useNavigationState } from './lib/useNavigationState';
import { configureExplorer } from './lib/explorerRules';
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

interface Catalog {
  bytes: Uint8Array;
  metadata: SnapshotMetadata;
  id: string;
  sample?: boolean;
}

export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceConfig>(() => loadWorkspace());
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());
  const {
    state: navigation, navigate, bindCatalog, refreshGear, notice, dismissNotice, tabHref,
  } = useNavigationState(duckdbEngine);
  const { tab: activeTab, filters } = navigation;
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const metadata = catalog?.metadata ?? null;
  const snapshotId = catalog?.id ?? '';
  const isSampleCatalog = catalog?.sample ?? false;
  const [filterOptions, setFilterOptions] = useState<FilterOptions>(EMPTY_OPTIONS);
  const [importOpen, setImportOpen] = useState(false);
  const [viewLinkOpen, setViewLinkOpen] = useState(false);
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
  const [sampleLoading, setSampleLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [cleanupVersion, setCleanupVersion] = useState(0);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const pendingChange = useRef(false);

  const resolvedTheme = resolveTheme(workspace.theme, systemTheme);

  function decisionsFor(id: string, profiles = workspace.lensProfiles) {
    return profiles?.find(profile => profile.snapshotId === id)?.decisions ?? [];
  }

  // Choose the profile before creating photos_clean, including during boot.
  // The digest is local. A same-named file with different content starts fresh.
  async function openSnapshot(
    engine: DuckDbEngine, bytes: Uint8Array, name: string,
    cached?: SnapshotMetadata, progress?: Parameters<DuckDbEngine['loadFromParquet']>[2]
  ): Promise<Catalog> {
    const id = await snapshotFingerprint(bytes);
    const { embeddedMetadata, ...counts } = await engine.loadFromParquet(
      bytes, workspace.cleanupRules, progress, decisionsFor(id)
    );
    if (embeddedMetadata && embeddedMetadata.schemaVersion !== 2) {
      throw new Error('Unsupported snapshot version.');
    }
    // Always take the counts from the rows that were actually loaded.
    const metadata = {
      schemaVersion: 2, sourceFileName: name, ingestedAt: new Date().toISOString(),
      ...cached, ...embeddedMetadata, ...counts, parquetBytes: bytes.byteLength,
    };
    return { bytes, metadata, id };
  }

  async function importCatalog(prepare: (engine: DuckDbEngine) => Promise<Catalog>) {
    const next = await duckdbEngine.replaceCatalog(async candidate => {
      const prepared = await prepare(candidate);
      await localSnapshotStore.saveSnapshot(prepared.bytes, prepared.metadata);
      return prepared;
    });
    setCatalog(next);
    setSampleError(null);
    bindCatalog(next.id, catalog ? 'replace' : 'first');
    setFilterOptions(EMPTY_OPTIONS);
    setCleanupVersion(v => v + 1);
    setImportOpen(false);
  }

  useEffect(() => subscribeSystemTheme(setSystemTheme), []);

  useEffect(() => {
    // Initialize once. A theme notification must never write this tab's
    // older rules back over the workspace that generated the event.
    try {
      if (localStorage.getItem(WORKSPACE_STORAGE_KEY) === null) saveWorkspace(workspace);
    } catch {
      // Private browsing may deny access. Explicit saves report failures.
    }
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

  function updatePreferences(patch: Pick<WorkspaceConfig, 'theme'> | Pick<WorkspaceConfig, 'savedCharts'>) {
    // Preserve any rules or lens decisions saved in another tab.
    if (!saveWorkspace({ ...loadWorkspace(), ...patch })) {
      alert('Could not save the workspace. Check available browser storage.');
      return;
    }
    setWorkspace(prev => ({ ...prev, ...patch }));
  }

  const inCleanup = activeTab === 'cleanup';
  // The filter bar is hidden during cleanup. Refresh once on return, and
  // discard any query that was started with an older lens assignment.
  useEffect(() => {
    if (!metadata || inCleanup) return;
    let cancelled = false;
    // Skip obsolete batches when several changes arrive within a frame.
    const frame = requestAnimationFrame(async () => {
      try {
        const opts = await perfMonitor.measureAsync('boot', 'effect:queryFilterOptions', () =>
          duckdbEngine.queryFilterOptions(filters)
        );
        if (!cancelled) setFilterOptions(opts);
      } catch (err) {
        console.warn('Failed to refresh faceted filter options:', err);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelled = true;
    };
  }, [filters, metadata, cleanupVersion, inCleanup]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (navigation.sample) {
          await handleLoadSampleCatalog(() => cancelled);
          return;
        }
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
        // Another tab can publish a newer entry after this read. Never clear
        // the shared cache in response to a problem with this copy.
        if (cached.metadata.schemaVersion !== 2 || !cached.bytes.byteLength) return;
        const restored = await duckdbEngine.replaceCatalog(candidate => openSnapshot(
          candidate, cached.bytes, cached.metadata.sourceFileName, cached.metadata,
          (stage, pct, message) => {
            if (cancelled) return;
            setBootState((prev) => ({
              ...prev,
              phase: stage,
              percent: pct,
              statusMessage: message,
            }));
          }
        ));
        if (cancelled) return;
        setCatalog(restored);
        bindCatalog(restored.id, 'restore');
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

    let worker: Worker | undefined;
    try {
      const result = await new Promise<Extract<IngestWorkerResponse, { type: 'complete' }>>(
        (resolve, reject) => {
          worker = new Worker(new URL('./workers/lrcatWorker.ts', import.meta.url), { type: 'module' });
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

      await importCatalog(async candidate => {
        await candidate.loadFromArrowIPC(
          new Uint8Array(result.ipcBuffer), workspace.cleanupRules, embeddedMeta
        );
        const bytes = await candidate.exportCurrentParquet();
        const id = await snapshotFingerprint(bytes);
        const decisions = decisionsFor(id);
        if (decisions.length) await candidate.applyCleanupRules(workspace.cleanupRules, decisions);
        const metadata: SnapshotMetadata = {
          ...embeddedMeta,
          totalRows: result.totalRows,
          photoCount: result.photoCount,
          videoCount: result.videoCount,
          withGpsCount: result.withGpsCount,
          withoutGpsCount: result.withoutGpsCount,
          lightroomLocationCount: result.lightroomLocationCount,
          offlineGpsFilled: result.offlineGpsFilled,
          parquetBytes: bytes.byteLength,
        };
        return { bytes, metadata, id };
      });
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : String(err));
    } finally {
      worker?.terminate();
      setIngestBusy(false);
      setIngestProgress(null);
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
      await importCatalog(candidate => openSnapshot(candidate, bytes, file.name));
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : String(err));
    } finally {
      setIngestBusy(false);
      setIngestProgress(null);
    }
  };

  const handleLoadSampleCatalog = async (cancelled = () => false) => {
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
      if (cancelled()) return;
      const sample = await duckdbEngine.replaceCatalog(candidate =>
        openSnapshot(candidate, bytes, 'LRStat-Sample-Catalog.lrcat')
      );
      if (cancelled()) return;
      setCatalog({ ...sample, sample: true });
      bindCatalog(sample.id, 'sample');
    } catch (err) {
      if (!cancelled()) setSampleError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!cancelled()) setSampleLoading(false);
    }
  };

  const handleDownloadParquet = () => {
    if (catalog) downloadBytesAsFile(catalog.bytes, buildLrstatDownloadFilename(catalog.metadata.sourceFileName));
  };

  const handleClearCachedCatalog = async () => {
    if (!isSampleCatalog) {
      const ok = window.confirm(
        'Remove the cached catalog from this browser? Your original .lrcat file is untouched and you can re-import anytime.'
      );
      if (!ok) return;
      setClearing(true);
      try {
        await localSnapshotStore.clearSnapshot();
      } catch (error) {
        alert(`Could not clear the cached catalog. ${error instanceof Error ? error.message : String(error)}`);
        return;
      } finally {
        setClearing(false);
      }
    }
    duckdbEngine.clear();
    setCatalog(null);
    bindCatalog('', 'clear');
    setFilterOptions(EMPTY_OPTIONS);
    setCatalogInfoOpen(false);
    // A direct sample link may have bypassed a real cached catalog.
    if (isSampleCatalog) location.reload();
  };

  // Imports, manual edits and lens decisions share the same derived tables.
  // Reject overlapping changes before either can overwrite the other's work.
  async function changeWorkspace(build: () => WorkspaceConfig | Promise<WorkspaceConfig>) {
    if (pendingChange.current) throw new Error('Another workspace change is in progress.');
    pendingChange.current = true;
    setWorkspaceBusy(true);
    let saved = false;
    try {
      const next = await build();
      const decisions = decisionsFor(snapshotId, next.lensProfiles);
      await duckdbEngine.applyCleanupRules(next.cleanupRules, decisions, () => {
        if (!saveWorkspace(next)) {
          throw new Error('Could not save the workspace. Check available browser storage.');
        }
        saved = true;
      });
      setWorkspace(next);
      refreshGear();
      setFilterOptions(EMPTY_OPTIONS);
      setCleanupVersion(v => v + 1);
    } catch (error) {
      // A database COMMIT can fail even after the localStorage write succeeded.
      if (saved && !saveWorkspace(workspace)) {
        throw new Error('Could not restore the previous workspace in browser storage. Export it before reloading.', { cause: error });
      }
      throw error;
    } finally {
      pendingChange.current = false;
      setWorkspaceBusy(false);
    }
  }

  const handleImportWorkspace = async (file: File) => {
    try {
      await changeWorkspace(async () => {
        const parsed = JSON.parse(await file.text()) as Partial<WorkspaceConfig>;
        if (parsed.cleanupRules !== undefined) {
          if (parsed.version !== WORKSPACE_VERSION) throw new Error('Unsupported cleanup rules version.');
          checkCleanupInput(parsed.cleanupRules);
        }
        return {
          ...workspace,
          lensProfiles: parsed.lensProfiles === undefined
            ? workspace.lensProfiles : normalizeLensProfiles(parsed.lensProfiles),
          theme: parseThemePreference(parsed.theme, workspace.theme),
          cleanupRules: parsed.cleanupRules
            ? normalizeCleanupRules(parsed.cleanupRules) : workspace.cleanupRules,
          savedCharts: Array.isArray(parsed.savedCharts) ? parsed.savedCharts : workspace.savedCharts,
        };
      });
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
    await changeWorkspace(() => ({ ...workspace, lensProfiles }));
  };

  const handleCrossFilter = (patch: Partial<GlobalFilters>) => {
    navigate(({ filters }) => {
      const next = { ...filters, ...patch };
      if ('cameras' in patch) {
        next.camerasMatchNone = false;
        next.cameraBrands = patch.cameraBrands ?? [];
      }
      if ('cameraBrands' in patch) {
        next.cameras = patch.cameras ?? [];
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
        next.lensBrands = patch.lensBrands ?? [];
      }
      if ('lensBrands' in patch) {
        next.lenses = patch.lenses ?? [];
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
      return { filters: next };
    });
  };

  const handleOpenInExplorer = (config: ExplorerChartConfig) => {
    navigate({ tab: 'explorer', explorer: configureExplorer(config) });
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
        busy={booting || sampleLoading || clearing || workspaceBusy}
        activeTab={activeTab}
        tabHref={tabHref}
        onSelectTab={(tab) => {
          perfMonitor.mark('ui', `tab:select:${tab}`);
          navigate({ tab });
        }}
        metadata={metadata}
        isSampleCatalog={isSampleCatalog}
        themePreference={workspace.theme}
        systemTheme={systemTheme}
        onChangeTheme={theme => updatePreferences({ theme })}
        onOpenImport={() => {
          setIngestError(null);
          setIngestProgress(null);
          setImportOpen(true);
        }}
        onCopyViewLink={() => setViewLinkOpen(true)}
        onOpenCatalogInfo={() => setCatalogInfoOpen(true)}
        onDownloadParquet={() => void handleDownloadParquet()}
        onClearSnapshot={() => void handleClearCachedCatalog()}
        onExportWorkspace={() => exportWorkspaceJson(workspace)}
        onImportWorkspace={(f) => void handleImportWorkspace(f)}
      />

      <main className="app-main" inert={clearing || workspaceBusy}>
        {notice && (
          <div className="sample-banner" role="status">
            {notice}
            <button type="button" className="btn btn-sm" onClick={dismissNotice}>Dismiss</button>
          </div>
        )}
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
                onChange={filters => navigate({ filters })}
              />
            )}
            {!inCleanup && missingLensFilter && (
              <div className="sample-banner" role="status">
                A selected lens or brand is no longer available in this population.
                <button className="btn btn-sm" onClick={() => handleCrossFilter({ lenses: [], excludedLenses: [] })}>
                  Clear lens filter
                </button>
              </div>
            )}
            {activeTab === 'overview' && (
              <OverviewDashboard
                yearCameraMode={navigation.yearCameraMode}
                onChangeYearCameraMode={yearCameraMode => navigate({ yearCameraMode })}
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
                    travel={navigation.travel}
                    onTravelChange={patch => navigate(s => ({ travel: { ...s.travel, ...patch } }))}
                    filters={filters}
                    theme={resolvedTheme}
                    onCrossFilter={handleCrossFilter}
                    onOpenInExplorer={handleOpenInExplorer}
                  />
                )}
                {activeTab === 'culling' && (
                  <CullingDashboard
                    cameraRate={navigation.cameraRate}
                    lensRate={navigation.lensRate}
                    onChangeCameraRate={cameraRate => navigate({ cameraRate })}
                    onChangeLensRate={lensRate => navigate({ lensRate })}
                    filters={filters}
                    theme={resolvedTheme}
                    onCrossFilter={handleCrossFilter}
                    onOpenInExplorer={handleOpenInExplorer}
                  />
                )}
                {activeTab === 'develop' && (
                  <DevelopDashboard
                    timelineMode={navigation.timelineMode}
                    onChangeTimelineMode={timelineMode => navigate({ timelineMode })}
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
                    config={navigation.explorer}
                    onChangeConfig={explorer => navigate({ explorer })}
                    onSaveChart={(chart) =>
                      updatePreferences({ savedCharts: [...workspace.savedCharts, chart] })
                    }
                  />
                )}
                {activeTab === 'custom' && (
                  <CustomDashboardView
                    charts={workspace.savedCharts}
                    filters={filters}
                    theme={resolvedTheme}
                    onUpdateCharts={savedCharts => updatePreferences({ savedCharts })}
                    onEditInExplorer={handleOpenInExplorer}
                  />
                )}
                {activeTab === 'cleanup' && (
                  <CleanupManagerView
                    field={navigation.cleanup}
                    onChangeField={cleanup => navigate({ cleanup })}
                    key={snapshotId}
                    rules={workspace.cleanupRules}
                    cleanupVersion={cleanupVersion}
                    lensReview={{
                      snapshotId, profiles: workspace.lensProfiles ?? [],
                      defaultName: metadata.sourceFileName || 'My lenses', onChange: changeLensProfile,
                    }}
                    onChangeRules={cleanupRules => changeWorkspace(() => ({ ...workspace, cleanupRules }))}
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

      {viewLinkOpen && (
        <ViewLinkDialog state={navigation} onClose={() => setViewLinkOpen(false)} />
      )}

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
