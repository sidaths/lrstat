import type { DashboardProps } from './components/dashboards/types';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CacheBootPanel } from './components/CacheBootPanel';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import type { FilterSelectionDialogKind } from './components/FilterBarLayout';
import { ImportDialog } from './components/ImportDialog';
import { WorkspaceRecoveryBanner } from './components/WorkspaceRecoveryBanner';
import { WelcomeView } from './components/WelcomeView';
import { useCloudStorage } from './lib/cloudStorage/useCloudStorage';
import type { FilterOptions } from './lib/duckdbEngine';
import { catalogGearSource } from './lib/catalogAnalytics';
import { useCatalogSession } from './lib/useCatalogSession';
import type { CatalogFile } from './lib/catalogSources';
import { useNavigationState } from './lib/useNavigationState';
import { useLensReviewState } from './lib/lensReviewState';
import { configureExplorer } from './lib/explorerRules';
import { createDashboard, type DashboardAction } from './lib/dashboards';
import { dashboardPages, dashboardTitle } from './lib/dashboardRoutes';
import { isPerfOverlayEnabled, perfMonitor } from './lib/perfMonitor';
import { downloadBytesAsFile } from './lib/snapshotStore';
import { buildLrstatDownloadFilename } from './lib/snapshotMeta';
import { applyThemeToDocument, getSystemTheme, resolveTheme, subscribeSystemTheme } from './lib/theme';
import { exportWorkspaceJson } from './lib/workspaceStore';
import type { ActiveTab } from './lib/urlState';
import type {
  ExplorerChartConfig, GlobalFilters, GpsViewportBounds, IngestProgress, ResolvedTheme, SavedChart,
} from './types/photo';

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
const DashboardManager = lazy(() =>
  import('./components/DashboardManager').then(m => ({ default: m.DashboardManager }))
);
const CleanupManagerView = lazy(() =>
  import('./components/CleanupManagerView').then((m) => ({ default: m.CleanupManagerView }))
);
const PerfDebugPanel = lazy(() =>
  import('./components/PerfDebugPanel').then((m) => ({ default: m.PerfDebugPanel }))
);

const LAST_DASHBOARD_KEY = 'lrstat:last-dashboard';

export function App() {
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());
  const routing = useNavigationState(catalogGearSource);
  const { state: navigation, navigate, notice, dismissNotice, tabHref, configureDashboardRoutes } = routing;
  const { tab: activeTab, filters } = navigation;
  const [controls, setControls] = useState<typeof import('./components/catalogControls')>();
  const session = useCatalogSession(routing, async () => {
    if (controls) return;
    try {
      setControls(await import('./components/catalogControls'));
    } catch (cause) {
      throw new Error('Could not load catalog controls. Please try again.', { cause });
    }
  });
  const { workspace, catalog, revision, operation, updatePreferences, recovery } = session;
  const { dashboards, dashboardNavigation } = workspace;
  const pages = useMemo(() => dashboardPages(dashboards, dashboardNavigation), [dashboards, dashboardNavigation]);
  const visiblePages = useMemo(() => pages.filter(page => !dashboardNavigation.hidden.includes(page.id)),
    [pages, dashboardNavigation]);
  const title = dashboardTitle(activeTab, dashboards);
  const activeDashboard = dashboards.find(board => board.id === activeTab);
  const metadata = catalog?.metadata ?? null;
  const snapshotId = catalog?.id ?? '';
  const lensReviewState = useLensReviewState(snapshotId);
  const isSampleCatalog = catalog?.sample ?? false;
  const [facets, setFacets] = useState<{
    revision: number;
    filters: GlobalFilters;
    options: FilterOptions;
    failed?: boolean;
  }>();
  // Keep menus usable during refresh, but never pair new filters with an old total.
  const currentFacets = facets?.revision === revision ? facets : null;
  const countsStatus = currentFacets?.filters !== filters ? 'pending'
    : currentFacets.failed ? 'failed' : 'ready';
  const [importOpen, setImportOpen] = useState(false);
  const [viewLinkOpen, setViewLinkOpen] = useState(false);
  const [selectionDialog, setSelectionDialog] = useState<FilterSelectionDialogKind | null>(null);
  const [catalogInfoOpen, setCatalogInfoOpen] = useState(false);
  const [dashboardManagerOpen, setDashboardManagerOpen] = useState(false);
  const [preferredBoardId, setPreferredBoardId] = useState<string | undefined>(() => {
    try { return localStorage.getItem(LAST_DASHBOARD_KEY) ?? undefined; } catch { return undefined; }
  });
  const saveBoard = dashboards.find(board => board.id === preferredBoardId) ?? dashboards[0];
  const [cloudDialog, setCloudDialog] = useState<{
    mode: 'save' | 'load';
    Dialog: typeof import('./components/CloudStorageDialog').CloudStorageDialog;
  } | null>(null);
  const [ingestProgress, setIngestProgress] = useState<IngestProgress | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [dismissedMergeRevision, setDismissedMergeRevision] = useState<number | null>(null);
  const resolvedTheme = resolveTheme(workspace.theme, systemTheme);
  const cloud = useCloudStorage();

  useEffect(() => subscribeSystemTheme(setSystemTheme), []);
  useEffect(() => {
    applyThemeToDocument(workspace.theme);
  }, [workspace.theme]);
  const routesReady = operation !== 'boot' && !(recovery?.source && !metadata);
  useLayoutEffect(() => {
    configureDashboardRoutes(dashboards, dashboardNavigation, routesReady);
  }, [configureDashboardRoutes, dashboards, dashboardNavigation, routesReady]);
  useEffect(() => {
    document.title = title + ' — LRStat';
  }, [title]);

  const inCleanup = activeTab === 'cleanup';
  const facetRefresh = useRef<{ revision: number; done: Promise<void> } | null>(null);
  // The filter bar is hidden during cleanup. Refresh once on return, and
  // discard any query that was started with an older lens assignment.
  useEffect(() => {
    if (!metadata || !controls || inCleanup) return;
    const { duckdbEngine, emptyFilterOptions } = controls;
    let cancelled = false;
    async function refresh() {
      if (cancelled) return;
      try {
        const opts = await perfMonitor.measureAsync('boot', 'effect:queryFilterOptions', () =>
          duckdbEngine.queryFilterOptions(filters)
        );
        if (!cancelled) setFacets({ revision, filters, options: opts });
      } catch (err) {
        if (cancelled) return;
        console.warn('Failed to refresh faceted filter options:', err);
        setFacets(previous => ({
          revision, filters, failed: true,
          options: previous?.revision === revision ? previous.options : emptyFilterOptions,
        }));
      }
    }
    // Wait for an in-flight batch on the same data. Superseded effects
    // skip their turn, and a new catalogue or cleanup never waits on old data.
    const frame = requestAnimationFrame(() => {
      const previous = facetRefresh.current;
      const done = previous?.revision === revision ? previous.done.then(refresh) : refresh();
      facetRefresh.current = { revision, done };
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelled = true;
    };
  }, [controls, filters, metadata, revision, inCleanup]);

  function showImport() {
    setIngestError(null);
    setIngestProgress(null);
    setImportOpen(true);
  }

  async function importFile(source: CatalogFile) {
    setIngestError(null);
    try {
      await session.importFile({ ...source, progress: setIngestProgress });
      setImportOpen(false);
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : String(err));
    } finally {
      setIngestProgress(null);
    }
  }

  const handleDownloadParquet = () => {
    if (catalog) downloadBytesAsFile(catalog.bytes, buildLrstatDownloadFilename(catalog.metadata.sourceFileName));
  };

  const handleClearCachedCatalog = async () => {
    if (isSampleCatalog && recovery && !window.confirm(
      'Exit the sample and discard temporary workspace changes? Your saved workspace will stay unchanged.'
    )) return;
    if (!isSampleCatalog && !window.confirm(
      'Remove the cached catalog from this browser? Your original .lrcat file is untouched and you can re-import anytime.'
    )) return;
    try {
      await session.clear();
      setCatalogInfoOpen(false);
    } catch (error) {
      alert(`Could not clear the cached catalog. ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleImportWorkspace = async (file: File) => {
    try {
      await session.importWorkspace(file);
    } catch (err) {
      alert(`Failed to import workspace: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleExportWorkspace = async () => {
    try {
      exportWorkspaceJson(await session.readWorkspaceForExport());
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not export the workspace.');
    }
  };

  function selectDashboard(tab: ActiveTab) {
    perfMonitor.mark('ui', `tab:select:${tab}`);
    navigate({ tab });
  }

  function rememberBoard(id: string) {
    setPreferredBoardId(id);
    try { localStorage.setItem(LAST_DASHBOARD_KEY, id); } catch { /* Keep the preference for this session. */ }
  }

  function editDashboard(action: DashboardAction) {
    return updatePreferences({ dashboard: action });
  }

  async function saveDashboardChart(chart: SavedChart) {
    if (saveBoard) {
      const saved = await editDashboard({ type: 'add-card', boardId: saveBoard.id, card: chart });
      if (saved) rememberBoard(saveBoard.id);
      return saved;
    }
    const board = createDashboard('Custom Board', undefined, [chart]);
    const saved = await editDashboard({ type: 'create', board });
    if (saved) rememberBoard(board.id);
    return saved;
  }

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
      if ('lensTypes' in patch) {
        next.lensTypesMatchNone = false;
      }
      if ('lensSpeedClasses' in patch) {
        next.lensSpeedClassesMatchNone = false;
      }
      if ('lensApertureTypes' in patch) {
        next.lensApertureTypesMatchNone = false;
      }
      if ('focalLength35mmBuckets' in patch) {
        next.focalLength35mmBucketsMatchNone = false;
      }
      if ('lensFocalClasses' in patch) {
        next.lensFocalClassesMatchNone = false;
      }
      if ('lensFocalCoverages' in patch) {
        next.lensFocalCoveragesMatchNone = false;
      }
      if ('lensTraits' in patch) {
        next.lensTraitsMatchNone = false;
      }
      if ('apertureBuckets' in patch) {
        next.apertureBucketsMatchNone = false;
      }
      if ('isoBuckets' in patch) {
        next.isoBucketsMatchNone = false;
      }
      if ('shutterBuckets' in patch) {
        next.shutterBucketsMatchNone = false;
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
      return { filters: next };
    });
  };

  const handleOpenInExplorer = (config: ExplorerChartConfig, bounds?: GpsViewportBounds | null) => {
    navigate({ tab: 'explorer', explorer: configureExplorer(config), explorerCamera: bounds });
  };
  const dashboard: DashboardProps = {
    filters, theme: resolvedTheme, onCrossFilter: handleCrossFilter, onOpenInExplorer: handleOpenInExplorer,
    viewSelections: navigation.viewSelections,
    onSelectView: (key, index) => navigate(s => ({ viewSelections: { ...s.viewSelections, [key]: index } })),
  };

  const cleanupPending = !!metadata && !!controls &&
    Object.values(controls.duckdbEngine.cleanupNeeds).some(ids => ids.size > 0);

  return (
    <div className="app-shell">
      <Header
        cleanupPending={cleanupPending}
        busy={operation !== null}
        activeTab={activeTab}
        tabHref={tabHref}
        onSelectTab={selectDashboard}
        pages={visiblePages}
        onOpenDashboardManager={() => setDashboardManagerOpen(true)}
        metadata={metadata}
        isSampleCatalog={isSampleCatalog}
        themePreference={workspace.theme}
        systemTheme={systemTheme}
        onChangeTheme={theme => updatePreferences({ theme })}
        onOpenImport={showImport}
        onCopyViewLink={() => setViewLinkOpen(true)}
        onOpenCatalogInfo={() => setCatalogInfoOpen(true)}
        onDownloadParquet={() => void handleDownloadParquet()}
        onClearSnapshot={() => void handleClearCachedCatalog()}
        onExportWorkspace={() => void handleExportWorkspace()}
        onImportWorkspace={(f) => void handleImportWorkspace(f)}
        cloudConfigured={cloud.isConfigured}
        cloudDisconnecting={cloud.disconnecting}
        cloudStatus={cloud.status}
        cloudAccount={cloud.account}
        cloudProviderLabel={cloud.providerLabel}
        onCloudSignIn={() => void cloud.signIn()}
        onCloudSignOut={cloud.signOut}
        onCloudDisconnect={() => {
          if (window.confirm('Disconnect Google Drive? This removes LRStat’s access in Google. Your Drive files will remain.')) {
            void cloud.disconnect();
          }
        }}
        onOpenCloudDialog={async (mode) => {
          cloud.clearMessage();
          // A missing optional chunk must leave the local catalog usable.
          try {
            const { CloudStorageDialog } = await import('./components/CloudStorageDialog');
            cloud.connection.check();
            setCloudDialog({ mode, Dialog: CloudStorageDialog });
          } catch {
            if (!cloud.connection.signal.aborted) {
              cloud.reportError('Could not load Google Drive. Check your connection and reload LRStat.');
            }
          }
        }}
      />

      <main className="app-main" inert={operation === 'clear' || operation === 'workspace'}>
        {cloud.message && !cloudDialog && (
          <div className="sample-banner" role={cloud.message.kind === 'error' ? 'alert' : 'status'}>
            <span>{cloud.message.text}</span>
            <button type="button" className="btn btn-sm" onClick={cloud.clearMessage}>
              Dismiss
            </button>
          </div>
        )}
        {recovery && (
          <WorkspaceRecoveryBanner
            recovery={recovery}
            busy={operation !== null}
            progress={operation === 'workspace' ? ingestProgress?.message : undefined}
            onOpen={() => void session.openTemporarily().finally(() => setIngestProgress(null))}
            onSave={session.saveRecoveredWorkspace}
          />
        )}
        {notice && (
          <div className="sample-banner" role="status">
            {notice}
            <button type="button" className="btn btn-sm" onClick={dismissNotice}>Dismiss</button>
          </div>
        )}
        {operation === 'boot' ? (
          <CacheBootPanel state={session.bootState} />
        ) : !metadata || !controls ? (
          <WelcomeView
            theme={resolvedTheme}
            onOpenImport={showImport}
            onLoadSample={() => void session.loadSample()}
            sampleLoading={operation === 'sample'}
            sampleError={session.sampleError}
          />
        ) : (
          <>
            {isSampleCatalog && (
              <div className="sample-banner" role="region" aria-label="Sample catalog notice">
                <div className="sample-banner-text">
                  <span className="badge badge-sample">Sample Catalog</span>
                  <span>
                    Exploring {metadata.totalRows.toLocaleString()} synthetic items. Your cached catalog
                    stays intact.{!recovery && ' Global cleanup edits are saved across catalogs.'}
                  </span>
                </div>
                <div className="sample-banner-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={showImport}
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
              <controls.GlobalFilterBar
                revision={revision}
                filters={filters}
                options={currentFacets?.options ?? controls.emptyFilterOptions}
                countsStatus={countsStatus}
                activeSelectionDialog={selectionDialog}
                onChange={filters => navigate({ filters })}
                onOpenSelectionDialog={setSelectionDialog}
                cleanupMergeImpact={
                  session.cleanupMergeImpact &&
                  session.cleanupMergeImpact.revision !== dismissedMergeRevision
                    ? session.cleanupMergeImpact
                    : undefined
                }
                onDismissCleanupMergeImpact={setDismissedMergeRevision}
              />
            )}
            {activeTab === 'overview' && (
              <controls.OverviewDashboard
                yearCameraMode={navigation.yearCameraMode}
                onChangeYearCameraMode={yearCameraMode => navigate({ yearCameraMode })}
                key={revision}
                {...dashboard}
                metadata={metadata}
                onOpenCatalogInfo={() => setCatalogInfoOpen(true)}
                tabHref={tabHref}
              />
            )}
            {activeTab !== 'overview' && (
              <Suspense
                key={activeTab === 'cleanup' ? 'cleanup' : revision}
                fallback={
                  <div className="empty-hero">
                    <p>Loading view...</p>
                  </div>
                }
              >
                {activeTab === 'gear' && (
                  <GearDashboard
                    gear={navigation.gear}
                    onGearChange={patch => navigate(s => ({ gear: { ...s.gear, ...patch } }))}
                    {...dashboard}
                  />
                )}
                {activeTab === 'travel' && (
                  <TravelDashboard
                    travel={navigation.travel}
                    onTravelChange={patch => navigate(s => ({ travel: { ...s.travel, ...patch } }))}
                    {...dashboard}
                  />
                )}
                {activeTab === 'culling' && (
                  <CullingDashboard
                    cameraRate={navigation.cameraRate}
                    lensRate={navigation.lensRate}
                    onChangeCameraRate={cameraRate => navigate({ cameraRate })}
                    onChangeLensRate={lensRate => navigate({ lensRate })}
                    {...dashboard}
                  />
                )}
                {activeTab === 'develop' && (
                  <DevelopDashboard
                    timelineMode={navigation.timelineMode}
                    onChangeTimelineMode={timelineMode => navigate({ timelineMode })}
                    {...dashboard}
                  />
                )}
                {activeTab === 'explorer' && (
                  <ExplorerView
                    camera={navigation.explorerCamera}
                    onCrossFilter={handleCrossFilter}
                    filters={filters}
                    theme={resolvedTheme}
                    config={navigation.explorer}
                    edited={routing.isExplorerEdited(dashboards.flatMap(board => board.charts))}
                    destinationName={saveBoard?.name}
                    onLoadPreset={handleOpenInExplorer}
                    onChangeConfig={explorer => navigate({ explorer })}
                    onSaveChart={async chart => {
                      const saved = await saveDashboardChart(chart);
                      if (saved) routing.markExplorerSaved(navigation.explorer);
                      return saved;
                    }}
                  />
                )}
                {activeDashboard && (
                  <CustomDashboardView
                    key={activeDashboard.id}
                    onCrossFilter={handleCrossFilter}
                    name={activeDashboard.name}
                    charts={activeDashboard.charts}
                    filters={filters}
                    theme={resolvedTheme}
                    onUpdateCharts={(update, targetId) =>
                      editDashboard({ type: 'edit-cards', boardId: activeDashboard.id, targetId, update })}
                    onEditInExplorer={(config, bounds) => {
                      rememberBoard(activeDashboard.id);
                      handleOpenInExplorer(config, bounds);
                    }}
                    onOpenExplorer={() => {
                      rememberBoard(activeDashboard.id);
                      navigate({ tab: 'explorer' });
                    }}
                  />
                )}
                {activeTab === 'cleanup' && (
                  <CleanupManagerView
                    needs={controls.duckdbEngine.cleanupNeeds}
                    field={navigation.cleanup}
                    onChangeField={cleanup => navigate({ cleanup })}
                    key={snapshotId}
                    rules={workspace.cleanupRules}
                    cleanupVersion={revision}
                    lensReview={{
                      snapshotId, profiles: workspace.lensProfiles ?? [], lensReceipt: session.lensReceipt,
                      specifications: workspace.lensSpecs ?? [], onChangeSpecs: session.changeLensSpecs,
                      defaultName: metadata.sourceFileName || 'My lenses', onChange: session.changeLensProfile,
                      scanAt: catalog?.scanAt, itemCount: metadata.totalRows,
                      ...lensReviewState,
                    }}
                    onChangeRules={session.changeRules}
                    cleanupReceipt={session.cleanupReceipt}
                    reverseCleanupEdit={session.reverseCleanupEdit}
                  />
                )}
              </Suspense>
            )}
          </>
        )}
      </main>

      <Footer />

      {dashboardManagerOpen && (
        <Suspense fallback={null}>
          <DashboardManager pages={pages} dashboards={dashboards} navigation={dashboardNavigation}
            onUpdate={async (dashboard, onError) => {
              const saved = await updatePreferences({ dashboard, onError });
              if (saved && dashboard.type === 'create') rememberBoard(dashboard.board.id);
              return saved;
            }}
            onOpenDashboard={tab => {
              setDashboardManagerOpen(false);
              selectDashboard(tab);
            }}
            onClose={() => setDashboardManagerOpen(false)}
          />
        </Suspense>
      )}
      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSelect={importFile}
        progress={ingestProgress}
        busy={operation === 'import'}
        error={ingestError}
      />

      {viewLinkOpen && controls && (
        <controls.ViewLinkDialog state={navigation} onClose={() => setViewLinkOpen(false)} />
      )}
      {selectionDialog === 'saved' && metadata && controls && (
        <controls.SavedFiltersDialog
          selections={workspace.savedSelections ?? []}
          currentFilters={filters}
          onUpdate={(savedSelections, targetSelection) => updatePreferences({ savedSelections, targetSelection })}
          onApply={filters => navigate({ filters })}
          onClose={() => setSelectionDialog(null)}
        />
      )}
      {selectionDialog === 'compare' && metadata && controls && (
        <controls.SelectionComparisonDialog
          selections={workspace.savedSelections ?? []}
          revision={revision}
          onApply={filters => navigate({ filters })}
          onClose={() => setSelectionDialog(null)}
        />
      )}

      {cloudDialog && (
        <cloudDialog.Dialog
          key={cloud.account?.email ?? 'signed-out'}
          progress={ingestProgress}
          initialMode={cloudDialog.mode}
          onClose={() => setCloudDialog(null)}
          cloud={cloud}
          catalog={catalog}
          readWorkspaceForExport={session.readWorkspaceForExport}
          busy={operation !== null}
          onLoadSnapshotFile={async (file, connection) => {
            try {
              await session.importFile({
                kind: 'snapshot', file, origin: 'googleDrive',
                progress: (progress) => { if (!connection.signal.aborted) setIngestProgress(progress); },
              }, connection);
            } finally {
              setIngestProgress(null);
            }
          }}
          onLoadWorkspaceFile={(file, connection) => session.importWorkspace(file, connection)}
        />
      )}

      {controls && (
        <controls.CatalogInfoDialog
          open={catalogInfoOpen}
          clearing={operation === 'clear'}
          onClose={() => setCatalogInfoOpen(false)}
          metadata={metadata}
          catalog={catalog ?? undefined}
          isSampleCatalog={isSampleCatalog}
          onDownloadParquet={() => void handleDownloadParquet()}
          onClearSnapshot={() => void handleClearCachedCatalog()}
        />
      )}

      {isPerfOverlayEnabled() && (
        <Suspense fallback={null}>
          <PerfDebugPanel />
        </Suspense>
      )}
    </div>
  );
}
