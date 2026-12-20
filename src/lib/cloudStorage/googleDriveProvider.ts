import type { SnapshotMetadata, WorkspaceConfig } from '../../types/photo';
import {
  CLOUD_ACCOUNT_STORAGE_KEY,
  CLOUD_SESSION_STORAGE_KEY,
  CloudAuthExpiredError,
  type CloudAccount,
  type CloudSession,
  type CloudSnapshotItem,
  type CloudStorageProvider,
  type CloudTransferProgress,
  type CloudWorkspaceItem,
} from './types';

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FILE_FIELDS = 'id,name,size,modifiedTime,appProperties';
const SESSION_EXPIRY_BUFFER_MS = 60_000;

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
  requestAccessToken(overrideConfig?: { prompt?: string; hint?: string }): void;
}

interface GisGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        hint?: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: (error: GisError) => void;
      }): GisTokenClient;
      revoke?(token: string, done?: () => void): void;
    };
  };
}

interface DriveFileRecord {
  id: string;
  name: string;
  size?: string | number;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface GoogleDriveProviderOptions {
  clientId?: string;
  fetchFn?: typeof fetch;
  storage?: StorageLike | null;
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
    name: file.name,
    sizeBytes: Number(file.size) || 0,
    modifiedTime: file.modifiedTime ?? '',
    workspaceName: props.workspaceName || defaultDisplayWorkspaceName(file.name),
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
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      if (getGisGlobal()?.accounts?.oauth2) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisLoadPromise = null;
          reject(new Error('Could not load Google Sign-In script. Check your internet connection.'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (getGisGlobal()?.accounts?.oauth2) {
        resolve();
      } else {
        gisLoadPromise = null;
        reject(new Error('Google Sign-In loaded unexpectedly without OAuth support.'));
      }
    };
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Could not load Google Sign-In script. Check your internet connection.'));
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

export class GoogleDriveProvider implements CloudStorageProvider {
  readonly id = 'google-drive' as const;
  readonly label = 'Google Drive';

  private readonly clientId: string;
  private readonly fetchFn: typeof fetch;
  private readonly storage: StorageLike | null;
  private readonly useXhrUpload: boolean;
  private session: CloudSession | null = null;
  private folderIds: Partial<Record<'root' | 'snapshots' | 'workspaces', string>> = {};

  constructor(options: GoogleDriveProviderOptions = {}) {
    this.clientId = (options.clientId ?? import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.storage =
      options.storage !== undefined
        ? options.storage
        : typeof localStorage !== 'undefined'
          ? localStorage
          : null;
    this.useXhrUpload = options.useXhrUpload ?? (options.fetchFn === undefined && typeof XMLHttpRequest !== 'undefined');
  }

  isConfigured(): boolean {
    return this.clientId.length > 0;
  }

  restoreSession(): CloudSession | null {
    if (!this.storage) {
      if (this.session && this.session.expiresAt > Date.now() + SESSION_EXPIRY_BUFFER_MS) {
        return this.session;
      }
      this.session = null;
      this.folderIds = {};
      return null;
    }
    try {
      const raw = this.storage.getItem(CLOUD_SESSION_STORAGE_KEY);
      if (!raw) {
        this.session = null;
        this.folderIds = {};
        return null;
      }
      const parsed = JSON.parse(raw) as Partial<CloudSession>;
      if (
        parsed.providerId !== this.id ||
        typeof parsed.accessToken !== 'string' ||
        !parsed.accessToken ||
        typeof parsed.expiresAt !== 'number' ||
        parsed.expiresAt <= Date.now() + SESSION_EXPIRY_BUFFER_MS ||
        !parsed.account ||
        typeof parsed.account.email !== 'string'
      ) {
        this.session = null;
        this.folderIds = {};
        this.storage.removeItem(CLOUD_SESSION_STORAGE_KEY);
        return null;
      }
      if (this.session?.accessToken !== parsed.accessToken) {
        this.folderIds = {};
      }
      this.session = parsed as CloudSession;
      return this.session;
    } catch {
      this.session = null;
      this.folderIds = {};
      return null;
    }
  }

  restoreRememberedAccount(): CloudAccount | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(CLOUD_ACCOUNT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { providerId?: unknown; account?: Partial<CloudAccount> };
      if (
        parsed.providerId !== this.id ||
        !parsed.account ||
        typeof parsed.account.displayName !== 'string' ||
        typeof parsed.account.email !== 'string'
      ) {
        this.storage.removeItem(CLOUD_ACCOUNT_STORAGE_KEY);
        return null;
      }
      return {
        displayName: parsed.account.displayName,
        email: parsed.account.email,
        photoUrl: typeof parsed.account.photoUrl === 'string' ? parsed.account.photoUrl : undefined,
      };
    } catch {
      return null;
    }
  }

  async signIn(
    options: { prompt?: '' | 'select_account' | 'consent'; hint?: string } = {},
  ): Promise<CloudSession> {
    if (!this.isConfigured()) {
      throw new Error(
        'Google Drive is not configured for this build (missing VITE_GOOGLE_CLIENT_ID). See docs/cloud-storage.md.',
      );
    }

    await loadGisScript();
    const oauth2 = getGisGlobal()?.accounts?.oauth2;
    if (!oauth2) {
      throw new Error('Google OAuth client is unavailable.');
    }

    const effectiveHint = options.hint?.trim() || this.restoreRememberedAccount()?.email || undefined;
    const effectivePrompt = options.prompt ?? (effectiveHint ? '' : 'select_account');

    const tokenResp = await new Promise<GisTokenResponse>((resolve, reject) => {
      const client = oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_FILE_SCOPE,
        ...(effectiveHint ? { hint: effectiveHint } : {}),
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
        ...(effectiveHint ? { hint: effectiveHint } : {}),
      });
    });

    const accessToken = tokenResp.access_token!;
    const expiresInSec = Math.max(60, Number(tokenResp.expires_in) || 3600);
    const expiresAt = Date.now() + expiresInSec * 1000;
    const account = await this.fetchAccount(accessToken);

    const nextSession: CloudSession = {
      providerId: this.id,
      accessToken,
      expiresAt,
      account,
    };
    this.session = nextSession;
    this.folderIds = {};
    this.persistSession(nextSession);
    return nextSession;
  }

  async signOut(): Promise<void> {
    const token = this.restoreSession()?.accessToken ?? this.session?.accessToken;
    this.clearAllLocalState();
    if (token) {
      try {
        await new Promise<void>((resolve) => {
          const revoke = getGisGlobal()?.accounts?.oauth2?.revoke;
          if (!revoke) {
            resolve();
            return;
          }
          revoke(token, () => resolve());
        });
      } catch {
        // Best-effort revocation; local session is already cleared.
      }
    }
  }

  async listSnapshots(): Promise<CloudSnapshotItem[]> {
    const q = "trashed = false and appProperties has { key='lrstatKind' and value='snapshot' }";
    const files = await this.queryFiles(q);
    return files.map(mapSnapshotRecord);
  }

  async saveSnapshot(input: {
    name: string;
    bytes: Uint8Array;
    metadata: SnapshotMetadata;
    snapshotId: string;
    overwriteId?: string;
    onProgress?: (progress: CloudTransferProgress) => void;
  }): Promise<CloudSnapshotItem> {
    const token = this.requireAccessToken();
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
      name: fileName,
      appProperties,
    };
    let initUrl = `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`;
    let initMethod: 'POST' | 'PATCH' = 'POST';

    if (input.overwriteId) {
      initUrl = `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(input.overwriteId)}?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`;
      initMethod = 'PATCH';
    } else {
      const folderId = await this.ensureSnapshotsFolder();
      metadataBody.parents = [folderId];
      metadataBody.mimeType = 'application/octet-stream';
    }

    const initResponse = await this.authorizedFetch(initUrl, token, {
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
      throw new Error('Google Drive did not return a resumable upload URL.');
    }

    const record = await this.uploadResumablePayload(
      uploadUrl,
      input.bytes,
      fileName,
      input.onProgress,
    );
    return mapSnapshotRecord(record);
  }

  async loadSnapshot(
    fileId: string,
    onProgress?: (progress: CloudTransferProgress) => void,
  ): Promise<{ bytes: Uint8Array; name: string }> {
    const token = this.requireAccessToken();
    const meta = await this.getFileMetadata(fileId, token);
    const mediaUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
    const response = await this.authorizedFetch(mediaUrl, token, { method: 'GET' });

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

  async listWorkspaces(): Promise<CloudWorkspaceItem[]> {
    const q = "trashed = false and appProperties has { key='lrstatKind' and value='workspace' }";
    const files = await this.queryFiles(q);
    return files.map(mapWorkspaceRecord);
  }

  async saveWorkspace(input: {
    name: string;
    config: WorkspaceConfig;
    overwriteId?: string;
  }): Promise<CloudWorkspaceItem> {
    const token = this.requireAccessToken();
    const displayName = input.name.trim() || 'Workspace';
    const fileName = normalizeWorkspaceFilename(displayName);
    const appProperties: Record<string, string> = {
      lrstatKind: 'workspace',
      workspaceName: truncateUtf8(displayName, 80),
      workspaceVersion: String(input.config.version),
      savedChartsCount: String(input.config.savedCharts.length),
      lensProfilesCount: String(input.config.lensProfiles?.length ?? 0),
    };

    const metadata: Record<string, unknown> = {
      name: fileName,
      appProperties,
    };

    let url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`;
    let method: 'POST' | 'PATCH' = 'POST';

    if (input.overwriteId) {
      url = `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(input.overwriteId)}?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`;
      method = 'PATCH';
    } else {
      const folderId = await this.ensureWorkspacesFolder();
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

    const response = await this.authorizedFetch(url, token, {
      method,
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });
    const record = (await response.json()) as DriveFileRecord;
    return mapWorkspaceRecord(record);
  }

  async loadWorkspace(fileId: string): Promise<{ json: string; name: string }> {
    const token = this.requireAccessToken();
    const meta = await this.getFileMetadata(fileId, token);
    const mediaUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
    const response = await this.authorizedFetch(mediaUrl, token, { method: 'GET' });
    const json = await response.text();
    return { json, name: meta.name };
  }

  async deleteFile(fileId: string): Promise<void> {
    const token = this.requireAccessToken();
    await this.authorizedFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, token, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ trashed: true }),
    });
  }

  private persistSession(session: CloudSession): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(CLOUD_SESSION_STORAGE_KEY, JSON.stringify(session));
      this.storage.setItem(
        CLOUD_ACCOUNT_STORAGE_KEY,
        JSON.stringify({ providerId: this.id, account: session.account }),
      );
    } catch {
      // Ignore storage quota failures; in-memory session remains valid.
    }
  }

  private clearTokenOnly(): void {
    this.session = null;
    this.folderIds = {};
    if (!this.storage) return;
    try {
      this.storage.removeItem(CLOUD_SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  private clearAllLocalState(): void {
    this.clearTokenOnly();
    if (!this.storage) return;
    try {
      this.storage.removeItem(CLOUD_ACCOUNT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  private requireAccessToken(): string {
    const session = this.restoreSession();
    if (!session) {
      this.clearTokenOnly();
      throw new CloudAuthExpiredError();
    }
    return session.accessToken;
  }

  private async fetchAccount(accessToken: string): Promise<CloudAccount> {
    const url = `${DRIVE_API_BASE}/about?fields=${encodeURIComponent('user(displayName,emailAddress,photoLink)')}`;
    const response = await this.authorizedFetch(url, accessToken, { method: 'GET' });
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

  private async authorizedFetch(
    url: string,
    accessToken: string,
    init: RequestInit,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${accessToken}`);
    const response = await this.fetchFn(url, { ...init, headers });
    if (response.status === 401) {
      this.clearTokenOnly();
      throw new CloudAuthExpiredError();
    }
    if (!response.ok) {
      throw new Error(await readDriveErrorMessage(response));
    }
    return response;
  }

  private async queryFiles(q: string): Promise<DriveFileRecord[]> {
    const token = this.requireAccessToken();
    const params = new URLSearchParams({
      q,
      orderBy: 'modifiedTime desc',
      pageSize: '100',
      fields: `files(${FILE_FIELDS})`,
      spaces: 'drive',
    });
    const response = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token, {
      method: 'GET',
    });
    const data = (await response.json()) as { files?: DriveFileRecord[] };
    return Array.isArray(data.files) ? data.files : [];
  }

  private async getFileMetadata(fileId: string, accessToken: string): Promise<DriveFileRecord> {
    const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FILE_FIELDS)}`;
    const response = await this.authorizedFetch(url, accessToken, { method: 'GET' });
    return (await response.json()) as DriveFileRecord;
  }

  private async ensureRootFolder(): Promise<string> {
    return this.ensureFolder('root', 'LRStat');
  }

  private async ensureSnapshotsFolder(): Promise<string> {
    if (this.folderIds.snapshots) return this.folderIds.snapshots;
    const rootId = await this.ensureRootFolder();
    return this.ensureFolder('snapshots', 'Snapshots', rootId);
  }

  private async ensureWorkspacesFolder(): Promise<string> {
    if (this.folderIds.workspaces) return this.folderIds.workspaces;
    const rootId = await this.ensureRootFolder();
    return this.ensureFolder('workspaces', 'Workspaces', rootId);
  }

  private async ensureFolder(
    role: 'root' | 'snapshots' | 'workspaces',
    name: string,
    parentId?: string,
  ): Promise<string> {
    const cached = this.folderIds[role];
    if (cached) return cached;

    const token = this.requireAccessToken();
    const q = `trashed = false and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='lrstatRole' and value='${role}' }`;
    const params = new URLSearchParams({
      q,
      pageSize: '1',
      fields: 'files(id,name)',
      spaces: 'drive',
    });
    const searchResp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token, {
      method: 'GET',
    });
    const searchData = (await searchResp.json()) as { files?: { id: string }[] };
    const existingId = searchData.files?.[0]?.id;
    if (existingId) {
      this.folderIds[role] = existingId;
      return existingId;
    }

    const body: Record<string, unknown> = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: { lrstatRole: role },
    };
    if (parentId) body.parents = [parentId];

    const createResp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?fields=id`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(body),
    });
    const created = (await createResp.json()) as { id: string };
    this.folderIds[role] = created.id;
    return created.id;
  }

  private async uploadResumablePayload(
    uploadUrl: string,
    bytes: Uint8Array,
    label: string,
    onProgress?: (progress: CloudTransferProgress) => void,
  ): Promise<DriveFileRecord> {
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
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.upload.onprogress = (ev) => {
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
          if (xhr.status === 401) {
            this.clearTokenOnly();
            reject(new CloudAuthExpiredError());
            return;
          }
          if (xhr.status < 200 || xhr.status >= 300) {
            let msg = `Google Drive upload failed (HTTP ${xhr.status}).`;
            try {
              const parsed = JSON.parse(xhr.responseText) as { error?: { message?: string } };
              if (parsed.error?.message) msg = parsed.error.message;
            } catch {
              // Ignore non-JSON upload error
            }
            reject(new Error(msg));
            return;
          }
          onProgress?.({
            phase: 'uploading',
            label: `Uploading ${label}...`,
            bytesLoaded: total,
            bytesTotal: total,
            percent: 100,
          });
          resolve(JSON.parse(xhr.responseText) as DriveFileRecord);
        };
        xhr.onerror = () => reject(new Error('Network error while uploading snapshot to Google Drive.'));
        xhr.send(bytes as unknown as XMLHttpRequestBodyInit);
      });
    }

    const response = await this.fetchFn(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes as unknown as BodyInit,
    });
    if (response.status === 401) {
      this.clearTokenOnly();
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
    return (await response.json()) as DriveFileRecord;
  }
}
