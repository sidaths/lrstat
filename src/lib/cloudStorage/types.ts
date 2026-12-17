import type { SnapshotMetadata, WorkspaceConfig } from '../../types/photo';

export type CloudProviderId = 'google-drive';

export interface CloudAccount {
  displayName: string;
  email: string;
  photoUrl?: string;
}

export interface CloudSession {
  providerId: CloudProviderId;
  accessToken: string;
  expiresAt: number;
  account: CloudAccount;
}

export interface CloudSnapshotItem {
  id: string;
  name: string;
  sizeBytes: number;
  modifiedTime: string;
  sourceFileName?: string;
  totalRows?: number;
  photoCount?: number;
  videoCount?: number;
  ingestedAt?: string;
  snapshotId?: string;
}

export interface CloudWorkspaceItem {
  id: string;
  name: string;
  sizeBytes: number;
  modifiedTime: string;
  workspaceName: string;
  workspaceVersion?: number;
  savedChartsCount?: number;
  lensProfilesCount?: number;
}

export interface CloudTransferProgress {
  phase: 'uploading' | 'downloading';
  label: string;
  bytesLoaded: number;
  bytesTotal: number | null;
  percent: number | null;
}

export class CloudAuthExpiredError extends Error {
  constructor(message = 'Your cloud storage session has expired. Please reconnect to continue.') {
    super(message);
    this.name = 'CloudAuthExpiredError';
  }
}

export const CLOUD_SESSION_STORAGE_KEY = 'lrstat.cloud.session.v1';
export const CLOUD_ACCOUNT_STORAGE_KEY = 'lrstat.cloud.account.v1';

export interface CloudStorageProvider {
  readonly id: CloudProviderId;
  readonly label: string;
  isConfigured(): boolean;
  restoreSession(): CloudSession | null;
  restoreRememberedAccount(): CloudAccount | null;
  signIn(options?: { prompt?: '' | 'select_account' | 'consent'; hint?: string }): Promise<CloudSession>;
  signOut(): Promise<void>;
  listSnapshots(): Promise<CloudSnapshotItem[]>;
  saveSnapshot(input: {
    name: string;
    bytes: Uint8Array;
    metadata: SnapshotMetadata;
    snapshotId: string;
    overwriteId?: string;
    onProgress?: (progress: CloudTransferProgress) => void;
  }): Promise<CloudSnapshotItem>;
  loadSnapshot(
    fileId: string,
    onProgress?: (progress: CloudTransferProgress) => void,
  ): Promise<{ bytes: Uint8Array; name: string }>;
  listWorkspaces(): Promise<CloudWorkspaceItem[]>;
  saveWorkspace(input: {
    name: string;
    config: WorkspaceConfig;
    overwriteId?: string;
  }): Promise<CloudWorkspaceItem>;
  loadWorkspace(fileId: string): Promise<{ json: string; name: string }>;
  deleteFile(fileId: string): Promise<void>;
}
