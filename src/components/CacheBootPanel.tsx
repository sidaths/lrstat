import { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { formatBytes } from '../lib/snapshotMeta';
import type { SnapshotMetadata } from '../types/photo';
import { BrandLogo } from './BrandLogo';

export interface BootLoadState {
  phase:
    | 'searching'
    | 'found'
    | 'reading_cache'
    | 'init_engine'
    | 'reading_parquet'
    | 'applying_rules'
    | 'finalizing';
  percent: number | null;
  statusMessage: string;
  metadata?: SnapshotMetadata;
}

const BOOT_STEPS = [
  'Searching browser cache',
  'Cached snapshot found',
  'Loading snapshot & DuckDB engine',
  'Preparing dashboards',
] as const;

function getActiveStepIndex(phase: BootLoadState['phase']): number {
  switch (phase) {
    case 'searching':
      return 0;
    case 'found':
      return 1;
    case 'reading_cache':
    case 'init_engine':
    case 'reading_parquet':
      return 2;
    case 'applying_rules':
    case 'finalizing':
      return 3;
  }
}

export function CacheBootPanel({ state }: { state: BootLoadState }) {
  const [searchDelayedVisible, setSearchDelayedVisible] = useState(false);

  useEffect(() => {
    if (state.phase !== 'searching') {
      setSearchDelayedVisible(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setSearchDelayedVisible(true);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [state.phase]);

  if (state.phase === 'searching' && !searchDelayedVisible) {
    return null;
  }

  const activeStep = getActiveStepIndex(state.phase);
  const roundedPercent = state.percent !== null ? Math.round(state.percent) : null;

  return (
    <section className="boot-panel" aria-labelledby="boot-panel-title">
      <BrandLogo size={48} className="boot-logo" />
      <h2 id="boot-panel-title">
        {state.phase === 'searching' ? 'Opening LRStat' : 'Restoring Cached Catalog'}
      </h2>

      {state.metadata && (
        <div className="boot-meta-pill">
          <span>{state.metadata.sourceFileName}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular">{formatBytes(state.metadata.parquetBytes)}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular">{state.metadata.totalRows.toLocaleString()} items</span>
        </div>
      )}

      <div className="boot-progress-row">
        <span id="boot-progress-label" className="boot-progress-msg">
          {state.statusMessage}
        </span>
        {roundedPercent !== null && (
          <span className="boot-progress-pct tabular">{roundedPercent}%</span>
        )}
      </div>

      <progress
        className="boot-progress"
        aria-labelledby="boot-progress-label"
        {...(roundedPercent !== null ? { value: roundedPercent, max: 100 } : {})}
      />

      <ol className="boot-steps">
        {BOOT_STEPS.map((label, idx) => {
          const status = idx < activeStep ? 'done' : idx === activeStep ? 'active' : 'pending';
          return (
            <li
              key={label}
              className={`boot-step is-${status}`}
              aria-current={status === 'active' ? 'step' : undefined}
            >
              {status === 'done' && <Check size={14} aria-hidden="true" />}
              {status === 'active' && (
                <Loader2 size={14} className="is-spinning" aria-hidden="true" />
              )}
              {status === 'pending' && <span className="boot-step-dot" aria-hidden="true" />}
              <span>{label}</span>
            </li>
          );
        })}
      </ol>

      <p className="visually-hidden" role="status" aria-live="polite">
        {state.statusMessage}
      </p>
    </section>
  );
}
