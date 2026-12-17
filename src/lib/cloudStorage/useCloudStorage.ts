import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SnapshotMetadata, WorkspaceConfig } from '../../types/photo';
import { getDefaultCloudProvider } from './registry';
import {
  CLOUD_ACCOUNT_STORAGE_KEY,
  CLOUD_SESSION_STORAGE_KEY,
  CloudAuthExpiredError,
  type CloudAccount,
  type CloudSnapshotItem,
  type CloudTransferProgress,
  type CloudWorkspaceItem,
} from './types';

export type CloudAuthStatus = 'signed_out' | 'signing_in' | 'signed_in' | 'expired';

export function useCloudStorage() {
  const provider = useMemo(() => getDefaultCloudProvider(), []);
  const initialSession = useMemo(() => provider.restoreSession(), [provider]);
  const initialAccount = useMemo(
    () => initialSession?.account ?? provider.restoreRememberedAccount(),
    [initialSession, provider],
  );

  const [status, setStatus] = useState<CloudAuthStatus>(() =>
    initialSession ? 'signed_in' : initialAccount ? 'expired' : 'signed_out',
  );
  const [account, setAccount] = useState<CloudAccount | null>(() => initialAccount);
  const [snapshots, setSnapshots] = useState<CloudSnapshotItem[]>([]);
  const [workspaces, setWorkspaces] = useState<CloudWorkspaceItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [transfer, setTransfer] = useState<CloudTransferProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFailure = useCallback((err: unknown): never => {
    if (err instanceof CloudAuthExpiredError) {
      setStatus('expired');
      setError(err.message);
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    setError(message);
    throw err;
  }, []);

  const refreshFiles = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const [nextSnapshots, nextWorkspaces] = await Promise.all([
        provider.listSnapshots(),
        provider.listWorkspaces(),
      ]);
      setSnapshots(nextSnapshots);
      setWorkspaces(nextWorkspaces);
    } catch (err) {
      handleFailure(err);
    } finally {
      setLoadingList(false);
    }
  }, [handleFailure, provider]);

  useEffect(() => {
    if (!initialSession) return;
    let cancelled = false;
    setLoadingList(true);
    Promise.all([provider.listSnapshots(), provider.listWorkspaces()])
      .then(([nextSnapshots, nextWorkspaces]) => {
        if (cancelled) return;
        setSnapshots(nextSnapshots);
        setWorkspaces(nextWorkspaces);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof CloudAuthExpiredError) {
          setStatus('expired');
          setError(err.message);
        } else {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialSession, provider]);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (
        ev.key !== null &&
        ev.key !== CLOUD_SESSION_STORAGE_KEY &&
        ev.key !== CLOUD_ACCOUNT_STORAGE_KEY
      ) {
        return;
      }
      const nextSession = provider.restoreSession();
      const nextAccount = nextSession?.account ?? provider.restoreRememberedAccount();
      setAccount(nextAccount);
      if (nextSession) {
        setStatus('signed_in');
        setError(null);
        void refreshFiles().catch(() => {});
      } else if (nextAccount) {
        setTransfer(null);
        setStatus('expired');
      } else {
        setTransfer(null);
        setSnapshots([]);
        setWorkspaces([]);
        setError(null);
        setStatus('signed_out');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [provider, refreshFiles]);

  const signIn = useCallback(
    async (prompt?: '' | 'select_account' | 'consent'): Promise<boolean> => {
      const hadAccount = account !== null;
      setStatus('signing_in');
      setError(null);
      let signedIn = false;
      try {
        const session = await provider.signIn({
          prompt,
          hint: account?.email || undefined,
        });
        signedIn = true;
        setAccount(session.account);
        setStatus('signed_in');
        await refreshFiles();
        return true;
      } catch (err) {
        if (err instanceof CloudAuthExpiredError) {
          setStatus('expired');
        } else if (!signedIn) {
          setStatus(hadAccount ? 'expired' : 'signed_out');
        }
        setError(err instanceof Error ? err.message : String(err));
        return signedIn;
      }
    },
    [account, provider, refreshFiles],
  );

  const signOut = useCallback(async () => {
    setError(null);
    setTransfer(null);
    setSnapshots([]);
    setWorkspaces([]);
    setAccount(null);
    setStatus('signed_out');
    await provider.signOut();
  }, [provider]);

  const saveSnapshot = useCallback(
    async (input: {
      name: string;
      bytes: Uint8Array;
      metadata: SnapshotMetadata;
      snapshotId: string;
      overwriteId?: string;
    }) => {
      setError(null);
      setTransfer({
        phase: 'uploading',
        label: `Uploading ${input.name}...`,
        bytesLoaded: 0,
        bytesTotal: input.bytes.byteLength,
        percent: 0,
      });
      try {
        const saved = await provider.saveSnapshot({
          ...input,
          onProgress: setTransfer,
        });
        await refreshFiles();
        return saved;
      } catch (err) {
        return handleFailure(err);
      } finally {
        setTransfer(null);
      }
    },
    [handleFailure, provider, refreshFiles],
  );

  const loadSnapshot = useCallback(
    async (fileId: string) => {
      setError(null);
      setTransfer({
        phase: 'downloading',
        label: 'Downloading snapshot...',
        bytesLoaded: 0,
        bytesTotal: null,
        percent: null,
      });
      try {
        return await provider.loadSnapshot(fileId, setTransfer);
      } catch (err) {
        return handleFailure(err);
      } finally {
        setTransfer(null);
      }
    },
    [handleFailure, provider],
  );

  const saveWorkspace = useCallback(
    async (input: { name: string; config: WorkspaceConfig; overwriteId?: string }) => {
      setError(null);
      try {
        const saved = await provider.saveWorkspace(input);
        await refreshFiles();
        return saved;
      } catch (err) {
        return handleFailure(err);
      }
    },
    [handleFailure, provider, refreshFiles],
  );

  const loadWorkspace = useCallback(
    async (fileId: string) => {
      setError(null);
      try {
        return await provider.loadWorkspace(fileId);
      } catch (err) {
        return handleFailure(err);
      }
    },
    [handleFailure, provider],
  );

  const deleteFile = useCallback(
    async (fileId: string) => {
      setError(null);
      try {
        await provider.deleteFile(fileId);
        await refreshFiles();
      } catch (err) {
        handleFailure(err);
      }
    },
    [handleFailure, provider, refreshFiles],
  );

  return {
    providerLabel: provider.label,
    isConfigured: provider.isConfigured(),
    status,
    account,
    snapshots,
    workspaces,
    loadingList,
    transfer,
    error,
    clearError: useCallback(() => setError(null), []),
    signIn,
    signOut,
    refreshFiles,
    saveSnapshot,
    loadSnapshot,
    saveWorkspace,
    loadWorkspace,
    deleteFile,
  };
}
