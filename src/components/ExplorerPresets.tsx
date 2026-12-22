import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react';
import {
  BarChart3, BarChartHorizontal, ChevronDown, ChevronLeft, ChevronRight,
  ChartScatter, Earth, Grid2x2, Layers, PieChart, Table2, TrendingUp,
} from 'lucide-react';
import {
  paginatePresets, PRESETS_PER_PAGE, type ExplorerPreset,
} from '../lib/explorerPresets';
import { getPresetChartTone } from '../lib/selectDropdownState';
import type { ChartKind, ExplorerChartConfig } from '../types/photo';

function renderPresetIcon(chartType: ChartKind) {
  switch (chartType) {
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
  active: number;
  unsaved: boolean;
  onLoad: (config: ExplorerChartConfig) => void;
}

function outside(event: PointerEvent<HTMLDialogElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  return event.clientX < bounds.left || event.clientX > bounds.right ||
    event.clientY < bounds.top || event.clientY > bounds.bottom;
}

export function ExplorerPresets({ presets, active, unsaved, onLoad }: ExplorerPresetsProps) {
  const id = useId();
  const [expanded, setExpanded] = useState(true);
  // Recompute against this tab's shuffle on entry, without fighting manual paging.
  const [presetPage, setPresetPage] = useState(() => Math.floor(Math.max(0, active) / PRESETS_PER_PAGE));
  const pagedPresets = useMemo(
    () => paginatePresets(presets, presetPage, PRESETS_PER_PAGE),
    [presets, presetPage]
  );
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
              onClick={() => setPresetPage(page => Math.max(0, page - 1))}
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
              onClick={() => setPresetPage(page => Math.min(pagedPresets.totalPages - 1, page + 1))}
              aria-label="Next preset page"
            >
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <div id={id} hidden={!expanded}>
        <div className="preset-list">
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
                aria-haspopup={unsaved ? 'dialog' : undefined}
                aria-description={views ? `${views.length} views: ${views.join(', ')}` : undefined}
                title={views?.join(' · ')}
                onClick={() => unsaved ? setPending(preset) : onLoad(preset.config)}
              >
                {views ? <Layers size={12} aria-hidden="true" /> : renderPresetIcon(preset.config.chartType)}
                <span>{preset.label}</span>
                {views && <span className="preset-views" aria-hidden="true">{views.length} views</span>}
              </button>
            );
          })}
        </div>
      </div>
      {pending && (
        <dialog ref={dialog} className="import-dialog preset-confirm" aria-labelledby="preset-confirm-title"
          aria-describedby="preset-confirm-detail" {...({ closedby: 'any' } as Record<string, string>)}
          onClose={() => setPending(undefined)}
          onPointerDown={e => { pressedOutside.current = !('closedBy' in HTMLDialogElement.prototype) && outside(e); }}
          onPointerUp={e => { if (pressedOutside.current && outside(e)) e.currentTarget.close(); }}>
          <div className="dialog-body">
            <div className="dialog-header"><h1 id="preset-confirm-title">Replace unsaved chart?</h1></div>
            <p id="preset-confirm-detail">
              Loading <strong>{pending.label}</strong> will replace this chart and all its views.
              Save to Custom Board first to keep your changes.
            </p>
            <div className="preset-actions">
              <button type="button" className="btn" onClick={() => dialog.current?.close()}>Keep editing</button>
              <button type="button" className="btn btn-danger-ghost"
                onClick={() => { dialog.current?.close(); onLoad(pending.config); }}>Load preset</button>
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
