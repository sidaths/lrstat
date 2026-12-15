import { useEffect, useRef, useState } from 'react';
import type { CleanupRules, LensProfile, SnapshotMetadata, WorkspaceConfig } from '../types/photo';
import { decisionsFor, prepareCatalog, type Catalog, type CatalogSource } from './catalogSources';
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
  const [operation, setOperation] = useState<Operation | null>('boot');
  const pending = useRef(false);
  const [bootState, setBootState] = useState<BootLoadState>(() => state.sample
    ? { phase: 'sample', percent: null, statusMessage: 'Loading sample catalog...' }
    : cacheProgress({ phase: 'searching' }));
  const [sampleError, setSampleError] = useState<string | null>(null);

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
    setRevision(v => v + 1);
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
      setRevision(v => v + 1);
      bindCatalog('', 'clear');
      // A direct sample link may have bypassed a real cached catalog.
      if (catalog?.sample) location.reload();
    });
  }

  function changeWorkspace(build: () => WorkspaceConfig | Promise<WorkspaceConfig>) {
    return run('workspace', async () => {
      const next = await build();
      const decisions = decisionsFor(catalog?.id ?? '', next.lensProfiles);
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
      setRevision(v => v + 1);
      refreshGear();
    });
  }

  async function changeLensProfile(profile: LensProfile) {
    if (!catalog || profile.snapshotId !== catalog.id) throw new Error('The active snapshot has changed.');
    const lensProfiles = normalizeLensProfiles([
      ...(workspace.lensProfiles ?? []).filter(p => p.snapshotId !== catalog.id),
      ...(profile.decisions.length ? [profile] : []),
    ]);
    await changeWorkspace(() => ({ ...workspace, lensProfiles }));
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
    changeRules: (cleanupRules: CleanupRules) => changeWorkspace(() => ({ ...workspace, cleanupRules })),
    changeLensProfile, updatePreferences,
  };
}
