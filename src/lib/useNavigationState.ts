import { readCardFilters, resolveCardFilters } from './cardFilters';
import { refitExplorerCalendars } from './chartViews';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dashboard, DashboardNavigation, GlobalFilters, SavedChart } from '../types/photo';
import { CUSTOM_DASHBOARD_ID, isNamedDashboardId } from './dashboards';
import { compactGearFilters, type GearBrands } from './gearBrands';
import {
  createNavigation, dashboardKeys, explorerPanelKey, filterKey, formatHash, parseUrlState,
  type ActiveTab, type NavigationState,
} from './urlState';

const historyHashOptions = { markUnavailable: true };

function href(state: NavigationState, explicitOverview = false) {
  const url = new URL(window.location.href);
  url.hash = formatHash(state, { ...historyHashOptions, explicitOverview });
  return url.href;
}

// The fragment is authoritative for the active tab. Other tabs can remember
// their last configuration during this session without bloating copied links.
function restore(previous: NavigationState, incoming: NavigationState): NavigationState {
  const next = { ...previous, tab: incoming.tab, sample: incoming.sample };
  next.viewSelections = { ...previous.viewSelections };
  for (const key of dashboardKeys(incoming.tab)) {
    next.viewSelections[key] = incoming.viewSelections[key] ?? 0;
  }
  if (filterKey(previous.filters) !== filterKey(incoming.filters)) {
    next.filters = incoming.filters;
  }
  if (incoming.tab === 'overview' || incoming.tab === 'culling') {
    next.ratingsExcludeUnrated = incoming.ratingsExcludeUnrated;
  }
  switch (incoming.tab) {
    case 'overview':
      next.yearCameraMode = incoming.yearCameraMode;
      break;
    case 'explorer':
      next.explorer = incoming.explorer;
      next.explorerCamera = undefined;
      next.explorerSource = incoming.explorerSource;
      break;
    case 'travel': next.travel = incoming.travel; break;
    case 'gear': next.gear = incoming.gear; break;
    case 'cleanup': next.cleanup = incoming.cleanup; break;
    case 'develop': next.timelineMode = incoming.timelineMode; break;
    case 'culling':
      next.cameraRate = incoming.cameraRate;
      next.lensRate = incoming.lensRate;
      next.cameraRateMinimum = incoming.cameraRateMinimum;
      next.lensRateMinimum = incoming.lensRateMinimum;
      break;
  }
  return next;
}

type Patch = Partial<NavigationState> | ((state: NavigationState) => Partial<NavigationState>);
const INVALID_LINK = 'Some link settings were invalid or unsupported. Check the filters and chart before using these results.';
const CHANGED_CATALOG = 'This history entry used a different catalog. Its filters now apply to the current catalog.';
const MISSING_DASHBOARD = 'This dashboard is no longer available in this workspace. Your home dashboard is open.';
const RESTORED_DASHBOARD = 'The requested dashboard is available in this workspace.';

function dashboardRequest(value: unknown): ActiveTab | undefined {
  return value === CUSTOM_DASHBOARD_ID || isNamedDashboardId(value) ? value : undefined;
}

interface DashboardRoutes {
  home: ActiveTab;
  boardIds: ReadonlySet<string>;
  ready: boolean;
}

function resolvePage(tab: ActiveTab, routes: DashboardRoutes, useHome = false): ActiveTab {
  if (useHome) return routes.home;
  const isBoard = tab === CUSTOM_DASHBOARD_ID || isNamedDashboardId(tab);
  return isBoard && routes.ready && !routes.boardIds.has(tab) ? routes.home : tab;
}

type ExplorerSource = NonNullable<NavigationState['explorerSource']>;
type ExplorerSaveReceipt = { catalogId: string; source: ExplorerSource };
const EXPLORER_RECEIPTS_KEY = 'lrstat:explorer-edit-receipts';
const MAX_EXPLORER_RECEIPTS = 32;

function readExplorerSource(value: unknown): ExplorerSource | undefined {
  const source = value as ExplorerSource | undefined;
  if (typeof source?.boardId !== 'string' || typeof source.card?.id !== 'string' ||
      typeof source.card.title !== 'string' || !source.card.config ||
      (source.card.fixedFilterKey !== undefined && !readCardFilters(source.card.fixedFilterKey))) return undefined;
  return source;
}

function readExplorerReceipts(): ExplorerSaveReceipt[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(EXPLORER_RECEIPTS_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.slice(0, MAX_EXPLORER_RECEIPTS).flatMap(item => {
      const source = readExplorerSource(item?.source);
      const catalogId: unknown = item?.catalogId;
      return typeof catalogId === 'string' && source?.sessionId && Number.isSafeInteger(source.saveSequence)
        ? [{ catalogId, source }] : [];
    });
  } catch {
    return [];
  }
}

function keepExplorerReceipt(receipts: ExplorerSaveReceipt[], latest: ExplorerSaveReceipt) {
  return [latest, ...receipts.filter(item => item.source.sessionId !== latest.source.sessionId)]
    .slice(0, MAX_EXPLORER_RECEIPTS);
}

function reconcileExplorerSource(
  source: ExplorerSource | undefined, catalogId: unknown, known: ExplorerSaveReceipt[] = [],
) {
  if (!source?.sessionId || typeof catalogId !== 'string') return source;
  const matches = (item: ExplorerSaveReceipt) => item.catalogId === catalogId &&
    item.source.sessionId === source.sessionId && item.source.boardId === source.boardId &&
    item.source.card.id === source.card.id;
  const ownSave = (known.find(matches) ?? readExplorerReceipts().find(matches))?.source;
  // Visited entries can already know a newer save than our optional cache.
  return ownSave && (ownSave.saveSequence ?? 0) > (source.saveSequence ?? 0) ? ownSave : source;
}

function historyDraftBase(state: NavigationState, previous: unknown) {
  if (state.tab === 'explorer' && state.explorerSource) {
    const base = explorerPanelKey(state.explorerSource.card.config);
    return base === explorerPanelKey(state.explorer) ? undefined : base;
  }
  return typeof previous === 'string' ? previous : undefined;
}

export function useNavigationState(
  source: { readonly gearBrands: GearBrands },
  explorerFilterScope: { current: { fixed: GlobalFilters | null } | null },
) {
  const [{ state: initial, warning, explicitPage }] = useState(() => {
    const incoming = parseUrlState(location.hash);
    if (incoming.state.tab === 'explorer') {
      const entry = history.state;
      incoming.state.explorerSource = reconcileExplorerSource(readExplorerSource(entry?.explorerSource), entry?.lrstat);
    }
    return incoming;
  });
  const [state, setState] = useState(initial);
  // Explorer unmounts on a visit to another dashboard. Remember the
  // original panel for the same lifetime as the editable configuration.
  const [explorerBase, setExplorerBase] = useState(() =>
    historyDraftBase(initial, history.state?.draftBase) ?? explorerPanelKey(initial.explorer));
  const requestedBoard = useRef(dashboardRequest(history.state?.requestedBoard));
  const [notice, setNotice] = useState(requestedBoard.current ? MISSING_DASHBOARD : warning ? INVALID_LINK : '');
  const [restoredDashboard, setRestoredDashboard] = useState<ActiveTab>();
  const current = useRef(initial);
  const catalog = useRef('');
  const savedCardEdits = useRef<ExplorerSaveReceipt[]>([]);
  const routes = useRef<DashboardRoutes>({ home: 'overview', boardIds: new Set(), ready: false });
  const landingRequested = useRef(!explicitPage);
  const explicitOverview = useRef(explicitPage && initial.tab === 'overview');

  // The catalog can change after boot. Resolve membership against its
  // committed cleanup rules before generating any links or history entries.
  const compact = useCallback((next: NavigationState) => {
    const filters = compactGearFilters(next.filters, source.gearBrands);
    return filters === next.filters ? next : { ...next, filters };
  }, [source]);

  function refreshGear() {
    try {
      const next = compact(current.current);
      return next === current.current || replaceFilters(next.filters);
    } catch {
      return false;
    }
  }

  function replaceFilters(filters: NavigationState['filters']) {
    const next = { ...current.current, filters };
    try {
      history.replaceState(history.state, '', href(next, explicitOverview.current));
    } catch {
      // Cleanup may already have committed. Leave the navigation and its
      // URL paired and let the caller report the skipped filter update.
      return false;
    }
    current.current = next;
    setState(next);
    return true;
  }

  function captureFilterEntry() {
    const entry = current.current;
    const url = location.href;
    // Check the URL as well, in case the history event is still queued.
    return () => current.current === entry && location.href === url;
  }

  // Keep writes outside React updaters. Updates in one event see the last
  // committed action, even when the corresponding render is still pending.
  const navigate = useCallback((change: Patch, options?: { keepCalendarPeriod?: boolean }) => {
    const prev = current.current;
    const patch = typeof change === 'function' ? change(prev) : change;
    const next = compact({ ...prev, ...patch });
    if (next.tab !== 'explorer') next.explorerCamera = undefined;
    // Opening a chart supplies both the destination and a complete panel.
    // Edits supply just the new config and keep the original comparison.
    const opening = patch.tab === 'explorer' && patch.explorer !== undefined;
    if (!opening && next.filters !== prev.filters) {
      const refitted = refitExplorerCalendars(next.explorer, prev.tab === 'explorer' && options?.keepCalendarPeriod);
      if (refitted !== next.explorer) {
        const scope = explorerFilterScope.current;
        const fixed = scope ? scope.fixed : readCardFilters(prev.explorerSource?.card.fixedFilterKey);
        if (filterKey(resolveCardFilters(next.filters, fixed)) !== filterKey(resolveCardFilters(prev.filters, fixed))) {
          next.explorer = refitted;
        }
      }
    }
    if (opening && next.explorerSource) {
      next.explorerSource = { ...next.explorerSource, sessionId: crypto.randomUUID(), saveSequence: undefined };
    }
    const key = next.tab === 'explorer' ? explorerPanelKey(next.explorer) : explorerBase;
    const base = opening
      ? next.explorerSource ? explorerPanelKey(next.explorerSource.card.config) : key
      : explorerBase;
    const draftBase = key !== base ? base : undefined;
    landingRequested.current = false;
    if (patch.tab) {
      explicitOverview.current = patch.tab === 'overview';
      if (requestedBoard.current) {
        requestedBoard.current = undefined;
        setRestoredDashboard(undefined);
        setNotice('');
        history.replaceState({ ...history.state, requestedBoard: undefined }, '', location.href);
      }
    }
    const url = href(next, explicitOverview.current);
    const explorerSource = next.tab === 'explorer' ? next.explorerSource : undefined;
    if (url === location.href) {
      if (opening) {
        setExplorerBase(base);
        history.replaceState({ ...history.state, draftBase, explorerSource }, '', url);
        current.current = next;
        setState(next);
      }
      return;
    }
    if (opening) setExplorerBase(base);
    // Back can revisit an edited panel after a preset replaced it. Keep
    // its comparison local to this entry, outside shared links.
    history.pushState({ lrstat: catalog.current, draftBase, explorerSource, requestedBoard: requestedBoard.current }, '', url);
    current.current = next;
    setState(next);
    if (!requestedBoard.current) setNotice('');
  }, [compact, explorerBase, explorerFilterScope]);

  function markExplorerSaved(saved: NavigationState['explorer'], edit?: {
    source: ExplorerSource;
    card: SavedChart;
    durable: boolean;
  }) {
    const previous = current.current;
    const { source, card, durable } = edit ?? {};
    let committedSource = source && card ? { ...source, card } : undefined;
    if (source?.sessionId && committedSource) {
      const earlier = reconcileExplorerSource(source, catalog.current, savedCardEdits.current);
      committedSource = { ...committedSource, saveSequence: (earlier?.saveSequence ?? 0) + 1 };
      const receipt = { catalogId: catalog.current, source: committedSource };
      savedCardEdits.current = keepExplorerReceipt(savedCardEdits.current, receipt);
      // Reload can revisit entries this document never updated. Only this
      // tab's own durable saves may advance their expected card.
      if (durable) {
        try {
          const recent = keepExplorerReceipt(readExplorerReceipts(), receipt);
          sessionStorage.setItem(EXPLORER_RECEIPTS_KEY, JSON.stringify(recent));
        } catch { /* Visited history entries still carry the receipt. */ }
      }
    }
    if (previous.tab !== 'explorer' && !card) return;
    const sameSource = source?.sessionId
      ? previous.explorerSource?.sessionId === source.sessionId : previous.explorerSource === source;
    if (!sameSource || (!card && previous.explorer !== saved)) return;

    const explorerSource = committedSource ?? previous.explorerSource;
    const base = explorerPanelKey(card?.config ?? saved);
    const draftBase = explorerPanelKey(previous.explorer) === base ? undefined : base;
    if (explorerSource !== previous.explorerSource) {
      const next = { ...previous, explorerSource };
      current.current = next;
      setState(next);
    }
    setExplorerBase(base);
    if (previous.tab === 'explorer') {
      history.replaceState({ ...history.state, draftBase, explorerSource }, '', location.href);
    }
  }

  // Called only after the worker and cache have been published. The fingerprint
  // can identify a stale history entry locally but never belongs in a URL.
  const bindCatalog = useCallback((id: string, action: 'restore' | 'first' | 'replace' | 'sample' | 'clear') => {
    const stale = action === 'restore' && id && history.state?.lrstat && history.state.lrstat !== id;
    if (stale) {
      setNotice(CHANGED_CATALOG);
    }
    const reset = action === 'replace' || action === 'clear';
    const next = reset
      ? { ...createNavigation(), tab: routes.current.home }
      : compact({
        ...current.current,
        sample: action === 'sample',
        explorerSource: stale ? undefined : current.current.explorerSource,
      });
    if (reset) {
      explicitOverview.current = false;
      setExplorerBase(explorerPanelKey(next.explorer));
      requestedBoard.current = undefined;
      setRestoredDashboard(undefined);
      setNotice('');
    }
    catalog.current = id;
    history.replaceState({
      lrstat: id,
      requestedBoard: requestedBoard.current,
      draftBase: reset || stale ? undefined : historyDraftBase(next, history.state?.draftBase),
      explorerSource: next.tab === 'explorer' ? next.explorerSource : undefined,
    }, '', href(next, explicitOverview.current));
    current.current = next;
    setState(next);
  }, [compact]);

  const configureDashboardRoutes = useCallback((
    dashboards: readonly Dashboard[], { home }: DashboardNavigation, ready: boolean,
  ) => {
    const pages = { home: home as ActiveTab, boardIds: new Set(dashboards.map(board => board.id)), ready };
    routes.current = pages;
    const previous = current.current;
    const useHome = landingRequested.current;
    const tab = resolvePage(previous.tab, pages, useHome);
    landingRequested.current = false;
    if (tab !== previous.tab && !useHome) requestedBoard.current = dashboardRequest(previous.tab);
    if (requestedBoard.current && ready) {
      const restored = pages.boardIds.has(requestedBoard.current) ? requestedBoard.current : undefined;
      setRestoredDashboard(restored);
      setNotice(restored ? RESTORED_DASHBOARD : MISSING_DASHBOARD);
    }
    if (tab === previous.tab) return;
    explicitOverview.current = tab === 'overview' && !useHome;
    const next = { ...previous, tab };
    history.replaceState({ ...history.state, explorerSource: undefined, draftBase: undefined,
      requestedBoard: requestedBoard.current }, '', href(next, explicitOverview.current));
    current.current = next;
    setState(next);
  }, []);

  useEffect(() => {
    const initialUrl = href(current.current, explicitOverview.current);
    if (location.href !== initialUrl) history.replaceState(history.state, '', initialUrl);
    function readLocation(event: Event) {
      // A traversal can emit both events. Two different catalogs can have
      // identical fragments, so check the entry even when the hash is equal.
      const entry = history.state;
      const stale = catalog.current && entry?.lrstat && entry.lrstat !== catalog.current;
      if (event.type === 'hashchange' && location.href === href(current.current, explicitOverview.current)) return;
      const incoming = parseUrlState(location.hash);
      if (incoming.state.sample !== current.current.sample) {
        // Crossing the sample boundary needs a different DuckDB session.
        // Reuse the ordinary boot path, which never caches the sample.
        location.reload();
        return;
      }
      const originalTab = incoming.state.tab;
      const tab = resolvePage(originalTab, routes.current, !incoming.explicitPage);
      const missing = incoming.explicitPage && tab !== originalTab;
      const requested = dashboardRequest(missing ? originalTab : entry?.requestedBoard);
      const restored = requested && routes.current.boardIds.has(requested) ? requested : undefined;
      requestedBoard.current = requested;
      setRestoredDashboard(restored);
      setNotice(requested ? restored ? RESTORED_DASHBOARD : MISSING_DASHBOARD
        : incoming.warning ? INVALID_LINK : stale ? CHANGED_CATALOG : '');
      landingRequested.current = false;
      explicitOverview.current = incoming.explicitPage && tab === 'overview';
      const storedSource = tab === 'explorer' && !stale ? readExplorerSource(entry?.explorerSource) : undefined;
      const explorerSource = reconcileExplorerSource(storedSource, catalog.current, savedCardEdits.current);
      const next = restore(current.current, compact({ ...incoming.state, tab, explorerSource }));
      const draftBase = historyDraftBase(next, stale ? undefined : entry?.draftBase);
      if (next.tab === 'explorer') {
        setExplorerBase(draftBase ?? explorerPanelKey(next.explorer));
      }
      current.current = next;
      setState(next);
      const canonical = href(next, explicitOverview.current);
      const reconciled = explorerSource && (explorerSource !== storedSource || draftBase !== entry?.draftBase);
      if (location.href !== canonical || !entry?.lrstat || reconciled) {
        history.replaceState({ ...entry, lrstat: catalog.current, draftBase, explorerSource, requestedBoard: requested }, '', canonical);
      }
    }
    window.addEventListener('popstate', readLocation);
    window.addEventListener('hashchange', readLocation);
    return () => {
      window.removeEventListener('popstate', readLocation);
      window.removeEventListener('hashchange', readLocation);
    };
  }, [compact]);

  // A dashboard edit compares with its own committed card. Standalone
  // history entries can check whether their draft still matches a saved card.
  function isExplorerEdited(charts: readonly SavedChart[]) {
    const key = explorerPanelKey(state.explorer);
    if (state.explorerSource) return key !== explorerPanelKey(state.explorerSource.card.config);
    return key !== explorerBase && !charts.some(chart => explorerPanelKey(chart.config) === key);
  }

  function dismissNotice() {
    if (requestedBoard.current) {
      requestedBoard.current = undefined;
      setRestoredDashboard(undefined);
      history.replaceState({ ...history.state, requestedBoard: undefined }, '', location.href);
    }
    setNotice('');
  }

  return {
    state, navigate, bindCatalog, refreshGear, replaceFilters, captureFilterEntry, getFilters: () => current.current.filters,
    configureDashboardRoutes, notice, restoredDashboard, dismissNotice,
    isExplorerEdited,
    markExplorerSaved,
    tabHref: (tab: ActiveTab) => href({ ...state, tab }, true),
  };
}
