import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DriveConnection, DriveSession } from './driveSession';
import { GoogleDriveProvider } from './googleDriveProvider';
import type { CloudSnapshotItem, CloudTransferProgress, CloudWorkspaceItem } from './types';

export function useDriveFiles(session: DriveSession, connection: DriveConnection) {
  const provider = useMemo(() => new GoogleDriveProvider({ session }), [session]);
  const [snapshots, setSnapshots] = useState<CloudSnapshotItem[]>([]);
  const [workspaces, setWorkspaces] = useState<CloudWorkspaceItem[]>([]);
  const [listError, setListError] = useState<string>();
  const [loadingList, setLoadingList] = useState(!!connection.session);
  const [transfer, setTransfer] = useState<CloudTransferProgress | null>(null);
  const latest = useRef(0);
  const pendingList = useRef<AbortController | null>(null);

  const refreshFiles = useCallback(async () => {
    if (!connection.session || connection.signal.aborted) return;
    const request = ++latest.current;
    const controller = new AbortController();
    pendingList.current?.abort();
    pendingList.current = controller;
    const signal = AbortSignal.any([connection.signal, controller.signal]);
    setLoadingList(true);
    setListError(undefined);
    try {
      const [nextSnapshots, nextWorkspaces] = await Promise.all([
        provider.listSnapshots(connection, signal),
        provider.listWorkspaces(connection, signal),
      ]);
      connection.check();
      if (request !== latest.current) return;
      setSnapshots(nextSnapshots);
      setWorkspaces(nextWorkspaces);
    } catch (error) {
      if (request === latest.current && !connection.signal.aborted) {
        setListError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      controller.abort();
      if (request === latest.current && !connection.signal.aborted) {
        pendingList.current = null;
        setLoadingList(false);
      }
    }
  }, [connection, provider]);

  useEffect(() => {
    // Opening the dialog is the first request, including on returning visits.
    const request = latest.current;
    queueMicrotask(() => { if (latest.current === request) void refreshFiles(); });
    return () => {
      ++latest.current;
      pendingList.current?.abort();
    };
  }, [refreshFiles]);

  function onProgress(progress: CloudTransferProgress) {
    if (!connection.signal.aborted) setTransfer(progress);
  }

  return { provider, snapshots, workspaces, listError, loadingList, refreshFiles, transfer, setTransfer, onProgress };
}
