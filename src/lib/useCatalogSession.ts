import { useEffect, useRef, useState } from 'react';
import type { CleanupRules, FieldCleanupRules, LensProfile, SnapshotMetadata, WorkspaceConfig } from '../types/photo';
import { decisionsFor, prepareCatalog, type Catalog, type CatalogSource } from './catalogSources';
import type { FilterGain } from './cleanupFilterImpact';
import { filterKey } from './urlState';
import { queryReviewValues, type ReviewField, type ReviewRow } from './cleanupReview';
import { InvalidCleanupRules, needsCleanupPreflight } from './cleanupValidation';
import type { DuckDbEngine, ParquetLoadStage } from './duckdbEngine';
import { loadCatalogEngine } from './catalogAnalytics';
import { recordCardRemoval, type RemovedDashboardCard } from './customBoardLayout';
import { lensSpecKey, normalizeLensSpecOverrides, type LensSpecOverride } from './lensSpecOverrides';
import { normalizeLensProfiles } from './lensProfiles';
import { perfMonitor } from './perfMonitor';
import { localSnapshotStore, type PublicationGuard, type SnapshotLoadProgress } from './snapshotStore';
import { parseThemePreference, WORKSPACE_STORAGE_KEY } from './theme';
import type { useNavigationState } from './useNavigationState';
import {
  mergeWorkspaceEdit, preferencePatch, STALE_REPLACEMENT, syncPreferences, withWorkspaceLock, workspaceWrite,
  type PreferenceUpdate,
} from './workspacePublication';
import {
  loadWorkspace, parseWorkspaceImport, parseWorkspaceJson, recoverySource, restoreWorkspace, saveWorkspace,
} from './workspaceStore';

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
  impact?: { selection: string; gains: FilterGain[] };
}

interface LensEdit {
  specKey?: string;
  snapshotId: string;
  label: string;
}

export interface LensReceipt extends HistoryStep, LensEdit {
  previousProfiles: WorkspaceConfig['lensProfiles'];
  previousSpecs: WorkspaceConfig['lensSpecs'];
  impact?: { selection: string; gains: FilterGain[] };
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

export interface WorkspaceRecovery {
  original: string;
  invalid: InvalidCleanupRules;
  // Retain the input for retry only until the temporary catalog opens.
  source?: CatalogSource;
  guard?: PublicationGuard;
  error?: string;
}

export interface WorkspaceImportPreview {
  current: WorkspaceConfig;
  next: WorkspaceConfig;
  original: string;
  temporary: boolean;
}

// One session owns the live DuckDB worker, cache publication, workspace and
// revision. Views read the engine, but only this hook replaces its contents.
export function useCatalogSession(
  { state, bindCatalog, refreshGear }: Navigation,
  loadCatalogControls: () => Promise<void>
) {
  const [workspace, setWorkspace] = useState(loadWorkspace);
  const [removedCards, setRemovedCards] = useState<RemovedDashboardCard[]>([]);
  useEffect(() => {
    setRemovedCards(previous => {
      const active = previous.filter(({ boardId, chart }) =>
        workspace.dashboards.some(board => board.id === boardId) &&
        !workspace.dashboards.some(board => board.charts.some(item => item.id === chart.id)));
      return active.length === previous.length ? previous : active;
    });
  }, [workspace.dashboards]);
  const [recovery, setRecovery] = useState<WorkspaceRecovery>();
  const hasTemporaryWorkspace = Boolean(recovery);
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
  async function run<T>(op: Operation, action: () => Promise<T>): Promise<T> {
    if (pending.current) throw new Error('Another catalog change is in progress.');
    pending.current = true;
    setOperation(op);
    try {
      return await action();
    } finally {
      pending.current = false;
      setOperation(null);
    }
  }

  async function open(source: CatalogSource, settings: WorkspaceConfig, signal?: AbortSignal, guard?: PublicationGuard) {
    const importing = source.kind === 'snapshot' || source.kind === 'lightroom';
    if (importing) {
      source.progress({ stage: 'opening', percent: null, message: 'Loading catalog tools…' });
    }
    // Fetch the wrapper alongside the controls when the user opens the
    // sample or a cache entry exists. init() still owns retries, the error
    // message and worker startup. Keep it off the Lightroom scan path.
    if (source.kind === 'sample' || source.kind === 'restore') {
      void import('./duckdbBrowser').catch(() => {});
    }
    // A missing chunk must not replace a working catalog or start a scan.
    const [duckdbEngine] = await Promise.all([loadCatalogEngine(), loadCatalogControls()])
      .catch(error => {
        if (source.kind === 'restore' && !signal?.aborted) {
          setSampleError('Could not load the app code to open your cached catalog. Reload to try again.');
        }
        throw error;
      });
    signal?.throwIfAborted();
    const next = await duckdbEngine.replaceCatalog(async candidate => {
      // Avoid repeating a long Lightroom scan for an inherited invalid
      // pattern. Keep DuckDB deferred during normal first-time imports.
      if (source.kind === 'lightroom' && !catalog && settings === workspace &&
          needsCleanupPreflight(settings.cleanupRules)) {
        source.progress({ stage: 'opening', percent: null, message: 'Checking saved cleanup rules…' });
        await candidate.applyCleanupRules(settings.cleanupRules);
      }
      const prepared = await prepareCatalog(candidate, source, settings);
      signal?.throwIfAborted();
      if (importing) {
        const { totalRows, photoCount, videoCount, withGpsCount } = prepared.metadata;
        source.progress({
          stage: 'saving_snapshot', percent: null, message: 'Saving the snapshot to this browser…',
          rowsProcessed: totalRows, totalRows, scanStats: { photoCount, videoCount, withGpsCount },
        });
        await localSnapshotStore.saveSnapshot(prepared.bytes, prepared.metadata, guard);
      }
      return prepared;
    });
    if (importing) source.progress({ stage: 'done', percent: 100, message: 'Ready' });
    setCatalog(next);
    advanceRevision();
    setSampleError(null);
    bindCatalog(next.id, importing ? (catalog ? 'replace' : 'first') : source.kind);
  }

  async function requestOpen(source: CatalogSource, signal?: AbortSignal, guard?: PublicationGuard) {
    try {
      await open(source, workspace, signal, guard);
    } catch (error) {
      if (signal?.aborted || !(error instanceof InvalidCleanupRules)) throw error;
      guard?.check();
      const saved = recoverySource(workspace.cleanupRules);
      if (!saved) throw error;
      setWorkspace(saved.workspace);
      setRecovery({ source, original: saved.original, invalid: error, guard });
    }
  }

  // A downloaded file awaiting confirmation still belongs to its connection.
  // Drop the file on sign-out, but leave a completed local recovery alone.
  const recoveryGuard = recovery?.guard;
  useEffect(() => {
    if (!recoveryGuard) return;
    const { signal } = recoveryGuard;
    const discard = () => setRecovery(current => current?.guard === recoveryGuard ? undefined : current);
    if (signal.aborted) discard();
    else signal.addEventListener('abort', discard, { once: true });
    return () => signal.removeEventListener('abort', discard);
  }, [recoveryGuard]);

  async function openTemporarily() {
    if (!recovery?.source) return;
    const { source, original, invalid, guard } = recovery;
    await run('workspace', async () => {
      const temporary = { ...workspace, cleanupRules: invalid.disableInvalid(workspace.cleanupRules) };
      try {
        guard?.check();
        await open(source, temporary, guard?.signal, guard);
        setWorkspace(temporary);
        setRecovery({ original, invalid });
      } catch (error) {
        if (guard?.signal.aborted) return;
        setRecovery({ ...recovery, error: error instanceof Error ? error.message : String(error) });
      }
    });
  }

  async function saveRecoveredWorkspace() {
    if (!recovery || recovery.source || pending.current) return;
    // All temporary changes have already passed the standard validation
    // and transaction. Only the explicit save may replace the original.
    try {
      await run('workspace', () => withWorkspaceLock(() => {
        if (localStorage.getItem(WORKSPACE_STORAGE_KEY) !== recovery.original) {
          setRecovery({ ...recovery, error: 'The saved workspace changed in another tab. Export your edits before reloading.' });
          return;
        }
        workspaceWrite().save(workspace);
        setRecovery(undefined);
      }));
      return;
    } catch {
      // Access to browser storage may have changed since opening.
    }
    setRecovery({ ...recovery, error: 'Could not save the workspace. Check available browser storage and try again.' });
  }

  async function openSample(signal?: AbortSignal) {
    setSampleError(null);
    try {
      await requestOpen({ kind: 'sample' }, signal);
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
        await requestOpen({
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
      const engine = await loadCatalogEngine();
      if (!catalog?.sample) await localSnapshotStore.clearSnapshot();
      engine.clear();
      setCatalog(null);
      advanceRevision();
      bindCatalog('', 'clear');
      // A direct sample link may have bypassed a real cached catalog.
      if (catalog?.sample) location.reload();
    });
  }

  async function prepareWorkspaceImport(file: File, guard?: PublicationGuard): Promise<WorkspaceImportPreview> {
    return run('workspace', async () => {
      const json = await file.text();
      guard?.check();
      const temporary = Boolean(recovery && !recovery.source);
      const { current, original } = temporary
        ? { current: workspace, original: JSON.stringify(workspace) }
        : await withWorkspaceLock(() => workspaceWrite());
      const next = parseWorkspaceImport(json, current);
      const engine = await loadCatalogEngine();
      await engine.validateWorkspaceRules(next.cleanupRules, decisionsFor(catalog?.id ?? '', next.lensProfiles));
      guard?.check();
      return { current, next, original, temporary };
    });
  }

  function changeWorkspace(
    build: () => WorkspaceConfig | Promise<WorkspaceConfig>,
    edit?: CleanupEdit | LensEdit,
    action: HistoryStep['action'] = 'undo',
    guard?: PublicationGuard,
    replacement?: WorkspaceImportPreview,
  ) {
    return run('workspace', async () => {
      const draft = await build();
      // Workspace imports can start on Welcome. Load the code before
      // taking the cross-tab lock, then recheck ownership under it.
      const engine = await loadCatalogEngine();
      const temporary = recovery && !recovery.source;
      if (replacement && (replacement.temporary !== Boolean(temporary) || (temporary && replacement.current !== workspace))) {
        throw new Error(STALE_REPLACEMENT);
      }
      if (temporary) return commit(engine, draft);
      return withWorkspaceLock(() => {
        guard?.check();
        const write = workspaceWrite();
        if (replacement && replacement.original !== write.original) throw new Error(STALE_REPLACEMENT);
        const target = edit ? ('snapshotId' in edit ? 'profiles' : edit.field) : replacement ? 'import' : 'reset';
        return commit(engine, mergeWorkspaceEdit(replacement?.current ?? workspace, draft, write.current, target), write);
      });
    });

    async function commit(duckdbEngine: DuckDbEngine, next: WorkspaceConfig, write?: ReturnType<typeof workspaceWrite>) {
      const catalogId = catalog?.id ?? '';
      if (edit && revision !== committedRevision.current) {
        throw new Error('This cleanup change is no longer available.');
      }
      if (edit && 'snapshotId' in edit && ((!catalogId && !edit.specKey) || edit.snapshotId !== catalogId)) {
        throw new Error('The active snapshot has changed.');
      }
      guard?.check();
      // Capture the whole field under the session guard using the current
      // rules and lens decisions. Failed reads and saves keep the prior action.
      // Optical edits never merge the names monitored by trackCleanupEdit.
      const editField: ReviewField | undefined = edit && !('specKey' in edit && edit.specKey)
        ? ('snapshotId' in edit ? 'lens' : edit.field) : undefined;
      const beforeRows = edit && !('snapshotId' in edit) && editField
        ? await queryReviewValues(
          duckdbEngine, editField, workspace.cleanupRules, decisionsFor(catalogId, workspace.lensProfiles),
        )
        : undefined;
      const receipt: PendingReceipt | undefined = edit && ('snapshotId' in edit ? {
        // The previous immutable list preserves profile order and absence.
        // Undoing a first decision removes the profile it created.
        snapshotId: edit.snapshotId, label: edit.label, action, specKey: edit.specKey,
        previousProfiles: workspace.lensProfiles, previousSpecs: workspace.lensSpecs,
      } : {
        edit, action, previous: workspace.cleanupRules[edit.field],
        rows: beforeRows!,
      });
      const decisions = decisionsFor(catalogId, next.lensProfiles);
      const apply = () => duckdbEngine.applyCleanupRules(next.cleanupRules, decisions, () => {
        guard?.check();
        write?.save(next, Boolean(replacement));
      }, next.lensSpecs);
      let gains: FilterGain[] = [];
      try {
        if (editField) gains = await duckdbEngine.trackCleanupEdit(editField, state.filters, apply);
        else await apply();
      } catch (error) {
        // A database COMMIT can fail after the localStorage write succeeded.
        try {
          write?.rollback();
        } catch {
          throw new Error('Could not restore the previous workspace in browser storage. Export it before reloading.', { cause: error });
        }
        throw error;
      }
      if (receipt && gains.length) receipt.impact = { selection: filterKey(state.filters), gains };
      setWorkspace(next);
      if (replacement) setRemovedCards([]);
      // A valid, explicitly imported JSON can replace broken settings
      // before the user chooses to open a temporary session.
      if (recovery?.source) setRecovery(undefined);
      advanceRevision(receipt);
      refreshGear();
    }
  }

  function reverseCleanupEdit() {
    // Undo and Redo each capture what they replace, so one receipt suffices.
    return changeWorkspace(() => {
      if (!history || history.revision !== committedRevision.current) {
        throw new Error('This cleanup change is no longer available.');
      }
      if ('snapshotId' in history) {
        return { ...workspace, lensProfiles: history.previousProfiles, lensSpecs: history.previousSpecs };
      }
      const { edit, previous } = history;
      return { ...workspace, cleanupRules: { ...workspace.cleanupRules, [edit.field]: previous } };
    }, cleanupReceipt?.edit ?? lensReceipt, history?.action === 'undo' ? 'redo' : 'undo');
  }

  function changeLensSpecs(model: string, maker: string, value: LensSpecOverride | null) {
    const specKey = lensSpecKey({ model, maker });
    if (!specKey || (value && lensSpecKey(value) !== specKey)) {
      return Promise.reject(new Error('Choose an identified lens before editing specifications.'));
    }
    return changeWorkspace(() => {
      const others = (workspace.lensSpecs ?? []).filter(spec => lensSpecKey(spec) !== specKey);
      return { ...workspace, lensSpecs: normalizeLensSpecOverrides(value ? [...others, value] : others) };
    }, { specKey, snapshotId: catalog?.id ?? '', label: 'Lens specifications · ' + model });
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
    void withWorkspaceLock(() => {
      if (localStorage.getItem(WORKSPACE_STORAGE_KEY) === null) saveWorkspace(workspace);
    }).catch(() => { /* Explicit edits report storage denial. */ });
  }, []);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== WORKSPACE_STORAGE_KEY || !ev.newValue) return;
      try {
        // This event can arrive after a newer write to the same workspace.
        const latest = localStorage.getItem(WORKSPACE_STORAGE_KEY);
        if (!latest) return;
        const saved = parseWorkspaceJson(latest);
        const theme = parseThemePreference(saved.theme, 'system');
        if (hasTemporaryWorkspace) setWorkspace(prev => prev.theme === theme ? prev : { ...prev, theme });
        else {
          const latestWorkspace = restoreWorkspace(saved);
          setWorkspace(prev => syncPreferences(prev, latestWorkspace));
        }
      } catch {
        // Ignore malformed storage updates.
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [hasTemporaryWorkspace]);

  async function updatePreferences(update: PreferenceUpdate): Promise<boolean> {
    function rememberRemoval(current: WorkspaceConfig) {
      if (!('dashboard' in update) || update.dashboard.type !== 'remove-card') return;
      const { boardId, targetId } = update.dashboard;
      const board = current.dashboards.find(item => item.id === boardId);
      const card = board?.charts.find(item => item.id === targetId);
      if (board && card) setRemovedCards(previous => recordCardRemoval(previous, boardId, board.charts, card));
    }
    try {
      if (recovery) {
        const patch = preferencePatch(update, workspace, workspace);
        setWorkspace(prev => syncPreferences(prev, { ...prev, ...patch }));
        rememberRemoval(workspace);
        return true;
      }
      await withWorkspaceLock(() => {
        const write = workspaceWrite();
        try {
          const patch = preferencePatch(update, workspace, write.current);
          const next = { ...write.current, ...patch };
          if (Object.keys(patch).length) write.save(next);
          rememberRemoval(write.current);
          setWorkspace(prev => syncPreferences(prev, next));
        } catch (error) {
          setWorkspace(prev => syncPreferences(prev, write.current));
          throw error;
        }
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save the workspace.';
      if ('dashboard' in update && update.onError) update.onError(message);
      else alert(message);
      return false;
    }
  }

  async function readWorkspaceForExport(): Promise<WorkspaceConfig> {
    return recovery && !recovery.source ? workspace : withWorkspaceLock(() => workspaceWrite().exportConfig());
  }

  const cleanupMergeImpact = history?.impact && history.impact.selection === filterKey(state.filters)
    ? { revision: history.revision, gains: history.impact.gains }
    : undefined;

  return {
    workspace, catalog, revision, operation, bootState, sampleError, clear, removedCards,
    recovery, openTemporarily, saveRecoveredWorkspace, readWorkspaceForExport, prepareWorkspaceImport,
    importFile: (source: FileSource, guard?: PublicationGuard) =>
      run('import', () => requestOpen(source, guard?.signal, guard)),
    loadSample: () => run('sample', () => openSample()),
    importWorkspace: (preview: WorkspaceImportPreview, guard?: PublicationGuard) =>
      changeWorkspace(() => preview.next, undefined, 'undo', guard, preview),
    changeRules: (cleanupRules: CleanupRules, edit?: CleanupEdit) =>
      changeWorkspace(() => ({ ...workspace, cleanupRules }), edit),
    cleanupReceipt, lensReceipt, cleanupMergeImpact, reverseCleanupEdit,
    changeLensProfile, changeLensSpecs, updatePreferences,
  };
}
