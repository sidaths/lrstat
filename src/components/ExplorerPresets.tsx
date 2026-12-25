import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react';
import {
  BarChart3, BarChartHorizontal, CalendarDays, ChevronDown, ChevronLeft, ChevronRight,
  ChartScatter, Earth, Grid2x2, Layers, PieChart, Search, Table2, TrendingUp, X,
} from 'lucide-react';
import {
  filterExplorerPresets, paginatePresets, PRESETS_PER_PAGE, type ExplorerPreset,
} from '../lib/explorerPresets';
import { getPresetChartTone } from '../lib/selectDropdownState';
import type { ChartKind, ExplorerChartConfig } from '../types/photo';

function renderPresetIcon(chartType: ChartKind) {
  switch (chartType) {
    case 'calendar':
      return <CalendarDays size={11} aria-hidden="true" />;
    case 'heatmap':
      return <Grid2x2 size={11} aria-hidden="true" />;
    case 'hbar':
    case 'stacked_hbar':
    case 'stacked_hbar_100':
      return <BarChartHorizontal size={11} aria-hidden="true" />;
    case 'line':
    case 'area':
      return <TrendingUp size={11} aria-hidden="true" />;
    case 'pie':
    case 'treemap':
      return <PieChart size={11} aria-hidden="true" />;
    case 'world_map':
    case 'gps_clusters':
      return <Earth size={11} aria-hidden="true" />;
    case 'scatter':
      return <ChartScatter size={11} aria-hidden="true" />;
    case 'table':
      return <Table2 size={11} aria-hidden="true" />;
    default:
      return <BarChart3 size={11} aria-hidden="true" />;
  }
}

interface ExplorerPresetsProps {
  presets: readonly ExplorerPreset[];
  recordedTools?: readonly string[];
  active: number;
  unsaved: boolean;
  editingCard?: boolean;
  onLoad: (config: ExplorerChartConfig, keepCard?: boolean) => void;
  onViewChart: () => void;
}

function outside(event: PointerEvent<HTMLDialogElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  return event.clientX < bounds.left || event.clientX > bounds.right ||
    event.clientY < bounds.top || event.clientY > bounds.bottom;
}

export function ExplorerPresets({ presets, recordedTools, active, unsaved, editingCard, onLoad, onViewChart }: ExplorerPresetsProps) {
  const id = useId();
  const [expanded, setExpanded] = useState(true);
  const [query, setQuery] = useState('');
  const [searchPage, setSearchPage] = useState(0);
  const initialPage = Math.floor(Math.max(0, active) / PRESETS_PER_PAGE);
  const [presetPage, setPresetPage] = useState(initialPage);
  const [previousPresets, setPreviousPresets] = useState(presets);
  // Each subject has a stable list. Start on its matching page, keeping
  // the search and the user's choice to collapse the panel.
  if (presets !== previousPresets) {
    setPreviousPresets(presets);
    setPresetPage(initialPage);
    setSearchPage(0);
  }
  const searchInput = useRef<HTMLInputElement>(null);
  const searching = !!query.trim();
  const matches = useMemo(() => filterExplorerPresets(presets, query, recordedTools), [presets, query, recordedTools]);
  const pagedPresets = paginatePresets(matches, searching ? searchPage : presetPage);
  const setPage = searching ? setSearchPage : setPresetPage;
  const [pending, setPending] = useState<ExplorerPreset>();
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  useEffect(() => {
    if (!pending) return;
    const el = dialog.current!;
    el.showModal();
    // Never apply a choice confirmed against a different history entry.
    const close = () => el.close();
    window.addEventListener('popstate', close);
    window.addEventListener('hashchange', close);
    return () => {
      window.removeEventListener('popstate', close);
      window.removeEventListener('hashchange', close);
    };
  }, [pending]);
  const Chevron = expanded ? ChevronDown : ChevronRight;

  function updateSearch(next: string) {
    setQuery(next);
    setSearchPage(0);
  }

  return (
    <section className="card explorer-presets" aria-label="Quick Presets">
      <div className="explorer-panel-header">
        <h3>
          <button
            type="button"
            className="explorer-presets-toggle"
            aria-expanded={expanded}
            aria-controls={id}
            onClick={() => setExpanded(value => !value)}
          >
            Quick Presets <Chevron size={15} aria-hidden="true" />
          </button>
        </h3>
        {expanded && pagedPresets.totalPages > 1 && (
          <div className="preset-pager" role="navigation" aria-label="Preset pages">
            <button
              type="button"
              className="btn btn-ghost btn-sm chart-legend-pager-btn"
              disabled={pagedPresets.page <= 0}
              onClick={() => setPage(pagedPresets.page - 1)}
              aria-label="Previous preset page"
            >
              <ChevronLeft size={13} aria-hidden="true" />
            </button>
            <span className="chart-legend-pager-label" aria-live="polite">
              {pagedPresets.page + 1} / {pagedPresets.totalPages}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm chart-legend-pager-btn"
              disabled={pagedPresets.page >= pagedPresets.totalPages - 1}
              onClick={() => setPage(pagedPresets.page + 1)}
              aria-label="Next preset page"
            >
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <div id={id} hidden={!expanded}>
        <search className="preset-search" aria-label="Quick Presets">
          <Search size={15} aria-hidden="true" />
          <input
            ref={searchInput}
            className="input"
            type="search"
            aria-label="Search presets"
            aria-controls={`${id}-results`}
            placeholder="Search presets…"
            value={query}
            onChange={e => updateSearch(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && query && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                updateSearch('');
              }
            }}
          />
          {query && (
            <button type="button" className="btn btn-ghost preset-search-clear" aria-label="Clear preset search"
              onClick={() => { updateSearch(''); searchInput.current?.focus(); }}>
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </search>
        <p className={searching ? 'preset-search-status' : 'visually-hidden'} role="status">
          {searching && (matches.length === 0 ? 'No presets match your search.' :
            `${matches.length} ${matches.length === 1 ? 'preset' : 'presets'} found`)}
        </p>
        <div className="preset-list" id={`${id}-results`}>
          {pagedPresets.items.map(preset => {
            const isActive = presets[active] === preset;
            const views = preset.config.viewSwitch?.labels;
            return (
              <button
                key={preset.label}
                type="button"
                className={`preset-chip${isActive ? ' is-active' : ''}`}
                data-tone={getPresetChartTone(preset.config.chartType)}
                aria-pressed={isActive}
                aria-haspopup={unsaved || editingCard ? 'dialog' : undefined}
                aria-description={views ? `${views.length} views: ${views.join(', ')}` : undefined}
                title={views?.join(' · ')}
                onClick={() => unsaved || editingCard ? setPending(preset) : onLoad(preset.config)}
              >
                {views ? <Layers size={12} aria-hidden="true" /> : renderPresetIcon(preset.config.chartType)}
                <span>{preset.label}</span>
                {views && <span className="preset-views" aria-hidden="true">{views.length} views</span>}
              </button>
            );
          })}
        </div>
      </div>
      {expanded && active >= 0 && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onViewChart}>View chart</button>
      )}
      {pending && (
        <dialog ref={dialog} className="import-dialog preset-confirm" aria-labelledby="preset-confirm-title"
          aria-describedby="preset-confirm-detail" {...({ closedby: 'any' } as Record<string, string>)}
          onClose={() => setPending(undefined)}
          onPointerDown={e => { pressedOutside.current = !('closedBy' in HTMLDialogElement.prototype) && outside(e); }}
          onPointerUp={e => { if (pressedOutside.current && outside(e)) e.currentTarget.close(); }}>
          <div className="dialog-body">
            <div className="dialog-header"><h1 id="preset-confirm-title">{unsaved ? 'Replace unsaved chart?' : 'Use this preset?'}</h1></div>
            <p id="preset-confirm-detail">
              Loading <strong>{pending.label}</strong> will replace this chart and all its views.
              {editingCard ? ' Your saved card will only change after you choose Update card.'
                : ' Use Save to Dashboard to keep your changes.'}
            </p>
            <div className="preset-actions">
              <button type="button" className="btn" onClick={() => dialog.current?.close()}>Keep editing</button>
              {editingCard && (
                <button type="button" className="btn"
                  onClick={() => { dialog.current?.close(); onLoad(pending.config, true); }}>Apply to card</button>
              )}
              <button type="button" className="btn btn-danger-ghost"
                onClick={() => { dialog.current?.close(); onLoad(pending.config); }}>
                {editingCard ? 'Start new chart' : 'Load preset'}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
