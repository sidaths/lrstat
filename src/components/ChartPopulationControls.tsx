import type { ReactNode } from 'react';
import { supportsGroupSize, supportsUnratedExclusion } from '../lib/explorerRules';
import type { ExplorerViewConfig } from '../types/photo';
import { ExcludeUnratedToggle } from './ExcludeUnratedToggle';
import { ThresholdSelect } from './ThresholdSelect';

export type ChartPopulationPatch = Partial<Pick<ExplorerViewConfig, 'minGroupSize' | 'excludeUnrated'>>;

export function ChartPopulationControls({ config, onChange, disabled }: {
  config: ExplorerViewConfig;
  disabled?: boolean;
  onChange: (patch: ChartPopulationPatch) => void;
}) {
  const threshold = config.showThreshold && supportsGroupSize(config);
  const unrated = config.showExcludeUnrated && supportsUnratedExclusion(config);
  if (!threshold && !unrated) return null;
  return (
    <fieldset className="chart-population-controls" disabled={disabled}>
      {threshold && (
        <ThresholdSelect minimum={config.minGroupSize} scatter={config.chartType === 'scatter'}
          onChange={minGroupSize => onChange({ minGroupSize })} />
      )}
      {unrated && (
        <ExcludeUnratedToggle checked={!!config.excludeUnrated}
          onChange={checked => onChange({ excludeUnrated: checked || undefined })} />
      )}
    </fieldset>
  );
}

export function ChartControlPlacement({ label, shortLabel, shown, onChange, children }: {
  label: string;
  shortLabel?: string;
  shown?: true;
  onChange: (shown: true | undefined) => void;
  children: ReactNode;
}) {
  return (
    <div className="explorer-chart-control">
      {shown ? <span title={shortLabel ? label : undefined}>{shortLabel ?? label}</span> : children}
      <label className="filter-toggle">
        <input type="checkbox" aria-label={`Show ${label} on chart`} checked={!!shown}
          onChange={event => onChange(event.target.checked || undefined)} />
        <span>Show on chart</span>
      </label>
    </div>
  );
}
