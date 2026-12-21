import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import {
  Download,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Catalog } from '../lib/catalogSources';
import { useDriveFiles } from '../lib/cloudStorage/useDriveFiles';
import { CloudMutationUnconfirmedError, type CloudSnapshotItem, type CloudWorkspaceItem } from '../lib/cloudStorage/types';
import type { DriveConnection } from '../lib/cloudStorage/driveSession';
import type { useCloudStorage } from '../lib/cloudStorage/useCloudStorage';
import {
  buildLrstatDownloadFilename,
  formatBytes,
  formatProcessedTimestamp,
} from '../lib/snapshotMeta';
import type { IngestProgress, WorkspaceConfig } from '../types/photo';
import { CloudAvatar } from './CloudAvatar';

interface CloudStorageDialogProps {
  initialMode: 'save' | 'load';
  onClose: () => void;
  cloud: ReturnType<typeof useCloudStorage>;
  catalog: Catalog | null;
  workspace: WorkspaceConfig;
  busy: boolean;
  progress: IngestProgress | null;
  onLoadSnapshotFile: (file: File, connection: DriveConnection) => Promise<void>;
  onLoadWorkspaceFile: (file: File, connection: DriveConnection) => Promise<void>;
}

type ActiveSection = 'snapshots' | 'workspaces';

function outside(event: PointerEvent<HTMLDialogElement>) {
  const r = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < r.left ||
    event.clientX > r.right ||
    event.clientY < r.top ||
    event.clientY > r.bottom
  );
}

// Keep only the selected section across same-account expiry and reconnect.
// Every connection gets fresh rows, drafts, progress and error states.
export function CloudStorageDialog(props: CloudStorageDialogProps) {
  const [section, setSection] = useState<ActiveSection>('snapshots');
  return <DriveDialog key={props.cloud.connection.generation} {...props}
    section={section} setSection={setSection} />;
}

function DriveDialog({
  section,
  setSection,
  progress,
  initialMode,
  onClose,
  cloud,
  catalog,
  workspace,
  busy,
  onLoadSnapshotFile,
  onLoadWorkspaceFile,
}: CloudStorageDialogProps & {
  section: ActiveSection;
  setSection: (section: ActiveSection) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  const titleId = useId();
  const snapshotTabId = useId();
  const workspaceTabId = useId();
  const snapshotInputId = useId();
  const workspaceInputId = useId();

  const [snapshotName, setSnapshotName] = useState(() =>
    catalog && !catalog.sample ? buildLrstatDownloadFilename(catalog.metadata.sourceFileName) : '',
  );
  const [workspaceName, setWorkspaceName] = useState('Default Workspace');
  const [actionBusy, setActionBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<Error | null>(null);

  const { connection } = cloud;
  const files = useDriveFiles(cloud.session, connection);
  const isBusy = busy || actionBusy || cloud.status === 'signing_in';
  const signedIn = cloud.status === 'signed_in';
  const listed = signedIn && !files.loadingList && !files.listError;
  const importing = actionBusy ? progress : null;
  const transfer = files.transfer;
  const percent = importing ? importing.percent : transfer?.percent;
  const canSaveSnapshot = !!catalog && !catalog.sample;
  const activeError = localError?.message ?? (cloud.message?.kind === 'error' ? cloud.message.text : null);

  useEffect(() => {
    const el = dialogRef.current!;
    if (!el.open) el.showModal();
  }, []);

  useEffect(() => {
    if (catalog && !catalog.sample) {
      setSnapshotName((prev) =>
        prev || buildLrstatDownloadFilename(catalog.metadata.sourceFileName),
      );
    }
  }, [catalog]);

  async function run(action: () => Promise<string | void>, refresh = false) {
    if (isBusy || cloud.status !== 'signed_in') return;
    setLocalError(null);
    setStatusMessage(null);
    setActionBusy(true);
    try {
      connection.check();
      const message = await action();
      connection.check();
      if (message) setStatusMessage(message);
      if (refresh) void files.refreshFiles();
    } catch (error) {
      if (!connection.signal.aborted) {
        setLocalError(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      if (!connection.signal.aborted) {
        setActionBusy(false);
        files.setTransfer(null);
      }
    }
  }

  function saveSnapshot(replace?: CloudSnapshotItem) {
    if (!canSaveSnapshot || !catalog) return;
    if (replace && !window.confirm(`Replace "${replace.name}" in Google Drive with the open catalog?`)) return;
    void run(async () => {
      const name = replace?.name ?? (snapshotName.trim() || buildLrstatDownloadFilename(catalog.metadata.sourceFileName));
      const saved = await files.provider.saveSnapshot({
        name, bytes: catalog.bytes, metadata: catalog.metadata, snapshotId: catalog.id,
        replace, onProgress: files.onProgress,
      }, connection);
      return `${replace ? 'Updated' : 'Saved'} "${saved.name}" in Google Drive.`;
    }, true);
  }

  function loadSnapshot(fileId: string) {
    void run(async () => {
      const { bytes, name } = await files.provider.loadSnapshot(fileId, files.onProgress, connection);
      connection.check();
      const file = new File([bytes as unknown as BlobPart], name, { type: 'application/octet-stream' });
      await onLoadSnapshotFile(file, connection);
      connection.check();
      dialogRef.current?.close();
    });
  }

  function saveWorkspace(replace?: CloudWorkspaceItem) {
    if (replace && !window.confirm(
      `Replace workspace "${replace.workspaceName}" in Google Drive with your current settings, cleanup rules, lens decisions, lens specifications and charts?`,
    )) return;
    void run(async () => {
      const name = replace?.workspaceName ?? (workspaceName.trim() || 'Default Workspace');
      const saved = await files.provider.saveWorkspace({ name, config: workspace, replace }, connection);
      return `${replace ? 'Updated' : 'Saved'} workspace "${saved.workspaceName}" in Google Drive.`;
    }, true);
  }

  function loadWorkspace(item: CloudWorkspaceItem) {
    void run(async () => {
      const { json, name } = await files.provider.loadWorkspace(item.id, connection);
      connection.check();
      await onLoadWorkspaceFile(new File([json], name, { type: 'application/json' }), connection);
      return `Loaded workspace "${item.workspaceName}" into this browser.`;
    });
  }

  function trashFile(item: CloudSnapshotItem | CloudWorkspaceItem, displayName: string) {
    if (!window.confirm(`Move "${displayName}" to your Google Drive Trash?`)) return;
    void run(async () => {
      await files.provider.deleteFile(item, connection);
      return `Moved "${displayName}" to Google Drive Trash.`;
    }, true);
  }

  return (
    <dialog
      ref={dialogRef}
      className="import-dialog cloud-dialog"
      aria-labelledby={titleId}
      {...({ closedby: isBusy ? 'none' : 'any' } as Record<string, string>)}
      onCancel={(e) => {
        if (isBusy) e.preventDefault();
      }}
      onClose={onClose}
      onPointerDown={(e) => {
        pressedOutside.current = !('closedBy' in HTMLDialogElement.prototype) && outside(e);
      }}
      onPointerUp={(e) => {
        if (!isBusy && pressedOutside.current && outside(e)) {
          e.currentTarget.close();
        }
      }}
    >
      <div className="dialog-body">
        <div className="dialog-header">
          <div className="cloud-dialog-title-wrap">
            <h1 id={titleId}>{cloud.providerLabel}</h1>
            {cloud.account && (
              <div className="cloud-dialog-account">
                <CloudAvatar account={cloud.account} size="sm" expired={cloud.status === 'expired'} />
                <span>{cloud.account.email || cloud.account.displayName}</span>
              </div>
            )}
          </div>

          <div className="cloud-dialog-header-actions">
            {cloud.status === 'signed_in' && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={isBusy || files.loadingList}
                onClick={() => {
                  if (!(localError instanceof CloudMutationUnconfirmedError)) setLocalError(null);
                  void files.refreshFiles();
                }}
                aria-label="Refresh files from Google Drive"
                title="Refresh list"
              >
                <RefreshCw size={14} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              disabled={isBusy}
              onClick={() => dialogRef.current?.close()}
              aria-label="Close dialog"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        {cloud.status === 'signed_out' && (
          <div className="cloud-banner cloud-banner-warn" role="status">
            <span>Sign in to load or save files.</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void cloud.signIn()}>
              Sign in with Google
            </button>
          </div>
        )}

        {cloud.status === 'expired' && (
          <div className="cloud-banner cloud-banner-warn" role="status">
            <span>Your Google Drive session expired. Reconnect to load or save files.</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isBusy}
              onClick={() => void cloud.signIn()}
            >
              Reconnect
            </button>
          </div>
        )}

        {activeError && (
          <div className="error-banner" role="alert">
            <span>{activeError}</span>
            {localError instanceof CloudMutationUnconfirmedError && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={isBusy || files.loadingList}
                onClick={() => void files.refreshFiles()}
              >
                Check Drive file list
              </button>
            )}
          </div>
        )}

        {statusMessage && (
          <div className="cloud-banner cloud-banner-ok" role="status">
            {statusMessage}
          </div>
        )}

        {cloud.tabOnly && (
          <p className="cloud-hint">Google Drive is connected for this tab. Browser storage is unavailable.</p>
        )}

        {files.listError && (
          <div className="cloud-banner cloud-banner-warn" role="status">
            <span>Could not refresh the Drive file list. {files.listError}</span>
            <button type="button" className="btn btn-sm" disabled={isBusy} onClick={() => void files.refreshFiles()}>
              Retry list
            </button>
          </div>
        )}

        {(importing || transfer) && (
          <div className="cloud-transfer" aria-live="polite">
            <div className="cloud-transfer-row">
              <span>{importing?.message ?? transfer?.label}</span>
              {!importing && transfer && (
                <span className="tabular">
                  {formatBytes(transfer.bytesLoaded)}
                  {transfer.bytesTotal ? ` / ${formatBytes(transfer.bytesTotal)}` : ''}
                </span>
              )}
            </div>
            <progress className="boot-progress" aria-label={importing?.message ?? transfer?.label}
              max={100} value={percent ?? undefined} />
          </div>
        )}

        <div className="cloud-tabs" role="tablist" aria-label="Cloud storage sections">
          <button
            id={snapshotTabId}
            type="button"
            role="tab"
            aria-selected={section === 'snapshots'}
            className={`cloud-tab${section === 'snapshots' ? ' is-active' : ''}`}
            onClick={() => setSection('snapshots')}
          >
            <Upload size={14} aria-hidden="true" />
            <span>Snapshots{listed && ` (${files.snapshots.length})`}</span>
          </button>
          <button
            id={workspaceTabId}
            type="button"
            role="tab"
            aria-selected={section === 'workspaces'}
            className={`cloud-tab${section === 'workspaces' ? ' is-active' : ''}`}
            onClick={() => setSection('workspaces')}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Workspaces{listed && ` (${files.workspaces.length})`}</span>
          </button>
        </div>

        {section === 'snapshots' ? (
          <div role="tabpanel" aria-labelledby={snapshotTabId} className="cloud-panel">
            <form className="cloud-save-form" onSubmit={(event) => { event.preventDefault(); saveSnapshot(); }}>
              <label htmlFor={snapshotInputId} className="visually-hidden">
                Snapshot filename
              </label>
              <input
                id={snapshotInputId}
                type="text"
                className="cloud-input"
                placeholder="catalog-YYYY-MM-DD.lrstat"
                value={snapshotName}
                onChange={(e) => setSnapshotName(e.target.value)}
                disabled={!canSaveSnapshot || isBusy || cloud.status !== 'signed_in'}
                autoFocus={initialMode === 'save' && canSaveSnapshot}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!canSaveSnapshot || isBusy || cloud.status !== 'signed_in'}
              >
                <Save size={14} aria-hidden="true" />
                <span>Save snapshot</span>
              </button>
            </form>
            {!canSaveSnapshot && (
              <p className="cloud-hint">
                {catalog?.sample
                  ? 'The built-in sample catalog cannot be saved to Google Drive. Import your own catalog first.'
                  : 'Open or import a catalog to save a .lrstat snapshot to Google Drive.'}
              </p>
            )}

            <div className="cloud-list" aria-busy={files.loadingList}>
              {!signedIn ? null : files.loadingList && files.snapshots.length === 0 ? (
                <p className="cloud-empty">Loading snapshots from Google Drive...</p>
              ) : files.snapshots.length === 0 ? (
                <p className="cloud-empty">
                  {files.listError ? 'Snapshots unavailable.' : <>No <code>.lrstat</code> snapshots saved in Google Drive yet.</>}
                </p>
              ) : (
                files.snapshots.map((item) => (
                  <div key={item.id} className="cloud-item">
                    <div className="cloud-item-main">
                      <div className="cloud-item-name" title={item.name}>
                        {item.name}
                      </div>
                      <div className="cloud-item-meta">
                        {item.totalRows !== undefined && (
                          <span>{item.totalRows.toLocaleString()} items</span>
                        )}
                        <span>{formatBytes(item.sizeBytes)}</span>
                        <span>{formatProcessedTimestamp(item.modifiedTime)}</span>
                      </div>
                    </div>
                    <div className="cloud-item-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={isBusy || cloud.status !== 'signed_in'}
                        onClick={() => loadSnapshot(item.id)}
                      >
                        <Download size={14} aria-hidden="true" />
                        <span>Load</span>
                      </button>
                      {canSaveSnapshot && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={isBusy || cloud.status !== 'signed_in'}
                          onClick={() => saveSnapshot(item)}
                          title="Overwrite this Drive file with the currently open catalog"
                        >
                          <Upload size={14} aria-hidden="true" />
                          <span>Replace</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-sm cloud-item-delete"
                        disabled={isBusy || cloud.status !== 'signed_in'}
                        onClick={() => trashFile(item, item.name)}
                        aria-label={`Delete ${item.name}`}
                        title="Move to Google Drive Trash"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div role="tabpanel" aria-labelledby={workspaceTabId} className="cloud-panel">
            <form className="cloud-save-form" onSubmit={(event) => { event.preventDefault(); saveWorkspace(); }}>
              <label htmlFor={workspaceInputId} className="visually-hidden">
                Workspace name
              </label>
              <input
                id={workspaceInputId}
                type="text"
                className="cloud-input"
                placeholder="Workspace name (e.g. Travel Rules)"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                disabled={isBusy || cloud.status !== 'signed_in'}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isBusy || cloud.status !== 'signed_in'}
              >
                <Save size={14} aria-hidden="true" />
                <span>Save workspace</span>
              </button>
            </form>
            <p className="cloud-hint">
              Loading a full workspace replaces this browser’s theme, saved charts, cleanup rules, lens decisions and lens specifications.
            </p>

            <div className="cloud-list" aria-busy={files.loadingList}>
              {!signedIn ? null : files.loadingList && files.workspaces.length === 0 ? (
                <p className="cloud-empty">Loading workspaces from Google Drive...</p>
              ) : files.workspaces.length === 0 ? (
                <p className="cloud-empty">{files.listError ? 'Workspaces unavailable.' : 'No workspaces saved in Google Drive yet.'}</p>
              ) : (
                files.workspaces.map((item) => (
                  <div key={item.id} className="cloud-item">
                    <div className="cloud-item-main">
                      <div className="cloud-item-name" title={item.name}>
                        {item.workspaceName}
                      </div>
                      <div className="cloud-item-meta">
                        {item.savedChartsCount !== undefined && (
                          <span>{item.savedChartsCount} charts</span>
                        )}
                        {item.lensProfilesCount !== undefined && item.lensProfilesCount > 0 && (
                          <span>{item.lensProfilesCount} lens profiles</span>
                        )}
                        <span>{formatProcessedTimestamp(item.modifiedTime)}</span>
                      </div>
                    </div>
                    <div className="cloud-item-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={isBusy || cloud.status !== 'signed_in'}
                        onClick={() => loadWorkspace(item)}
                      >
                        <Download size={14} aria-hidden="true" />
                        <span>Load</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isBusy || cloud.status !== 'signed_in'}
                        onClick={() => saveWorkspace(item)}
                        title="Overwrite this Drive workspace with your current local workspace"
                      >
                        <Upload size={14} aria-hidden="true" />
                        <span>Replace</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-sm cloud-item-delete"
                        disabled={isBusy || cloud.status !== 'signed_in'}
                        onClick={() => trashFile(item, item.workspaceName)}
                        aria-label={`Delete ${item.workspaceName}`}
                        title="Move to Google Drive Trash"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <p className="cloud-footer-note">
          LRStat saves files in the <code>LRStat/</code> folder of your Google Drive.
        </p>
      </div>
    </dialog>
  );
}
