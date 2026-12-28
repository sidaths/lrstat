import type { CleanupRules, Dashboard, SavedSelection, WorkspaceConfig } from '../types/photo';
import { applyDashboardAction, type DashboardAction } from './dashboards';
import { normalizeLensProfiles } from './lensProfiles';
import { WORKSPACE_STORAGE_KEY } from './theme';
import {
  assertDashboardsReadable, CLEANUP_RULES_VERSION, parseWorkspaceJson, restoreDashboard, restoreSavedChart,
  restoreWorkspace, workspaceForSave, workspaceSourceVersion, WORKSPACE_VERSION,
} from './workspaceStore';

const changed = 'The saved workspace changed in another tab. Keep a copy of your edits and reload before retrying.';
export const WORKSPACE_REPLACEMENT_BACKUP_KEY = `${WORKSPACE_STORAGE_KEY}.before-replace`;
export const WORKSPACE_BACKUP_FILENAME = 'lrstat-before-replace.lrstat-workspace';
export const STALE_REPLACEMENT = 'The workspace changed after this preview. Review the latest workspace before replacing it.';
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

function checkBase(expected: unknown, current: unknown, message = changed) {
  if (JSON.stringify(expected) !== JSON.stringify(current)) throw new Error(message);
}

export function sameCleanupInputs(before: WorkspaceConfig, after: WorkspaceConfig) {
  const inputs = (workspace: WorkspaceConfig) => [workspace.cleanupRules, workspace.lensProfiles, workspace.lensSpecs];
  return JSON.stringify(inputs(before)) === JSON.stringify(inputs(after));
}

// Reuse chart configs across tab notifications and saves. Chart queries and
// table paging depend on their identity even when an unrelated board changed.
export function syncPreferences(previous: WorkspaceConfig, latest: WorkspaceConfig): WorkspaceConfig {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let dashboards = previous.dashboards;
  if (!same(previous.dashboards, latest.dashboards)) {
    const oldBoards = new Map(previous.dashboards.map(board => [board.id, board]));
    dashboards = latest.dashboards.map(board => {
      const old = oldBoards.get(board.id);
      if (old && same(old, board)) return old;
      const oldCards = new Map(old?.charts.map(card => [card.id, card]));
      const charts = board.charts.map(card => {
        const oldCard = oldCards.get(card.id);
        if (oldCard && same(oldCard, card)) return oldCard;
        return oldCard && same(oldCard.config, card.config) ? { ...card, config: oldCard.config } : card;
      });
      return { ...board, charts };
    });
  }
  const dashboardNavigation = same(previous.dashboardNavigation, latest.dashboardNavigation)
    ? previous.dashboardNavigation : latest.dashboardNavigation;
  const savedSelections = same(previous.savedSelections, latest.savedSelections) ? previous.savedSelections : latest.savedSelections;
  return dashboards === previous.dashboards && dashboardNavigation === previous.dashboardNavigation &&
    savedSelections === previous.savedSelections && latest.theme === previous.theme ? previous
    : { ...previous, dashboards, dashboardNavigation, savedSelections, theme: latest.theme };
}

function preserveUntouchedBoards(raw: Dashboard[], current: Dashboard[], next: Dashboard[]) {
  const originals = new Map(raw.map(board => [board.id, board]));
  const restored = new Map(current.map(board => [board.id, board]));
  return next.map(board => {
    const previous = restored.get(board.id);
    const original = originals.get(board.id);
    if (!previous || !original) return board;
    if (board === previous) return original;
    const originalCards = new Map(original.charts.map(card => [card.id, card]));
    const previousCards = new Map(previous.charts.map(card => [card.id, card]));
    return { ...board, charts: board.charts.map(card => {
      const previousCard = previousCards.get(card.id);
      const originalCard = originalCards.get(card.id);
      if (!previousCard || !originalCard) return card;
      if (previousCard === card) return originalCard;
      return previousCard.config === card.config ? { ...card, config: originalCard.config } : card;
    }) };
  });
}

// A failed read must not turn a fresh default workspace into a replacement
// for the user's saved data. Hold the exact bytes for recovery and rollback.
export function workspaceWrite() {
  let original: string | null;
  try {
    original = localStorage.getItem(WORKSPACE_STORAGE_KEY);
  } catch {
    throw new Error(unavailable);
  }
  if (original === null) throw new Error(changed);
  const parsed = parseWorkspaceJson(original);
  const sourceVersion = workspaceSourceVersion(parsed);
  const current = restoreWorkspace(parsed);
  let written: string | undefined;
  let previousBackup: string | null | undefined;
  function checkSave(next: WorkspaceConfig) {
    // Other app versions may know fields or charts that this one cannot
    // display. Keep untouched sections intact and refuse a lossy edit.
    if (sourceVersion < WORKSPACE_VERSION || next.dashboards !== current.dashboards ||
        next.dashboardNavigation !== current.dashboardNavigation) {
      assertDashboardsReadable(parsed, current);
    }
    if (sourceVersion >= CLEANUP_RULES_VERSION && next.savedSelections !== current.savedSelections &&
        Array.isArray(parsed.savedSelections) && parsed.savedSelections.length !== current.savedSelections?.length) {
      throw new Error('This workspace contains unreadable selections. Export it before replacing them.');
    }
  }
  function persist(json: string) {
    try {
      localStorage.setItem(WORKSPACE_STORAGE_KEY, json);
      written = json;
    } catch {
      throw new Error(unavailable);
    }
    return json;
  }
  return {
    original,
    current,
    checkSave,
    saveMigratedProfiles(base: WorkspaceConfig, next: WorkspaceConfig) {
      // The candidate already materialized all three inputs. Another tab
      // may have made the same migration during this scan.
      if (localStorage.getItem(WORKSPACE_STORAGE_KEY) !== original) throw new Error(changed);
      if (sameCleanupInputs(restoreWorkspace(next), current)) return;
      if (!sameCleanupInputs(restoreWorkspace(base), current)) throw new Error(changed);

      // An automatic migration owns only the linked profiles. Preserve
      // unrelated records even when this app could not read their schema.
      const raw = parsed.lensProfiles ?? [];
      const originals = new Map(raw.map(p => [p?.snapshotId, p]));
      const valid = new Map(normalizeLensProfiles(raw, 'restore').map(p => [p.snapshotId, p]));
      const profiles = next.lensProfiles?.map(p => {
        const previous = valid.get(p.snapshotId);
        if (!previous && originals.has(p.snapshotId)) throw new Error('Cannot replace an unreadable lens profile.');
        return previous && JSON.stringify(previous) === JSON.stringify(p) ? originals.get(p.snapshotId)! : p;
      }) ?? [];
      const unreadable = raw.filter(p => !valid.has(p?.snapshotId));
      persist(JSON.stringify({ ...parsed, lensProfiles: [...profiles, ...unreadable] }));
    },
    exportConfig() {
      assertDashboardsReadable(parsed, current);
      const { savedCharts: _legacy, ...extra } = parsed;
      return { ...extra, ...current };
    },
    save(next: WorkspaceConfig, keepBackup = false) {
      // Another version of the app, or a browser without Web Locks, may
      // have changed storage during the asynchronous table rebuild.
      if (localStorage.getItem(WORKSPACE_STORAGE_KEY) !== original) throw new Error(keepBackup ? STALE_REPLACEMENT : changed);
      checkSave(next);
      const dashboardsChanged = next.dashboards !== current.dashboards;
      const navigationChanged = next.dashboardNavigation !== current.dashboardNavigation;
      const { savedCharts: _legacy, ...persisted } = parsed;
      const output = { ...persisted, ...workspaceForSave(next) };
      if (sourceVersion === WORKSPACE_VERSION) {
        Object.assign(output, {
          dashboards: dashboardsChanged
            ? preserveUntouchedBoards(parsed.dashboards as Dashboard[], current.dashboards, next.dashboards)
            : parsed.dashboards,
          dashboardNavigation: navigationChanged ? next.dashboardNavigation : parsed.dashboardNavigation,
          savedCharts: parsed.savedCharts,
        });
      }
      if (sourceVersion >= CLEANUP_RULES_VERSION) {
        if (next.savedSelections === current.savedSelections) output.savedSelections = parsed.savedSelections;
        if (next.lensProfiles === current.lensProfiles) {
          // Preserve unknown fields on unrelated edits, except for validated
          // duplicate catalog versions that restore already consolidated.
          output.lensProfiles = parsed.lensProfiles;
          if (Array.isArray(parsed.lensProfiles) && parsed.lensProfiles.length > (current.lensProfiles?.length ?? 0)) {
            try {
              normalizeLensProfiles(parsed.lensProfiles);
              output.lensProfiles = current.lensProfiles;
            } catch { /* Keep unreadable local data intact. */ }
          }
        }
        if (next.lensSpecs === current.lensSpecs) output.lensSpecs = parsed.lensSpecs;
        if (next.cleanupRules === current.cleanupRules) output.cleanupRules = parsed.cleanupRules ?? next.cleanupRules;
      }
      const json = JSON.stringify(output);
      if (keepBackup) {
        try {
          const backup = localStorage.getItem(WORKSPACE_REPLACEMENT_BACKUP_KEY);
          localStorage.setItem(WORKSPACE_REPLACEMENT_BACKUP_KEY, original);
          previousBackup = backup;
        } catch {
          throw new Error('Could not keep a workspace backup. Download a copy and free up browser storage before retrying.');
        }
        if (localStorage.getItem(WORKSPACE_STORAGE_KEY) !== original) throw new Error(STALE_REPLACEMENT);
      }
      return persist(json);
    },
    rollback() {
      if (written !== undefined) {
        if (localStorage.getItem(WORKSPACE_STORAGE_KEY) !== written) throw new Error(changed);
        localStorage.setItem(WORKSPACE_STORAGE_KEY, original);
      }
      if (previousBackup !== undefined && localStorage.getItem(WORKSPACE_REPLACEMENT_BACKUP_KEY) === original) {
        if (previousBackup === null) localStorage.removeItem(WORKSPACE_REPLACEMENT_BACKUP_KEY);
        else localStorage.setItem(WORKSPACE_REPLACEMENT_BACKUP_KEY, previousBackup);
      }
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
    // Explicit replacement can affect every section. Reuse the saved
    // sections that the incoming file omits so their raw data is retained.
    checkBase(expected, current);
    return {
      ...next,
      dashboards: base.dashboards === next.dashboards ? current.dashboards : next.dashboards,
      dashboardNavigation: base.dashboardNavigation === next.dashboardNavigation
        ? current.dashboardNavigation : next.dashboardNavigation,
      savedSelections: base.savedSelections === next.savedSelections ? current.savedSelections : next.savedSelections,
      lensProfiles: base.lensProfiles === next.lensProfiles ? current.lensProfiles : next.lensProfiles,
      lensSpecs: base.lensSpecs === next.lensSpecs ? current.lensSpecs : next.lensSpecs,
      cleanupRules: base.cleanupRules === next.cleanupRules ? current.cleanupRules : next.cleanupRules,
    };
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
  dashboard: DashboardAction;
  onError?: (message: string) => void;
} | {
  savedSelections: (current: SavedSelection[]) => SavedSelection[];
  targetSelection?: SavedSelection;
  onError?: (message: string) => void;
};

export function preferencePatch(update: PreferenceUpdate, base: WorkspaceConfig, current: WorkspaceConfig): Partial<WorkspaceConfig> {
  if ('theme' in update) return update;
  if ('savedSelections' in update) {
    const selections = current.savedSelections ?? [];
    if (update.targetSelection) {
      const target = selections.find(selection => selection.id === update.targetSelection?.id);
      checkBase(update.targetSelection, target, 'This saved filter changed in another tab. Review it before retrying.');
    }
    return { savedSelections: update.savedSelections(selections) };
  }
  let action = update.dashboard;
  if (action.type === 'delete' && action.expected) action = { ...action, expected: restoreDashboard(action.expected) };
  if ((action.type === 'edit-cards' || action.type === 'remove-card') && action.expected) {
    action = { ...action, expected: restoreSavedChart(action.expected) };
  }
  return applyDashboardAction(action, restoreWorkspace(base), current);
}
