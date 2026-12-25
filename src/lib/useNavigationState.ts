import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dashboard, DashboardNavigation, SavedChart } from '../types/photo';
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
  switch (incoming.tab) {
    case 'overview': next.yearCameraMode = incoming.yearCameraMode; break;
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

function readExplorerSource(value: unknown): NavigationState['explorerSource'] {
  const source = value as NavigationState['explorerSource'];
  if (typeof source?.boardId !== 'string' || typeof source.card?.id !== 'string' ||
      typeof source.card.title !== 'string' || !source.card.config) return undefined;
  return source;
}

export function useNavigationState(source: { readonly gearBrands: GearBrands }) {
  const [{ state: initial, warning, explicitPage }] = useState(() => {
    const incoming = parseUrlState(location.hash);
    if (incoming.state.tab === 'explorer') {
      incoming.state.explorerSource = readExplorerSource(history.state?.explorerSource);
    }
    return incoming;
  });
  const [state, setState] = useState(initial);
  // Explorer unmounts on a visit to another dashboard. Remember the
  // original panel for the same lifetime as the editable configuration.
  const [explorerBase, setExplorerBase] = useState(() => typeof history.state?.draftBase === 'string'
    ? history.state.draftBase : explorerPanelKey(initial.explorer));
  const requestedBoard = useRef(dashboardRequest(history.state?.requestedBoard));
  const [notice, setNotice] = useState(requestedBoard.current ? MISSING_DASHBOARD : warning ? INVALID_LINK : '');
  const [restoredDashboard, setRestoredDashboard] = useState<ActiveTab>();
  const current = useRef(initial);
  const catalog = useRef('');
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
    const next = compact(current.current);
    if (next === current.current) return;
    history.replaceState(history.state, '', href(next, explicitOverview.current));
    current.current = next;
    setState(next);
  }

  // Keep writes outside React updaters. Updates in one event see the last
  // committed action, even when the corresponding render is still pending.
  const navigate = useCallback((change: Patch) => {
    const prev = current.current;
    const patch = typeof change === 'function' ? change(prev) : change;
    const next = compact({ ...prev, ...patch });
    if (next.tab !== 'explorer') next.explorerCamera = undefined;
    // Opening a chart supplies both the destination and a complete panel.
    // Edits supply just the new config and keep the original comparison.
    const opening = patch.tab === 'explorer' && patch.explorer !== undefined;
    const key = next.tab === 'explorer' ? explorerPanelKey(next.explorer) : explorerBase;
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
        setExplorerBase(key);
        history.replaceState({ ...history.state, draftBase: undefined, explorerSource }, '', url);
        current.current = next;
        setState(next);
      }
      return;
    }
    if (opening) setExplorerBase(key);
    // Back can revisit an edited panel after a preset replaced it. Keep
    // its comparison local to this entry, outside shared links.
    const draftBase = !opening && key !== explorerBase ? explorerBase : undefined;
    history.pushState({ lrstat: catalog.current, draftBase, explorerSource, requestedBoard: requestedBoard.current }, '', url);
    current.current = next;
    setState(next);
    if (!requestedBoard.current) setNotice('');
  }, [compact, explorerBase]);

  function markExplorerSaved(saved: NavigationState['explorer'], updatedCard?: SavedChart) {
    // A queued save can settle after a preset change or a history visit.
    if (current.current.tab !== 'explorer' || current.current.explorer !== saved) return;
    const previous = current.current;
    const explorerSource = updatedCard && previous.explorerSource
      ? { boardId: previous.explorerSource.boardId, card: updatedCard }
      : previous.explorerSource;
    if (explorerSource !== previous.explorerSource) {
      const next = { ...previous, explorerSource };
      current.current = next;
      setState(next);
    }
    setExplorerBase(explorerPanelKey(previous.explorer));
    history.replaceState({ ...history.state, draftBase: undefined, explorerSource }, '', location.href);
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
      draftBase: reset || stale ? undefined : history.state?.draftBase,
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
      const stale = catalog.current && history.state?.lrstat && history.state.lrstat !== catalog.current;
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
      const requested = dashboardRequest(missing ? originalTab : history.state?.requestedBoard);
      const restored = requested && routes.current.boardIds.has(requested) ? requested : undefined;
      requestedBoard.current = requested;
      setRestoredDashboard(restored);
      setNotice(requested ? restored ? RESTORED_DASHBOARD : MISSING_DASHBOARD
        : incoming.warning ? INVALID_LINK : stale ? CHANGED_CATALOG : '');
      landingRequested.current = false;
      explicitOverview.current = incoming.explicitPage && tab === 'overview';
      const explorerSource = tab === 'explorer' && !stale ? readExplorerSource(history.state?.explorerSource) : undefined;
      const next = restore(current.current, compact({ ...incoming.state, tab, explorerSource }));
      const draftBase = !stale && typeof history.state?.draftBase === 'string' ? history.state.draftBase : undefined;
      if (next.tab === 'explorer') {
        setExplorerBase(draftBase ?? explorerPanelKey(next.explorer));
      }
      current.current = next;
      setState(next);
      const canonical = href(next, explicitOverview.current);
      if (location.href !== canonical || !history.state?.lrstat) {
        history.replaceState({ lrstat: catalog.current, draftBase, explorerSource, requestedBoard: requested }, '', canonical);
      }
    }
    window.addEventListener('popstate', readLocation);
    window.addEventListener('hashchange', readLocation);
    return () => {
      window.removeEventListener('popstate', readLocation);
      window.removeEventListener('hashchange', readLocation);
    };
  }, [compact]);

  // History entries from before a save still carry their draft comparison.
  // Check the current board so a reload or a later deletion is reflected too.
  function isExplorerEdited(charts: readonly SavedChart[]) {
    const key = explorerPanelKey(state.explorer);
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
    state, navigate, bindCatalog, refreshGear, configureDashboardRoutes, notice, restoredDashboard, dismissNotice,
    isExplorerEdited,
    markExplorerSaved,
    tabHref: (tab: ActiveTab) => href({ ...state, tab }, true),
  };
}
