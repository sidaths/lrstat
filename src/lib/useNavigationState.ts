import { useCallback, useEffect, useRef, useState } from 'react';
import type { SavedChart } from '../types/photo';
import { compactGearFilters, type GearBrands } from './gearBrands';
import {
  createNavigation, dashboardKeys, explorerPanelKey, filterKey, formatHash, parseUrlState, TAB_TITLES,
  type ActiveTab, type NavigationState,
} from './urlState';

const historyHashOptions = { markUnavailable: true };

function href(state: NavigationState) {
  const url = new URL(window.location.href);
  url.hash = formatHash(state, historyHashOptions);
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

export function useNavigationState(source: { readonly gearBrands: GearBrands }) {
  const [{ state: initial, warning }] = useState(() => parseUrlState(location.hash));
  const [state, setState] = useState(initial);
  // Explorer unmounts on a visit to another dashboard. Remember the
  // original panel for the same lifetime as the editable configuration.
  const [explorerBase, setExplorerBase] = useState(() => explorerPanelKey(initial.explorer));
  const [lensReport, setLensReport] = useState<string>();
  const [notice, setNotice] = useState(warning ? INVALID_LINK : '');
  const current = useRef(initial);
  const catalog = useRef('');

  // The catalog can change after boot. Resolve membership against its
  // committed cleanup rules before generating any links or history entries.
  const compact = useCallback((next: NavigationState) => {
    const filters = compactGearFilters(next.filters, source.gearBrands);
    return filters === next.filters ? next : { ...next, filters };
  }, [source]);

  function refreshGear() {
    const next = compact(current.current);
    if (next === current.current) return;
    history.replaceState(history.state, '', href(next));
    current.current = next;
    setState(next);
  }

  // Keep writes outside React updaters. Updates in one event see the last
  // committed action, even when the corresponding render is still pending.
  const navigate = useCallback((change: Patch, report?: string) => {
    const prev = current.current;
    const patch = typeof change === 'function' ? change(prev) : change;
    const next = compact({ ...prev, ...patch });
    if (next.tab !== 'explorer') next.explorerCamera = undefined;
    // Opening a chart supplies both the destination and a complete panel.
    // Edits supply just the new config and keep the original comparison.
    const opening = patch.tab === 'explorer' && patch.explorer !== undefined;
    const key = next.tab === 'explorer' ? explorerPanelKey(next.explorer) : explorerBase;
    const url = href(next);
    if (url === location.href && report === history.state?.lensReport) {
      if (opening) {
        setExplorerBase(key);
        history.replaceState({ ...history.state, draftBase: undefined }, '', url);
        current.current = next;
        setState(next);
      }
      return;
    }
    if (opening) setExplorerBase(key);
    // Back can revisit an edited panel after a preset replaced it. Keep
    // its comparison local to this entry, outside shared links.
    const draftBase = !opening && key !== explorerBase ? explorerBase : undefined;
    history.pushState({ lrstat: catalog.current, lensReport: report, draftBase }, '', url);
    current.current = next;
    setState(next);
    setLensReport(report);
    setNotice('');
  }, [compact, explorerBase]);

  function markExplorerSaved(saved: NavigationState['explorer']) {
    // A queued save can settle after a preset change or a history visit.
    if (current.current.tab !== 'explorer' || current.current.explorer !== saved) return;
    setExplorerBase(explorerPanelKey(current.current.explorer));
    history.replaceState({ ...history.state, draftBase: undefined }, '', location.href);
  }

  // Called only after the worker and cache have been published. The fingerprint
  // can identify a stale history entry locally but never belongs in a URL.
  const bindCatalog = useCallback((id: string, action: 'restore' | 'first' | 'replace' | 'sample' | 'clear') => {
    if (action === 'restore' && id && history.state?.lrstat && history.state.lrstat !== id) {
      setNotice(CHANGED_CATALOG);
    }
    const next = action === 'replace' || action === 'clear'
      ? createNavigation()
      : compact({ ...current.current, sample: action === 'sample' });
    const savedReport = (action === 'restore' || action === 'sample') && id &&
      history.state?.lrstat === id && next.tab === 'cleanup' && next.cleanup === 'lens'
      ? history.state.lensReport : undefined;
    const report = typeof savedReport === 'string' ? savedReport : undefined;
    if (action === 'replace' || action === 'clear') {
      setExplorerBase(explorerPanelKey(next.explorer));
      setNotice('');
    }
    catalog.current = id;
    history.replaceState({ lrstat: id, lensReport: report }, '', href(next));
    current.current = next;
    setState(next);
    setLensReport(report);
  }, [compact]);

  useEffect(() => {
    document.title = TAB_TITLES[state.tab] + ' — LRStat';
  }, [state.tab]);

  useEffect(() => {
    const initialUrl = href(current.current);
    if (location.href !== initialUrl) history.replaceState(history.state, '', initialUrl);
    function readLocation(event: Event) {
      // A traversal can emit both events. Two different catalogs can have
      // identical fragments, so check the entry even when the hash is equal.
      const stale = catalog.current && history.state?.lrstat && history.state.lrstat !== catalog.current;
      const report = catalog.current && history.state?.lrstat === catalog.current
        ? history.state?.lensReport : undefined;
      setLensReport(typeof report === 'string' ? report : undefined);
      if (event.type === 'hashchange' && location.hash === formatHash(current.current, historyHashOptions)) return;
      const incoming = parseUrlState(location.hash);
      if (incoming.state.sample !== current.current.sample) {
        // Crossing the sample boundary needs a different DuckDB session.
        // Reuse the ordinary boot path, which never caches the sample.
        location.reload();
        return;
      }
      setNotice(incoming.warning ? INVALID_LINK : stale ? CHANGED_CATALOG : '');
      const next = restore(current.current, compact(incoming.state));
      const draftBase = !stale && typeof history.state?.draftBase === 'string' ? history.state.draftBase : undefined;
      if (next.tab === 'explorer') {
        setExplorerBase(draftBase ?? explorerPanelKey(next.explorer));
      }
      current.current = next;
      setState(next);
      const canonical = href(next);
      if (location.href !== canonical || !history.state?.lrstat) {
        history.replaceState({ lrstat: catalog.current, lensReport: stale ? undefined : report, draftBase }, '', canonical);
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

  return {
    state, navigate, bindCatalog, refreshGear, lensReport, notice, dismissNotice: () => setNotice(''),
    isExplorerEdited,
    markExplorerSaved,
    tabHref: (tab: ActiveTab) => href({ ...state, tab }),
  };
}
