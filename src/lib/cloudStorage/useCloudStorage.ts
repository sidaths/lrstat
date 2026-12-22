import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { DriveLocalClearError, DriveSession, GOOGLE_DRIVE_CLIENT_ID } from './driveSession';
import { CLOUD_ACCOUNT_STORAGE_KEY, CLOUD_SESSION_STORAGE_KEY } from './types';

export type CloudAuthStatus = 'signed_out' | 'signing_in' | 'signed_in' | 'expired';

export function useCloudStorage() {
  const isConfigured = GOOGLE_DRIVE_CLIENT_ID.length > 0;
  const session = useMemo(() => new DriveSession(isConfigured ? undefined : null), [isConfigured]);
  const connection = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [activity, setActivity] = useState<{ generation: number; action: 'connect' | 'disconnect' }>();
  const [message, setMessage] = useState<{ generation: number; text: string; kind: 'error' | 'status' }>();

  useEffect(() => {
    if (!isConfigured) return;
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key === CLOUD_SESSION_STORAGE_KEY || event.key === CLOUD_ACCOUNT_STORAGE_KEY) {
        session.sync();
      }
    };
    window.addEventListener('storage', sync);
    session.sync();
    return () => window.removeEventListener('storage', sync);
  }, [isConfigured, session]);

  useEffect(() => {
    if (!connection.session) return;
    const delay = Math.max(0, connection.session.expiresAt - Date.now());
    const timeout = window.setTimeout(session.sync, delay);
    return () => window.clearTimeout(timeout);
  }, [connection, session]);

  const activeAction = activity?.generation === connection.generation ? activity.action : null;
  const status: CloudAuthStatus = activeAction === 'connect' ? 'signing_in'
    : connection.session ? 'signed_in'
      : connection.account ? 'expired' : 'signed_out';

  function show(text: string, kind: 'error' | 'status' = 'error') {
    setMessage({ generation: session.getSnapshot().generation, text, kind });
  }

  async function authorize(action: 'connect' | 'disconnect') {
    if (activeAction || !isConfigured) return;
    const attempt = { generation: connection.generation, action };
    setActivity(attempt);
    setMessage(undefined);
    try {
      const { GoogleDriveProvider } = await import('./googleDriveProvider');
      connection.check();
      const provider = new GoogleDriveProvider({ session });
      if (action === 'connect') await provider.signIn(connection);
      else {
        await provider.disconnect(connection);
        if (!session.sync().account) show('Google Drive disconnected. Google removed LRStat’s access.', 'status');
      }
    } catch (error) {
      if (!connection.signal.aborted || error instanceof DriveLocalClearError) {
        show(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setActivity(current => current === attempt ? undefined : current);
    }
  }

  function signOut() {
    setMessage(undefined);
    try {
      session.signOut(connection);
    } catch (error) {
      if ((error as Error)?.name !== 'AbortError') show(error instanceof Error ? error.message : String(error));
    }
  }

  return {
    providerLabel: 'Google Drive',
    isConfigured,
    connection,
    session,
    status,
    account: connection.account,
    tabOnly: connection.tabOnly,
    disconnecting: activeAction === 'disconnect',
    message: message?.generation === connection.generation ? message : undefined,
    reportError: (text: string) => show(text),
    clearMessage: () => setMessage(undefined),
    signIn: () => authorize('connect'),
    signOut,
    disconnect: () => authorize('disconnect'),
  };
}
