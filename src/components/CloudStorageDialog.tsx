import { useEffect, useId, useRef, useState, type ReactNode, type PointerEvent } from 'react';
import {
  Download,
  RefreshCw,
  Camera,
  CloudUpload,
  SlidersHorizontal,
  Trash2,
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
import { WORKSPACE_VERSION } from '../lib/workspaceStore';
import { CloudAvatar } from './CloudAvatar';

interface CloudStorageDialogProps {
  initialMode: 'save' | 'load';
  onClose: () => void;
  cloud: ReturnType<typeof useCloudStorage>;
  catalog: Catalog | null;
  readWorkspaceForExport: () => Promise<WorkspaceConfig>;
  busy: boolean;
  progress: IngestProgress | null;
  onLoadSnapshotFile: (file: File, connection: DriveConnection) => Promise<void>;
  onLoadWorkspaceFile: (file: File, connection: DriveConnection) => Promise<boolean>;
}

const SECTIONS = [
  { id: 'snapshots', label: 'Snapshots', Icon: Camera },
  { id: 'workspaces', label: 'Workspaces', Icon: SlidersHorizontal },
] as const;
type ActiveSection = typeof SECTIONS[number]['id'];

function DriveFileRow({ name, details, loadFirst, disabled, onLoad, onReplace, onTrash }: {
  name: string;
  details: ReactNode;
  loadFirst: boolean;
  disabled: boolean;
  onLoad: () => void;
  onReplace?: () => void;
  onTrash: () => void;
}) {
  const nameId = useId();
  return (
    <li className="cloud-item">
      <div className="cloud-item-main">
        <div className="cloud-item-name" id={nameId}>{name}</div>
        <div className="cloud-item-meta">{details}</div>
      </div>
      <div className="cloud-item-actions">
        <button type="button" className={`btn btn-sm${loadFirst ? ' btn-primary' : ''}`}
          disabled={disabled} onClick={onLoad} aria-describedby={nameId} title="Load into this browser"
        >
          <Download size={14} aria-hidden="true" />
          Load
        </button>
        {onReplace && (
          <button type="button" className="btn btn-sm" disabled={disabled} onClick={onReplace}
            aria-describedby={nameId} title="Overwrite the contents of this Drive file"
          >
            <CloudUpload size={14} aria-hidden="true" />
            Replace
          </button>
        )}
        <button type="button" className="btn btn-danger-ghost btn-sm cloud-item-delete"
          disabled={disabled} onClick={onTrash} aria-describedby={nameId} title="Move to Google Drive Trash"
        >
          <Trash2 size={14} aria-hidden="true" />
          Trash
        </button>
      </div>
    </li>
  );
}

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
  readWorkspaceForExport,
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
  const panelId = useId();
  const inputId = useId();
  const tabId = (id: ActiveSection) => `${panelId}-${id}`;
  const loadFirst = initialMode === 'load';
  const snapshots = section === 'snapshots';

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
  const account = cloud.account?.email || cloud.account?.displayName;
  const drive = account ? `Google Drive (${account})` : 'Google Drive';
  const listed = signedIn && !files.loadingList && !files.listError;
  const importing = actionBusy ? progress : null;
  const transfer = files.transfer;
  const percent = importing ? importing.percent : transfer?.percent;
  const canSaveSnapshot = !!catalog && !catalog.sample;
  const activeError = localError?.message ?? (cloud.message?.kind === 'error' ? cloud.message.text : null);

  useEffect(() => {
    const el = dialogRef.current!;
    if (!el.open) {
      el.showModal();
      el.querySelector<HTMLElement>('[data-cloud-initial-focus]')?.focus();
    }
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
    if (replace && !window.confirm(
      `Replace "${replace.name}" in ${drive}? This overwrites the file with the open catalog and keeps its Drive filename.`,
    )) return;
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
      `Replace workspace "${replace.workspaceName}" in ${drive}? This overwrites the file with this browser’s workspace and keeps its Drive filename.`,
    )) return;
    void run(async () => {
      const name = replace?.workspaceName ?? (workspaceName.trim() || 'Default Workspace');
      const config = await readWorkspaceForExport();
      const saved = await files.provider.saveWorkspace({ name, config, replace }, connection);
      return `${replace ? 'Updated' : 'Saved'} workspace "${saved.workspaceName}" in Google Drive.`;
    }, true);
  }

  function loadWorkspace(item: CloudWorkspaceItem) {
    void run(async () => {
      const { json, name } = await files.provider.loadWorkspace(item.id, connection);
      connection.check();
      const replaced = await onLoadWorkspaceFile(new File([json], name, { type: 'application/json' }), connection);
      if (!replaced) return;
      return `Loaded workspace "${item.workspaceName}" into this browser.`;
    });
  }

  function trashFile(item: CloudSnapshotItem | CloudWorkspaceItem, displayName: string) {
    if (!window.confirm(`Move "${displayName}" to Trash in ${drive}? You can restore this file in Google Drive.`)) return;
    void run(async () => {
      await files.provider.deleteFile(item, connection);
      return `Moved "${displayName}" to Google Drive Trash.`;
    }, true);
  }

  const saveForm = (
    <div className="cloud-save">
      <form onSubmit={event => {
        event.preventDefault();
        if (snapshots) saveSnapshot();
        else saveWorkspace();
      }}>
        <label htmlFor={inputId}>{snapshots ? 'Snapshot filename' : 'Workspace name'}</label>
        <div className="cloud-save-form">
          <input
            id={inputId}
            type="text"
            className="cloud-input"
            value={snapshots ? snapshotName : workspaceName}
            onChange={event => (snapshots ? setSnapshotName : setWorkspaceName)(event.target.value)}
            disabled={isBusy}
            data-cloud-initial-focus={!loadFirst ? true : undefined}
          />
          <button type="submit" className={`btn${loadFirst ? '' : ' btn-primary'}`} disabled={isBusy}>
            <CloudUpload size={15} aria-hidden="true" />
            {snapshots ? 'Save snapshot' : 'Save workspace'}
          </button>
        </div>
      </form>
    </div>
  );

  const saveContent = !snapshots || canSaveSnapshot ? saveForm : (
    <p className="cloud-hint">
      {catalog?.sample
        ? 'Import your own catalog to save a snapshot. The sample stays built in.'
        : 'Open or import a catalog to save a snapshot to Google Drive.'}
    </p>
  );
  const currentItems = snapshots ? files.snapshots : files.workspaces;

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
          <h1 id={titleId}>{loadFirst ? 'Load from' : 'Save to'} {cloud.providerLabel}</h1>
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

          {cloud.account && (
            <div className="cloud-dialog-account">
              <CloudAvatar account={cloud.account} size="sm" expired={cloud.status === 'expired'} />
              <span>{account}</span>
            </div>
          )}
        </div>

        {cloud.status === 'signing_in' && (
          <div className="cloud-banner cloud-banner-warn" role="status">Waiting for Google sign-in…</div>
        )}

        {cloud.status === 'signed_out' && (
          <div className="cloud-banner cloud-banner-warn" role="status">
            <span>Connect your Google Drive account.</span>
            <button type="button" className="btn btn-primary btn-sm" data-cloud-initial-focus onClick={() => void cloud.signIn()}>
              Sign in with Google
            </button>
          </div>
        )}

        {cloud.status === 'expired' && (
          <div className="cloud-banner cloud-banner-warn" role="status">
            <span>Your Google Drive session expired.</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isBusy}
              data-cloud-initial-focus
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
            <span>
              Could not refresh the Drive file list. {files.listError}
              {currentItems.length > 0 && ' Showing the last successful list.'}
            </span>
            <button type="button" className="btn btn-sm" disabled={isBusy} onClick={() => void files.refreshFiles()}>
              Retry list
            </button>
          </div>
        )}

        {actionBusy && (
          <div className="cloud-transfer" aria-live="polite">
            <div className="cloud-transfer-row">
              <span>{importing?.message ?? transfer?.label ?? 'Waiting for Google Drive…'}</span>
              {!importing && transfer && (
                <span className="tabular">
                  {formatBytes(transfer.bytesLoaded)}
                  {transfer.bytesTotal ? ` / ${formatBytes(transfer.bytesTotal)}` : ''}
                </span>
              )}
            </div>
            <progress className="boot-progress" aria-label={importing?.message ?? transfer?.label ?? 'Waiting for Google Drive…'}
              max={100} value={percent ?? undefined} />
          </div>
        )}

        <div className="cloud-tabs" role="tablist" aria-label="Google Drive file type" onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' || (event.key !== 'End' && !snapshots)
            ? 'snapshots' : 'workspaces';
          setSection(next);
          document.getElementById(tabId(next))?.focus();
        }}>
          {SECTIONS.map(({ id, Icon, label }) => (
            <button
              key={id}
              id={tabId(id)}
              type="button"
              role="tab"
              aria-controls={panelId}
              aria-selected={section === id}
              tabIndex={section === id ? 0 : -1}
              className="cloud-tab"
              data-cloud-initial-focus={signedIn && section === id && (loadFirst || (snapshots && !canSaveSnapshot))
                ? true : undefined}
              onClick={() => setSection(id)}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{label}{listed && ` (${files[id].length})`}</span>
            </button>
          ))}
        </div>

        <div id={panelId} role="tabpanel" aria-labelledby={tabId(section)} className="cloud-panel">
          {signedIn && (
            <>
              {!loadFirst && saveContent}
              <section className="cloud-files" aria-label={snapshots ? 'Snapshots in Drive' : 'Workspaces in Drive'}>
                <div className="cloud-files-header">
                  <h2>{snapshots ? 'Snapshots in Drive' : 'Workspaces in Drive'}</h2>
                  {files.loadingList && (
                    <span className="cloud-hint" role="status">
                      {currentItems.length ? 'Refreshing…' : 'Loading…'}
                    </span>
                  )}
                </div>
                {!snapshots && (
                  <p className="cloud-hint">
                    Loading a full workspace replaces this browser’s theme, dashboards, navigation, saved selections,
                    cleanup rules, lens decisions and lens specifications.
                  </p>
                )}
                {currentItems.length > 0 ? (
                  <ul className="cloud-list" role="list" aria-busy={files.loadingList}>
                    {snapshots ? files.snapshots.map(item => (
                      <DriveFileRow
                        key={item.id}
                        name={item.name}
                        details={<>
                          {item.totalRows !== undefined && <span>{item.totalRows.toLocaleString()} items</span>}
                          <span>{formatBytes(item.sizeBytes)}</span>
                          <span>{formatProcessedTimestamp(item.modifiedTime)}</span>
                        </>}
                        disabled={isBusy}
                        loadFirst={loadFirst}
                        onLoad={() => loadSnapshot(item.id)}
                        onReplace={canSaveSnapshot ? () => saveSnapshot(item) : undefined}
                        onTrash={() => trashFile(item, item.name)}
                      />
                    )) : files.workspaces.map(item => (
                      <DriveFileRow
                        key={item.id}
                        name={item.workspaceName}
                        details={<>
                          {item.dashboardCount !== undefined && <span>
                            {item.dashboardCount} {item.dashboardCount === 1 ? 'dashboard' : 'dashboards'}
                          </span>}
                          {item.savedChartsCount !== undefined && <span>{item.savedChartsCount} charts</span>}
                          {item.lensProfilesCount !== undefined && item.lensProfilesCount > 0 && (
                            <span>{item.lensProfilesCount} lens profiles</span>
                          )}
                          <span>{formatProcessedTimestamp(item.modifiedTime)}</span>
                        </>}
                        disabled={isBusy}
                        loadFirst={loadFirst}
                        onLoad={() => loadWorkspace(item)}
                        onReplace={(item.workspaceVersion ?? 0) <= WORKSPACE_VERSION ? () => saveWorkspace(item) : undefined}
                        onTrash={() => trashFile(item, item.workspaceName)}
                      />
                    ))}
                  </ul>
                ) : listed && (
                  <p className="cloud-empty">
                    {snapshots ? <>No <code>.lrstat</code> snapshots saved in Google Drive yet.</>
                      : 'No workspaces saved in Google Drive yet.'}
                  </p>
                )}
              </section>
              {loadFirst && saveContent}
              <p className="cloud-footer-note">
                Drive folder <code>LRStat/{snapshots ? 'Snapshots' : 'Workspaces'}</code>
              </p>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
