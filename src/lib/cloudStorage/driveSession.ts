import {
  CLOUD_ACCOUNT_STORAGE_KEY, CLOUD_SESSION_STORAGE_KEY, CloudAuthExpiredError,
  type CloudAccount, type CloudSession,
} from './types';

export const GOOGLE_DRIVE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();

export type DriveStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export class DriveLocalClearError extends Error {}

type StoredDriveState = { token: string | null; account: string | null };

export interface DriveConnection {
  readonly generation: number;
  readonly session: CloudSession | null;
  readonly account: CloudAccount | null;
  readonly tabOnly: boolean;
  readonly signal: AbortSignal;
  check(): void;
}

function browserStorage(): DriveStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function parseStored(value: string | null): unknown {
  try {
    return value === null ? null : JSON.parse(value);
  } catch {
    return null;
  }
}

function readAccount(value: unknown): CloudAccount | null {
  const account = value as Partial<CloudAccount> | null;
  if (typeof account?.displayName !== 'string' || typeof account.email !== 'string') return null;
  return {
    displayName: account.displayName,
    email: account.email,
    photoUrl: typeof account.photoUrl === 'string' ? account.photoUrl : undefined,
  };
}

// One owner for the persisted connection and its in-flight work. Check the
// stored values at publication boundaries even before the storage event runs.
export class DriveSession {
  private stored: StoredDriveState | null = null;
  private controller = new AbortController();
  private connection = this.makeConnection(null, null, false, 0);
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage = browserStorage()) {
    this.sync();
  }

  getSnapshot = () => this.connection;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  sync = () => {
    const stored = this.readStorage();
    if (stored && (stored.token !== this.stored?.token || stored.account !== this.stored?.account)) {
      this.stored = stored;
      const value = parseStored(stored.token) as Partial<CloudSession> | null;
      const remembered = parseStored(stored.account) as { providerId?: unknown; account?: unknown } | null;
      const account = readAccount(value?.account);
      const session = value?.providerId === 'google-drive' &&
        typeof value.accessToken === 'string' && value.accessToken &&
        typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt) && account
        ? { ...value, account } as CloudSession : null;
      const nextAccount = session?.account ??
        (remembered?.providerId === 'google-drive' ? readAccount(remembered.account) : null);
      // The remembered account alone cannot invalidate a still-current token.
      const previous = this.connection;
      if (session?.accessToken !== previous.session?.accessToken ||
          session?.expiresAt !== previous.session?.expiresAt ||
          JSON.stringify(nextAccount) !== JSON.stringify(previous.account) || previous.tabOnly) {
        this.replace(session, nextAccount, false);
      }
    }
    const { session } = this.connection;
    if (session && session.expiresAt <= Date.now()) this.clear(this.connection, this.connection.account);
    return this.connection;
  };

  setSession(connection: DriveConnection, session: CloudSession) {
    connection.check();
    let persistent = false;
    try {
      if (this.storage) {
        this.storage.setItem(CLOUD_SESSION_STORAGE_KEY, JSON.stringify(session));
        persistent = true;
        this.storage.setItem(CLOUD_ACCOUNT_STORAGE_KEY, JSON.stringify({
          providerId: 'google-drive', account: session.account,
        }));
      }
    } catch {
      // The token remains usable in this tab when browser storage rejects it.
    }
    this.stored = this.readStorage();
    this.replace(session, session.account, !persistent);
  }

  require(connection = this.sync()): DriveConnection & { session: CloudSession } {
    connection.check();
    if (!connection.session) throw new CloudAuthExpiredError();
    return connection as DriveConnection & { session: CloudSession };
  }

  expire(connection: DriveConnection) {
    if (this.sync() === connection) this.clear(connection, connection.account);
  }

  signOut(connection = this.sync()) {
    connection.check();
    if (!this.clear(connection, null)) {
      throw new DriveLocalClearError('Signed out in this tab. Browser storage prevented clearing the saved connection.');
    }
  }

  private readStorage(): StoredDriveState | null {
    try {
      return this.storage && {
        token: this.storage.getItem(CLOUD_SESSION_STORAGE_KEY),
        account: this.storage.getItem(CLOUD_ACCOUNT_STORAGE_KEY),
      };
    } catch {
      return null;
    }
  }

  private clear(connection: DriveConnection, account: CloudAccount | null) {
    // A tab-only token can coexist with a different saved session. It has
    // no stored entries to clear, including when explicitly signing out.
    let cleared = true;
    if (!connection.tabOnly) {
      try {
        this.storage?.removeItem(CLOUD_SESSION_STORAGE_KEY);
      } catch {
        cleared = false;
      }
      try {
        if (!account) this.storage?.removeItem(CLOUD_ACCOUNT_STORAGE_KEY);
      } catch {
        cleared = false;
      }
    }
    this.stored = this.readStorage() ?? this.stored;
    this.replace(null, account, false);
    return cleared;
  }

  private replace(session: CloudSession | null, account: CloudAccount | null, tabOnly: boolean) {
    const previous = this.controller;
    this.controller = new AbortController();
    this.connection = this.makeConnection(session, account, tabOnly, this.connection.generation + 1);
    previous.abort();
    for (const listener of this.listeners) listener();
  }

  private makeConnection(
    session: CloudSession | null, account: CloudAccount | null, tabOnly: boolean, generation: number,
  ): DriveConnection {
    const { signal } = this.controller;
    return {
      session, account, tabOnly, generation, signal,
      check: () => {
        this.sync();
        signal.throwIfAborted();
      },
    };
  }
}
