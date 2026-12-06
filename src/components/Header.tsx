import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Compass,
  Download,
  FolderUp,
  Globe,
  Info,
  LayoutDashboard,
  Moon,
  MoreVertical,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tags,
  Upload,
  Wand2,
  Wrench,
} from 'lucide-react';
import type { SnapshotMetadata } from '../types/photo';

export type ActiveTab =
  | 'overview'
  | 'gear'
  | 'travel'
  | 'culling'
  | 'develop'
  | 'explorer'
  | 'custom'
  | 'cleanup';

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  metadata: SnapshotMetadata | null;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenImport: () => void;
  onOpenCatalogInfo: () => void;
  onDownloadParquet: () => void;
  onExportWorkspace: () => void;
  onImportWorkspace: (file: File) => void;
}

const NAV_ITEMS: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} aria-hidden="true" /> },
  { id: 'gear', label: 'Gear & Optics', icon: <Camera size={16} aria-hidden="true" /> },
  { id: 'travel', label: 'Travel & Map', icon: <Globe size={16} aria-hidden="true" /> },
  { id: 'culling', label: 'Culling & Tags', icon: <Tags size={16} aria-hidden="true" /> },
  { id: 'develop', label: 'Develop & AI', icon: <Wand2 size={16} aria-hidden="true" /> },
  { id: 'explorer', label: 'Chart Explorer', icon: <Compass size={16} aria-hidden="true" /> },
  { id: 'custom', label: 'Custom Board', icon: <Sparkles size={16} aria-hidden="true" /> },
  { id: 'cleanup', label: 'Cleanup Rules', icon: <Wrench size={16} aria-hidden="true" /> },
];

export function Header({
  activeTab,
  onSelectTab,
  metadata,
  theme,
  onToggleTheme,
  onOpenImport,
  onOpenCatalogInfo,
  onDownloadParquet,
  onExportWorkspace,
  onImportWorkspace,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const workspaceInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;

    const onPointerDown = (e: PointerEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className="app-header">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          SS
        </div>
        <div>
          <div className="brand-title">ShotStats</div>
          {metadata ? (
            <button
              type="button"
              className="brand-sub brand-sub-btn"
              onClick={onOpenCatalogInfo}
              title="View catalog scan stats & metadata"
            >
              <span>
                {metadata.sourceFileName} · {metadata.totalRows.toLocaleString()} items
              </span>
              <Info size={12} aria-hidden="true" />
            </button>
          ) : (
            <div className="brand-sub">No catalog loaded</div>
          )}
        </div>
      </div>

      <nav className="main-nav" aria-label="Primary views">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="nav-tab"
            aria-label={item.label}
            aria-current={activeTab === item.id ? 'page' : undefined}
            onClick={() => onSelectTab(item.id)}
          >
            <span className="nav-tab-icon">{item.icon}</span>
            <span className="nav-tab-label">{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="header-actions">
        <button type="button" className="btn btn-primary" onClick={onOpenImport}>
          <FolderUp size={15} aria-hidden="true" />
          <span>Import</span>
        </button>

        <div ref={menuWrapRef} className="header-menu-wrap">
          <button
            type="button"
            className="btn"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <MoreVertical size={16} aria-hidden="true" />
          </button>

          {menuOpen && (
            <div className="header-menu" role="menu" aria-label="Catalog and workspace actions">
              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                disabled={!metadata}
                onClick={() => {
                  setMenuOpen(false);
                  onOpenCatalogInfo();
                }}
              >
                <Info size={15} aria-hidden="true" />
                <span>Catalog Info</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                disabled={!metadata}
                onClick={() => {
                  setMenuOpen(false);
                  onDownloadParquet();
                }}
              >
                <Download size={15} aria-hidden="true" />
                <span>
                  Download .shotstats
                  {metadata?.parquetBytes
                    ? ` (${(metadata.parquetBytes / (1024 * 1024)).toFixed(1)} MB)`
                    : ''}
                </span>
              </button>

              <div className="header-menu-divider" role="separator" />

              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onExportWorkspace();
                }}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>Export Workspace JSON</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                onClick={() => {
                  workspaceInputRef.current?.click();
                }}
              >
                <Upload size={15} aria-hidden="true" />
                <span>Load Workspace JSON</span>
              </button>

              <div className="header-menu-divider" role="separator" />

              <button
                type="button"
                role="menuitem"
                className="header-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onToggleTheme();
                }}
              >
                {theme === 'dark' ? (
                  <Sun size={15} aria-hidden="true" />
                ) : (
                  <Moon size={15} aria-hidden="true" />
                )}
                <span>{theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
              </button>
            </div>
          )}

          <input
            ref={workspaceInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportWorkspace(f);
              e.target.value = '';
              setMenuOpen(false);
            }}
          />
        </div>
      </div>
    </header>
  );
}
