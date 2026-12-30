import type { SnapshotMetadata, WorkspaceConfig } from '../../types/photo';
import { workspaceForSave, WORKSPACE_VERSION } from '../workspaceStore';
import {
  CloudAuthExpiredError,
  CloudMutationUnconfirmedError,
  type CloudAccount,
  type CloudSession,
  type CloudSnapshotItem,
  type CloudFileVersion,
  type CloudTransferProgress,
  type CloudWorkspaceItem,
} from './types';
import { GOOGLE_DRIVE_CLIENT_ID, type DriveConnection, type DriveSession } from './driveSession';

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FILE_FIELDS = 'id,name,size,modifiedTime,version,trashed,appProperties';
const REQUEST_TIMEOUT_MS = 30_000;
const TRANSFER_TIMEOUT_MS = 120_000;
const GIS_TIMEOUT_MS = 15_000;

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GisError {
  type?: string;
  message?: string;
}

interface GisTokenClient {
  requestAccessToken(overrideConfig?: { prompt?: string; login_hint?: string }): void;
}

interface GisGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        login_hint?: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: (error: GisError) => void;
      }): GisTokenClient;
      revoke?(token: string, done: (result: { successful: boolean }) => void): void;
    };
  };
}

interface DriveFileRecord {
  id: string;
  name: string;
  size?: string | number;
  modifiedTime?: string;
  version?: string;
  trashed?: boolean;
  appProperties?: Record<string, string>;
}

interface GoogleDriveProviderOptions {
  clientId?: string;
  fetchFn?: typeof fetch;
  session: DriveSession;
  useXhrUpload?: boolean;
}

const textEncoder = new TextEncoder();

function truncateUtf8(value: string, maxBytes: number): string {
  let out = '';
  let bytes = 0;
  for (const ch of value) {
    const len = textEncoder.encode(ch).length;
    if (bytes + len > maxBytes) break;
    out += ch;
    bytes += len;
  }
  return out;
}

function parseOptionalInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeSnapshotFilename(name: string): string {
  const cleaned = name.replace(/[\\/:\x00-\x1f]/g, '-').trim();
  const base = cleaned || 'catalog';
  return /\.lrstat$/i.test(base) ? base : `${base}.lrstat`;
}

function normalizeWorkspaceFilename(displayName: string): string {
  const cleaned = displayName.replace(/[\\/:\x00-\x1f]/g, '-').trim();
  const stem =
    cleaned
      .replace(/\.lrstat-workspace\.json$/i, '')
      .replace(/\.lrstat-workspace$/i, '')
      .replace(/\.json$/i, '')
      .trim() || 'workspace';
  return `${stem}.lrstat-workspace`;
}

function defaultDisplayWorkspaceName(fileName: string): string {
  return (
    fileName
      .replace(/\.lrstat-workspace\.json$/i, '')
      .replace(/\.lrstat-workspace$/i, '')
      .replace(/\.json$/i, '')
      .trim() || 'Workspace'
  );
}

function mapSnapshotRecord(file: DriveFileRecord): CloudSnapshotItem {
  const props = file.appProperties ?? {};
  return {
    id: file.id,
    version: file.version,
    name: file.name,
    sizeBytes: Number(file.size) || 0,
    modifiedTime: file.modifiedTime ?? '',
    sourceFileName: props.sourceFileName || undefined,
    totalRows: parseOptionalInt(props.totalRows),
    photoCount: parseOptionalInt(props.photoCount),
    videoCount: parseOptionalInt(props.videoCount),
    ingestedAt: props.ingestedAt || undefined,
    snapshotId: props.snapshotId || undefined,
  };
}

function mapWorkspaceRecord(file: DriveFileRecord): CloudWorkspaceItem {
  const props = file.appProperties ?? {};
  return {
    id: file.id,
    version: file.version,
    name: file.name,
    sizeBytes: Number(file.size) || 0,
    modifiedTime: file.modifiedTime ?? '',
    workspaceName: defaultDisplayWorkspaceName(file.name),
    workspaceVersion: parseOptionalInt(props.workspaceVersion),
    dashboardCount: parseOptionalInt(props.dashboardCount),
    savedChartsCount: parseOptionalInt(props.savedChartsCount),
    lensProfilesCount: parseOptionalInt(props.lensProfilesCount),
  };
}

function getGisGlobal(): GisGlobal | undefined {
  return (globalThis as unknown as { google?: GisGlobal }).google;
}

let gisLoadPromise: Promise<void> | null = null;

function loadGisScript(): Promise<void> {
  if (getGisGlobal()?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Google Sign-In requires a browser environment.'));
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    const fail = (message: string) => {
      clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      script.remove();
      gisLoadPromise = null;
      reject(new Error(message));
    };
    const unavailable = 'Could not load Google Sign-In. Check your internet connection and try again.';
    const timeout = setTimeout(() => fail(unavailable), GIS_TIMEOUT_MS);
    script.onerror = () => fail(unavailable);
    script.onload = () => {
      if (getGisGlobal()?.accounts?.oauth2) {
        clearTimeout(timeout);
        resolve();
      } else {
        fail('Google Sign-In loaded without OAuth support. Try again.');
      }
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

async function readDriveErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: { message?: string } };
    if (data?.error?.message) return data.error.message;
  } catch {
    // Ignore non-JSON error bodies
  }
  return `Google Drive request failed (HTTP ${response.status}).`;
}

function concatChunks(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

interface Authorization {
  connection: DriveConnection & { session: CloudSession };
  signal: AbortSignal;
}

class DriveRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function checkDeadline(signal: AbortSignal) {
  if (signal.reason?.name === 'TimeoutError') {
    throw new Error('Google Drive did not respond in time. Try again.');
  }
  signal.throwIfAborted();
}

async function beforeDeadline<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
  checkDeadline(signal);
  let result: T;
  try {
    result = await action();
  } catch (error) {
    checkDeadline(signal);
    throw error;
  }
  checkDeadline(signal);
  return result;
}
type FolderRole = 'root' | 'snapshots' | 'workspaces';

function readUploadRecord(body: string): DriveFileRecord {
  try {
    const record = JSON.parse(body) as Partial<DriveFileRecord> | null;
    if (typeof record?.id === 'string' && record.id && typeof record.name === 'string') {
      return record as DriveFileRecord;
    }
  } catch {
    // An invalid success response says nothing about whether Drive saved the file.
  }
  throw new CloudMutationUnconfirmedError('save');
}

export class GoogleDriveProvider {
  private readonly clientId: string;
  private readonly fetchFn: typeof fetch;
  private readonly session: DriveSession;
  private readonly useXhrUpload: boolean;
  private readonly folders = new WeakMap<DriveConnection, Partial<Record<FolderRole, string>>>();

  constructor(options: GoogleDriveProviderOptions) {
    this.clientId = (options.clientId ?? GOOGLE_DRIVE_CLIENT_ID).trim();
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.session = options.session;
    this.useXhrUpload = options.useXhrUpload ?? (options.fetchFn === undefined && typeof XMLHttpRequest !== 'undefined');
  }

  async signIn(connection = this.session.sync()): Promise<CloudSession> {
    if (!this.clientId) throw new Error('Google Drive is unavailable in this build.');

    await loadGisScript();
    connection.check();
    const oauth2 = getGisGlobal()?.accounts?.oauth2;
    if (!oauth2) throw new Error('Google OAuth client is unavailable.');

    const effectiveHint = connection.account?.email || undefined;
    const effectivePrompt = effectiveHint ? '' : 'select_account';

    const tokenResp = await new Promise<GisTokenResponse>((resolve, reject) => {
      const client = oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_FILE_SCOPE,
        ...(effectiveHint ? { login_hint: effectiveHint } : {}),
        callback: (response) => {
          if (response.error || !response.access_token) {
            reject(
              new Error(
                response.error_description || response.error || 'Google sign-in did not return an access token.',
              ),
            );
            return;
          }
          resolve(response);
        },
        error_callback: (error) => {
          if (error.type === 'popup_closed') {
            reject(new Error('Google sign-in window was closed before completing sign-in.'));
          } else if (error.type === 'popup_failed_to_open') {
            reject(new Error('Sign-in popup was blocked by your browser. Please allow popups for this site.'));
          } else {
            reject(new Error(error.message || 'Google sign-in failed.'));
          }
        },
      });
      client.requestAccessToken({
        prompt: effectivePrompt,
        ...(effectiveHint ? { login_hint: effectiveHint } : {}),
      });
    });

    const accessToken = tokenResp.access_token!;
    connection.check();
    const expiresInSec = Number(tokenResp.expires_in);
    if (!Number.isFinite(expiresInSec) || expiresInSec <= 0) {
      throw new Error('Google Sign-In returned an invalid session expiry. Try again.');
    }
    const expiresAt = Date.now() + expiresInSec * 1000;
    const account = await this.fetchAccount(accessToken, connection.signal);

    const nextSession: CloudSession = {
      providerId: 'google-drive',
      accessToken,
      expiresAt,
      account,
    };
    this.session.setSession(connection, nextSession);
    return nextSession;
  }

  async disconnect(connection = this.session.sync()): Promise<void> {
    const authorization = this.session.require(connection);
    await loadGisScript();
    authorization.check();
    const revoke = getGisGlobal()?.accounts?.oauth2?.revoke;
    if (!revoke) throw new Error('Google could not disconnect this account. Try again.');
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(
        'Google did not confirm that access was removed. Check your Google Account connections.',
      )), GIS_TIMEOUT_MS);
      try {
        revoke(authorization.session.accessToken, result => {
          clearTimeout(timeout);
          if (result.successful) resolve();
          else reject(new Error('Google did not remove access. Check your Google Account connections.'));
        });
      } catch (error) {
        clearTimeout(timeout);
        reject(error);
      }
    });
    connection.check();
    this.session.signOut(connection);
  }

  async listSnapshots(connection = this.session.sync(), signal?: AbortSignal): Promise<CloudSnapshotItem[]> {
    const q = "trashed = false and appProperties has { key='lrstatKind' and value='snapshot' }";
    const files = await this.queryFiles(q, this.authorize(connection, REQUEST_TIMEOUT_MS, signal));
    return files.map(mapSnapshotRecord);
  }

  async saveSnapshot(input: {
    name: string;
    bytes: Uint8Array;
    metadata: SnapshotMetadata;
    snapshotId: string;
    replace?: CloudFileVersion;
    onProgress?: (progress: CloudTransferProgress) => void;
  }, connection = this.session.sync()): Promise<CloudSnapshotItem> {
    const auth = this.authorize(connection);
    const fileName = normalizeSnapshotFilename(input.name);
    const appProperties: Record<string, string> = {
      lrstatKind: 'snapshot',
      schemaVersion: String(input.metadata.schemaVersion ?? 2),
      sourceFileName: truncateUtf8(input.metadata.sourceFileName, 80),
      totalRows: String(input.metadata.totalRows),
      photoCount: String(input.metadata.photoCount),
      videoCount: String(input.metadata.videoCount),
      ingestedAt: truncateUtf8(input.metadata.ingestedAt, 40),
      snapshotId: truncateUtf8(input.snapshotId, 80),
    };

    const metadataBody: Record<string, unknown> = {
      appProperties,
    };
    let initUrl = `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`;
    let initMethod: 'POST' | 'PATCH' = 'POST';

    if (input.replace) {
      await this.checkVersion(input.replace, auth);
      initUrl = `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(input.replace.id)}?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`;
      initMethod = 'PATCH';
    } else {
      const folderId = await this.ensureChildFolder('snapshots', 'Snapshots', auth);
      metadataBody.name = fileName;
      metadataBody.parents = [folderId];
      metadataBody.mimeType = 'application/octet-stream';
    }

    const initResponse = await this.authorizedFetch(initUrl, auth, {
      method: initMethod,
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/octet-stream',
        'X-Upload-Content-Length': String(input.bytes.byteLength),
      },
      body: JSON.stringify(metadataBody),
    });

    const uploadUrl = initResponse.headers.get('location');
    if (!uploadUrl) {
      throw new CloudMutationUnconfirmedError('save');
    }

    const record = await this.uploadResumablePayload(
      uploadUrl,
      input.bytes,
      fileName,
      this.authorize(connection, TRANSFER_TIMEOUT_MS),
      input.onProgress,
    );
    return mapSnapshotRecord(record);
  }

  async loadSnapshot(
    fileId: string,
    onProgress?: (progress: CloudTransferProgress) => void,
    connection = this.session.sync(),
  ): Promise<{ bytes: Uint8Array; name: string }> {
    const auth = this.authorize(connection, TRANSFER_TIMEOUT_MS);
    const meta = await this.getFileMetadata(fileId, auth);
    const mediaUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
    const response = await this.authorizedFetch(mediaUrl, auth, { method: 'GET' });

    return beforeDeadline(auth.signal, async () => {
      const headerTotal = Number(response.headers.get('content-length')) || 0;
      const knownTotal = Number(meta.size) || headerTotal || null;
      onProgress?.({
        phase: 'downloading',
        label: `Downloading ${meta.name}...`,
        bytesLoaded: 0,
        bytesTotal: knownTotal,
        percent: knownTotal ? 0 : null,
      });

      let bytes: Uint8Array;
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let loaded = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            auth.connection.check();
            if (done) break;
            chunks.push(value);
            loaded += value.byteLength;
            onProgress?.({
              phase: 'downloading',
              label: `Downloading ${meta.name}...`,
              bytesLoaded: loaded,
              bytesTotal: knownTotal,
              percent: knownTotal ? Math.min(100, Math.round((loaded / knownTotal) * 100)) : null,
            });
          }
        } finally {
          reader.releaseLock();
        }
        bytes = concatChunks(chunks, loaded);
      } else {
        bytes = new Uint8Array(await response.arrayBuffer());
        auth.connection.check();
        onProgress?.({
          phase: 'downloading',
          label: `Downloading ${meta.name}...`,
          bytesLoaded: bytes.byteLength,
          bytesTotal: bytes.byteLength,
          percent: 100,
        });
      }

      return { bytes, name: meta.name };
    });
  }

  async listWorkspaces(connection = this.session.sync(), signal?: AbortSignal): Promise<CloudWorkspaceItem[]> {
    const q = "trashed = false and appProperties has { key='lrstatKind' and value='workspace' }";
    const files = await this.queryFiles(q, this.authorize(connection, REQUEST_TIMEOUT_MS, signal));
    return files.map(mapWorkspaceRecord);
  }

  async saveWorkspace(input: {
    name: string;
    config: WorkspaceConfig;
    replace?: CloudFileVersion;
  }, connection = this.session.sync()): Promise<CloudWorkspaceItem> {
    const auth = this.authorize(connection);
    const displayName = input.name.trim() || 'Workspace';
    const fileName = normalizeWorkspaceFilename(displayName);
    const config = workspaceForSave(input.config);
    const appProperties: Record<string, string> = {
      lrstatKind: 'workspace',
      workspaceVersion: String(config.version),
      dashboardCount: String(config.dashboards.length),
      savedChartsCount: String(config.dashboards.reduce((count, board) => count + board.charts.length, 0)),
      lensProfilesCount: String(config.lensProfiles?.length ?? 0),
    };

    const metadata: Record<string, unknown> = {
      appProperties,
    };

    let url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`;
    let method: 'POST' | 'PATCH' = 'POST';

    if (input.replace) {
      const current = await this.checkVersion(input.replace, auth);
      if ((parseOptionalInt(current.appProperties?.workspaceVersion) ?? 0) > WORKSPACE_VERSION) {
        throw new Error('This Drive workspace requires a newer version of LRStat. Save a new file to keep both workspaces.');
      }
      url = `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(input.replace.id)}?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`;
      method = 'PATCH';
    } else {
      const folderId = await this.ensureChildFolder('workspaces', 'Workspaces', auth);
      metadata.name = fileName;
      appProperties.workspaceName = truncateUtf8(displayName, 80);
      metadata.parents = [folderId];
      metadata.mimeType = 'application/json';
    }

    const boundary = `lrstat_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
    const payloadJson = JSON.stringify(config, null, 2);
    const multipartBody = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      payloadJson,
      `--${boundary}--`,
      '',
    ].join('\r\n');

    return this.confirmMutation(auth, 'save', async () => {
      const response = await this.authorizedFetch(url, auth, {
        method,
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
      });
      return mapWorkspaceRecord(readUploadRecord(await response.text()));
    });
  }

  async loadWorkspace(fileId: string, connection = this.session.sync()): Promise<{ json: string; name: string }> {
    const auth = this.authorize(connection);
    const meta = await this.getFileMetadata(fileId, auth);
    const mediaUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
    const response = await this.authorizedFetch(mediaUrl, auth, { method: 'GET' });
    const json = await beforeDeadline(auth.signal, () => response.text());
    connection.check();
    return { json, name: meta.name };
  }

  async deleteFile(file: CloudFileVersion, connection = this.session.sync()): Promise<void> {
    const auth = this.authorize(connection);
    await this.checkVersion(file, auth);
    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?fields=id,trashed`;
    await this.confirmMutation(auth, 'trash', async () => {
      const response = await this.authorizedFetch(url, auth, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ trashed: true }),
      });
      const record = (await response.json()) as Pick<DriveFileRecord, 'id' | 'trashed'>;
      if (record?.id !== file.id || record.trashed !== true) {
        throw new CloudMutationUnconfirmedError('trash');
      }
    });
  }

  private authorize(connection: DriveConnection, timeout = REQUEST_TIMEOUT_MS, signal = connection.signal): Authorization {
    return {
      connection: this.session.require(connection),
      signal: AbortSignal.any([signal, connection.signal, AbortSignal.timeout(timeout)]),
    };
  }

  private async confirmMutation<T>(
    auth: Authorization, action: 'save' | 'trash', send: () => Promise<T>,
  ): Promise<T> {
    // Before transmission, a timeout is a failed preflight. Once sent,
    // a missing or uncertain response can mean Drive performed the change.
    checkDeadline(auth.signal);
    try {
      return await beforeDeadline(auth.signal, send);
    } catch (error) {
      auth.connection.check();
      if (error instanceof CloudMutationUnconfirmedError) throw error;
      if (error instanceof DriveRequestError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        throw error;
      }
      throw new CloudMutationUnconfirmedError(action, { cause: error });
    }
  }

  private async fetchAccount(accessToken: string, signal: AbortSignal): Promise<CloudAccount> {
    const url = `${DRIVE_API_BASE}/about?fields=${encodeURIComponent('user(displayName,emailAddress,photoLink)')}`;
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
    const data = await beforeDeadline(deadline, async () => {
      const response = await this.fetchFn(url, {
        headers: { Authorization: `Bearer ${accessToken}` }, signal: deadline,
      });
      if (!response.ok) throw new Error(await readDriveErrorMessage(response));
      return (await response.json()) as {
        user?: { displayName?: string; emailAddress?: string; photoLink?: string };
      };
    });
    const email = data.user?.emailAddress?.trim() || '';
    const displayName = data.user?.displayName?.trim() || email || 'Google Drive User';
    return {
      displayName,
      email,
      photoUrl: data.user?.photoLink || undefined,
    };
  }

  private async authorizedFetch(url: string, auth: Authorization, init: RequestInit): Promise<Response> {
    auth.connection.check();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${auth.connection.session.accessToken}`);
    const response = await beforeDeadline(auth.signal, () =>
      this.fetchFn(url, { ...init, headers, signal: auth.signal }),
    );
    auth.connection.check();
    if (response.status === 401) {
      this.session.expire(auth.connection);
      throw new CloudAuthExpiredError();
    }
    if (!response.ok) {
      const message = await beforeDeadline(auth.signal, () => readDriveErrorMessage(response));
      throw new DriveRequestError(response.status, message);
    }
    return response;
  }

  private async queryFiles(
    q: string, auth: Authorization, firstMatch = false,
  ): Promise<DriveFileRecord[]> {
    const params = new URLSearchParams({
      q,
      orderBy: 'modifiedTime desc',
      pageSize: firstMatch ? '1' : '100',
      fields: `nextPageToken,files(${FILE_FIELDS})`,
      spaces: 'drive',
    });
    const files: DriveFileRecord[] = [];
    const seenTokens = new Set<string>();
    let pageToken: string | undefined;
    do {
      if (pageToken) params.set('pageToken', pageToken);
      const response = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params}`, auth, {
        method: 'GET',
      });
      const data = await beforeDeadline(auth.signal, () => response.json()) as {
        files?: DriveFileRecord[]; nextPageToken?: string;
      };
      auth.connection.check();
      if (Array.isArray(data.files)) files.push(...data.files);
      if (firstMatch && files.length > 0) break;
      pageToken = data.nextPageToken;
      if (pageToken && seenTokens.has(pageToken)) throw new Error('Google Drive repeated a list page. Retry the list.');
      if (pageToken) seenTokens.add(pageToken);
    } while (pageToken);
    return files;
  }

  private async getFileMetadata(fileId: string, auth: Authorization): Promise<DriveFileRecord> {
    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`;
    const response = await this.authorizedFetch(url, auth, { method: 'GET' });
    return beforeDeadline(auth.signal, () => response.json()) as Promise<DriveFileRecord>;
  }

  private async checkVersion(file: CloudFileVersion, auth: Authorization) {
    const current = await this.getFileMetadata(file.id, auth);
    if (!file.version || current.version !== file.version || current.trashed) {
      throw new Error('This file changed in Google Drive. Refresh the list and review it before trying again.');
    }
    return current;
  }

  private async ensureChildFolder(role: 'snapshots' | 'workspaces', name: string, auth: Authorization) {
    const rootId = await this.ensureFolder('root', 'LRStat', auth);
    return this.ensureFolder(role, name, auth, rootId);
  }

  private async ensureFolder(role: FolderRole, name: string, auth: Authorization, parentId?: string) {
    const folders = this.folders.get(auth.connection) ?? {};
    this.folders.set(auth.connection, folders);
    if (folders[role]) return folders[role];

    const q = `trashed = false and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='lrstatRole' and value='${role}' }`;
    const [existing] = await this.queryFiles(q, auth, true);
    if (existing) {
      folders[role] = existing.id;
      return existing.id;
    }

    const body: Record<string, unknown> = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: { lrstatRole: role },
    };
    if (parentId) body.parents = [parentId];

    const createResp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?fields=id`, auth, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(body),
    });
    const created = await beforeDeadline(auth.signal, () => createResp.json()) as { id: string };
    auth.connection.check();
    folders[role] = created.id;
    return created.id;
  }

  private async uploadResumablePayload(
    uploadUrl: string,
    bytes: Uint8Array,
    label: string,
    auth: Authorization,
    onProgress?: (progress: CloudTransferProgress) => void,
  ): Promise<DriveFileRecord> {
    auth.connection.check();
    const total = bytes.byteLength;
    onProgress?.({
      phase: 'uploading',
      label: `Uploading ${label}...`,
      bytesLoaded: 0,
      bytesTotal: total,
      percent: 0,
    });

    if (this.useXhrUpload) {
      return new Promise<DriveFileRecord>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', uploadUrl);
        xhr.timeout = TRANSFER_TIMEOUT_MS;
        const abort = () => xhr.abort();
        auth.connection.signal.addEventListener('abort', abort, { once: true });
        xhr.addEventListener('loadend', () => auth.connection.signal.removeEventListener('abort', abort), { once: true });
        const unconfirmed = () => reject(auth.connection.signal.aborted
          ? auth.connection.signal.reason : new CloudMutationUnconfirmedError('save'));
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.upload.onprogress = (ev) => {
          if (auth.connection.signal.aborted) return;
          const loaded = ev.lengthComputable ? ev.loaded : Math.min(total, ev.loaded);
          const denom = ev.lengthComputable && ev.total > 0 ? ev.total : total;
          onProgress?.({
            phase: 'uploading',
            label: `Uploading ${label}...`,
            bytesLoaded: loaded,
            bytesTotal: denom,
            percent: denom > 0 ? Math.min(100, Math.round((loaded / denom) * 100)) : null,
          });
        };
        xhr.onload = () => {
          try {
            auth.connection.check();
            if (xhr.status === 401) {
              this.session.expire(auth.connection);
              throw new CloudAuthExpiredError();
            }
            if (xhr.status >= 400 && xhr.status < 500 && xhr.status !== 408) {
              throw new DriveRequestError(xhr.status, `Google Drive upload failed (HTTP ${xhr.status}).`);
            }
            if (xhr.status < 200 || xhr.status >= 300) throw new CloudMutationUnconfirmedError('save');
            const record = readUploadRecord(xhr.responseText);
            onProgress?.({
              phase: 'uploading',
              label: `Uploading ${label}...`,
              bytesLoaded: total,
              bytesTotal: total,
              percent: 100,
            });
            resolve(record);
          } catch (error) {
            reject(error);
          }
        };
        xhr.onerror = unconfirmed;
        xhr.onabort = unconfirmed;
        xhr.ontimeout = unconfirmed;
        xhr.send(bytes as unknown as XMLHttpRequestBodyInit);
      });
    }

    const record = await this.confirmMutation(auth, 'save', async () => {
      const response = await this.fetchFn(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes as unknown as BodyInit,
        signal: auth.signal,
      });
      auth.connection.check();
      checkDeadline(auth.signal);
      if (response.status === 401) {
        this.session.expire(auth.connection);
        throw new CloudAuthExpiredError();
      }
      if (!response.ok) throw new DriveRequestError(response.status, await readDriveErrorMessage(response));
      return readUploadRecord(await response.text());
    });
    onProgress?.({
      phase: 'uploading',
      label: `Uploading ${label}...`,
      bytesLoaded: total,
      bytesTotal: total,
      percent: 100,
    });
    return record;
  }
}
