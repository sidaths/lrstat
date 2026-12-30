import { useEffect, useRef, useState } from 'react';
import type { CleanupRules, FieldCleanupRules, GlobalFilters, LensProfile, SnapshotMetadata, WorkspaceConfig } from '../types/photo';
import { migrateCatalogCleanup } from './catalogCleanup';
import { decisionsFor, prepareCatalog, type Catalog, type CatalogSource } from './catalogSources';
import {
  applyActiveFilterRepair, applySavedFilterRepairs, StaleRenameFilterCheck, type FilterGain, type FilterRepair,
  type RenameFilterCheck, type RenameFilterPlan,
} from './cleanupFilterImpact';
import { filterKey, readSelectionFilters } from './urlState';
import { queryReviewValues, type ReviewField, type ReviewRow } from './cleanupReview';
import { InvalidCleanupRules, needsCleanupPreflight } from './cleanupValidation';
import type { DuckDbEngine, ParquetLoadStage } from './duckdbEngine';
import { loadCatalogEngine } from './catalogAnalytics';
import { recordCardRemoval, type RemovedDashboardCard } from './customBoardLayout';
import { lensSpecKey, updateLensSpecOverride, type LensSpecOverride } from './lensSpecOverrides';
import { lensProfileFor, normalizeLensProfiles } from './lensProfiles';
import { stampLensDecisions } from './lensReuse';
import { stampCleanupEdit } from './cleanupTimestamps';
import { perfMonitor } from './perfMonitor';
import { localSnapshotStore, type PublicationGuard, type SnapshotLoadProgress } from './snapshotStore';
import { parseThemePreference, WORKSPACE_STORAGE_KEY } from './theme';
import type { useNavigationState } from './useNavigationState';
import {
  mergeWorkspaceEdit, preferencePatch, sameCleanupInputs, STALE_REPLACEMENT, syncPreferences, withWorkspaceLock, workspaceWrite,
  type PreferenceUpdate,
} from './workspacePublication';
import {
  loadWorkspace, parseWorkspaceImport, parseWorkspaceJson, recoverySource, restoreWorkspace, saveWorkspace,
  workspaceForSave, workspaceSourceVersion, WORKSPACE_VERSION,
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
  repair?: FilterRepair;
  activeRepairSkipped?: boolean;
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

function syncSessionPreferences(previous: WorkspaceConfig, latest: WorkspaceConfig) {
  if (sameCleanupInputs(restoreWorkspace(previous), latest)) return syncPreferences(previous, latest);
  // The storage event can arrive before the source tab's DuckDB commit.
  // Keep a changed selection paired with the cleanup revision in this tab.
  const retained = new Map(previous.savedSelections?.map(selection => [selection.id, selection]));
  const savedSelections = latest.savedSelections?.map(selection => {
    const current = retained.get(selection.id);
    return current && current.filterKey !== selection.filterKey ? current : selection;
  });
  return syncPreferences(previous, { ...latest, savedSelections });
}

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
  migratedFrom?: number;
  blocked?: string;
}

// One session owns the live DuckDB worker, cache publication, workspace and
// revision. Views read the engine, but only this hook replaces its contents.
export function useCatalogSession(
  { state, bindCatalog, refreshGear, getFilters, replaceFilters, captureFilterEntry }: Navigation,
  loadCatalogControls: () => Promise<void>
) {
  const [workspace, setWorkspace] = useState(loadWorkspace);
  const [filterUrlUpdateFailed, setFilterUrlUpdateFailed] = useState(false);
  const [externalWorkspace, setExternalWorkspace] = useState<WorkspaceConfig>();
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
  const [workspaceGeneration, setWorkspaceGeneration] = useState(0);
  const [revision, setRevision] = useState(0);
  // A global lens rename and a personal assignment both change the lens
  // list. Only the latest successful edit can offer a reversal.
  const [history, setHistory] = useState<CleanupReceipt | LensReceipt>();
  const cleanupReceipt = history && 'edit' in history ? history : undefined;
  const lensReceipt = history && 'snapshotId' in history ? history : undefined;
  const committedRevision = useRef(0);
  const [operation, setOperation] = useState<Operation | null>('boot');
  const pending = useRef(false);
  const pendingFilterCheck = useRef<Promise<unknown> | undefined>(undefined);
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
      if (pendingFilterCheck.current) await pendingFilterCheck.current.catch(() => {});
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
    const { next, migrated } = await duckdbEngine.replaceCatalog(async candidate => {
      // Avoid repeating a long Lightroom scan for an inherited invalid
      // pattern. Keep DuckDB deferred during normal first-time imports.
      if (source.kind === 'lightroom' && !catalog && settings === workspace &&
          needsCleanupPreflight(settings.cleanupRules)) {
        source.progress({ stage: 'opening', percent: null, message: 'Checking saved cleanup rules…' });
        await candidate.applyCleanupRules(settings.cleanupRules);
      }
      const prepared = await prepareCatalog(candidate, source, settings);
      signal?.throwIfAborted();
      const migrated = await migrateCatalogCleanup(candidate, prepared, settings);
      if (migrated !== settings) {
        await candidate.applyCleanupRules(settings.cleanupRules, decisionsFor(prepared, migrated.lensProfiles),
          undefined, settings.lensSpecs);
      }
      async function publish() {
        signal?.throwIfAborted();
        if (!importing) return;
        const { totalRows, photoCount, videoCount, withGpsCount } = prepared.metadata;
        source.progress({
          stage: 'saving_snapshot', percent: null, message: 'Saving the snapshot to this browser…',
          rowsProcessed: totalRows, totalRows, scanStats: { photoCount, videoCount, withGpsCount },
        });
        await localSnapshotStore.saveSnapshot(prepared.bytes, prepared.metadata, guard);
      }
      if (migrated === settings || recovery) {
        await publish();
      } else {
        // Publish the migrated workspace and snapshot together. Temporary
        // recovery keeps its original bytes until the user explicitly saves.
        try {
          await withWorkspaceLock(async () => {
            signal?.throwIfAborted();
            guard?.check();
            const write = workspaceWrite();
            write.saveMigratedProfiles(settings, migrated);
            try {
              await publish();
            } catch (error) {
              try {
                write.rollback();
              } catch {
                throw new Error('Could not restore the previous workspace in browser storage. Export it before reloading.', { cause: error });
              }
              throw error;
            }
          });
        } catch (error) {
          if (source.kind !== 'restore' || signal?.aborted) throw error;
          // A failed workspace upgrade must not strand a readable cache.
          await candidate.applyCleanupRules(settings.cleanupRules, decisionsFor(prepared, settings.lensProfiles),
            undefined, settings.lensSpecs);
          return { next: prepared, migrated: settings };
        }
      }
      return { next: prepared, migrated };
    });
    if (migrated !== settings) setWorkspace(current => ({ ...current, lensProfiles: migrated.lensProfiles }));
    if (importing) source.progress({ stage: 'done', percent: 100, message: 'Ready' });
    setCatalog(next);
    setWorkspaceGeneration(previous => previous + 1);
    advanceRevision();
    setSampleError(null);
    bindCatalog(next.id, importing ? (catalog ? 'replace' : 'first') : source.kind);
    return migrated;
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
    if (!recovery?.source || pending.current) return;
    const { source, original, invalid, guard } = recovery;
    await run('workspace', async () => {
      const temporary = { ...workspace, cleanupRules: invalid.disableInvalid(workspace.cleanupRules) };
      try {
        guard?.check();
        const opened = await open(source, temporary, guard?.signal, guard);
        setWorkspace(opened);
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
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Check available browser storage and try again.';
      setRecovery({ ...recovery, error: detail });
    }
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
      const parsed = parseWorkspaceJson(json);
      const version = workspaceSourceVersion(parsed);
      const temporary = Boolean(recovery && !recovery.source);
      const write = temporary ? undefined : await withWorkspaceLock(() => workspaceWrite());
      const current = write?.current ?? workspace;
      const original = write?.original ?? JSON.stringify(workspace);
      let next = parseWorkspaceImport(parsed, current);
      if (catalog && parsed.lensProfiles !== undefined) {
        next = await migrateCatalogCleanup(await loadCatalogEngine(), catalog, next);
      }
      guard?.check();
      const preview = {
        current, next, original, temporary,
        migratedFrom: Array.isArray(parsed.savedCharts) && parsed.savedCharts.length > 0 &&
          version > 0 && version < WORKSPACE_VERSION ? version : undefined,
      };
      try {
        write?.checkSave(next);
      } catch (error) {
        return { ...preview, blocked: error instanceof Error ? error.message : String(error) };
      }
      const engine = await loadCatalogEngine();
      await engine.validateWorkspaceRules(next.cleanupRules, decisionsFor(catalog, next.lensProfiles));
      guard?.check();
      return preview;
    });
  }

  function changeWorkspace(
    build: () => WorkspaceConfig | Promise<WorkspaceConfig>,
    edit?: CleanupEdit | LensEdit,
    action: HistoryStep['action'] = 'undo',
    guard?: PublicationGuard,
    replacement?: WorkspaceImportPreview,
    repair?: FilterRepair,
  ) {
    const isActiveEntry = repair?.active ? captureFilterEntry() : undefined;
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
        if (repair && !sameCleanupInputs(restoreWorkspace(workspace), write.current)) {
          throw new Error('Cleanup changed in another tab. Reload and check the filter matches again.');
        }
        const target = edit ? ('snapshotId' in edit ? 'profiles' : edit.field) : replacement ? 'import' : 'reset';
        return commit(engine, mergeWorkspaceEdit(replacement?.current ?? workspace, draft, write.current, target), write);
      });
    });

    async function commit(duckdbEngine: DuckDbEngine, next: WorkspaceConfig, write?: ReturnType<typeof workspaceWrite>) {
      const snapshotId = catalog?.id ?? '';
      if (edit && revision !== committedRevision.current) {
        throw new Error('This cleanup change is no longer available.');
      }
      if (edit && 'snapshotId' in edit && ((!snapshotId && !edit.specKey) || edit.snapshotId !== snapshotId)) {
        throw new Error('The active snapshot has changed.');
      }
      guard?.check();
      if (repair?.saved.length) {
        next = { ...next, savedSelections: applySavedFilterRepairs(next.savedSelections ?? [], repair.saved) };
      }
      function repairedActive(filters: GlobalFilters) {
        if (!repair?.active) return;
        if (isActiveEntry && !isActiveEntry()) {
          if (repair.activeFilterKey !== undefined) throw new Error('The current view changed. Check the filter matches again.');
          return;
        }
        if (repair.activeFilterKey !== undefined && repair.activeFilterKey !== filterKey(filters)) {
          throw new Error('The current filters changed. Check the filter matches again.');
        }
        let updated: GlobalFilters;
        try {
          updated = applyActiveFilterRepair(filters, repair.active);
        } catch (error) {
          if (repair.activeFilterKey !== undefined) throw error;
          return;
        }
        if (!readSelectionFilters(filterKey(updated))) throw new Error('The repaired current filters could not be saved in the URL.');
        return updated;
      }
      const liveFilters = getFilters();
      const activeRepair = repairedActive(liveFilters);
      const filterCheck: RenameFilterCheck | undefined = repair && {
        mapping: repair.mapping,
        scopes: [
          ...(activeRepair ? [{ before: liveFilters, repaired: activeRepair }] : []),
          ...repair.saved.map(selection => {
            const before = readSelectionFilters(selection.before);
            const repaired = readSelectionFilters(selection.after);
            if (!before || !repaired) throw new StaleRenameFilterCheck();
            return { before, repaired };
          }),
        ],
      };
      // Capture the whole field under the session guard using the current
      // rules and lens decisions. Failed reads and saves keep the prior action.
      // Optical edits never merge the names monitored by trackCleanupEdit.
      const editField: ReviewField | undefined = edit && !('specKey' in edit && edit.specKey)
        ? ('snapshotId' in edit ? 'lens' : edit.field) : undefined;
      const beforeRows = edit && !('snapshotId' in edit) && editField
        ? await queryReviewValues(
          duckdbEngine, editField, workspace.cleanupRules, decisionsFor(catalog, workspace.lensProfiles),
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
      const decisions = decisionsFor(catalog, next.lensProfiles);
      const apply = () => duckdbEngine.applyCleanupRules(next.cleanupRules, decisions, () => {
        guard?.check();
        repairedActive(getFilters());
        write?.save(next, Boolean(replacement));
      }, next.lensSpecs, filterCheck);
      let gains: FilterGain[] = [];
      try {
        if (editField && !repair?.active) gains = await duckdbEngine.trackCleanupEdit(editField, state.filters, apply);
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
      let restoredActive = false;
      let urlUpdateFailed = false;
      if (repair?.active) {
        // A history traversal owns its newly opened entry, even if the
        // filters it carries match the entry that approved the repair.
        const live = getFilters();
        let repaired: GlobalFilters | undefined;
        try { repaired = repairedActive(live); } catch { /* A later navigation owns these filters. */ }
        if (repaired) {
          restoredActive = replaceFilters(repaired);
          urlUpdateFailed = !restoredActive;
        }
      } else {
        urlUpdateFailed = !refreshGear();
      }
      if (receipt && 'edit' in receipt && repair) {
        receipt.activeRepairSkipped = Boolean(repair.active && !restoredActive && !urlUpdateFailed);
        const active = restoredActive && repair.active ? { before: repair.active.after, after: repair.active.before } : undefined;
        const saved = repair.saved.map(item => ({ ...item, before: item.after, after: item.before }));
        if (active || saved.length) receipt.repair = {
          mapping: { ...repair.mapping, from: repair.mapping.to, to: repair.mapping.from }, active, saved,
        };
      }
      if (receipt && gains.length) receipt.impact = { selection: filterKey(state.filters), gains };
      setWorkspace(next);
      setFilterUrlUpdateFailed(urlUpdateFailed);
      setExternalWorkspace(undefined);
      if (replacement) {
        setRemovedCards([]);
        setWorkspaceGeneration(previous => previous + 1);
      }
      // A valid, explicitly imported JSON can replace broken settings
      // before the user chooses to open a temporary session.
      if (recovery?.source) setRecovery(undefined);
      advanceRevision(receipt);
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
    }, cleanupReceipt?.edit ?? lensReceipt, history?.action === 'undo' ? 'redo' : 'undo',
    undefined, undefined, cleanupReceipt?.repair).catch(error => {
      if (error instanceof StaleRenameFilterCheck) {
        throw new Error('The matching items changed. Use Rename to review the current filter matches before changing the name again.');
      }
      throw error;
    });
  }

  async function checkFilterMatches(rules: CleanupRules, plan: RenameFilterPlan) {
    const engine = await loadCatalogEngine();
    if (pending.current || revision !== committedRevision.current || !catalog) {
      throw new Error('Cleanup changed. Open the editor again to check the filter matches.');
    }
    const update = engine.checkRenameFilterMatches(rules, decisionsFor(catalog, workspace.lensProfiles),
      workspace.lensSpecs ?? [], plan);
    pendingFilterCheck.current = update;
    try {
      const matches = await update;
      if (revision !== committedRevision.current) throw new Error('Cleanup changed. Check the filter matches again.');
      return matches;
    } finally {
      if (pendingFilterCheck.current === update) pendingFilterCheck.current = undefined;
    }
  }

  function changeLensSpecs(model: string, maker: string, value: LensSpecOverride | null) {
    const specKey = lensSpecKey({ model, maker });
    if (!specKey || (value && lensSpecKey(value) !== specKey)) {
      return Promise.reject(new Error('Choose an identified lens before editing specifications.'));
    }
    return changeWorkspace(() => {
      return { ...workspace, lensSpecs: updateLensSpecOverride(workspace.lensSpecs, specKey, value) };
    }, { specKey, snapshotId: catalog?.id ?? '', label: 'Lens specifications · ' + model });
  }

  function changeLensProfile(profile: LensProfile, label = 'Lens decision') {
    return changeWorkspace(() => {
      const current = lensProfileFor(workspace.lensProfiles, profile.snapshotId, profile.catalogId);
      const decisions = stampLensDecisions(current?.decisions ?? [], profile.decisions);
      return {
        ...workspace,
        lensProfiles: normalizeLensProfiles([
          ...(workspace.lensProfiles ?? []).filter(p => p !== current),
          ...(decisions.length ? [{ ...profile, decisions }] : []),
        ]),
      };
    }, { snapshotId: profile.snapshotId, label });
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
          setExternalWorkspace(latestWorkspace);
          setWorkspace(prev => syncSessionPreferences(prev, latestWorkspace));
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
      if (recovery && !recovery.source) {
        const patch = preferencePatch(update, workspace, workspace);
        setWorkspace(prev => syncPreferences(prev, { ...prev, ...patch }));
        rememberRemoval(workspace);
        return true;
      }
      const persist = () => withWorkspaceLock(() => {
        const write = workspaceWrite();
        try {
          const patch = preferencePatch(update, workspace, write.current);
          const next = { ...write.current, ...patch };
          if (Object.keys(patch).length) {
            const saved = write.save(next);
            // Edits made here still belong to the saved workspace. Advance
            // the recovery base for our own write while detecting other tabs.
            setRecovery(current => current?.source && current.original === write.original
              ? { ...current, original: saved } : current);
          }
          rememberRemoval(write.current);
          setWorkspace(prev => syncSessionPreferences(prev, next));
        } catch (error) {
          setWorkspace(prev => syncSessionPreferences(prev, write.current));
          throw error;
        }
      });
      // A durable preference edit can advance the original recovery bytes.
      // Finish that edit before allowing the temporary catalog to capture them.
      if (recovery?.source) await run('workspace', persist);
      else await persist();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save the workspace.';
      if ('onError' in update && update.onError) update.onError(message);
      else alert(message);
      return false;
    }
  }

  async function readWorkspaceForExport(): Promise<WorkspaceConfig> {
    return recovery && !recovery.source ? workspaceForSave(workspace) : withWorkspaceLock(() => workspaceWrite().exportConfig());
  }

  const cleanupMergeImpact = history?.impact && history.impact.selection === filterKey(state.filters)
    ? { revision: history.revision, gains: history.impact.gains }
    : undefined;
  const incomingFilterKeys = new Map(externalWorkspace?.savedSelections?.map(item => [item.id, item.filterKey]));
  const staleSavedFilters = workspace.savedSelections?.some(selection =>
    incomingFilterKeys.has(selection.id) && incomingFilterKeys.get(selection.id) !== selection.filterKey);

  return {
    workspace, catalog, revision, workspaceGeneration, operation, bootState, sampleError, clear, removedCards,
    recovery, openTemporarily, saveRecoveredWorkspace, readWorkspaceForExport, prepareWorkspaceImport,
    importFile: (source: FileSource, guard?: PublicationGuard) =>
      run('import', () => requestOpen(source, guard?.signal, guard)),
    loadSample: () => run('sample', () => openSample()),
    importWorkspace: (preview: WorkspaceImportPreview, guard?: PublicationGuard) =>
      changeWorkspace(() => preview.next, undefined, 'undo', guard, preview),
    changeRules: (cleanupRules: CleanupRules, edit?: CleanupEdit, repair?: FilterRepair) =>
      changeWorkspace(() => ({
        ...workspace, cleanupRules: edit ? stampCleanupEdit(workspace.cleanupRules, cleanupRules, edit.field, edit.kind) : cleanupRules,
      }), edit, 'undo', undefined, undefined, repair),
    checkFilterMatches, staleSavedFilters, filterUrlUpdateFailed,
    dismissFilterUrlNotice: () => setFilterUrlUpdateFailed(false),
    cleanupReceipt, lensReceipt, cleanupMergeImpact, reverseCleanupEdit,
    changeLensProfile, changeLensSpecs, updatePreferences,
  };
}
