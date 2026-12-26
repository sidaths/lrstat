import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  Camera,
  Check,
  CloudDownload,
  CloudUpload,
  Compass,
  Download,
  FileText,
  FolderUp,
  Globe,
  Info,
  LayoutDashboard,
  Link2,
  LogOut,
  Monitor,
  Moon,
  MoreVertical,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tags,
  Trash2,
  Unplug,
  Upload,
  Wand2,
  Wrench,
} from 'lucide-react';
import type { CloudAccount } from '../lib/cloudStorage/types';
import type { CloudAuthStatus } from '../lib/cloudStorage/useCloudStorage';
import { formatBytes } from '../lib/snapshotMeta';
import { nextThemePreference } from '../lib/theme';
import { BrandLogo } from './BrandLogo';
import { CloudAvatar } from './CloudAvatar';
import type { ResolvedTheme, SnapshotMetadata, ThemePreference } from '../types/photo';
import { TAB_TITLES, type ActiveTab } from '../lib/urlState';

interface HeaderProps {
  cleanupPending: boolean;
  busy: boolean;
  activeTab: ActiveTab;
  tabHref: (tab: ActiveTab) => string;
  onSelectTab: (tab: ActiveTab) => void;
  metadata: SnapshotMetadata | null;
  isSampleCatalog?: boolean;
  themePreference: ThemePreference;
  systemTheme: ResolvedTheme;
  onChangeTheme: (theme: ThemePreference) => void;
  onOpenImport: () => void;
  onOpenCatalogInfo: () => void;
  onCopyViewLink: () => void;
  onDownloadParquet: () => void;
  onClearSnapshot: () => void;
  onExportWorkspace: () => void;
  onImportWorkspace: (file: File) => void;
  cloudConfigured: boolean;
  cloudDisconnecting: boolean;
  cloudStatus: CloudAuthStatus;
  cloudAccount: CloudAccount | null;
  cloudProviderLabel: string;
  onCloudSignIn: () => void;
  onCloudSignOut: () => void;
  onCloudDisconnect: () => void;
  onOpenCloudDialog: (mode: 'save' | 'load') => void;
}

const NAV_ITEMS: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} aria-hidden="true" /> },
  { id: 'gear', label: 'Gear', icon: <Camera size={16} aria-hidden="true" /> },
  { id: 'travel', label: 'Travel', icon: <Globe size={16} aria-hidden="true" /> },
  { id: 'culling', label: 'Culling', icon: <Tags size={16} aria-hidden="true" /> },
  { id: 'develop', label: 'Develop', icon: <Wand2 size={16} aria-hidden="true" /> },
  { id: 'explorer', label: 'Explorer', icon: <Compass size={16} aria-hidden="true" /> },
  { id: 'custom', label: 'Custom', icon: <Sparkles size={16} aria-hidden="true" /> },
  { id: 'cleanup', label: 'Cleanup', icon: <Wrench size={16} aria-hidden="true" /> },
];

function enabledMenuItems(menu: HTMLDivElement | null) {
  return Array.from(menu?.querySelectorAll<HTMLElement>(
    'button[role="menuitem"]:enabled, button[role="menuitemradio"]:enabled, a[role="menuitem"]',
  ) ?? []);
}

function GoogleMarkIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.67-.22-2.46H12v4.65h6.46a5.52 5.52 0 0 1-2.4 3.62v3.01h3.88c2.27-2.09 3.58-5.17 3.58-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.28 6.62l4 3.1c.95-2.84 3.6-4.95 6.72-4.95z"
      />
    </svg>
  );
}

export function Header({
  cleanupPending,
  busy,
  activeTab,
  tabHref,
  onSelectTab,
  metadata,
  isSampleCatalog = false,
  themePreference,
  systemTheme,
  onChangeTheme,
  onOpenImport,
  onOpenCatalogInfo,
  onCopyViewLink,
  onDownloadParquet,
  onClearSnapshot,
  onExportWorkspace,
  onImportWorkspace,
  cloudConfigured,
  cloudDisconnecting,
  cloudStatus,
  cloudAccount,
  cloudProviderLabel,
  onCloudSignIn,
  onCloudSignOut,
  onCloudDisconnect,
  onOpenCloudDialog,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const focusLastOnOpen = useRef(false);
  const workspaceInputRef = useRef<HTMLInputElement | null>(null);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const items = enabledMenuItems(menuRef.current);
    items.at(focusLastOnOpen.current ? -1 : 0)?.focus();
    focusLastOnOpen.current = false;
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;

    const onPointerDown = (e: PointerEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  function closeMenu() {
    menuTriggerRef.current?.focus();
    setMenuOpen(false);
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    if (menuOpen && (key === 'Escape' ||
      (key === 'Tab' && event.shiftKey && menuRef.current?.contains(event.target as Node)))) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      return;
    }

    const arrow = key === 'ArrowDown' || key === 'ArrowUp';
    if (!menuOpen) {
      if (!arrow) return;
      event.preventDefault();
      focusLastOnOpen.current = key === 'ArrowUp';
      setMenuOpen(true);
      return;
    }

    const items = enabledMenuItems(menuRef.current);
    const current = items.indexOf(document.activeElement as HTMLElement);
    if (!arrow && key !== 'Home' && key !== 'End') {
      if (!/^\p{L}$/u.test(key) || event.altKey || event.ctrlKey || event.metaKey) return;
      const next = [...items.slice(current + 1), ...items.slice(0, current + 1)].find(
        item => item.textContent?.trim().toLocaleLowerCase().startsWith(key.toLocaleLowerCase()),
      );
      if (next) {
        event.preventDefault();
        next.focus();
      }
      return;
    }
    event.preventDefault();
    if (key === 'Home' || (key === 'ArrowDown' && current < 0)) {
      items[0]?.focus();
    } else if (key === 'End' || (key === 'ArrowUp' && current < 0)) {
      items.at(-1)?.focus();
    } else {
      const step = key === 'ArrowDown' ? 1 : -1;
      items[(current + step + items.length) % items.length]?.focus();
    }
  }

  return (
    <header inert={busy} className={`app-header${metadata ? '' : ' is-empty'}`}>
      {metadata && (
        <div className="brand">
          <BrandLogo size={32} className="brand-mark" />
          <div className="brand-text">
            <div className="brand-title-row">
              <div className="brand-title">LRStat</div>
              {isSampleCatalog && <span className="badge badge-sample">Sample</span>}
            </div>
            <button
              type="button"
              className="brand-catalog-info"
              onClick={onOpenCatalogInfo}
              aria-label={`Catalog info for ${metadata.sourceFileName}`}
              aria-haspopup="dialog"
              title={metadata.sourceFileName}
            >
              <span className="brand-catalog-name">{metadata.sourceFileName}</span>
              <Info size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {metadata && (
        <nav className="main-nav" aria-label="Primary views">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              href={tabHref(item.id)}
              className="nav-tab"
              aria-label={TAB_TITLES[item.id]}
              aria-description={item.id === 'cleanup' && cleanupPending ? 'Some values need review' : undefined}
              title={TAB_TITLES[item.id] + (item.id === 'cleanup' && cleanupPending ? ' · Some values need review' : '')}
              aria-current={activeTab === item.id ? 'page' : undefined}
              onClick={event => {
                if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                onSelectTab(item.id);
              }}
            >
              <span className="nav-tab-icon">
                {item.icon}
                {item.id === 'cleanup' && cleanupPending && <span className="cleanup-dot" aria-hidden="true" />}
              </span>
              <span className="nav-tab-label">{item.label}</span>
            </a>
          ))}
        </nav>
      )}

      <div className="header-actions">
        {metadata && (
          <button
            type="button"
            className="btn btn-primary btn-icon"
            aria-label="Import catalog or snapshot"
            title="Import .lrcat or .lrstat"
            onClick={onOpenImport}
          >
            <FolderUp size={16} aria-hidden="true" />
          </button>
        )}

        {metadata && (
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Download .lrstat snapshot"
            title="Download .lrstat snapshot"
            onClick={onDownloadParquet}
          >
            <Download size={16} aria-hidden="true" />
          </button>
        )}

        {(() => {
          const next = nextThemePreference(themePreference);
          const currentLabel =
            themePreference === 'system'
              ? `System (${systemTheme === 'dark' ? 'Dark' : 'Light'})`
              : themePreference === 'dark'
                ? 'Dark'
                : 'Light';
          const nextLabel = next === 'system' ? 'System' : next === 'dark' ? 'Dark' : 'Light';
          return (
            <button
              type="button"
              className="btn btn-icon"
              aria-label={`Theme: ${currentLabel}. Switch to ${nextLabel}`}
              title={`Theme: ${currentLabel} (click for ${nextLabel})`}
              onClick={() => onChangeTheme(next)}
            >
              {themePreference === 'system' ? (
                <Monitor size={16} aria-hidden="true" />
              ) : themePreference === 'dark' ? (
                <Moon size={16} aria-hidden="true" />
              ) : (
                <Sun size={16} aria-hidden="true" />
              )}
            </button>
          );
        })()}

        <div
          ref={menuWrapRef}
          className="header-menu-wrap"
          onKeyDown={handleMenuKeyDown}
          onBlur={event => {
            if (menuOpen && !event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
          }}
        >
          <button
            ref={menuTriggerRef}
            type="button"
            className={`btn btn-icon${cloudAccount ? ' header-avatar-btn' : ''}`}
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title={
              cloudAccount
                ? `${cloudAccount.displayName || cloudAccount.email} (${cloudProviderLabel}) — More actions`
                : 'More actions'
            }
            onClick={() => setMenuOpen((o) => !o)}
          >
            {cloudAccount ? (
              <CloudAvatar account={cloudAccount} size="sm" expired={cloudStatus === 'expired'} />
            ) : (
              <MoreVertical size={16} aria-hidden="true" />
            )}
          </button>

          {menuOpen && (
            <div ref={menuRef} className="header-menu" role="menu" aria-label="Catalog and workspace actions">
              {metadata && (
                <>
                  <div role="group" aria-label="Current catalog">
                    <div className="header-menu-label">Current catalog</div>
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className="header-menu-item"
                      onClick={() => {
                        closeMenu();
                        onOpenCatalogInfo();
                      }}
                    >
                      <Info size={15} aria-hidden="true" />
                      <span>Catalog Info</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className="header-menu-item"
                      onClick={() => {
                        closeMenu();
                        onCopyViewLink();
                      }}
                    >
                      <Link2 size={15} aria-hidden="true" />
                      <span>Copy view link</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className="header-menu-item header-menu-item-danger"
                      onClick={() => {
                        closeMenu();
                        onClearSnapshot();
                      }}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                      <span>{isSampleCatalog ? 'Exit Sample Catalog' : 'Clear Cached Catalog'}</span>
                    </button>
                  </div>
                  <div className="header-menu-divider" role="separator" />
                </>
              )}

              <div role="group" aria-label="On this device">
                <div className="header-menu-label">On this device</div>
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="header-menu-item"
                  onClick={() => {
                    closeMenu();
                    onOpenImport();
                  }}
                >
                  <FolderUp size={15} aria-hidden="true" />
                  <span>Import catalog or snapshot…</span>
                </button>

                {metadata && (
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className="header-menu-item"
                    onClick={() => {
                      closeMenu();
                      onDownloadParquet();
                    }}
                  >
                    <Download size={15} aria-hidden="true" />
                    <span>
                      Download <code>.lrstat</code>
                      {metadata.parquetBytes ? ` (${formatBytes(metadata.parquetBytes)})` : ''}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="header-menu-item"
                  onClick={() => {
                    workspaceInputRef.current?.click();
                  }}
                >
                  <Upload size={15} aria-hidden="true" />
                  <span>Load Workspace</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="header-menu-item"
                  onClick={() => {
                    closeMenu();
                    onExportWorkspace();
                  }}
                >
                  <SlidersHorizontal size={15} aria-hidden="true" />
                  <span>Export Workspace</span>
                </button>
              </div>

              {cloudConfigured && <div className="header-menu-divider" role="separator" />}
              {cloudConfigured && (
                <div role="group" aria-label={cloudProviderLabel}>
                  <div className="header-menu-label">{cloudProviderLabel}</div>

                  {!cloudAccount ? (
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      className="header-menu-item"
                      disabled={cloudStatus === 'signing_in' || cloudDisconnecting}
                      onClick={() => {
                        closeMenu();
                        onCloudSignIn();
                      }}
                    >
                      <GoogleMarkIcon />
                      <span>{cloudStatus === 'signing_in' ? 'Signing in…' : 'Sign in with Google'}</span>
                    </button>
                  ) : (
                    <>
                      <div className="header-menu-account">
                        <CloudAvatar account={cloudAccount} size="sm" expired={cloudStatus === 'expired'} />
                        <div className="header-menu-account-text">
                          <div className="header-menu-account-name" title={cloudAccount.email || cloudAccount.displayName}>
                            {cloudAccount.email || cloudAccount.displayName}
                          </div>
                          {cloudStatus === 'expired' && <div className="header-menu-account-sub">Session expired</div>}
                        </div>
                      </div>

                      {cloudStatus === 'expired' && (
                        <button
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          className="header-menu-item"
                          onClick={() => {
                            closeMenu();
                            onCloudSignIn();
                          }}
                        >
                          <RefreshCw size={15} aria-hidden="true" />
                          <span>Reconnect {cloudProviderLabel}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        className="header-menu-item"
                        onClick={() => {
                          closeMenu();
                          onOpenCloudDialog('load');
                        }}
                      >
                        <CloudDownload size={15} aria-hidden="true" />
                        <span>Load from {cloudProviderLabel}…</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        className="header-menu-item"
                        onClick={() => {
                          closeMenu();
                          onOpenCloudDialog('save');
                        }}
                      >
                        <CloudUpload size={15} aria-hidden="true" />
                        <span>Save to {cloudProviderLabel}…</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        className="header-menu-item"
                        disabled={cloudDisconnecting}
                        onClick={() => {
                          closeMenu();
                          onCloudSignOut();
                        }}
                      >
                        <LogOut size={15} aria-hidden="true" />
                        <span>Sign out</span>
                      </button>
                      {cloudStatus === 'signed_in' && (
                        <button
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          className="header-menu-item header-menu-item-danger"
                          disabled={cloudDisconnecting}
                          onClick={() => {
                            closeMenu();
                            onCloudDisconnect();
                          }}
                        >
                          <Unplug size={15} aria-hidden="true" />
                          <span>{cloudDisconnecting ? 'Disconnecting…' : 'Disconnect Google Drive'}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="header-menu-divider" role="separator" />

              <div role="group" aria-label="Theme">
                <div className="header-menu-label">Theme</div>
                {(
                  [
                    {
                      id: 'system',
                      label: `System (${systemTheme === 'dark' ? 'Dark' : 'Light'})`,
                      icon: <Monitor size={15} aria-hidden="true" />,
                    },
                    {
                      id: 'dark',
                      label: 'Dark',
                      icon: <Moon size={15} aria-hidden="true" />,
                    },
                    {
                      id: 'light',
                      label: 'Light',
                      icon: <Sun size={15} aria-hidden="true" />,
                    },
                  ] as const
                ).map((opt) => {
                  const active = themePreference === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="menuitemradio"
                      tabIndex={-1}
                      aria-checked={active}
                      className="header-menu-item"
                      onClick={() => onChangeTheme(opt.id)}
                    >
                      {opt.icon}
                      <span>{opt.label}</span>
                      {active && (
                        <Check
                          size={14}
                          className="header-menu-check"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="header-menu-divider" role="separator" />

              <a
                href="privacy.html"
                target="_blank"
                rel="noopener noreferrer"
                role="menuitem"
                tabIndex={-1}
                className="header-menu-item"
                onClick={() => closeMenu()}
              >
                <ShieldCheck size={15} aria-hidden="true" />
                <span>Privacy Policy</span>
              </a>

              <a
                href="terms.html"
                target="_blank"
                rel="noopener noreferrer"
                role="menuitem"
                tabIndex={-1}
                className="header-menu-item"
                onClick={() => closeMenu()}
              >
                <FileText size={15} aria-hidden="true" />
                <span>Terms of Service</span>
              </a>
            </div>
          )}

          <input
            ref={workspaceInputRef}
            type="file"
            accept=".lrstat-workspace,.json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              closeMenu();
              if (f) onImportWorkspace(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </header>
  );
}
