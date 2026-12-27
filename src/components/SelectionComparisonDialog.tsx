import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { duckdbEngine, type SummaryKpis } from '../lib/duckdbEngine';
import { countPercentage } from '../lib/metrics';
import { readSelectionFilters } from '../lib/urlState';
import { useLocalDay } from '../lib/useLocalDay';
import type { GlobalFilters, SavedSelection } from '../types/photo';
import { FilterSelectionModal } from './FilterSelectionModal';
import { SavedFilterSelect } from './SavedFilterSelect';
import { selectionScope } from './filterDescriptions';

interface Props {
  selections: SavedSelection[];
  revision: number;
  onApply: (filters: GlobalFilters) => void;
  onClose: () => void;
}

const number = new Intl.NumberFormat();
const signed = new Intl.NumberFormat(undefined, { signDisplay: 'exceptZero', maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });

function rateCell(count: number, total: number) {
  return total ? (
    <><strong>{percent.format(count / total)}</strong><small>{number.format(count)} of {number.format(total)}</small></>
  ) : '—';
}

function rateDifference(aCount: number, bCount: number, aTotal: number, bTotal: number) {
  return aTotal && bTotal
    ? `${signed.format(countPercentage(bCount, bTotal) - countPercentage(aCount, aTotal))} pp`
    : '—';
}

function ComparisonTable({ a, b, names }: { a: SummaryKpis; b: SummaryKpis; names: [string, string] }) {
  const rows = [
    { title: 'Matching entries', field: 'totalShots' },
    { title: 'Shooting days', field: 'shootingDays' },
    { title: 'Camera models', field: 'camerasCount' },
    { title: 'Lens models', field: 'lensesCount' },
    { title: 'Countries', field: 'countriesCount' },
  ] as const;
  const rates = [
    { title: 'Flagged as picked', field: 'pickedCount' },
    { title: 'Rated 3★ or higher', field: 'rated3PlusCount' },
  ] as const;

  return (
    <table className="data-table selection-comparison-table" aria-label="Selection comparison results">
      <thead>
        <tr>
          <th scope="col">Measure</th>
          <th scope="col" aria-label={`Selection A, ${names[0]}`}>A</th>
          <th scope="col" aria-label={`Selection B, ${names[1]}`}>B</th>
          <th scope="col" aria-label="Change from A to B">B − A</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ title, field }) => (
          <tr key={field}>
            <th scope="row">{title}</th>
            <td>{number.format(a[field])}</td>
            <td>{number.format(b[field])}</td>
            <td>{signed.format(b[field] - a[field])}</td>
          </tr>
        ))}
        {rates.map(({ title, field }) => (
          <tr key={field}>
            <th scope="row">{title}</th>
            <td>{rateCell(a[field], a.totalShots)}</td>
            <td>{rateCell(b[field], b.totalShots)}</td>
            <td>{rateDifference(a[field], b[field], a.totalShots, b.totalShots)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SelectionComparisonDialog({ selections, revision, onApply, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const slotId = useId();
  const [leftId, setLeftId] = useState(() => selections.at(-2)?.id ?? selections[0]?.id ?? '');
  const [rightId, setRightId] = useState(() => selections.length > 1 ? selections.at(-1)?.id : undefined);
  const chosenLeft = selections.find(selection => selection.id === leftId);
  const chosenRight = selections.find(selection => selection.id === rightId);
  const left = chosenLeft ?? selections.find(selection => selection.id !== chosenRight?.id);
  const right = chosenRight ?? selections.find(selection => selection.id !== left?.id);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; summaries: [SummaryKpis, SummaryKpis] | null }>();
  const aKey = left?.filterKey;
  const bKey = right?.filterKey;
  const a = useMemo(() => aKey === undefined ? null : readSelectionFilters(aKey), [aKey]);
  const b = useMemo(() => bKey === undefined ? null : readSelectionFilters(bKey), [bKey]);
  const captureDay = useLocalDay(!!(a?.datePreset || b?.datePreset));
  const cache = useRef({ revision, retry, captureDay, queries: new Map<string, Promise<SummaryKpis>>() });
  const key = JSON.stringify([aKey, bKey, revision, retry, captureDay]);

  useEffect(() => {
    // Keep only the active selections for this catalog revision and attempt.
    if (cache.current.revision !== revision || cache.current.retry !== retry || cache.current.captureDay !== captureDay) {
      cache.current = { revision, retry, captureDay, queries: new Map() };
    }
    const { queries } = cache.current;
    for (const filterKey of queries.keys()) {
      if (filterKey !== aKey && filterKey !== bKey) queries.delete(filterKey);
    }
    if (aKey === undefined || bKey === undefined || !a || !b) return;

    function query(filterKey: string, filters: GlobalFilters) {
      const previous = queries.get(filterKey);
      if (previous) return previous;
      const pending = duckdbEngine.querySummaryKpis(filters);
      queries.set(filterKey, pending);
      void pending.catch(() => {
        if (queries.get(filterKey) === pending) queries.delete(filterKey);
      });
      return pending;
    }

    let cancelled = false;
    void Promise.all([query(aKey, a), query(bKey, b)]).then(
      summaries => { if (!cancelled) setResult({ key, summaries }); },
      () => { if (!cancelled) setResult({ key, summaries: null }); },
    );
    return () => { cancelled = true; };
  }, [a, aKey, b, bKey, key, revision, retry, captureDay]);

  function slot(label: 'A' | 'B', selection: SavedSelection, choose: (id: string) => void) {
    const filters = readSelectionFilters(selection.filterKey);
    return (
      <div className="selection-comparison-slot">
        <div className="form-group">
          <label htmlFor={`${slotId}-${label}`}>Selection {label}</label>
          <SavedFilterSelect id={`${slotId}-${label}`} selections={selections} value={selection.id} onChange={choose} />
        </div>
        {filters && (
          <>
            <small>{selectionScope(filters)}</small>
            <button type="button" className="btn btn-sm" onClick={() => {
              dialog.current?.close();
              onApply(filters);
            }}>Apply filters<span className="visually-hidden"> from selection {label}</span></button>
          </>
        )}
      </div>
    );
  }

  const results = result?.key === key ? result.summaries : undefined;
  return (
    <FilterSelectionModal dialog={dialog} title="Compare selections" className="selection-comparison-dialog" onClose={onClose}>
      {left && right && (
        <div className="selection-comparison-slots">
          {slot('A', left, id => {
            setRightId(right.id);
            setLeftId(id);
          })}
          {slot('B', right, id => {
            setLeftId(left.id);
            setRightId(id);
          })}
        </div>
      )}
      {!left || !right ? (
        <p>Save two sets of filters using <strong>Saved</strong> to compare them here.</p>
      ) : !a || !b ? (
        <p role="alert">Could not read the filters for selection {!a && !b ? 'A or B' : !a ? 'A' : 'B'}. Choose a different saved filter.</p>
      ) : results === undefined ? (
        <p role="status">Calculating comparison…</p>
      ) : results === null ? (
        <p role="alert">Could not calculate the comparison.{' '}
          <button type="button" className="btn btn-sm" onClick={() => setRetry(previous => previous + 1)}>Retry</button>
        </p>
      ) : (
        <>
          <ComparisonTable a={results[0]} b={results[1]} names={[left.name, right.name]} />
          <p className="selection-comparison-note">
            Each rate uses all matching entries in its selection. Rate differences are in percentage points (pp).
          </p>
          <p className="selection-comparison-note">
            Results use the open catalog and current cleanup rules. Selections can overlap.
          </p>
        </>
      )}
    </FilterSelectionModal>
  );
}
