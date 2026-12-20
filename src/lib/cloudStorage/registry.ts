import { GoogleDriveProvider } from './googleDriveProvider';
import type { CloudStorageProvider } from './types';

let defaultProvider: CloudStorageProvider | null = null;

export function getDefaultCloudProvider(): CloudStorageProvider {
  if (!defaultProvider) {
    defaultProvider = new GoogleDriveProvider();
  }
  return defaultProvider;
}
