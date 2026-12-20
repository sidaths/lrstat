import { expect, it } from 'vitest';
import { DriveSession, type DriveStorage } from '../driveSession';
import { CLOUD_ACCOUNT_STORAGE_KEY, CLOUD_SESSION_STORAGE_KEY, type CloudSession } from '../types';

function connection(email: string): CloudSession {
  return {
    providerId: 'google-drive', account: { email, displayName: email },
    accessToken: email, expiresAt: Date.now() + 60_000,
  };
}

it('signing out a tab-only connection preserves the saved connection from another tab', () => {
  const saved = new Map<string, string>();
  const other = connection('other@example.invalid');
  const storage: DriveStorage = {
    getItem: key => saved.get(key) ?? null,
    removeItem: key => { saved.delete(key); },
    setItem: () => {
      // The other tab saved its session after this tab checked storage but
      // before its own token write failed.
      saved.set(CLOUD_SESSION_STORAGE_KEY, JSON.stringify(other));
      saved.set(CLOUD_ACCOUNT_STORAGE_KEY, JSON.stringify({
        providerId: other.providerId, account: other.account,
      }));
      throw new DOMException('Storage full', 'QuotaExceededError');
    },
  };

  const owner = new DriveSession(storage);
  owner.setSession(owner.sync(), connection('local@example.invalid'));
  expect(owner.sync().tabOnly).toBe(true);
  owner.signOut();
  expect(owner.sync().account).toBeNull();
  expect(new DriveSession(storage).sync().session).toEqual(other);
  expect(saved.has(CLOUD_ACCOUNT_STORAGE_KEY)).toBe(true);
});
