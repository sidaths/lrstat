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

export interface CloudFileVersion {
  id: string;
  version?: string;
}

export interface CloudSnapshotItem extends CloudFileVersion {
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

export interface CloudWorkspaceItem extends CloudFileVersion {
  name: string;
  sizeBytes: number;
  modifiedTime: string;
  workspaceName: string;
  workspaceVersion?: number;
  dashboardCount?: number;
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

export class CloudMutationUnconfirmedError extends Error {
  constructor(readonly action: 'save' | 'trash', options?: ErrorOptions) {
    super(
      action === 'save'
        ? 'Google Drive did not confirm the save. Check the Drive file list before retrying.'
        : 'Google Drive did not confirm the move to Trash. Check the Drive list and Trash before retrying.',
      options,
    );
    this.name = 'CloudMutationUnconfirmedError';
  }
}
