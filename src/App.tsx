import { useCallback, useEffect, useState } from 'react';
import { FolderUp, Sparkles } from 'lucide-react';
import { Header, type ActiveTab } from './components/Header';
import { GlobalFilterBar } from './components/GlobalFilterBar';
import { ImportDialog } from './components/ImportDialog';
import { OverviewDashboard } from './components/dashboards/OverviewDashboard';
import { GearDashboard } from './components/dashboards/GearDashboard';
import { TravelDashboard } from './components/dashboards/TravelDashboard';
import { CullingDashboard } from './components/dashboards/CullingDashboard';
import { DevelopDashboard } from './components/dashboards/DevelopDashboard';
import { ExplorerView } from './components/ExplorerView';
import { CustomDashboardView } from './components/CustomDashboardView';
import { CleanupManagerView } from './components/CleanupManagerView';
import { duckdbEngine, type FilterOptions } from './lib/duckdbEngine';
import { createDefaultFilters } from './lib/sqlQueryBuilder';
import { downloadBytesAsFile, localSnapshotStore } from './lib/snapshotStore';
import { exportWorkspaceJson, loadWorkspace, saveWorkspace } from './lib/workspaceStore';
import type {
  ExplorerChartConfig,
  GlobalFilters,
  IngestProgress,
  SnapshotMetadata,
  WorkspaceConfig,
} from './types/photo';
import type { IngestWorkerResponse } from './workers/lrcatWorker';

const EMPTY_OPTIONS: FilterOptions = {
  years: [],
  cameras: [],
  lenses: [],
  countries: [],
  fileFormats: [],
  colorLabels: [],
};

export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceConfig>(() => loadWorkspace());
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [metadata, setMetadata] = useState<SnapshotMetadata | null>(null);
  const [parquetBytes, setParquetBytes] = useState<Uint8Array | null>(null);
  const [filters, setFilters] = useState<GlobalFilters>(() => createDefaultFilters());
  const [filterOptions, setFilterOptions] = useState<FilterOptions>(EMPTY_OPTIONS);
  const [importOpen, setImportOpen] = useState(false);
  const [ingestProgress, setIngestProgress] = useState<IngestProgress | null>(null);
  const [ingestBusy, setIngestBusy] = useState(false);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [explorerSeed, setExplorerSeed] = useState<ExplorerChartConfig | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = workspace.theme;
    saveWorkspace(workspace);
  }, [workspace]);

  const refreshOptions = useCallback(async () => {
    const opts = await duckdbEngine.queryFilterOptions();
    setFilterOptions(opts);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cached = await localSnapshotStore.loadSnapshot();
        if (!cached || cancelled) return;
        if (cached.metadata.schemaVersion !== 2) {
          await localSnapshotStore.clearSnapshot();
          return;
        }
        await duckdbEngine.loadFromParquet(cached.bytes, workspace.cleanupRules);
        if (cancelled) return;
        setParquetBytes(cached.bytes);
        setMetadata(cached.metadata);
        await refreshOptions();
      } catch (err) {
        console.warn('Failed to restore cached snapshot:', err);
      } finally {
        if (!cancelled) setBooting(false);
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

      const pqBytes = await duckdbEngine.loadFromArrowIPC(
        new Uint8Array(result.ipcBuffer),
        workspace.cleanupRules
      );

      const meta: SnapshotMetadata = {
        schemaVersion: 2,
        sourceFileName: file.name,
        ingestedAt: new Date().toISOString(),
        totalRows: result.totalRows,
        photoCount: result.photoCount,
        videoCount: result.videoCount,
        offlineGpsFilled: result.offlineGpsFilled,
        parquetBytes: pqBytes.byteLength,
        catalogDbVersion: result.catalogDbVersion,
      };

      await localSnapshotStore.saveSnapshot(pqBytes, meta);
      setParquetBytes(pqBytes);
      setMetadata(meta);
      setFilters(createDefaultFilters());
      await refreshOptions();
      setIngestProgress({
        stage: 'done',
        percent: 100,
        message: `Loaded ${meta.totalRows.toLocaleString()} items (${(pqBytes.byteLength / (1024 * 1024)).toFixed(2)} MB .shotstats).`,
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
      const counts = await duckdbEngine.loadFromParquet(bytes, workspace.cleanupRules);
      const meta: SnapshotMetadata = {
        schemaVersion: 2,
        sourceFileName: file.name,
        ingestedAt: new Date().toISOString(),
        totalRows: counts.totalRows,
        photoCount: counts.photoCount,
        videoCount: counts.videoCount,
        offlineGpsFilled: 0,
        parquetBytes: bytes.byteLength,
      };
      await localSnapshotStore.saveSnapshot(bytes, meta);
      setParquetBytes(bytes);
      setMetadata(meta);
      setFilters(createDefaultFilters());
      await refreshOptions();
      setImportOpen(false);
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : String(err));
    } finally {
      setIngestBusy(false);
      setIngestProgress(null);
    }
  };

  const handleDownloadParquet = async () => {
    const bytes = parquetBytes ?? (await duckdbEngine.exportCurrentParquet());
    const base =
      metadata?.sourceFileName.replace(/\.(lrcat|shotstats|parquet)$/i, '') || 'shotstats';
    downloadBytesAsFile(bytes, `${base}.shotstats`);
  };

  const handleImportWorkspace = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Partial<WorkspaceConfig>;
      const next: WorkspaceConfig = {
        ...workspace,
        theme: parsed.theme === 'light' ? 'light' : workspace.theme,
        cleanupRules: parsed.cleanupRules ?? workspace.cleanupRules,
        savedCharts: Array.isArray(parsed.savedCharts)
          ? parsed.savedCharts
          : workspace.savedCharts,
      };
      setWorkspace(next);
      if (metadata) {
        await duckdbEngine.applyCleanupRules(next.cleanupRules);
        await refreshOptions();
      }
    } catch (err) {
      alert(`Failed to import workspace JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCrossFilter = (patch: Partial<GlobalFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleOpenInExplorer = (config: ExplorerChartConfig) => {
    setExplorerSeed(config);
    setActiveTab('explorer');
  };

  return (
    <div className="app-shell">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        metadata={metadata}
        theme={workspace.theme}
        onToggleTheme={() =>
          setWorkspace((w) => ({ ...w, theme: w.theme === 'dark' ? 'light' : 'dark' }))
        }
        onOpenImport={() => {
          setIngestError(null);
          setIngestProgress(null);
          setImportOpen(true);
        }}
        onDownloadParquet={() => void handleDownloadParquet()}
        onExportWorkspace={() => exportWorkspaceJson(workspace)}
        onImportWorkspace={(f) => void handleImportWorkspace(f)}
      />

      {metadata && (
        <GlobalFilterBar
          filters={filters}
          options={filterOptions}
          onChange={setFilters}
        />
      )}

      <main className="app-main">
        {booting ? (
          <div className="empty-hero">
            <p>Checking browser cache for previous snapshot...</p>
          </div>
        ) : !metadata ? (
          <section className="empty-hero" aria-label="Welcome">
            <Sparkles size={34} color="var(--accent)" aria-hidden="true" />
            <h2>Explore Your Lightroom Classic Library</h2>
            <p>
              Select your local <code>.lrcat</code> catalog to ingest EXIF, gear, locations,
              keywords, collections, ratings, and develop metadata 100% locally in your browser —
              or open a previously exported <code>.shotstats</code> snapshot.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setImportOpen(true)}
              >
                <FolderUp size={16} aria-hidden="true" />
                <span>Import .lrcat or Open .shotstats</span>
              </button>
            </div>
          </section>
        ) : (
          <>
            {activeTab === 'overview' && (
              <OverviewDashboard
                filters={filters}
                theme={workspace.theme}
                onCrossFilter={handleCrossFilter}
                onOpenInExplorer={handleOpenInExplorer}
              />
            )}
            {activeTab === 'gear' && (
              <GearDashboard
                filters={filters}
                theme={workspace.theme}
                onCrossFilter={handleCrossFilter}
                onOpenInExplorer={handleOpenInExplorer}
              />
            )}
            {activeTab === 'travel' && (
              <TravelDashboard
                filters={filters}
                theme={workspace.theme}
                onCrossFilter={handleCrossFilter}
                onOpenInExplorer={handleOpenInExplorer}
              />
            )}
            {activeTab === 'culling' && (
              <CullingDashboard
                filters={filters}
                theme={workspace.theme}
                onCrossFilter={handleCrossFilter}
                onOpenInExplorer={handleOpenInExplorer}
              />
            )}
            {activeTab === 'develop' && (
              <DevelopDashboard
                filters={filters}
                theme={workspace.theme}
                onCrossFilter={handleCrossFilter}
                onOpenInExplorer={handleOpenInExplorer}
              />
            )}
            {activeTab === 'explorer' && (
              <ExplorerView
                filters={filters}
                theme={workspace.theme}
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
                theme={workspace.theme}
                onUpdateCharts={(savedCharts) =>
                  setWorkspace((w) => ({ ...w, savedCharts }))
                }
                onEditInExplorer={handleOpenInExplorer}
              />
            )}
            {activeTab === 'cleanup' && (
              <CleanupManagerView
                rules={workspace.cleanupRules}
                onChangeRules={async (cleanupRules) => {
                  setWorkspace((w) => ({ ...w, cleanupRules }));
                  await duckdbEngine.applyCleanupRules(cleanupRules);
                  await refreshOptions();
                }}
              />
            )}
          </>
        )}
      </main>

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSelectLrcat={handleSelectLrcat}
        onSelectParquet={handleSelectParquet}
        progress={ingestProgress}
        busy={ingestBusy}
        error={ingestError}
      />
    </div>
  );
}
