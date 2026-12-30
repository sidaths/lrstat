import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { DashboardActionDialog } from './DashboardDestination';
import { dashboardPages } from '../lib/dashboardRoutes';
import type { PublicationGuard } from '../lib/snapshotStore';
import type { WorkspaceImportPreview } from '../lib/useCatalogSession';
import { STALE_REPLACEMENT, WORKSPACE_BACKUP_FILENAME } from '../lib/workspacePublication';
import { exportWorkspaceJson } from '../lib/workspaceStore';
import type { WorkspaceConfig } from '../types/photo';
import './WorkspaceImportDialog.css';

export interface WorkspaceImportRequest {
  file: File;
  guard?: PublicationGuard;
  finish: (replaced: boolean) => void;
}

interface Props {
  request: WorkspaceImportRequest;
  prepare: (file: File, guard?: PublicationGuard) => Promise<WorkspaceImportPreview>;
  replace: (preview: WorkspaceImportPreview, guard?: PublicationGuard) => Promise<void>;
  onClose: () => void;
  onReplaced: (preview: WorkspaceImportPreview) => void;
}

function WorkspaceContents({ workspace }: { workspace: WorkspaceConfig }) {
  const selections = workspace.savedSelections ?? [];
  const rules = Object.values(workspace.cleanupRules).reduce(
    (count, field) => count + field.aliases.length + field.regexes.length + (field.postRegexes?.length ?? 0), 0,
  );
  const { dashboards, dashboardNavigation: navigation, lensProfiles = [], lensSpecs = [], theme } = workspace;
  const pages = dashboardPages(dashboards, navigation);
  const home = pages.find(page => page.id === navigation.home)?.label;
  const visible = pages.filter(page => !navigation.hidden.includes(page.id));
  const hidden = pages.filter(page => navigation.hidden.includes(page.id));
  return (
    <>
      <p>{selections.length} saved {selections.length === 1 ? 'filter' : 'filters'}
        {selections.length > 0 && ` · ${selections.map(selection => selection.name).join(', ')}`}</p>
      <p>{rules.toLocaleString()} cleanup {rules === 1 ? 'rule' : 'rules'}</p>
      <p>{lensProfiles.length} lens {lensProfiles.length === 1 ? 'profile' : 'profiles'} · {lensSpecs.length} lens specification {lensSpecs.length === 1 ? 'override' : 'overrides'}</p>
      {dashboards.length ? (
        <ul>
          {dashboards.map(board => (
            <li key={board.id}>{board.name} · {board.charts.length} {board.charts.length === 1 ? 'card' : 'cards'}</li>
          ))}
        </ul>
      ) : <p>No saved dashboards</p>}
      <p><strong>Home</strong> · {home}</p>
      <p><strong>Navigation order</strong> · {visible.map(page => page.label).join(', ')}
        {hidden.length > 0 && ` · Hidden: ${hidden.map(page => page.label).join(', ')}`}</p>
      <p><strong>Theme</strong> · {theme.charAt(0).toUpperCase() + theme.slice(1)}</p>
    </>
  );
}

export function WorkspaceImportDialog({ request, prepare, replace, onClose, onReplaced }: Props) {
  const prepareRequest = useEffectEvent((file: File, guard?: PublicationGuard) => prepare(file, guard));
  const [preview, setPreview] = useState<WorkspaceImportPreview>();
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const pending = useRef(false);
  const done = useRef<HTMLButtonElement>(null);
  const { file, guard } = request;

  useEffect(() => {
    let active = true;
    // Skip the discarded setup during React's effect replay.
    queueMicrotask(() => {
      if (!active) return;
      void prepareRequest(file, guard).then(
        prepared => { if (active) setPreview(prepared); },
        reason => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); },
      );
    });
    return () => { active = false; };
  }, [file, guard, attempt]);

  useEffect(() => {
    const close = () => onClose();
    guard?.signal.addEventListener('abort', close);
    if (guard?.signal.aborted) close();
    return () => guard?.signal.removeEventListener('abort', close);
  }, [guard, onClose]);

  useEffect(() => {
    if (complete) done.current?.focus();
  }, [complete]);

  async function confirm() {
    if (!preview || preview.blocked || pending.current || stale) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await replace(preview, guard);
      setComplete(true);
      onReplaced(preview);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setStale(message === STALE_REPLACEMENT);
      setError(message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <DashboardActionDialog title={complete ? 'Workspace replaced' : 'Replace workspace?'}
      busy={busy} onDismiss={onClose} className="workspace-import-dialog">
      {complete && preview ? (
        <>
          <p role="status">Loaded “{file.name}”. {preview.temporary
            ? 'These changes are in the temporary workspace.'
            : 'A backup of the previous workspace is available under More actions.'}</p>
          <div className="dashboard-save-actions">
            <button type="button" className="btn" onClick={() => exportWorkspaceJson(preview.original, WORKSPACE_BACKUP_FILENAME)}>
              Download previous workspace
            </button>
            <button ref={done} type="button" className="btn btn-primary" onClick={onClose}>Done</button>
          </div>
        </>
      ) : (
        <>
          <p><strong>{file.name}</strong></p>
          <p>Workspace files contain settings such as dashboards, saved filters and cleanup rules. Catalog data stays in the open catalog or its .lrstat snapshot.</p>
          {preview && !preview.blocked ? (
            <>
              <h3>Current workspace</h3>
              <WorkspaceContents workspace={preview.current} />
              <h3>After replacement</h3>
              <WorkspaceContents workspace={preview.next} />
              {preview.migratedFrom && <p>Saved charts from workspace version {preview.migratedFrom} will be loaded as a dashboard.</p>}
              <p>{preview.current.cleanupRules === preview.next.cleanupRules
                ? 'The current cleanup rules will be kept.'
                : 'Cleanup rules will be replaced with the rules in this file.'}</p>
              {preview.temporary && <p>The replacement will apply to this temporary session.</p>}
            </>
          ) : !preview && !error && <p role="status">Checking the workspace file…</p>}
          {(error || preview?.blocked) && <p role="alert">Could not load workspace. {error || preview?.blocked}</p>}
          {busy && <p role="status">Replacing the workspace…</p>}
          <div className="dashboard-save-actions">
            <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
            {preview && (
              <button type="button" className="btn" disabled={busy}
                onClick={() => exportWorkspaceJson(preview.original, WORKSPACE_BACKUP_FILENAME)}>
                Back up current workspace
              </button>
            )}
            {(stale || preview?.blocked) ? (
              <button type="button" className="btn btn-primary" onClick={() => {
                setPreview(undefined);
                setError('');
                setStale(false);
                setAttempt(count => count + 1);
              }}>Refresh preview</button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={!preview || busy}
                onClick={() => void confirm()}>Replace workspace</button>
            )}
          </div>
        </>
      )}
    </DashboardActionDialog>
  );
}
