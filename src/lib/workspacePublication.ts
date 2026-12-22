import type { CleanupRules, SavedChart, SavedSelection, WorkspaceConfig } from '../types/photo';
import { selectChartView } from './chartViews';
import { WORKSPACE_STORAGE_KEY } from './theme';
import { restoreWorkspace, WORKSPACE_VERSION } from './workspaceStore';

const changed = 'The saved workspace changed in another tab. Keep a copy of your edits and reload before retrying.';
const unavailable = 'Could not save the workspace. Check available browser storage.';

// public/workspace-lock.js is also used by the standalone theme switch.
declare global {
  interface Window {
    withWorkspaceLock<T>(action: () => T | Promise<T>): Promise<T>;
  }
}

export async function withWorkspaceLock<T>(action: () => T | Promise<T>): Promise<T> {
  if (!window.withWorkspaceLock) throw new Error('Reload LRStat before saving changes.');
  return window.withWorkspaceLock(action);
}

function checkBase(expected: unknown, current: unknown) {
  if (JSON.stringify(expected) !== JSON.stringify(current)) throw new Error(changed);
}

// A failed read must not turn a fresh default workspace into a replacement
// for the user's saved data. Hold the exact bytes for recovery and rollback.
export function workspaceWrite() {
  let original: string | null;
  let parsed: Partial<WorkspaceConfig>;
  try {
    original = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    parsed = original === null ? {} : JSON.parse(original);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
  } catch {
    throw new Error(unavailable);
  }
  if (original === null || (parsed.version ?? 0) > WORKSPACE_VERSION) throw new Error(changed);
  const current = restoreWorkspace(parsed);
  let written: string | undefined;
  return {
    current,
    save(next: WorkspaceConfig) {
      // Another version of the app, or a browser without Web Locks, may
      // have changed storage during the asynchronous table rebuild.
      if (localStorage.getItem(WORKSPACE_STORAGE_KEY) !== original) throw new Error(changed);
      // Other app versions may know fields or charts that this one cannot
      // display. Keep untouched sections intact and refuse a lossy board edit.
      const output = { ...parsed, ...next };
      if (parsed.version === WORKSPACE_VERSION) {
        if (next.savedCharts === current.savedCharts) output.savedCharts = parsed.savedCharts ?? next.savedCharts;
        else if (Array.isArray(parsed.savedCharts) && parsed.savedCharts.length !== current.savedCharts.length) {
          throw new Error('This board contains unreadable cards. Export the workspace before replacing it.');
        }
        if (next.savedSelections === current.savedSelections) output.savedSelections = parsed.savedSelections;
        else if (Array.isArray(parsed.savedSelections) && parsed.savedSelections.length !== current.savedSelections?.length) {
          throw new Error('This workspace contains unreadable selections. Export it before replacing them.');
        }
        if (next.lensProfiles === current.lensProfiles) output.lensProfiles = parsed.lensProfiles;
        if (next.lensSpecs === current.lensSpecs) output.lensSpecs = parsed.lensSpecs;
        if (next.cleanupRules === current.cleanupRules) output.cleanupRules = parsed.cleanupRules ?? next.cleanupRules;
      }
      const json = JSON.stringify(output);
      try {
        localStorage.setItem(WORKSPACE_STORAGE_KEY, json);
        written = json;
      } catch {
        throw new Error(unavailable);
      }
    },
    rollback() {
      if (written === undefined) return;
      if (localStorage.getItem(WORKSPACE_STORAGE_KEY) !== written) throw new Error(changed);
      localStorage.setItem(WORKSPACE_STORAGE_KEY, original);
    },
  };
}

// Each receipt owns either a single rule field or the set of lens decisions.
// Always rebuild DuckDB with the same merged settings that will be persisted.
export function mergeWorkspaceEdit(
  base: WorkspaceConfig, next: WorkspaceConfig, current: WorkspaceConfig,
  target: keyof CleanupRules | 'profiles' | 'reset' | 'import',
): WorkspaceConfig {
  // Defaults and saved cards can use a different key order before restore.
  const expected = restoreWorkspace(base);
  if (target === 'import') {
    // Explicit replacement can affect every section, including the board.
    checkBase(expected, current);
    return next;
  }
  if (target === 'profiles') {
    checkBase(expected.lensProfiles, current.lensProfiles);
    // A lens receipt restores both collections together, including on Undo.
    checkBase(expected.lensSpecs, current.lensSpecs);
    return { ...current, lensProfiles: next.lensProfiles, lensSpecs: next.lensSpecs };
  }
  if (target === 'reset') {
    checkBase(expected.cleanupRules, current.cleanupRules);
    return { ...current, cleanupRules: next.cleanupRules };
  }
  checkBase(expected.cleanupRules[target], current.cleanupRules[target]);
  return { ...current, cleanupRules: { ...current.cleanupRules, [target]: next.cleanupRules[target] } };
}

export type PreferenceUpdate = Pick<WorkspaceConfig, 'theme'> | {
  savedCharts: (current: SavedChart[]) => SavedChart[];
  targetId?: string;
} | {
  savedSelections: (current: SavedSelection[]) => SavedSelection[];
  targetSelection?: SavedSelection;
};

// Board layout is applied to the latest card. Protect the underlying
// analysis from a stale edit after a workspace replacement.
function cardContent(card: SavedChart) {
  return [card.createdAt, card.title, selectChartView(card.config, 0)];
}

export function preferencePatch(update: PreferenceUpdate, base: WorkspaceConfig, current: WorkspaceConfig) {
  if ('theme' in update) return update;
  if ('savedSelections' in update) {
    const selections = current.savedSelections ?? [];
    if (update.targetSelection) {
      const target = selections.find(selection => selection.id === update.targetSelection?.id);
      if (target) checkBase(update.targetSelection, target);
    }
    return { savedSelections: update.savedSelections(selections) };
  }
  const { targetId } = update;
  if (targetId) {
    const target = current.savedCharts.find(card => card.id === targetId);
    // A removed card stays removed. An edit to a newer version needs review.
    if (!target) return { savedCharts: current.savedCharts };
    const expected = restoreWorkspace(base).savedCharts.find(card => card.id === targetId);
    if (!expected) throw new Error(changed);
    checkBase(cardContent(expected), cardContent(target));
  }
  // Keep unchanged configurations stable for chart queries and table pages.
  const visible = new Map(base.savedCharts.map(card => [card.id, card.config]));
  for (const card of current.savedCharts) {
    const config = visible.get(card.id);
    if (config && JSON.stringify(config) === JSON.stringify(card.config)) card.config = config;
  }
  return { savedCharts: update.savedCharts(current.savedCharts) };
}
