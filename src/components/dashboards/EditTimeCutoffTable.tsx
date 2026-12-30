import { useId } from 'react';
import type { ChartColumn } from '../../lib/chartTable';
import type { DevelopTiming } from '../../lib/developActivity';
import { duckdbEngine } from '../../lib/duckdbEngine';
import { STANDARD_EDIT_GAP_SECONDS } from '../../lib/metrics';
import { formatEditDuration } from '../../lib/snapshotMeta';
import { ChartTable } from '../ChartTable';
import type { DashboardProps } from './types';
import { useDashboardQuery } from './useDashboardQuery';
import './DevelopActivityCards.css';

const loadCutoffs = (filters: DashboardProps['filters']) => duckdbEngine.queryEditTimeCutoffs(filters);

export function EditTimeCutoffTable({ filters }: Pick<DashboardProps, 'filters'>) {
  const noteId = useId();
  const photos = filters.media !== 'videos';
  const { data, loading, failed } = useDashboardQuery(filters, loadCutoffs, photos);
  const message = !photos ? 'Edit time estimates cover still photos.'
    : loading ? 'Loading edit time estimates…'
    : failed ? 'Could not load edit time estimates.'
    : !data ? 'Reimport the Lightroom catalog to add edit time estimates to this snapshot.'
    : !data.matching ? 'No still photos match the current filters.'
    : !data.covered ? 'No Develop history summaries are available for the selected photos.' : null;

  if (!data || message) return <p className="card-subtitle" role="status">{message}</p>;

  const { matching, timing } = data;
  const columns: ChartColumn<DevelopTiming>[] = [
    {
      id: 'cutoff', label: 'Maximum gap', shortLabel: 'Max gap', numeric: true, align: 'start', value: row => row.cutoff,
      filterHint: 'Compare the maximum gap in seconds.',
    },
    {
      id: 'total', label: 'Estimated total', numeric: true, value: row => row.total,
      filterHint: 'Compare seconds, for example >= 60. Enter — for missing values.',
    },
    {
      id: 'median', label: 'Median per measured photo', numeric: true, value: row => row.median,
      filterHint: 'Compare seconds, for example >= 60. Enter — for missing values.',
    },
    { id: 'measured', label: 'Photos with an estimate', shortLabel: 'With estimate', numeric: true, value: row => row.measured },
    {
      id: 'unmeasured', label: 'Photos without an estimate', shortLabel: 'Without estimate', numeric: true,
      value: row => matching - row.measured,
    },
  ];

  return (
    <>
      <p className="card-subtitle" id={noteId}>
        Each photo’s estimate sums gaps between eligible Develop actions up to the maximum shown.
        LRStat uses {STANDARD_EDIT_GAP_SECONDS} s by default. Gaps can include idle time.
      </p>
      <ChartTable className="chart-table-sticky-group" label="Estimated Edit Time" descriptionId={noteId}
        rows={timing} columns={columns}
        renderRow={({ cutoff, total, median, measured }) => (
          <tr key={cutoff}>
            <th scope="row">{cutoff} s</th>
            <td className="num">{formatEditDuration(total)}</td>
            <td className="num">{formatEditDuration(median)}</td>
            <td className="num">{measured.toLocaleString()}</td>
            <td className="num">{(matching - measured).toLocaleString()}</td>
          </tr>
        )}
      />
    </>
  );
}
