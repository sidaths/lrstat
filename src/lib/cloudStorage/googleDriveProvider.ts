import type { SnapshotMetadata, WorkspaceConfig } from '../../types/photo';
import {
  CloudAuthExpiredError,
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
const UPLOAD_TIMEOUT_MS = 120_000;
const GIS_TIMEOUT_MS = 15_000;
const CHECK_UPLOAD = 'Check the Drive file list before retrying.';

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

type Authorization = DriveConnection & { session: CloudSession };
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
  throw new Error(`Google Drive did not confirm the upload. ${CHECK_UPLOAD}`);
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
    const files = await this.queryFiles(q, this.session.require(connection), false, signal);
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
    const auth = this.session.require(connection);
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
      throw new Error(`Google Drive did not return a resumable upload URL. ${CHECK_UPLOAD}`);
    }

    const record = await this.uploadResumablePayload(
      uploadUrl,
      input.bytes,
      fileName,
      auth,
      input.onProgress,
    );
    return mapSnapshotRecord(record);
  }

  async loadSnapshot(
    fileId: string,
    onProgress?: (progress: CloudTransferProgress) => void,
    connection = this.session.sync(),
  ): Promise<{ bytes: Uint8Array; name: string }> {
    const auth = this.session.require(connection);
    const meta = await this.getFileMetadata(fileId, auth);
    const mediaUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
    const response = await this.authorizedFetch(mediaUrl, auth, { method: 'GET' });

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
          auth.check();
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
      auth.check();
      onProgress?.({
        phase: 'downloading',
        label: `Downloading ${meta.name}...`,
        bytesLoaded: bytes.byteLength,
        bytesTotal: bytes.byteLength,
        percent: 100,
      });
    }

    return { bytes, name: meta.name };
  }

  async listWorkspaces(connection = this.session.sync(), signal?: AbortSignal): Promise<CloudWorkspaceItem[]> {
    const q = "trashed = false and appProperties has { key='lrstatKind' and value='workspace' }";
    const files = await this.queryFiles(q, this.session.require(connection), false, signal);
    return files.map(mapWorkspaceRecord);
  }

  async saveWorkspace(input: {
    name: string;
    config: WorkspaceConfig;
    replace?: CloudFileVersion;
  }, connection = this.session.sync()): Promise<CloudWorkspaceItem> {
    const auth = this.session.require(connection);
    const displayName = input.name.trim() || 'Workspace';
    const fileName = normalizeWorkspaceFilename(displayName);
    const appProperties: Record<string, string> = {
      lrstatKind: 'workspace',
      workspaceVersion: String(input.config.version),
      savedChartsCount: String(input.config.savedCharts.length),
      lensProfilesCount: String(input.config.lensProfiles?.length ?? 0),
    };

    const metadata: Record<string, unknown> = {
      appProperties,
    };

    let url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`;
    let method: 'POST' | 'PATCH' = 'POST';

    if (input.replace) {
      await this.checkVersion(input.replace, auth);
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
    const payloadJson = JSON.stringify(input.config, null, 2);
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

    const response = await this.authorizedFetch(url, auth, {
      method,
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });
    const record = readUploadRecord(await response.text());
    auth.check();
    return mapWorkspaceRecord(record);
  }

  async loadWorkspace(fileId: string, connection = this.session.sync()): Promise<{ json: string; name: string }> {
    const auth = this.session.require(connection);
    const meta = await this.getFileMetadata(fileId, auth);
    const mediaUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
    const response = await this.authorizedFetch(mediaUrl, auth, { method: 'GET' });
    const json = await response.text();
    auth.check();
    return { json, name: meta.name };
  }

  async deleteFile(file: CloudFileVersion, connection = this.session.sync()): Promise<void> {
    const auth = this.session.require(connection);
    await this.checkVersion(file, auth);
    await this.authorizedFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}`, auth, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ trashed: true }),
    });
  }

  private async fetchAccount(accessToken: string, signal: AbortSignal): Promise<CloudAccount> {
    const url = `${DRIVE_API_BASE}/about?fields=${encodeURIComponent('user(displayName,emailAddress,photoLink)')}`;
    const response = await this.fetchFn(url, {
      headers: { Authorization: `Bearer ${accessToken}` }, signal,
    });
    if (!response.ok) throw new Error(await readDriveErrorMessage(response));
    const data = (await response.json()) as {
      user?: { displayName?: string; emailAddress?: string; photoLink?: string };
    };
    const email = data.user?.emailAddress?.trim() || '';
    const displayName = data.user?.displayName?.trim() || email || 'Google Drive User';
    return {
      displayName,
      email,
      photoUrl: data.user?.photoLink || undefined,
    };
  }

  private async authorizedFetch(url: string, auth: Authorization, init: RequestInit): Promise<Response> {
    auth.check();
    init.signal?.throwIfAborted();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${auth.session.accessToken}`);
    const response = await this.fetchFn(url, { ...init, headers, signal: init.signal ?? auth.signal });
    auth.check();
    init.signal?.throwIfAborted();
    if (response.status === 401) {
      this.session.expire(auth);
      throw new CloudAuthExpiredError();
    }
    if (!response.ok) throw new Error(await readDriveErrorMessage(response));
    return response;
  }

  private async queryFiles(
    q: string, auth: Authorization, firstMatch = false, signal?: AbortSignal,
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
        method: 'GET', signal,
      });
      const data = (await response.json()) as { files?: DriveFileRecord[]; nextPageToken?: string };
      auth.check();
      signal?.throwIfAborted();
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
    return (await response.json()) as DriveFileRecord;
  }

  private async checkVersion(file: CloudFileVersion, auth: Authorization) {
    const current = await this.getFileMetadata(file.id, auth);
    if (!file.version || current.version !== file.version || current.trashed) {
      throw new Error('This file changed in Google Drive. Refresh the list and review it before trying again.');
    }
  }

  private async ensureChildFolder(role: 'snapshots' | 'workspaces', name: string, auth: Authorization) {
    const rootId = await this.ensureFolder('root', 'LRStat', auth);
    return this.ensureFolder(role, name, auth, rootId);
  }

  private async ensureFolder(role: FolderRole, name: string, auth: Authorization, parentId?: string) {
    const folders = this.folders.get(auth) ?? {};
    this.folders.set(auth, folders);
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
    const created = (await createResp.json()) as { id: string };
    auth.check();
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
    auth.check();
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
        xhr.timeout = UPLOAD_TIMEOUT_MS;
        const abort = () => xhr.abort();
        auth.signal.addEventListener('abort', abort, { once: true });
        xhr.addEventListener('loadend', () => auth.signal.removeEventListener('abort', abort), { once: true });
        const unconfirmed = () => reject(auth.signal.aborted ? auth.signal.reason :
          new Error(`Google Drive did not confirm the upload. ${CHECK_UPLOAD}`));
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.upload.onprogress = (ev) => {
          if (auth.signal.aborted) return;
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
            auth.check();
            if (xhr.status === 401) {
              this.session.expire(auth);
              throw new CloudAuthExpiredError();
            }
            if (xhr.status < 200 || xhr.status >= 300) {
              throw new Error(`Google Drive upload failed (HTTP ${xhr.status}). ${CHECK_UPLOAD}`);
            }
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

    const response = await this.fetchFn(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes as unknown as BodyInit,
      signal: auth.signal,
    });
    auth.check();
    if (response.status === 401) {
      this.session.expire(auth);
      throw new CloudAuthExpiredError();
    }
    if (!response.ok) {
      throw new Error(await readDriveErrorMessage(response));
    }
    onProgress?.({
      phase: 'uploading',
      label: `Uploading ${label}...`,
      bytesLoaded: total,
      bytesTotal: total,
      percent: 100,
    });
    return readUploadRecord(await response.text());
  }
}
