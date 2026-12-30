import { useRef, useState, type ReactNode } from 'react';
import { GripVertical, Trash2 } from 'lucide-react';
import { DEVELOP_METRIC_GROUPS, DIMENSION_LABELS, METRIC_GROUPS } from '../lib/explorerOptions';
import { metricLabel } from '../lib/metricPresentation';
import { METRIC_DEFINITIONS } from '../lib/metrics';
import {
  hasTableBreakdown, supportsExposureAverageRounding, TABLE_COLUMN_LIMIT, tableColumnMetricIssue, tableMetricCapacity,
} from '../lib/tableColumns';
import type { ExplorerChartConfig, MediaFilter, MetricKey } from '../types/photo';
import { dockedFilterBottom } from './chartNavigation';
import { SearchableSelectDropdown } from './SearchableSelectDropdown';
import { useListReorder } from './useListReorder';
import './ExplorerTableColumns.css';

interface Props {
  config: ExplorerChartConfig;
  media: MediaFilter;
  defaultMetric: ReactNode;
  onChange: (patch: Partial<ExplorerChartConfig>) => void;
}

export function ExplorerTableColumns({ config, media, defaultMetric, onChange }: Props) {
  const editor = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [orderStatus, setOrderStatus] = useState('');
  const startReorder = useListReorder({ list, pageViewportTop: dockedFilterBottom, onMove: moveColumn });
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

  function moveColumn(from: number, to: number) {
    if (!columns || from === to || to < 0) return false;
    const next = [...columns];
    const [metric] = next.splice(from, 1);
    next.splice(to, 0, metric);
    update(next);
    setOrderStatus(`Moved ${label(metric)} to position ${to + 1} of ${next.length}.`);
    return true;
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
      <ol className="explorer-table-column-list list-reorder" ref={list} onPointerDown={startReorder}>
        {columns.map((metric, index) => (
          <li className="explorer-table-column-row" key={metric}>
            <div className="explorer-table-column-grip" data-reorder-grip>
              <SearchableSelectDropdown
                id={`exp-column-reorder-${metric}`}
                ariaLabel={`Reorder ${label(metric)}`}
                iconTrigger={{
                  icon: <GripVertical size={16} aria-hidden="true" />,
                  title: columns.length === 1 ? 'Add another column to reorder' : 'Drag to reorder or choose a position',
                }}
                groups={[{ id: 'positions', label: 'Move to position', options: columns.map((key, position) => ({
                  value: key, label: `Position ${position + 1}`,
                })) }]}
                value={metric}
                disabled={columns.length === 1}
                searchable={false}
                popoverWidth={180}
                onChange={target => moveColumn(index, columns.indexOf(target))}
              />
            </div>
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
            <button type="button" className="btn btn-sm btn-ghost explorer-table-column-remove"
              aria-label={`Remove ${label(metric)}`} title={`Remove ${label(metric)}`} disabled={columns.length === 1}
              onClick={() => {
                const next = columns.filter(key => key !== metric);
                update(next, config.metric === metric ? next[0] : config.metric);
                focus(`exp-column-${next[Math.min(index, next.length - 1)]}`);
              }}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      <p className="visually-hidden" role="status">{orderStatus}</p>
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
