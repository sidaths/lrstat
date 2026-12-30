import type { DashboardProps } from './components/dashboards/types';
import { EXAMPLE_LINK_KEY, focusChartHeading } from './components/chartNavigation';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CacheBootPanel } from './components/CacheBootPanel';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { InfoToast } from './components/InfoToast';
import type { FilterSelectionDialogKind } from './components/FilterBarLayout';
import type { CreateDashboardForChart, DashboardDestination } from './components/DashboardDestination';
import { ImportDialog } from './components/ImportDialog';
import { WorkspaceRecoveryBanner } from './components/WorkspaceRecoveryBanner';
import { WelcomeView } from './components/WelcomeView';
import { useCloudStorage } from './lib/cloudStorage/useCloudStorage';
import type { FilterOptions } from './lib/duckdbEngine';
import { catalogGearSource } from './lib/catalogAnalytics';
import { useCatalogSession } from './lib/useCatalogSession';
import type { CatalogFile } from './lib/catalogSources';
import { useNavigationState } from './lib/useNavigationState';
import { useLocalDay } from './lib/useLocalDay';
import { useLensReviewState } from './lib/lensReviewState';
import { configureExplorer } from './lib/explorerRules';
import { createDashboard, DASHBOARD_CHANGED, type DashboardAction } from './lib/dashboards';
import { dashboardPages, dashboardTitle } from './lib/dashboardRoutes';
import { isPerfOverlayEnabled, perfMonitor } from './lib/perfMonitor';
import { downloadBytesAsFile, subscribeSnapshotCacheChanges } from './lib/snapshotStore';
import { buildLrstatDownloadFilename } from './lib/snapshotMeta';
import { applyThemeToDocument, getSystemTheme, resolveTheme, subscribeSystemTheme } from './lib/theme';
import { exportWorkspaceJson } from './lib/workspaceStore';
import { WORKSPACE_BACKUP_FILENAME, WORKSPACE_REPLACEMENT_BACKUP_KEY } from './lib/workspacePublication';
import type { WorkspaceImportRequest } from './components/WorkspaceImportDialog';
import type { PublicationGuard } from './lib/snapshotStore';
import type { ActiveTab } from './lib/urlState';
import type {
  Dashboard, ExplorerChartConfig, GlobalFilters, GpsViewportBounds, IngestProgress, ResolvedTheme, SavedChart,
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
const AddChartToDashboardDialog = lazy(() =>
  import('./components/DashboardDestination').then(m => ({ default: m.AddChartToDashboardDialog }))
);
const WorkspaceImportDialog = lazy(() =>
  import('./components/WorkspaceImportDialog').then(m => ({ default: m.WorkspaceImportDialog }))
);
const CleanupManagerView = lazy(() =>
  import('./components/CleanupManagerView').then((m) => ({ default: m.CleanupManagerView }))
);
const PerfDebugPanel = lazy(() =>
  import('./components/PerfDebugPanel').then((m) => ({ default: m.PerfDebugPanel }))
);

const LAST_DASHBOARD_KEY = 'lrstat:last-dashboard';
const EXAMPLE_HEADINGS: Partial<Record<ActiveTab, string>> = {
  overview: '.overview-yearly-chart .card-title',
  travel: '.world-map-card .card-title',
  develop: '.develop-feature-adoption-chart .card-title',
  explorer: '.explorer-preview .card-title',
};
const ignoreDashboardError = () => { /* Dashboard controls show the failure next to the action. */ };

export function App() {
  const main = useRef<HTMLElement>(null);
  const [exampleLink] = useState(() => {
    try { return sessionStorage.getItem(EXAMPLE_LINK_KEY) === location.hash; } catch { return false; }
  });
  const exampleFocused = useRef(false);
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());
  const explorerFilterScope = useRef<{ fixed: GlobalFilters | null; effective: GlobalFilters } | null>(null);
  const routing = useNavigationState(catalogGearSource, explorerFilterScope);
  const { state: navigation, navigate, notice, dismissNotice, tabHref, configureDashboardRoutes } = routing;
  const { tab: activeTab } = navigation;
  const captureDay = useLocalDay(!!navigation.filters.datePreset);
  // Give current queries a fresh identity at midnight while keeping the URL relative.
  const filters = useMemo(() => captureDay ? { ...navigation.filters } : navigation.filters,
    [captureDay, navigation.filters]);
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
  const [dashboardManager, setDashboardManager] = useState<true | {
    chart: SavedChart; trigger?: HTMLElement; onSaved: (board: Dashboard) => void;
  }>();
  const firstChart = typeof dashboardManager === 'object' ? dashboardManager : undefined;
  const [dashboardCardDraft, setDashboardCardDraft] = useState<{
    title: string; config: ExplorerChartConfig; trigger: HTMLElement;
  } | null>(null);
  const [dashboardNotice, setDashboardNotice] = useState<{ boardId: string; boardName: string; panel: Element | null }>();
  useEffect(() => {
    const panel = dashboardNotice?.panel;
    if (!panel) return;
    // A toast scoped to a fullscreen card ends with that fullscreen session.
    const dismissIfClosed = () => {
      if (!panel.isConnected || !panel.classList.contains('is-fullscreen')) {
        setDashboardNotice(current => current === dashboardNotice ? undefined : current);
      }
    };
    const observer = new MutationObserver(dismissIfClosed);
    observer.observe(panel, { attributes: true, attributeFilter: ['class'] });
    for (let parent = panel.parentElement; parent; parent = parent.parentElement) {
      observer.observe(parent, { childList: true });
    }
    dismissIfClosed();
    return () => observer.disconnect();
  }, [dashboardNotice]);
  const [workspaceImport, setWorkspaceImport] = useState<WorkspaceImportRequest>();
  const [hasWorkspaceBackup, setHasWorkspaceBackup] = useState(() => {
    try { return localStorage.getItem(WORKSPACE_REPLACEMENT_BACKUP_KEY) !== null; } catch { return false; }
  });

  useEffect(() => {
    function updateBackup(event: StorageEvent) {
      if (event.key === WORKSPACE_REPLACEMENT_BACKUP_KEY) setHasWorkspaceBackup(event.newValue !== null);
    }
    window.addEventListener('storage', updateBackup);
    return () => window.removeEventListener('storage', updateBackup);
  }, []);
  const [preferredBoardId, setPreferredBoardId] = useState<string | undefined>(() => {
    try { return localStorage.getItem(LAST_DASHBOARD_KEY) ?? undefined; } catch { return undefined; }
  });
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
  const [nextCachedCatalog, setNextCachedCatalog] = useState<string | null>();
  useEffect(() => {
    setNextCachedCatalog(undefined);
    return subscribeSnapshotCacheChanges(setNextCachedCatalog);
  }, [catalog]);

  const routesReady = operation !== 'boot' && !(recovery?.source && !metadata);
  useLayoutEffect(() => {
    configureDashboardRoutes(dashboards, dashboardNavigation, routesReady);
  }, [configureDashboardRoutes, dashboards, dashboardNavigation, routesReady]);
  useEffect(() => {
    document.title = title + ' — LRStat';
  }, [title]);

  useEffect(() => {
    const activity = main.current;
    const selector = EXAMPLE_HEADINGS[activeTab];
    if (!exampleLink || exampleFocused.current || !isSampleCatalog || !activity || !selector) return;
    const showChart = () => {
      if (!focusChartHeading(activity.querySelector<HTMLElement>(selector))) return;
      exampleFocused.current = true;
      observer.disconnect();
      try { sessionStorage.removeItem(EXAMPLE_LINK_KEY); } catch { /* Storage is optional for linked examples. */ }
    };
    const observer = new MutationObserver(showChart);
    observer.observe(activity, { childList: true, subtree: true });
    showChart();
    return () => observer.disconnect();
  }, [activeTab, exampleLink, isSampleCatalog]);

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

  function requestWorkspaceImport(file: File, guard?: PublicationGuard): Promise<boolean> {
    return new Promise(finish => setWorkspaceImport({ file, guard, finish }));
  }

  function downloadWorkspaceBackup() {
    try {
      const backup = localStorage.getItem(WORKSPACE_REPLACEMENT_BACKUP_KEY);
      if (backup !== null) {
        exportWorkspaceJson(backup, WORKSPACE_BACKUP_FILENAME);
        return;
      }
      setHasWorkspaceBackup(false);
    } catch {
      alert('Could not read the workspace backup.');
    }
  }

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
    return updatePreferences({ dashboard: action, onError: ignoreDashboardError });
  }

  const createDashboardForChart: CreateDashboardForChart = (chart, trigger, onSaved) => {
    setDashboardManager({ chart, trigger, onSaved });
  };

  async function saveDashboardChart(destination: DashboardDestination, chart: SavedChart) {
    if ('boardId' in destination) {
      const saved = await editDashboard({ type: 'add-card', boardId: destination.boardId, card: chart });
      if (!saved) return undefined;
      rememberBoard(destination.boardId);
      return { id: destination.boardId, name: dashboards.find(board => board.id === destination.boardId)?.name ?? 'your dashboard' };
    }
    const board = createDashboard(destination.name, undefined, [chart]);
    const saved = await editDashboard({ type: 'create', board });
    if (!saved) return undefined;
    rememberBoard(board.id);
    return board;
  }

  function reportDashboardSave(board: Pick<Dashboard, 'id' | 'name'>) {
    setDashboardNotice({
      boardId: board.id,
      boardName: board.name,
      panel: dashboardCardDraft?.trigger?.closest('.card.is-fullscreen') ?? null,
    });
  }

  const handleCrossFilter = (patch: Partial<GlobalFilters>, options?: { keepCalendarPeriod?: boolean }) => {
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
      if ('cities' in patch) {
        next.citiesMatchNone = false;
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
    }, options);
  };

  const handleOpenInExplorer = (config: ExplorerChartConfig, bounds?: GpsViewportBounds | null) => {
    navigate({ tab: 'explorer', explorer: configureExplorer(config), explorerCamera: bounds, explorerSource: undefined });
  };
  const dashboard: DashboardProps = {
    filters, theme: resolvedTheme, onCrossFilter: handleCrossFilter, onOpenInExplorer: handleOpenInExplorer,
    viewSelections: navigation.viewSelections,
    onSelectView: (key, index) => navigate(s => ({ viewSelections: { ...s.viewSelections, [key]: index } })),
    onAddToDashboard: config => (title, trigger) => {
      setDashboardNotice(undefined);
      setDashboardCardDraft({ title, config: configureExplorer(config), trigger });
    },
  };

  const ratingsDistribution = {
    excludeUnrated: navigation.ratingsExcludeUnrated,
    onChangeExcludeUnrated: (checked: boolean) => navigate({ ratingsExcludeUnrated: checked || undefined }),
  };

  const cleanupPending = !!metadata && !!controls &&
    Object.values(controls.duckdbEngine.cleanupNeeds).some(ids => ids.size > 0);

  const savedDashboard = dashboards.find(board => board.id === dashboardNotice?.boardId);
  const savedDashboardTab = savedDashboard?.id as ActiveTab | undefined;
  const dashboardToast = dashboardNotice && (
    <InfoToast onDismiss={() => setDashboardNotice(undefined)}>
      <span className="dashboard-save-message" title={dashboardNotice.boardName}>
        Saved to {savedDashboardTab && savedDashboard ? (
          <a href={tabHref(savedDashboardTab)} onClick={event => {
            if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            setDashboardNotice(undefined);
            selectDashboard(savedDashboardTab);
          }}>{savedDashboard.name}</a>
        ) : dashboardNotice.boardName}.
      </span>
    </InfoToast>
  );

  return (
    <div className="app-shell">
      {/* The fullscreen panel can make this slot inert independently of the busy header. */}
      <div>
        <Header
          cleanupPending={cleanupPending}
          busy={operation !== null}
          activeTab={activeTab}
          tabHref={tabHref}
          onSelectTab={selectDashboard}
          pages={visiblePages}
          onOpenDashboardManager={() => setDashboardManager(true)}
          metadata={metadata}
          isSampleCatalog={isSampleCatalog}
          themePreference={workspace.theme}
          systemTheme={systemTheme}
          onChangeTheme={theme => updatePreferences({ theme })}
          onOpenImport={showImport}
          onCopyViewLink={() => {
            setDashboardNotice(undefined);
            setViewLinkOpen(true);
          }}
          onOpenCatalogInfo={() => setCatalogInfoOpen(true)}
          onDownloadParquet={() => void handleDownloadParquet()}
          onClearSnapshot={() => void handleClearCachedCatalog()}
          onExportWorkspace={() => void handleExportWorkspace()}
          onImportWorkspace={file => void requestWorkspaceImport(file)}
          onDownloadWorkspaceBackup={hasWorkspaceBackup ? downloadWorkspaceBackup : undefined}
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
      </div>

      <main ref={main} className="app-main" inert={operation === 'clear' || operation === 'workspace'}>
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
            {routing.restoredDashboard && (
              <button type="button" className="btn btn-sm" onClick={() => {
                if (routing.restoredDashboard) selectDashboard(routing.restoredDashboard);
              }}>Open restored dashboard</button>
            )}
            <button type="button" className="btn btn-sm" onClick={dismissNotice}>Dismiss</button>
          </div>
        )}
        {nextCachedCatalog !== undefined && metadata && !isSampleCatalog && (
          <div className="sample-banner" role="status">
            <span>
              This tab is using {metadata.sourceFileName || 'its open catalog'}.
              {nextCachedCatalog === null ? ' Another tab cleared the cache.'
                : ` The next reload will open ${nextCachedCatalog || 'the newly cached catalog'}.`}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setNextCachedCatalog(undefined)}>Dismiss</button>
          </div>
        )}
        {metadata && session.staleSavedFilters && (
          <div className="sample-banner" role="status">
            <span>Another tab updated Cleanup and saved filters. Reload to use the latest names and selections.</span>
            <button type="button" className="btn btn-sm" onClick={() => location.reload()}>Reload</button>
          </div>
        )}
        {activeTab === 'cleanup' && session.cleanupReceipt?.activeRepairSkipped && (
          <div className="sample-banner" role="status">The current view or selection changed. Your later filter choices were kept.</div>
        )}
        {session.filterUrlUpdateFailed && (
          <div className="sample-banner" role="status">
            <span>The workspace change took effect. The browser could not update the current filter URL. Open a dashboard to review your filters or apply a saved selection.</span>
            <button type="button" className="btn btn-sm" onClick={session.dismissFilterUrlNotice}>Dismiss</button>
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
              <div className="sample-banner sample-banner-session" role="region" aria-label="Sample catalog notice">
                <p className="sample-banner-text">
                  Temporary sample data.{' '}
                  {recovery
                    ? 'Workspace changes are temporary until you save the recovered workspace.'
                    : 'Dashboards, saved filters and cleanup rules stay in this browser.'}{' '}
                  <span id="exit-sample-destination">Exit to your cached catalog or Welcome.</span>
                </p>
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
                    aria-describedby="exit-sample-destination"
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
                {...ratingsDistribution}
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
                    {...ratingsDistribution}
                    cameraRate={navigation.cameraRate}
                    lensRate={navigation.lensRate}
                    cameraRateMinimum={navigation.cameraRateMinimum}
                    lensRateMinimum={navigation.lensRateMinimum}
                    onChangeCameraRate={cameraRate => navigate({ cameraRate })}
                    onChangeLensRate={lensRate => navigate({ lensRate })}
                    onChangeCameraRateMinimum={cameraRateMinimum => navigate({ cameraRateMinimum })}
                    onChangeLensRateMinimum={lensRateMinimum => navigate({ lensRateMinimum })}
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
                    key={navigation.explorerSource?.sessionId ?? (navigation.explorerSource
                      ? navigation.explorerSource.boardId + ':' + navigation.explorerSource.card.id : 'new')}
                    revision={revision}
                    camera={navigation.explorerCamera}
                    filterScope={explorerFilterScope}
                    onCrossFilter={handleCrossFilter}
                    filters={filters}
                    theme={resolvedTheme}
                    config={navigation.explorer}
                    edited={routing.isExplorerEdited(dashboards.flatMap(board => board.charts))}
                    dashboards={dashboards}
                    editTarget={navigation.explorerSource}
                    preferredBoardId={preferredBoardId}
                    onLoadPreset={handleOpenInExplorer}
                    onOpenDashboard={id => selectDashboard(id as ActiveTab)}
                    onChangeConfig={explorer => navigate({ explorer })}
                    onSaveChart={async (destination, chart) => {
                      const saved = await saveDashboardChart(destination, chart);
                      if (saved && !navigation.explorerSource) routing.markExplorerSaved(navigation.explorer);
                      return saved;
                    }}
                    onCreateDashboard={(chart, trigger, onSaved) => createDashboardForChart(chart, trigger, board => {
                      routing.markExplorerSaved(chart.config);
                      onSaved(board);
                    })}
                    onUpdateCard={async (boardId, cardId, patch) => {
                      const source = navigation.explorerSource;
                      if (!source || source.card.id !== cardId || source.boardId !== boardId) return false;
                      const expected = source.card;
                      let committed: SavedChart | undefined;
                      const saved = await editDashboard({
                        type: 'edit-cards', boardId, targetId: cardId, expected,
                        update: cards => cards.map(card => {
                          if (card.id !== cardId) return card;
                          if (('width' in patch && expected.width !== card.width) ||
                              ('height' in patch && (expected.height ?? 'half') !== (card.height ?? 'half'))) {
                            throw new Error(DASHBOARD_CHANGED);
                          }
                          committed = { ...card, ...patch };
                          return committed;
                        }),
                      });
                      if (saved && committed) routing.markExplorerSaved(patch.config, { source, card: committed, durable: !recovery });
                      return saved;
                    }}
                  />
                )}
                {activeDashboard && (
                  <CustomDashboardView
                    key={activeDashboard.id}
                    onCrossFilter={handleCrossFilter}
                    dashboard={activeDashboard}
                    dashboards={dashboards}
                    filters={filters}
                    theme={resolvedTheme}
                    onUpdateCharts={(update, targetId, expected) =>
                      editDashboard({ type: 'edit-cards', boardId: activeDashboard.id, targetId, expected, update })}
                    onTransferCard={(targetId, destinationId, copyId) =>
                      editDashboard({ type: 'transfer-card', boardId: activeDashboard.id, targetId, destinationId, copyId })}
                    onRemoveCard={card =>
                      editDashboard({ type: 'remove-card', boardId: activeDashboard.id, targetId: card.id, expected: card })}
                    removedCards={session.removedCards}
                    onRestoreCard={({ boardId, chart, followingIds }) =>
                      editDashboard({ type: 'restore-card', boardId, card: chart, followingIds })}
                    onEditInExplorer={(card, explorerCamera, draftConfig) => navigate({
                      tab: 'explorer', explorer: configureExplorer(draftConfig ?? card.config), explorerCamera,
                      explorerSource: { boardId: activeDashboard.id, card },
                    })}
                    onOpenExplorer={() => {
                      rememberBoard(activeDashboard.id);
                      navigate({ tab: 'explorer', explorerSource: undefined });
                    }}
                  />
                )}
                {activeTab === 'cleanup' && (
                  <CleanupManagerView
                    needs={controls.duckdbEngine.cleanupNeeds}
                    selectionFilters={{ active: filters, saved: workspace.savedSelections ?? [] }}
                    field={navigation.cleanup}
                    onChangeField={cleanup => navigate({ cleanup })}
                    key={session.workspaceGeneration}
                    rules={workspace.cleanupRules}
                    cleanupVersion={revision}
                    lensReview={{
                      snapshotId, catalogId: metadata.catalogId, profiles: workspace.lensProfiles ?? [], lensReceipt: session.lensReceipt,
                      specifications: workspace.lensSpecs ?? [], onChangeSpecs: session.changeLensSpecs,
                      defaultName: metadata.sourceFileName || 'My lenses', onChange: session.changeLensProfile,
                      scanAt: catalog?.scanAt, itemCount: metadata.totalRows,
                      ...lensReviewState,
                    }}
                    onChangeRules={session.changeRules}
                    checkFilterMatches={session.checkFilterMatches}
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

      {dashboardNotice?.panel ? createPortal(dashboardToast, dashboardNotice.panel) : dashboardToast}

      {dashboardManager && (
        <Suspense fallback={null}>
          <DashboardManager pages={pages} dashboards={dashboards} navigation={dashboardNavigation}
            onUpdate={async (dashboard, onError) => {
              const saved = await updatePreferences({ dashboard, onError });
              if (saved && dashboard.type === 'create') rememberBoard(dashboard.board.id);
              return saved;
            }}
            firstChart={firstChart && { ...firstChart, onSaved: board => {
              setDashboardManager(undefined);
              firstChart.onSaved(board);
            } }}
            onOpenDashboard={tab => {
              setDashboardManager(undefined);
              selectDashboard(tab);
            }}
            onClose={() => setDashboardManager(undefined)}
          />
        </Suspense>
      )}
      {dashboardCardDraft && (
        <Suspense fallback={null}>
          <AddChartToDashboardDialog draft={dashboardCardDraft} filters={filters}
            dashboards={dashboards} preferredBoardId={preferredBoardId}
            onSaveChart={async (destination, chart) => {
              const saved = await saveDashboardChart(destination, chart);
              if (saved) reportDashboardSave(saved);
              return Boolean(saved);
            }}
            onCreateDashboard={(chart, trigger, onSaved) => createDashboardForChart(chart, trigger, board => {
              reportDashboardSave(board);
              onSaved(board);
            })}
            onDismiss={() => setDashboardCardDraft(null)}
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
        hasOpenCatalog={Boolean(catalog)}
      />

      {viewLinkOpen && controls && (
        <controls.ViewLinkDialog
          state={activeTab === 'explorer' && explorerFilterScope.current?.fixed
            ? { ...navigation, filters: explorerFilterScope.current.effective } : navigation}
          catalogName={isSampleCatalog ? 'the sample catalog' : metadata?.sourceFileName || 'the catalog open in this tab'}
          onClose={() => setViewLinkOpen(false)}
        />
      )}
      {selectionDialog === 'saved' && metadata && controls && (
        <controls.SavedFiltersDialog
          selections={workspace.savedSelections ?? []}
          currentFilters={filters}
          onUpdate={(savedSelections, targetSelection, onError) => updatePreferences({ savedSelections, targetSelection, onError })}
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
          onLoadWorkspaceFile={requestWorkspaceImport}
        />
      )}

      {workspaceImport && (
        <Suspense fallback={null}>
          <WorkspaceImportDialog request={workspaceImport} prepare={session.prepareWorkspaceImport}
            replace={session.importWorkspace}
            onClose={() => {
              workspaceImport.finish(false);
              setWorkspaceImport(current => current === workspaceImport ? undefined : current);
            }}
            onReplaced={preview => {
              if (!preview.temporary) setHasWorkspaceBackup(true);
              workspaceImport.finish(true);
            }}
          />
        </Suspense>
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
