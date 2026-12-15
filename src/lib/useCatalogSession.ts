import { useEffect, useRef, useState } from 'react';
import type { CleanupRules, FieldCleanupRules, LensProfile, SnapshotMetadata, WorkspaceConfig } from '../types/photo';
import { decisionsFor, prepareCatalog, type Catalog, type CatalogSource } from './catalogSources';
import { queryReviewValues, type ReviewField, type ReviewRow } from './cleanupReview';
import { duckdbEngine, type ParquetLoadStage } from './duckdbEngine';
import { normalizeLensProfiles } from './lensProfiles';
import { perfMonitor } from './perfMonitor';
import { localSnapshotStore, type SnapshotLoadProgress } from './snapshotStore';
import { parseThemePreference, WORKSPACE_STORAGE_KEY } from './theme';
import type { useNavigationState } from './useNavigationState';
import { loadWorkspace, parseWorkspaceImport, saveWorkspace } from './workspaceStore';

export interface BootLoadState {
  phase: 'sample' | 'searching' | 'found' | 'reading_cache' | ParquetLoadStage;
  percent: number | null;
  statusMessage: string;
  metadata?: SnapshotMetadata;
}

export interface CleanupEdit {
  field: ReviewField;
  kind: 'rename' | 'regexes' | 'aliases' | 'postRegexes';
}

interface HistoryStep {
  /** The next available action restores the state before the latest operation. */
  action: 'undo' | 'redo';
  revision: number;
}

export interface CleanupReceipt extends HistoryStep {
  edit: CleanupEdit;
  rows: ReviewRow[];
  previous: FieldCleanupRules;
}

interface LensEdit {
  snapshotId: string;
  label: string;
}

export interface LensReceipt extends HistoryStep, LensEdit {
  previousProfiles: WorkspaceConfig['lensProfiles'];
}

type PendingReceipt = Omit<CleanupReceipt, 'revision'> | Omit<LensReceipt, 'revision'>;

function cacheProgress(event: SnapshotLoadProgress): BootLoadState {
  const { phase, metadata, bytesTotal, bytesLoaded } = event;
  if (phase === 'searching') {
    return { phase, percent: null, statusMessage: 'Searching browser cache for saved snapshot...' };
  }
  if (phase === 'found') {
    return { phase, percent: 12, statusMessage: 'Cached snapshot found', metadata };
  }
  const ratio = bytesTotal ? Math.min(1, (bytesLoaded ?? 0) / bytesTotal) : 1;
  return {
    phase: 'reading_cache', percent: 15 + Math.round(ratio * 23),
    statusMessage: 'Reading cached snapshot from browser...', metadata,
  };
}

type Operation = 'boot' | 'sample' | 'import' | 'clear' | 'workspace';
type FileSource = Extract<CatalogSource, { kind: 'lightroom' | 'snapshot' }>;
type Navigation = ReturnType<typeof useNavigationState>;

// One session owns the live DuckDB worker, cache publication, workspace and
// revision. Views read the engine, but only this hook replaces its contents.
export function useCatalogSession({ state, bindCatalog, refreshGear }: Navigation) {
  const [workspace, setWorkspace] = useState(loadWorkspace);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [revision, setRevision] = useState(0);
  // A global lens rename and a personal assignment both change the lens
  // list. Only the latest successful edit can offer a reversal.
  const [history, setHistory] = useState<CleanupReceipt | LensReceipt>();
  const cleanupReceipt = history && 'edit' in history ? history : undefined;
  const lensReceipt = history && 'snapshotId' in history ? history : undefined;
  const committedRevision = useRef(0);
  const [operation, setOperation] = useState<Operation | null>('boot');
  const pending = useRef(false);
  const [bootState, setBootState] = useState<BootLoadState>(() => state.sample
    ? { phase: 'sample', percent: null, statusMessage: 'Loading sample catalog...' }
    : cacheProgress({ phase: 'searching' }));
  const [sampleError, setSampleError] = useState<string | null>(null);

  // Navigation keeps the last edit available. Any newer commit retires it
  // immediately, even for callbacks from a render that's still on screen.
  function advanceRevision(receipt?: PendingReceipt) {
    const next = ++committedRevision.current;
    setRevision(next);
    setHistory(receipt && { ...receipt, revision: next });
  }

  // React disables controls on the next render. Also guard synchronous
  // re-entry, including actions in dialogs outside the inert page.
  async function run(op: Operation, action: () => Promise<void>) {
    if (pending.current) throw new Error('Another catalog change is in progress.');
    pending.current = true;
    setOperation(op);
    try {
      await action();
    } finally {
      pending.current = false;
      setOperation(null);
    }
  }

  async function open(source: CatalogSource, signal?: AbortSignal) {
    const importing = source.kind === 'snapshot' || source.kind === 'lightroom';
    const next = await duckdbEngine.replaceCatalog(async candidate => {
      const prepared = await prepareCatalog(candidate, source, workspace);
      signal?.throwIfAborted();
      if (importing) await localSnapshotStore.saveSnapshot(prepared.bytes, prepared.metadata);
      return prepared;
    });
    setCatalog(next);
    advanceRevision();
    setSampleError(null);
    bindCatalog(next.id, importing ? (catalog ? 'replace' : 'first') : source.kind);
  }

  async function openSample(signal?: AbortSignal) {
    setSampleError(null);
    try {
      await open({ kind: 'sample' }, signal);
    } catch (error) {
      if (!signal?.aborted) setSampleError(error instanceof Error ? error.message : String(error));
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Defer until after Strict Mode's setup/cleanup replay. The discarded
    // effect must not start a second cache read or sample download.
    queueMicrotask(() => {
      if (signal.aborted) return;
      void run('boot', async () => {
        if (state.sample) return openSample(signal);
        const cached = await perfMonitor.measureAsync('storage', 'boot:loadSnapshot', () =>
          localSnapshotStore.loadSnapshot(ev => setBootState(cacheProgress(ev)))
        );
        if (signal.aborted || cached?.metadata.schemaVersion !== 2 || !cached.bytes.byteLength) return;
        await open({
          kind: 'restore', cached,
          progress: (phase, percent, statusMessage) =>
            setBootState(prev => ({ ...prev, phase, percent, statusMessage })),
        }, signal);
      }).catch(error => {
        // Another tab may already have published a new entry. Never clear it.
        if (!signal.aborted) console.warn('Failed to restore cached snapshot:', error);
      }).finally(() => perfMonitor.mark('boot', 'boot:setBootingFalse'));
    });
    return () => controller.abort();
  }, []);

  async function clear() {
    await run('clear', async () => {
      if (!catalog?.sample) await localSnapshotStore.clearSnapshot();
      duckdbEngine.clear();
      setCatalog(null);
      advanceRevision();
      bindCatalog('', 'clear');
      // A direct sample link may have bypassed a real cached catalog.
      if (catalog?.sample) location.reload();
    });
  }

  function changeWorkspace(
    build: () => WorkspaceConfig | Promise<WorkspaceConfig>,
    edit?: CleanupEdit | LensEdit,
    action: HistoryStep['action'] = 'undo',
  ) {
    return run('workspace', async () => {
      const catalogId = catalog?.id ?? '';
      if (edit && revision !== committedRevision.current) {
        throw new Error('This cleanup change is no longer available.');
      }
      if (edit && 'snapshotId' in edit && (!catalogId || edit.snapshotId !== catalogId)) {
        throw new Error('The active snapshot has changed.');
      }
      const next = await build();
      // Capture the whole field under the session guard using the current
      // rules and lens decisions. Failed reads and saves keep the prior action.
      const receipt = edit && ('snapshotId' in edit ? {
        // The previous immutable list preserves profile order and absence.
        // Undoing a first decision removes the profile it created.
        snapshotId: edit.snapshotId, label: edit.label, action, previousProfiles: workspace.lensProfiles,
      } : {
        edit, action, previous: workspace.cleanupRules[edit.field],
        rows: await queryReviewValues(
          duckdbEngine, edit.field, workspace.cleanupRules, decisionsFor(catalogId, workspace.lensProfiles),
        ),
      });
      const decisions = decisionsFor(catalogId, next.lensProfiles);
      let saved = false;
      try {
        await duckdbEngine.applyCleanupRules(next.cleanupRules, decisions, () => {
          if (!saveWorkspace(next)) {
            throw new Error('Could not save the workspace. Check available browser storage.');
          }
          saved = true;
        });
      } catch (error) {
        // A database COMMIT can fail after the localStorage write succeeded.
        if (saved && !saveWorkspace(workspace)) {
          throw new Error('Could not restore the previous workspace in browser storage. Export it before reloading.', { cause: error });
        }
        throw error;
      }
      setWorkspace(next);
      advanceRevision(receipt);
      refreshGear();
    });
  }

  function reverseCleanupEdit() {
    // Undo and Redo each capture what they replace, so one receipt suffices.
    return changeWorkspace(() => {
      if (!history || history.revision !== committedRevision.current) {
        throw new Error('This cleanup change is no longer available.');
      }
      if ('snapshotId' in history) return { ...workspace, lensProfiles: history.previousProfiles };
      const { edit, previous } = history;
      return { ...workspace, cleanupRules: { ...workspace.cleanupRules, [edit.field]: previous } };
    }, cleanupReceipt?.edit ?? lensReceipt, history?.action === 'undo' ? 'redo' : 'undo');
  }

  function changeLensProfile(profile: LensProfile, label = 'Lens decision') {
    return changeWorkspace(() => ({
      ...workspace,
      lensProfiles: normalizeLensProfiles([
        ...(workspace.lensProfiles ?? []).filter(p => p.snapshotId !== profile.snapshotId),
        ...(profile.decisions.length ? [profile] : []),
      ]),
    }), { snapshotId: profile.snapshotId, label });
  }

  useEffect(() => {
    // Never write a stale copy of this tab's rules on a theme notification.
    try {
      if (localStorage.getItem(WORKSPACE_STORAGE_KEY) === null) saveWorkspace(workspace);
    } catch {
      // Private browsing may deny access. Explicit saves report failures.
    }
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== WORKSPACE_STORAGE_KEY || !ev.newValue) return;
      try {
        const theme = parseThemePreference(JSON.parse(ev.newValue).theme, 'system');
        setWorkspace(prev => prev.theme === theme ? prev : { ...prev, theme });
      } catch {
        // Ignore malformed storage updates.
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  function updatePreferences(patch: Pick<WorkspaceConfig, 'theme'> | Pick<WorkspaceConfig, 'savedCharts'>) {
    // Preserve any rules or lens decisions saved in another tab.
    if (!saveWorkspace({ ...loadWorkspace(), ...patch })) {
      alert('Could not save the workspace. Check available browser storage.');
      return;
    }
    setWorkspace(prev => ({ ...prev, ...patch }));
  }

  return {
    workspace, catalog, revision, operation, bootState, sampleError, clear,
    importFile: (source: FileSource) => run('import', () => open(source)),
    loadSample: () => run('sample', () => openSample()),
    importWorkspace: (file: File) => changeWorkspace(async () => parseWorkspaceImport(await file.text(), workspace)),
    changeRules: (cleanupRules: CleanupRules, edit?: CleanupEdit) =>
      changeWorkspace(() => ({ ...workspace, cleanupRules }), edit),
    cleanupReceipt, lensReceipt, reverseCleanupEdit,
    changeLensProfile, updatePreferences,
  };
}
