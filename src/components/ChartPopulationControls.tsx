import type { ReactNode } from 'react';
import { supportsGroupSize, supportsUnratedExclusion } from '../lib/explorerRules';
import type { ExplorerViewConfig } from '../types/photo';
import { EXCLUDE_UNRATED_SHORT_LABEL, ExcludeUnratedToggle } from './ExcludeUnratedToggle';
import { thresholdChoices, ThresholdSelect } from './ThresholdSelect';

export type ChartPopulationPatch = Partial<Pick<ExplorerViewConfig, 'minGroupSize' | 'excludeUnrated'>>;

function populationOptions(config: ExplorerViewConfig) {
  return {
    threshold: config.showThreshold && supportsGroupSize(config),
    unrated: config.showExcludeUnrated && supportsUnratedExclusion(config),
  };
}

export function ChartPopulationControlWidths({ config }: { config: ExplorerViewConfig }) {
  const { threshold, unrated } = populationOptions(config);
  return (
    <>
      {threshold && (
        <span className="chart-minimum-width">
          {thresholdChoices(config.minGroupSize).map(({ value, label }) => <span key={value}>Min: {label}</span>)}
        </span>
      )}
      {unrated && <span className="chart-unrated-width">{EXCLUDE_UNRATED_SHORT_LABEL}</span>}
    </>
  );
}

export function ChartPopulationControls({ config, onChange, disabled }: {
  config: ExplorerViewConfig;
  disabled?: boolean;
  onChange: (patch: ChartPopulationPatch) => void;
}) {
  const { threshold, unrated } = populationOptions(config);
  if (!threshold && !unrated) return null;
  return (
    <fieldset className="chart-population-controls" disabled={disabled}>
      {threshold && (
        <ThresholdSelect onChart minimum={config.minGroupSize} scatter={config.chartType === 'scatter'}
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
