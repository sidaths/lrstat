import { useRef, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { DEVELOP_METRIC_GROUPS, DIMENSION_LABELS, METRIC_GROUPS } from '../lib/explorerOptions';
import { metricLabel } from '../lib/metricPresentation';
import { METRIC_DEFINITIONS } from '../lib/metrics';
import {
  hasTableBreakdown, supportsExposureAverageRounding, TABLE_COLUMN_LIMIT, tableColumnMetricIssue, tableMetricCapacity,
} from '../lib/tableColumns';
import type { ExplorerChartConfig, MediaFilter, MetricKey } from '../types/photo';
import { SearchableSelectDropdown } from './SearchableSelectDropdown';
import './ExplorerTableColumns.css';

interface Props {
  config: ExplorerChartConfig;
  media: MediaFilter;
  defaultMetric: ReactNode;
  onChange: (patch: Partial<ExplorerChartConfig>) => void;
}

export function ExplorerTableColumns({ config, media, defaultMetric, onChange }: Props) {
  const editor = useRef<HTMLDivElement>(null);
  const columns = config.tableColumns;
  const capacity = tableMetricCapacity(config);
  const breakdown = hasTableBreakdown(config) && config.breakdownDim !== 'none'
    ? DIMENSION_LABELS.get(config.breakdownDim) : undefined;
  const label = (metric: MetricKey) => metricLabel({ ...config, metric }, media);
  const groups = (current?: MetricKey) => [...METRIC_GROUPS, ...DEVELOP_METRIC_GROUPS].map(group => ({
    ...group,
    options: group.options.map(option => {
      const reason = tableColumnMetricIssue(config, option.value) ??
        (option.value !== current && columns?.includes(option.value) ? 'Already in this table.' : null);
      const choice = { ...option, label: label(option.value) };
      return reason ? { ...choice, disabled: true, description: reason } : choice;
    }),
  }));
  const focus = (id: string) => {
    requestAnimationFrame(() => {
      editor.current?.querySelector<HTMLElement>(`#${id}`)?.focus({ preventScroll: true });
    });
  };

  function update(next: MetricKey[], rankingMetric = config.metric) {
    const definition = METRIC_DEFINITIONS[rankingMetric];
    const sortOrder = rankingMetric !== config.metric && config.sortOrder.startsWith('metric_') &&
      definition.kind === 'date' ? definition.defaultSortOrder : config.sortOrder;
    onChange({ tableColumns: next, metric: rankingMetric, sortOrder });
  }

  const rounding = supportsExposureAverageRounding(config) && (
    <div>
      <label className="filter-toggle">
        <input type="checkbox" checked={config.roundExposureAverages === true}
          aria-describedby="exp-round-exposure-help"
          onChange={event => onChange({ roundExposureAverages: event.target.checked || undefined })} />
        <span>Round exposure averages</span>
      </label>
      <p className="explorer-table-columns-note" id="exp-round-exposure-help">
        Whole ISO and one decimal place for aperture
      </p>
    </div>
  );

  if (!columns) {
    const reason = tableColumnMetricIssue(config, config.metric);
    const expandIso = config.metric === 'iso_percentile_range' && capacity === TABLE_COLUMN_LIMIT;
    return (
      <div ref={editor} className="explorer-field-group" role="group" aria-label="Table columns">
        {defaultMetric}
        {(!reason || expandIso) ? (
          <div>
            <button type="button" className="btn btn-sm" onClick={() => {
              if (expandIso) update(['median_iso', 'iso_p10', 'iso_p90'], 'median_iso');
              else update([config.metric]);
              focus(expandIso ? 'exp-column-median_iso' : 'exp-column-add');
            }}>{expandIso ? 'Customize ISO columns' : 'Customize columns'}</button>
          </div>
        ) : <p className="explorer-table-columns-note">{reason}</p>}
        {rounding}
      </div>
    );
  }

  return (
    <div ref={editor} className="explorer-field-group" role="group" aria-labelledby="exp-column-heading">
      <div className="explorer-table-columns-heading">
        <strong id="exp-column-heading">Table columns</strong>
        <span id="exp-column-cap" role="status">
          {columns.length + Number(hasTableBreakdown(config))} of {TABLE_COLUMN_LIMIT} columns
        </span>
      </div>
      {breakdown && <p className="explorer-table-columns-note">Grouped by {breakdown}</p>}
      <ol className="explorer-table-column-list">
        {columns.map((metric, index) => (
          <li className="explorer-table-column-row" key={metric}>
            <SearchableSelectDropdown
              id={`exp-column-${metric}`}
              ariaLabel={`Metric column ${index + 1}`}
              groups={groups(metric)}
              value={metric}
              searchPlaceholder="Search metrics..."
              onChange={next => {
                update(columns.map(key => key === metric ? next : key), config.metric === metric ? next : config.metric);
                focus(`exp-column-${next}`);
              }}
            />
            {([-1, 1] as const).map(direction => {
              const target = index + direction;
              const position = direction === -1 ? 'up' : 'down';
              const Arrow = direction === -1 ? ArrowUp : ArrowDown;
              const action = `Move ${label(metric)} ${position}`;
              return (
                <button key={direction} type="button" id={`exp-column-${metric}-${position}`}
                  className="btn btn-sm btn-ghost explorer-table-column-action"
                  aria-label={action} title={action} disabled={target < 0 || target >= columns.length}
                  onClick={() => {
                    const next = [...columns];
                    [next[index], next[target]] = [next[target], next[index]];
                    update(next);
                    const sameAction = target + direction >= 0 && target + direction < next.length;
                    focus(`exp-column-${metric}${sameAction ? '-' + position : ''}`);
                  }}>
                  <Arrow size={15} aria-hidden="true" />
                </button>
              );
            })}
            <button type="button" className="btn btn-sm btn-ghost explorer-table-column-action"
              aria-label={`Remove ${label(metric)}`} title={`Remove ${label(metric)}`} disabled={columns.length === 1}
              onClick={() => {
                const next = columns.filter(key => key !== metric);
                update(next, config.metric === metric ? next[0] : config.metric);
                focus(`exp-column-${next[Math.min(index, next.length - 1)]}`);
              }}>
              <X size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      <div className="explorer-table-columns-actions">
        <SearchableSelectDropdown
          id="exp-column-add"
          ariaLabel="Add column"
          ariaDescribedBy="exp-column-cap"
          groups={groups()}
          value=""
          placeholder={columns.length >= capacity ? 'Column limit reached' : 'Add column'}
          searchPlaceholder="Search metrics..."
          disabled={columns.length >= capacity}
          onChange={metric => {
            if (!metric) return;
            update([...columns, metric]);
            // The add trigger restores its own focus except at the limit.
            if (columns.length + 1 >= capacity) focus(`exp-column-${metric}`);
          }}
        />
        <button type="button" className="btn btn-sm btn-ghost"
          title="Restore the default columns for the current metric"
          onClick={() => {
            onChange({ tableColumns: undefined });
            focus('exp-metric');
          }}>Use default columns</button>
      </div>
      {rounding}
    </div>
  );
}
