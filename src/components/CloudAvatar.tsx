import { useEffect, useState } from 'react';
import type { CloudAccount } from '../lib/cloudStorage/types';

interface CloudAvatarProps {
  account: CloudAccount;
  size?: 'sm' | 'md';
  expired?: boolean;
}

function getInitials(account: CloudAccount): string {
  const source = (account.displayName || account.email || 'U').trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function CloudAvatar({ account, size = 'sm', expired = false }: CloudAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [account.photoUrl]);

  const sizeClass = size === 'md' ? 'cloud-avatar-md' : 'cloud-avatar-sm';
  const expiredClass = expired ? ' is-expired' : '';

  if (account.photoUrl && !imgFailed) {
    return (
      <span className={`cloud-avatar ${sizeClass}${expiredClass}`}>
        <img
          className="cloud-avatar-img"
          src={account.photoUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      </span>
    );
  }

  return (
    <span className={`cloud-avatar cloud-avatar-fallback ${sizeClass}${expiredClass}`} aria-hidden="true">
      {getInitials(account)}
    </span>
  );
}
