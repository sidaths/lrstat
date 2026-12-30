import { useMemo } from 'react';
import type { DimensionKey } from '../types/photo';
import type { ChartColumn } from '../lib/chartTable';
import type { DevelopToolUse } from '../lib/developActivity';
import { formatToolUseShare, toolUseDimensionLabel, toolUseShare, type DevelopToolColumns } from '../lib/developToolTable';
import { ChartTable } from './ChartTable';
import { dimensionColumn } from './ExplorerTable';
import './DevelopToolTable.css';

export const INCLUDE_LIKELY_BATCHES_LABEL = 'Include likely batches';

export function DevelopToolBatchToggle({ checked, onChange }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="develop-activity-checkbox">
      <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />
      {INCLUDE_LIKELY_BATCHES_LABEL}
    </label>
  );
}

type Group = DevelopToolUse['groups'][number] & {
  index: number;
};

const noGroups: Group[] = [];

export function DevelopToolTable({ data, tools, dimension, label, includeBatches, empty, loading, height }: {
  data?: DevelopToolUse | null;
  tools: DevelopToolColumns;
  dimension: DimensionKey;
  label: string;
  includeBatches: boolean;
  empty?: string;
  loading?: boolean;
  height?: number;
}) {
  const rows = useMemo(() => data?.groups.map((group, index) => ({ ...group, index })) ?? noGroups, [data]);
  const groupColumn: ChartColumn<Group> = dimension === 'year' ? {
    id: 'group', label: 'Capture year', numeric: true, align: 'start',
    value: ({ group }) => /^\d+$/.test(group) ? Number(group) : null,
  } : dimensionColumn('group', toolUseDimensionLabel(dimension), dimension, row => row.group);
  const columns: ChartColumn<Group>[] = [
    groupColumn,
    {
      id: 'covered', label: 'Photos with summaries', shortLabel: 'With summaries', numeric: true, value: row => row.covered,
      filterHint: 'Compare the number of photos with history summaries.',
    },
    ...tools.map((tool): ChartColumn<Group> => {
      const share = ({ covered, index }: Group) => toolUseShare(tool.counts[index], covered);
      return {
        id: `tool-${tool.key}`, label: tool.name, numeric: true, unit: '%', value: share,
        filterValue: row => {
          const actual = share(row);
          return actual === null || (actual > 0 && actual < 0.05) ? actual : Number(actual.toFixed(1));
        },
        filterHint: 'Compare percentages, for example >= 50%. Enter — for missing values.',
      };
    }),
  ];

  return (
    <>
      <ChartTable key={JSON.stringify([dimension, includeBatches, ...tools.map(tool => tool.key)])}
        className="chart-table-sticky-group" label={label} rows={rows} columns={columns} empty={empty} loading={loading} paginate
        style={height === undefined ? undefined : { maxBlockSize: height }}
        renderRow={({ group, covered, matching, index }) => (
          <tr key={group}>
            <th scope="row">{group}</th>
            <td className="num">{covered.toLocaleString()} / {matching.toLocaleString()}</td>
            {tools.map(tool => <td className="num" key={tool.key}>{formatToolUseShare(tool.counts[index], covered)}</td>)}
          </tr>
        )}
      />
      {rows.length > 0 && empty && <p className="card-subtitle">{empty}</p>}
    </>
  );
}
