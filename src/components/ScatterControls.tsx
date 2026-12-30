import { primaryOrderGroups, SCATTER_METRIC_GROUPS } from '../lib/explorerOptions';
import { MAX_GROUP_SIZE, metricIssue, validGroupSize } from '../lib/explorerRules';
import { metricLabel } from '../lib/metricPresentation';
import type { SelectOptionGroup } from '../lib/selectDropdownState';
import type { ExplorerChartConfig, MediaFilter, SortOrder } from '../types/photo';
import { SearchableSelectDropdown } from './SearchableSelectDropdown';
import { ChartControlPlacement } from './ChartPopulationControls';

interface Props {
  config: ExplorerChartConfig;
  onChange: (patch: Partial<ExplorerChartConfig>) => void;
}

export function ScatterRanking({ config, onChange }: Props) {
  const groups: SelectOptionGroup<SortOrder | 'cropped'>[] = primaryOrderGroups(config).map(group =>
    group.id === 'metric' ? {
      ...group, label: 'By X metric', options: group.options.map(option => ({
        ...option, label: option.value === 'metric_desc' ? 'Highest X first' : 'Lowest X first',
      })),
    } : group
  );
  groups.push({
    id: 'crop', label: 'By crop activity',
    options: [{ value: 'cropped', label: 'Most crops first', description: 'Break ties by crop rate' }],
  });
  const minimum = config.minGroupSize ?? 1;
  return (
    <>
      <div className="form-group explorer-setting-row">
        <label htmlFor="exp-sort">Rank by</label>
        <SearchableSelectDropdown
          id="exp-sort" ariaLabel="Rank by" groups={groups} value={config.scatterRank ?? config.sortOrder}
          searchable={false} popoverWidth={280}
          onChange={value => onChange(value === 'cropped' ? { scatterRank: value }
            : { scatterRank: undefined, sortOrder: value })}
        />
      </div>
      <ChartControlPlacement label="Threshold" shown={config.showThreshold}
        onChange={showThreshold => onChange({ showThreshold })}>
        <div className="form-group explorer-setting-row">
          <label htmlFor="exp-min-group">Threshold</label>
          <input
            type="number" id="exp-min-group" key={minimum} min={1} max={MAX_GROUP_SIZE}
            defaultValue={minimum}
            onBlur={event => {
              const value = event.currentTarget.valueAsNumber;
              if (!validGroupSize(value)) event.currentTarget.value = String(minimum);
              else if (value !== minimum) onChange({ minGroupSize: value });
            }}
            onKeyDown={event => {
              if (event.key === 'Escape') event.currentTarget.value = String(minimum);
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </div>
      </ChartControlPlacement>
    </>
  );
}

export function ScatterControls({ config, media, onChange }: Props & { media: MediaFilter }) {
  const groups = SCATTER_METRIC_GROUPS.map(group => ({
    ...group,
    options: group.options.filter(o => !metricIssue(config, o.value)).map(option => ({
      ...option, label: metricLabel({ ...config, metric: option.value }, media),
    })),
  }));
  return (
    <div className="explorer-field-group explorer-scatter" role="group" aria-label="Scatter metrics">
      {(['metric', 'yMetric'] as const).map(axis => {
        const horizontal = axis === 'metric';
        const other = horizontal ? 'yMetric' : 'metric';
        const label = horizontal ? 'X metric' : 'Y metric';
        const id = horizontal ? 'exp-metric' : 'exp-y-metric';
        return (
          <div key={axis} className="form-group explorer-setting-row">
            <label htmlFor={id}>{label}</label>
            <SearchableSelectDropdown
              id={id} ariaLabel={label} groups={groups} value={config[axis] ?? 'count'}
              placeholder="Choose a metric" searchPlaceholder="Search metrics..."
              onChange={metric => onChange({
                [axis]: metric,
                // Selecting the other axis is a shortcut to swap axes.
                ...(metric === config[other] && { [other]: config[axis] }),
              })}
            />
          </div>
        );
      })}
      <div className="explorer-setting-row">
        <span>Display</span>
        <div className="segmented" role="group" aria-label="Scatter display">
          {(['plot', 'table'] as const).map(mode => (
            <button type="button" key={mode} aria-pressed={(config.scatterView ?? 'plot') === mode}
              onClick={() => onChange({ scatterView: mode })}>
              {mode === 'plot' ? 'Plot' : 'Table'}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
