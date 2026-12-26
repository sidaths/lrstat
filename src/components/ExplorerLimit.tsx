import { useEffect, useRef, useState } from 'react';
import { usesSeparateExplorerCategoryLimit } from '../lib/explorerRules';
import type { ExplorerChartConfig } from '../types/photo';

const RANGE_KEYS = [
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
];

interface ExplorerLimitProps {
  config: ExplorerChartConfig;
  target: 'categories' | 'series';
  axis?: 'X' | 'Y';
  onChange: (change: Partial<ExplorerChartConfig>) => void;
}

export function ExplorerLimit({ config, target, axis, onChange }: ExplorerLimitProps) {
  // Year retains its own optional limit even if the breakdown is removed.
  const categories = target === 'categories';
  const separate = categories && usesSeparateExplorerCategoryLimit(config);
  const limitKey = axis === 'X' ? 'heatmapXLimit' : 'heatmapYLimit';
  const id = axis ? `exp-heatmap-top-${axis.toLowerCase()}` : separate ? 'exp-x-topn' : 'exp-topn';
  const count = axis ? config[limitKey] : separate ? config.xTopN : config.topN;
  const coverage = (separate ? config.xTopPercentile : config.topPercentile) ?? 90;
  const percentile = !axis && (separate ? config.xTopMode : config.topMode) === 'percentile';
  const isAll = axis || separate ? !percentile && count === undefined : config.topMode === 'all';
  const value = percentile ? coverage : count ?? 15;
  const label = config.chartType === 'scatter' ? 'Groups' : categories ? 'Categories' : 'Series';
  const modeGroupLabel = axis ? `${axis} axis limit` : categories ? 'Category limit mode' : 'Series limit mode';
  const [preview, setPreview] = useState<number>();
  const gesture = useRef<'pointer' | 'keyboard' | 'cancelled' | null>(null);
  const shown = preview ?? value;

  // Preview locally so one drag or held key leads to one query and one
  // history entry. A release after Back must never overwrite that entry.
  useEffect(() => {
    const discard = () => {
      if (gesture.current) gesture.current = 'cancelled';
      setPreview(undefined);
    };
    window.addEventListener('popstate', discard);
    window.addEventListener('hashchange', discard);
    return () => {
      window.removeEventListener('popstate', discard);
      window.removeEventListener('hashchange', discard);
    };
  }, []);

  function onModeChange(mode: 'all' | 'count' | 'percentile') {
    if (axis) {
      onChange({ [limitKey]: mode === 'count' ? count ?? 15 : undefined });
    } else if (separate) {
      onChange({
        xTopMode: mode === 'all' ? undefined : mode,
        xTopN: mode === 'count' ? count ?? 15 : undefined,
        xTopPercentile: mode === 'percentile' ? coverage : undefined,
      });
    } else {
      onChange(mode === 'percentile' ? { topMode: mode, topPercentile: coverage } : { topMode: mode });
    }
  }

  function commit(next: number) {
    if (next === value) return;
    if (axis) onChange({ [limitKey]: next });
    else if (separate) onChange(percentile ? { xTopPercentile: next } : { xTopN: next });
    else onChange(percentile ? { topPercentile: next } : { topN: next });
  }

  function finish() {
    if (gesture.current && gesture.current !== 'cancelled' && preview !== undefined) commit(preview);
    gesture.current = null;
    setPreview(undefined);
  }

  return (
    <div className="explorer-limit">
      <div className="explorer-setting-row">
        <span>{label}</span>
        <div className="segmented" role="group" aria-label={modeGroupLabel}>
          {categories && (
            <button type="button" aria-pressed={isAll} onClick={() => onModeChange('all')}>All</button>
          )}
          <button type="button" aria-pressed={!isAll && !percentile} onClick={() => onModeChange('count')}>
            Top N
          </button>
          {!axis && config.chartType !== 'scatter' && (
            <button type="button" aria-pressed={percentile} onClick={() => onModeChange('percentile')}>
              Percentile
            </button>
          )}
        </div>
      </div>
      {!isAll && (
        <div className="explorer-limit-slider">
          <input
            id={id}
            type="range"
            aria-label={axis ? `Top categories on ${axis} axis`
              : percentile ? `${categories ? 'Category' : 'Series'} coverage` : `Top ${target}`}
            aria-valuetext={percentile ? `${shown}% coverage` : undefined}
            min={percentile ? 50 : target === 'series' ? 2 : 1}
            max={percentile ? 99 : 50}
            value={shown}
            onPointerDown={() => { gesture.current = 'pointer'; }}
            onPointerUp={finish}
            onPointerCancel={() => { gesture.current = null; setPreview(undefined); }}
            onKeyDown={e => {
              if (!e.repeat && !e.altKey && !e.metaKey && !e.ctrlKey && RANGE_KEYS.includes(e.key)) {
                gesture.current = 'keyboard';
              }
            }}
            onKeyUp={e => { if (RANGE_KEYS.includes(e.key)) finish(); }}
            onBlur={finish}
            onChange={e => {
              const next = e.currentTarget.valueAsNumber;
              if (!gesture.current) commit(next);
              else if (gesture.current !== 'cancelled') setPreview(next);
            }}
          />
          <span aria-hidden="true">{shown}{percentile && '%'}</span>
        </div>
      )}
      {percentile && <small>Target coverage by frequency, up to 50 {target}.</small>}
      {config.chartType === 'pie' && !isAll && (
        <label className="filter-toggle">
          <input type="checkbox" checked={config.pieRemainder === true}
            onChange={event => onChange({ pieRemainder: event.target.checked ? true : undefined })} />
          <span>Group remaining categories in Other</span>
        </label>
      )}
    </div>
  );
}
