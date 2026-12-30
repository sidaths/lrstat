import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnapshotMetadata, WorkspaceConfig } from '../../../types/photo';
import { workspaceWithLegacyDashboard } from '../../__tests__/fixtures/legacyWorkspace';
import { DriveSession } from '../driveSession';
import { GoogleDriveProvider } from '../googleDriveProvider';
import {
  CLOUD_ACCOUNT_STORAGE_KEY,
  CLOUD_SESSION_STORAGE_KEY,
  CloudAuthExpiredError,
} from '../types';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function makeSnapshotMeta(overrides: Partial<SnapshotMetadata> = {}): SnapshotMetadata {
  return {
    schemaVersion: 2,
    sourceFileName: 'Travel Catalog 2026.lrcat',
    ingestedAt: '2026-12-16T20:00:00.000Z',
    totalRows: 1234,
    photoCount: 1200,
    videoCount: 34,
    withGpsCount: 900,
    withoutGpsCount: 334,
    lightroomLocationCount: 800,
    offlineGpsFilled: 100,
    parquetBytes: 12,
    ...overrides,
  };
}

function installMockGis(tokenResponse: {
  access_token?: string;
  expires_in?: number;
  error?: string;
}) {
  const revoke = vi.fn((_token: string, done: (result: { successful: boolean }) => void) => done({ successful: true }));
  const requestAccessToken = vi.fn();
  const initTokenClient = vi.fn(
    (cfg: {
      client_id: string;
      scope: string;
      callback: (resp: typeof tokenResponse) => void;
    }) => {
      requestAccessToken.mockImplementation(() => cfg.callback(tokenResponse));
      return { requestAccessToken };
    },
  );
  (globalThis as unknown as { google?: unknown }).google = {
    accounts: { oauth2: { initTokenClient, revoke } },
  };
  return { initTokenClient, requestAccessToken, revoke };
}

describe('GoogleDriveProvider', () => {
  beforeEach(() => {
    delete (globalThis as unknown as { google?: unknown }).google;
  });

  afterEach(() => {
    delete (globalThis as unknown as { google?: unknown }).google;
    vi.restoreAllMocks();
  });

  it('throws an actionable error when client ID is not configured', async () => {
    const provider = new GoogleDriveProvider({
      clientId: '',
      session: new DriveSession(null),
      useXhrUpload: false,
    });
    await expect(provider.signIn()).rejects.toThrow(/unavailable/);
  });

  it('signs in with drive.file, fetches user profile, and restores session', async () => {
    const storage = createMemoryStorage();
    const { initTokenClient } = installMockGis({ access_token: 'tok-123', expires_in: 3600 });
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toContain('/drive/v3/about?fields=');
      return new Response(
        JSON.stringify({
          user: {
            displayName: 'Ada Lovelace',
            emailAddress: 'ada@example.com',
            photoLink: 'https://lh3.googleusercontent.com/avatar.jpg',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const provider = new GoogleDriveProvider({
      clientId: 'test-client-id',
      fetchFn: fetchMock as unknown as typeof fetch,
      session: new DriveSession(storage),
      useXhrUpload: false,
    });

    const session = await provider.signIn();
    expect(initTokenClient).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: 'test-client-id',
        scope: 'https://www.googleapis.com/auth/drive.file',
      }),
    );
    expect(session.account).toEqual({
      displayName: 'Ada Lovelace',
      email: 'ada@example.com',
      photoUrl: 'https://lh3.googleusercontent.com/avatar.jpg',
    });

    expect(new DriveSession(storage).getSnapshot()).toMatchObject({
      session, account: session.account, tabOnly: false,
    });
  });

  it('uses the full lifetime returned by Google without extending it on reload', async () => {
    const storage = createMemoryStorage();
    const issued = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(issued);
    installMockGis({ access_token: 'test-token', expires_in: 735 });
    const options = {
      clientId: 'test-client-id', session: new DriveSession(storage), useXhrUpload: false,
      fetchFn: async () => Response.json({ user: { emailAddress: 'ada@example.com' } }),
    };
    const session = await new GoogleDriveProvider(options).signIn();
    expect(session.expiresAt).toBe(issued + 735_000);

    now.mockReturnValue(issued + 734_999);
    const reloaded = new DriveSession(storage);
    expect(reloaded.getSnapshot().session?.expiresAt).toBe(session.expiresAt);
    now.mockReturnValue(issued + 735_000);
    const expired = reloaded.sync();
    expect(expired.session).toBeNull();
    expect(expired.account?.email).toBe('ada@example.com');
  });

  it('restores the remembered account after expiry and uses login_hint on reconnect', async () => {
    const storage = createMemoryStorage();
    storage.setItem(
      CLOUD_SESSION_STORAGE_KEY,
      JSON.stringify({
        providerId: 'google-drive',
        accessToken: 'stale-token',
        expiresAt: Date.now() - 10_000,
        account: { displayName: 'Ada', email: 'ada@example.com' },
      }),
    );
    storage.setItem(
      CLOUD_ACCOUNT_STORAGE_KEY,
      JSON.stringify({
        providerId: 'google-drive',
        account: { displayName: 'Ada', email: 'ada@example.com' },
      }),
    );
    const { initTokenClient, requestAccessToken } = installMockGis({
      access_token: 'tok-reconnected',
      expires_in: 3600,
    });
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          user: { displayName: 'Ada', emailAddress: 'ada@example.com' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const owner = new DriveSession(storage);
    const provider = new GoogleDriveProvider({
      clientId: 'test-client-id',
      fetchFn: fetchMock as unknown as typeof fetch,
      session: owner,
      useXhrUpload: false,
    });

    expect(owner.getSnapshot().session).toBeNull();
    expect(storage.getItem(CLOUD_SESSION_STORAGE_KEY)).toBeNull();
    expect(owner.getSnapshot().account).toEqual({
      displayName: 'Ada',
      email: 'ada@example.com',
      photoUrl: undefined,
    });

    // Reconnecting passes login_hint + prompt: ''
    await provider.signIn();
    expect(initTokenClient).toHaveBeenLastCalledWith(
      expect.objectContaining({
        login_hint: 'ada@example.com',
      }),
    );
    expect(requestAccessToken).toHaveBeenLastCalledWith({
      prompt: '',
      login_hint: 'ada@example.com',
    });

    // Explicit sign-out clears both session and remembered account, reverting to select_account
    owner.signOut(owner.getSnapshot());
    expect(storage.getItem(CLOUD_SESSION_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(CLOUD_ACCOUNT_STORAGE_KEY)).toBeNull();
    expect(owner.getSnapshot().account).toBeNull();

    await provider.signIn();
    expect(requestAccessToken).toHaveBeenLastCalledWith({
      prompt: 'select_account',
    });
  });

  it('lists snapshots and workspaces with metadata parsed from appProperties', async () => {
    const storage = createMemoryStorage();
    storage.setItem(
      'lrstat.cloud.session.v1',
      JSON.stringify({
        providerId: 'google-drive',
        accessToken: 'tok-abc',
        expiresAt: Date.now() + 600_000,
        account: { displayName: 'Ada', email: 'ada@example.com' },
      }),
    );

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.includes('lrstatKind%27+and+value%3D%27snapshot%27')) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: 'snap-1',
                name: 'Holiday.lrstat',
                size: '4567890',
                modifiedTime: '2026-12-16T10:00:00Z',
                appProperties: {
                  lrstatKind: 'snapshot',
                  sourceFileName: 'Holiday.lrcat',
                  totalRows: '5000',
                  photoCount: '4900',
                  videoCount: '100',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          files: [
            {
              id: 'ws-1',
              name: 'Travel.lrstat-workspace',
              size: '2048',
              modifiedTime: '2026-12-16T11:00:00Z',
              appProperties: {
                lrstatKind: 'workspace',
                workspaceName: 'Travel Rules',
                dashboardCount: '2',
                savedChartsCount: '4',
                lensProfilesCount: '2',
              },
            },
            {
              id: 'ws-legacy',
              name: 'Legacy.lrstat-workspace.json',
              size: '1024',
              modifiedTime: '2026-12-15T11:00:00Z',
              appProperties: {
                lrstatKind: 'workspace',
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const provider = new GoogleDriveProvider({
      clientId: 'test-client-id',
      fetchFn: fetchMock as unknown as typeof fetch,
      session: new DriveSession(storage),
      useXhrUpload: false,
    });

    const snapshots = await provider.listSnapshots();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      id: 'snap-1',
      name: 'Holiday.lrstat',
      sizeBytes: 4567890,
      totalRows: 5000,
    });

    const workspaces = await provider.listWorkspaces();
    expect(workspaces).toHaveLength(2);
    expect(workspaces[0]).toMatchObject({
      id: 'ws-1',
      workspaceName: 'Travel',
      dashboardCount: 2,
      savedChartsCount: 4,
      lensProfilesCount: 2,
    });
    expect(workspaces[1]).toMatchObject({
      id: 'ws-legacy',
      workspaceName: 'Legacy',
    });
  });

  it('creates LRStat/Snapshots folders, truncates UTF-8 appProperties, and uploads via resumable session', async () => {
    const storage = createMemoryStorage();
    storage.setItem(
      'lrstat.cloud.session.v1',
      JSON.stringify({
        providerId: 'google-drive',
        accessToken: 'tok-upload',
        expiresAt: Date.now() + 600_000,
        account: { displayName: 'Ada', email: 'ada@example.com' },
      }),
    );

    const calls: { url: string; method: string; body?: unknown }[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const href = String(url);
      const method = init?.method ?? 'GET';
      calls.push({ url: href, method, body: init?.body });

      if (href.includes('/drive/v3/files?') && method === 'GET') {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (href.includes('/drive/v3/files?fields=id') && method === 'POST') {
        const parsed = JSON.parse(String(init?.body)) as { appProperties?: { lrstatRole?: string } };
        const role = parsed.appProperties?.lrstatRole ?? 'folder';
        return new Response(JSON.stringify({ id: `folder-${role}` }), { status: 200 });
      }
      if (href.includes('uploadType=resumable')) {
        return new Response(null, {
          status: 200,
          headers: { location: 'https://upload.example.com/session-1' },
        });
      }
      if (href === 'https://upload.example.com/session-1' && method === 'PUT') {
        return new Response(
          JSON.stringify({
            id: 'file-snap-99',
            name: 'MyCatalog.lrstat',
            size: '5',
            modifiedTime: '2026-12-16T20:00:00Z',
            appProperties: { lrstatKind: 'snapshot', totalRows: '1234' },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch: ${method} ${href}`);
    });

    const provider = new GoogleDriveProvider({
      clientId: 'test-client-id',
      fetchFn: fetchMock as unknown as typeof fetch,
      session: new DriveSession(storage),
      useXhrUpload: false,
    });

    const longEmojiName = '📸'.repeat(40) + '.lrcat';
    const progressEvents: number[] = [];
    const saved = await provider.saveSnapshot({
      name: 'MyCatalog',
      bytes: new Uint8Array([1, 2, 3, 4, 5]),
      metadata: makeSnapshotMeta({ sourceFileName: longEmojiName }),
      snapshotId: 'fp-123',
      onProgress: (p) => {
        if (p.percent !== null) progressEvents.push(p.percent);
      },
    });

    expect(saved.id).toBe('file-snap-99');
    expect(progressEvents).toEqual([0, 100]);

    const resumableInit = calls.find((c) => c.url.includes('uploadType=resumable'));
    expect(resumableInit?.method).toBe('POST');
    const initBody = JSON.parse(String(resumableInit?.body)) as {
      name: string;
      parents: string[];
      appProperties: Record<string, string>;
    };
    expect(initBody.name).toBe('MyCatalog.lrstat');
    expect(initBody.parents).toEqual(['folder-snapshots']);
    const encoder = new TextEncoder();
    for (const [k, v] of Object.entries(initBody.appProperties)) {
      expect(encoder.encode(k + v).length).toBeLessThanOrEqual(124);
    }
  });

  it('downloads snapshots with streaming progress and loads workspaces', async () => {
    const storage = createMemoryStorage();
    storage.setItem(
      'lrstat.cloud.session.v1',
      JSON.stringify({
        providerId: 'google-drive',
        accessToken: 'tok-dl',
        expiresAt: Date.now() + 600_000,
        account: { displayName: 'Ada', email: 'ada@example.com' },
      }),
    );

    const payload = new Uint8Array([10, 20, 30, 40]);
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.includes('alt=media')) {
        if (href.includes('/snap-1')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(payload.slice(0, 2));
              controller.enqueue(payload.slice(2));
              controller.close();
            },
          });
          return new Response(stream, { status: 200, headers: { 'content-length': '4' } });
        }
        return new Response('{"version":4}', { status: 200 });
      }
      if (href.includes('/snap-1?fields=')) {
        return new Response(JSON.stringify({ id: 'snap-1', name: 'Trip.lrstat', size: '4' }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ id: 'ws-1', name: 'My.lrstat-workspace' }), {
        status: 200,
      });
    });

    const provider = new GoogleDriveProvider({
      clientId: 'test-client-id',
      fetchFn: fetchMock as unknown as typeof fetch,
      session: new DriveSession(storage),
      useXhrUpload: false,
    });

    const percents: number[] = [];
    const snap = await provider.loadSnapshot('snap-1', (p) => {
      if (p.percent !== null) percents.push(p.percent);
    });
    expect(snap.name).toBe('Trip.lrstat');
    expect(snap.bytes).toEqual(payload);
    expect(percents).toEqual([0, 50, 100]);

    const ws = await provider.loadWorkspace('ws-1');
    expect(ws.name).toBe('My.lrstat-workspace');
    expect(ws.json).toBe('{"version":4}');
  });

  it('saves workspaces via multipart upload, soft-deletes files, and handles 401 expiry', async () => {
    const storage = createMemoryStorage();
    storage.setItem(
      'lrstat.cloud.session.v1',
      JSON.stringify({
        providerId: 'google-drive',
        accessToken: 'tok-ws',
        expiresAt: Date.now() + 600_000,
        account: { displayName: 'Ada', email: 'ada@example.com' },
      }),
    );

    const { revoke } = installMockGis({ access_token: 'tok-ws', expires_in: 3600 });
    const config: WorkspaceConfig = workspaceWithLegacyDashboard();
    config.dashboards.push({ id: 'board-studio', name: 'Studio', icon: 'camera', charts: [
      { ...config.dashboards[0].charts[0], id: 'another-card' },
    ] });
    config.dashboardNavigation.order.unshift('board-studio');
    config.lensProfiles = ['a', 'b'].map(key => ({
      snapshotId: key.repeat(64), catalogId: 'd'.repeat(64), name: 'Studio', decisions: [],
    }));
    let fail401 = false;
    let future = false;

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (fail401) {
        return new Response(JSON.stringify({ error: { message: 'Invalid Credentials' } }), {
          status: 401,
        });
      }
      const href = String(url);
      const method = init?.method ?? 'GET';
      if (href.includes('uploadType=multipart')) {
        expect(method).toBe('PATCH');
        expect(String(init?.body)).not.toContain('"name":"Studio.lrstat-workspace"');
        expect(String(init?.body)).not.toContain('"workspaceName":"Studio"');
        expect(String(init?.body)).toContain('"workspaceVersion":"5","dashboardCount":"2","savedChartsCount":"3","lensProfilesCount":"1"');
        expect(String(init?.body).match(/"snapshotId"/g)).toHaveLength(1);
        return new Response(
          JSON.stringify({
            id: 'ws-9',
            name: 'Studio.lrstat-workspace',
            size: '1500',
            modifiedTime: '2026-12-16T21:00:00Z',
            appProperties: { lrstatKind: 'workspace', workspaceName: 'Studio' },
          }),
          { status: 200 },
        );
      }
      if (method === 'GET' && href.includes('/files/ws-9?fields=')) {
        return new Response(JSON.stringify({ id: 'ws-9', name: 'Studio.lrstat-workspace', version: '7',
          appProperties: { workspaceVersion: future ? '6' : '4' },
        }));
      }
      if (method === 'PATCH' && href.endsWith('/files/ws-9?fields=id,trashed')) {
        expect(init?.body).toBe(JSON.stringify({ trashed: true }));
        return new Response(JSON.stringify({ id: 'ws-9', trashed: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${method} ${href}`);
    });

    const owner = new DriveSession(storage);
    const provider = new GoogleDriveProvider({
      clientId: 'test-client-id',
      fetchFn: fetchMock as unknown as typeof fetch,
      session: owner,
      useXhrUpload: false,
    });

    const saved = await provider.saveWorkspace({
      name: 'Studio',
      config,
      replace: { id: 'ws-9', version: '7' },
    });
    expect(saved.workspaceName).toBe('Studio');

    future = true;
    await expect(provider.saveWorkspace({ name: 'Studio', config, replace: { id: 'ws-9', version: '7' } }))
      .rejects.toThrow(/newer version/);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('uploadType=multipart'))).toHaveLength(1);

    await provider.deleteFile({ id: 'ws-9', version: '7' });

    fail401 = true;
    storage.setItem(
      CLOUD_ACCOUNT_STORAGE_KEY,
      JSON.stringify({
        providerId: 'google-drive',
        account: { displayName: 'Ada', email: 'ada@example.com' },
      }),
    );
    await expect(provider.listSnapshots()).rejects.toBeInstanceOf(CloudAuthExpiredError);
    expect(storage.getItem(CLOUD_SESSION_STORAGE_KEY)).toBeNull();
    expect(owner.getSnapshot().account?.email).toBe('ada@example.com');

    // Local sign-out leaves Google permissions alone.
    storage.setItem(
      CLOUD_SESSION_STORAGE_KEY,
      JSON.stringify({
        providerId: 'google-drive',
        accessToken: 'tok-revoke',
        expiresAt: Date.now() + 600_000,
        account: { displayName: 'Ada', email: 'ada@example.com' },
      }),
    );
    const connection = owner.sync();
    expect(connection.session?.accessToken).toBe('tok-revoke');
    owner.signOut(connection);
    expect(connection.signal.aborted).toBe(true);
    expect(revoke).not.toHaveBeenCalled();
    expect(storage.getItem(CLOUD_SESSION_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(CLOUD_ACCOUNT_STORAGE_KEY)).toBeNull();
  });
});
