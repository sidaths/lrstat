import {
  Camera,
  Compass,
  Download,
  FolderUp,
  Globe,
  LayoutDashboard,
  Moon,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tags,
  Wrench,
} from 'lucide-react';
import type { SnapshotMetadata } from '../types/photo';

export type ActiveTab =
  | 'overview'
  | 'gear'
  | 'travel'
  | 'culling'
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
  onDownloadParquet: () => void;
  onExportWorkspace: () => void;
  onImportWorkspace: (file: File) => void;
}

const NAV_ITEMS: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={15} aria-hidden="true" /> },
  { id: 'gear', label: 'Gear & Optics', icon: <Camera size={15} aria-hidden="true" /> },
  { id: 'travel', label: 'Travel & Map', icon: <Globe size={15} aria-hidden="true" /> },
  { id: 'culling', label: 'Culling & Tags', icon: <Tags size={15} aria-hidden="true" /> },
  { id: 'explorer', label: 'Chart Explorer', icon: <Compass size={15} aria-hidden="true" /> },
  { id: 'custom', label: 'Custom Board', icon: <Sparkles size={15} aria-hidden="true" /> },
  { id: 'cleanup', label: 'Cleanup Rules', icon: <Wrench size={15} aria-hidden="true" /> },
];

export function Header({
  activeTab,
  onSelectTab,
  metadata,
  theme,
  onToggleTheme,
  onOpenImport,
  onDownloadParquet,
  onExportWorkspace,
  onImportWorkspace,
}: HeaderProps) {
  return (
    <header className="app-header">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          SS
        </div>
        <div>
          <div className="brand-title">ShotStats</div>
          <div className="brand-sub">
            {metadata
              ? `${metadata.sourceFileName} · ${metadata.totalRows.toLocaleString()} items`
              : 'No catalog loaded'}
          </div>
        </div>
      </div>

      <nav className="main-nav" aria-label="Primary views">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="nav-tab"
            aria-current={activeTab === item.id ? 'page' : undefined}
            onClick={() => onSelectTab(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="header-actions">
        <button type="button" className="btn btn-primary" onClick={onOpenImport}>
          <FolderUp size={15} aria-hidden="true" />
          <span>Import / Open</span>
        </button>

        <button
          type="button"
          className="btn"
          disabled={!metadata}
          onClick={onDownloadParquet}
          title="Download post-processed Parquet snapshot"
        >
          <Download size={15} aria-hidden="true" />
          <span>
            Download .parquet
            {metadata?.parquetBytes
              ? ` (${(metadata.parquetBytes / (1024 * 1024)).toFixed(1)} MB)`
              : ''}
          </span>
        </button>

        <button
          type="button"
          className="btn"
          onClick={onExportWorkspace}
          title="Export cleanup aliases & saved custom charts as JSON"
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>Export JSON</span>
        </button>

        <label className="btn" title="Import workspace JSON" style={{ cursor: 'pointer' }}>
          <span>Load JSON</span>
          <input
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportWorkspace(f);
              e.target.value = '';
            }}
          />
        </label>

        <button
          type="button"
          className="btn btn-ghost"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          title="Toggle Dark / Light theme"
        >
          {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
}
