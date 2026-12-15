import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  Camera,
  Check,
  Compass,
  Download,
  FolderUp,
  Globe,
  Info,
  LayoutDashboard,
  Link2,
  Monitor,
  Moon,
  MoreVertical,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tags,
  Trash2,
  Upload,
  Wand2,
  Wrench,
} from 'lucide-react';
import { nextThemePreference } from '../lib/theme';
import { BrandLogo } from './BrandLogo';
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
  return Array.from(menu?.querySelectorAll<HTMLButtonElement>('button[role]:not(:disabled)') ?? []);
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
    if (!arrow && (!menuOpen || (key !== 'Home' && key !== 'End'))) return;
    event.preventDefault();
    if (!menuOpen) {
      focusLastOnOpen.current = key === 'ArrowUp';
      setMenuOpen(true);
      return;
    }

    const items = enabledMenuItems(menuRef.current);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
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
              <div className="brand-title" title={metadata.sourceFileName}>
                {metadata.sourceFileName}
              </div>
              {isSampleCatalog && <span className="badge badge-sample">Sample</span>}
            </div>
            <button
              type="button"
              className="brand-sub brand-sub-btn"
              onClick={onOpenCatalogInfo}
              title="View catalog scan stats & metadata"
            >
              <span>{metadata.totalRows.toLocaleString()} items</span>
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
            className="btn btn-icon"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <MoreVertical size={16} aria-hidden="true" />
          </button>

          {menuOpen && (
            <div ref={menuRef} className="header-menu" role="menu" aria-label="Catalog and workspace actions">
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="header-menu-item"
                disabled={!metadata}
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
                disabled={!metadata}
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
                className="header-menu-item"
                disabled={!metadata}
                onClick={() => {
                  closeMenu();
                  onDownloadParquet();
                }}
              >
                <Download size={15} aria-hidden="true" />
                <span>
                  Download <code>.lrstat</code>
                  {metadata?.parquetBytes
                    ? ` (${(metadata.parquetBytes / (1024 * 1024)).toFixed(1)} MB)`
                    : ''}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="header-menu-item header-menu-item-danger"
                disabled={!metadata}
                onClick={() => {
                  closeMenu();
                  onClearSnapshot();
                }}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>{isSampleCatalog ? 'Exit Sample Catalog' : 'Clear Cached Catalog'}</span>
              </button>

              <div className="header-menu-divider" role="separator" />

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
                <span>Export Workspace JSON</span>
              </button>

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
                <span>Load Workspace JSON</span>
              </button>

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
            </div>
          )}

          <input
            ref={workspaceInputRef}
            type="file"
            accept=".json,application/json"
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
