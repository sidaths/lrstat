import { useId, useMemo, useState } from 'react';
import {
  BarChart3, BarChartHorizontal, ChevronDown, ChevronLeft, ChevronRight,
  Grid2x2, PieChart, Table2, TrendingUp,
} from 'lucide-react';
import {
  findMatchingPresetIndex, getSessionExplorerPresets, isPresetActive, paginatePresets, PRESETS_PER_PAGE,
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
    case 'world_map':
      return <PieChart size={11} aria-hidden="true" />;
    case 'table':
      return <Table2 size={11} aria-hidden="true" />;
    default:
      return <BarChart3 size={11} aria-hidden="true" />;
  }
}

interface ExplorerPresetsProps {
  config: ExplorerChartConfig;
  onChange: (config: ExplorerChartConfig) => void;
}

export function ExplorerPresets({ config, onChange }: ExplorerPresetsProps) {
  const id = useId();
  const [expanded, setExpanded] = useState(true);
  const presets = useMemo(() => getSessionExplorerPresets(), []);
  // Recompute against this tab's shuffle on entry, without fighting manual paging.
  const [presetPage, setPresetPage] = useState(() =>
    Math.floor(Math.max(0, findMatchingPresetIndex(config, presets)) / PRESETS_PER_PAGE)
  );
  const pagedPresets = useMemo(
    () => paginatePresets(presets, presetPage, PRESETS_PER_PAGE),
    [presets, presetPage]
  );
  const views = config.viewSwitch;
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
        {views && views.labels.length > 1 && (
          <p className="explorer-scope">Apply to <strong title={views.labels[views.active]}>{views.labels[views.active]}</strong></p>
        )}
        <div className="preset-list">
          {pagedPresets.items.map(preset => {
            const isActive = isPresetActive(config, preset);
            return (
              <button
                key={preset.label}
                type="button"
                className={`preset-chip${isActive ? ' is-active' : ''}`}
                data-tone={getPresetChartTone(preset.config.chartType)}
                aria-pressed={isActive}
                onClick={() => onChange(views ? { ...preset.config, viewSwitch: views } : preset.config)}
              >
                {renderPresetIcon(preset.config.chartType)}
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
