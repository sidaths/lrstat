import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Globe2, List, SlidersHorizontal } from 'lucide-react';
import type { CameraValue } from '../lib/cameraPreview';
import { queryReviewValues, reviewCrop, type ReviewField, type ReviewRow } from '../lib/cleanupReview';
import { ExactEditor } from './ExactEditor';
import { useReviewTable } from './ReviewTable';
import type { ReviewColumn } from '../lib/reviewTable';
import { MappingRow, MappingRules, mappingSource, mappingSubject } from './MappingSteps';
import { crop, items, lensScope, message, reviewLabels, reviewReasons, source } from './reviewLabels';
import { duckdbEngine } from '../lib/duckdbEngine';
import { editLabel, previousValues, ReviewHistory, ReviewSearch, type ReviewConfig } from './ReviewTools';
import { CameraNameSteps, CameraRules, hasGlobalRename, nameSources } from './CameraNameSteps';
import type { ReviewStep, RowActions } from './CleanupSteps';
import { PanelCard } from './PanelCard';
import './CleanupReview.css';

const factor = (v: CameraValue) => [crop(v), source[v.source]].filter(Boolean).join(' ');

function prior(previous: string | undefined, current: string) {
  return previous && previous !== current && <span className="camera-prior">{previous} → </span>;
}

function CameraRow({ row, before, editing, disabled, open, toggle, inspect, rename }: RowActions & {
  row: CameraValue; before?: CameraValue;
}) {
  const renamed = hasGlobalRename(row);
  const oldCrop = prior(before && factor(before), factor(row));
  const oldBrand = prior(before?.brand, row.brand);
  return <>
    <tr className={before ? 'camera-changed' : undefined} aria-current={editing} data-expanded={open || undefined}>
      <td>
        {before && <span className="camera-change-label">Last edit</span>}
        {prior(before?.name, row.name)}<strong>{row.name}</strong>
        <small className="camera-origin">
          {row.name !== row.raw && <span>{row.raw || 'Missing camera'} · </span>}
          <button type="button" aria-expanded={open} disabled={disabled}
            className={renamed ? 'camera-global-rename' : undefined}
            aria-description={renamed ? 'Global rename applies in all catalogs' : undefined}
            aria-label={`Why this name for ${row.raw || 'Unknown'}?`} title="Why this name?" onClick={toggle}>
            {renamed ? 'Global rename' : nameSources[row.nameSource]}{row.name !== row.mid && ' + formatting'}
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        </small>
        <small className="camera-compact">{oldBrand}{row.brand} · {oldCrop}{factor(row)}</small>
      </td>
      <td>{oldBrand}{row.brand}</td>
      <td>{prior(before?.type, row.type)}{row.type}<small>{prior(before?.mount, row.mount)}{row.mount}</small></td>
      <td>{oldCrop}{crop(row)}<small>{source[row.source]}</small></td>
      <td className="num">{row.count.toLocaleString()}</td>
      <td className="num">{row.raw.trim() && row.key !== 'Unknown' ?
        <button className="btn btn-sm" type="button" aria-label={`Rename ${row.raw}`}
          data-review-id={row.raw} disabled={disabled} onClick={rename}>Rename</button> : '—'}</td>
    </tr>
    {open && <tr><td colSpan={6}><CameraNameSteps row={row} open={inspect} /></td></tr>}
  </>;
}

export function CleanupReview({
  field, pending, decisions, rules, selectionFilters, revision, save, checkFilterMatches, applying, editors, receipt, reverseEdit,
}: ReviewConfig & { field: Exclude<ReviewField, 'lens'>; pending: ReadonlySet<string> }) {
  const { title, tab, one, many, subject, result: resultLabel } = reviewLabels[field];
  const searchLabel = 'Search ' + title.toLowerCase();
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ field, decisions, rules, revision, attempt }),
    [field, decisions, rules, revision, attempt]);
  const [result, setResult] = useState<{ request: typeof request; rows?: ReviewRow[]; error?: string }>();
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<ReviewRow>();
  const [showingRules, setShowingRules] = useState(false);
  const [showPending, setShowPending] = useState(false);
  const pendingOnly = showPending && pending.size > 0;
  const [step, setStep] = useState<ReviewStep>(field === 'camera' || field === 'country' ? 'regexes' : 'aliases');
  const [expanded, setExpanded] = useState<string>();
  const [changesRevision, setChangesRevision] = useState<number>();
  const [historyError, setHistoryError] = useState<{ revision: number; text: string }>();
  const [reversing, setReversing] = useState(false);
  const history = useRef<HTMLDivElement>(null);
  const focusHistory = useRef(false);
  const table = useRef<HTMLDivElement>(null);
  const restore = useRef<{ id: string; top: number } | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let stale = false;
    queryReviewValues(duckdbEngine, request.field, request.rules, request.decisions).then(
      rows => { if (!stale) setResult({ request, rows }); },
      err => { if (!stale) setResult({ request, error: message(err) }); }
    );
    return () => { stale = true; };
  }, [request]);

  const current = result?.request === request ? result : undefined;
  const rows = current?.rows;
  const selected = selection && rows?.includes(selection) ? selection : undefined;
  const previous = useMemo(() => previousValues(receipt, rows), [receipt, rows]);
  const changed = [...previous.values()].reduce((n, row) => n + row.count, 0);
  const applied = receipt?.action === 'undo';
  const changesOnly = applied && changesRevision === receipt.revision;
  const query = search.trim().toLowerCase();
  const inspected = rows?.find(row => row.id === expanded);
  const matching = rows?.filter(row => {
    if (changesOnly) return previous.has(row.id);
    if (pendingOnly && !pending.has(row.id)) return false;
    if (!query) return true;
    const prior = applied ? previous.get(row.id) : undefined;
    return [row.raw, row.key, row.name, row.mapRegion, row.camera?.name, row.camera?.brand, row.camera?.type, row.camera?.mount,
      row.camera && factor(row.camera), field !== 'camera' ? mappingSubject(field, row) : undefined,
      lensScope(row), prior?.name, prior?.lens?.chartName].some(s => s?.toLowerCase().includes(query));
  });
  const columns: ReviewColumn<ReviewRow>[] = field === 'camera' ? [
    { label: 'Camera', value: r => r.name,
      search: r => [r.raw, hasGlobalRename(r.camera!) ? 'Global rename' : nameSources[r.camera!.nameSource]].join(' ') },
    { label: 'Brand', value: r => r.camera!.brand },
    { label: 'Type and mount', short: 'Type', value: r => r.camera!.type, search: r => r.camera!.mount },
    { label: 'Crop factor', short: 'Crop', value: r => reviewCrop(r.camera!.crop), search: r => factor(r.camera!) },
  ] : [
    { label: subject, value: r => mappingSubject(field, r), search: r => [r.raw, lensScope(r)].join(' ') },
    { label: resultLabel, value: r => field === 'cropFactor' ? reviewCrop(r.camera!.crop) : r.name,
      search: r => [field === 'cropFactor' ? crop(r.camera!) : r.mapRegion, mappingSource(field, r, rules[field])].join(' ') },
  ];
  const tableView = useReviewTable<ReviewRow>(matching ?? [], [
    ...columns, { label: 'Items', value: r => r.count, num: true }, { label: 'Action', num: true },
  ], { disabled: !!selected || applying || reversing });
  const visible = tableView.visible;
  const count = rows ? (rows.length === visible.length ? rows.length : `${visible.length}/${rows.length}`) : null;
  const close = () => setSelection(undefined);
  useLayoutEffect(() => {
    if (selected || !rows || !restore.current || !table.current) return;
    const { id, top } = restore.current;
    restore.current = null;
    table.current.scrollTop = top;
    const button = Array.from(table.current.querySelectorAll('button')).find(b => b.dataset.reviewId === id);
    (button ?? searchBox.current)?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
  }, [selected, rows]);

  useLayoutEffect(() => {
    if (reversing || !focusHistory.current) return;
    focusHistory.current = false;
    history.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
  }, [reversing]);

  async function reverseLast() {
    if (!receipt || reversing) return;
    setReversing(true);
    setHistoryError(undefined);
    try {
      const first = previous.keys().next().value;
      const top = table.current?.scrollTop ?? 0;
      await reverseEdit();
      if (!showingRules && first) restore.current = { id: first, top };
      else focusHistory.current = true;
    } catch (err) {
      setHistoryError({ revision, text: message(err) });
    } finally {
      setReversing(false);
    }
  }

  return <PanelCard ariaLabel={title} className="camera-review"
    onEscape={selected ? close : undefined} title={count === null || showingRules ? title : `${title} (${count})`}
    subtitle={showingRules && field === 'country' && step === 'database' ? 'Search the map regions and their alternate names using the column filters.'
      : showingRules ? 'Use the pencil to edit a rule. Toggles and deletions take effect immediately.'
      : selected ? 'Preview changes in this snapshot before saving.'
      : pendingOnly ? reviewReasons[field]
      : 'All items in this snapshot · Select a source to see each step'}
    headerRight={selected || showingRules
      ? <span className="camera-scope"><Globe2 size={14} aria-hidden="true" /> Applies to all catalogs</span>
      : <ReviewSearch label={searchLabel} value={search} filtered={changesOnly} input={searchBox}
          change={value => { setChangesRevision(undefined); setSearch(value); }} />}>
    {!selected && <div className="camera-controls">
      <div className="camera-views" role="group" aria-label={tab + ' view'}>
        <button type="button" aria-pressed={!showingRules && !pendingOnly} disabled={applying || reversing}
          onClick={() => { setShowPending(false); setShowingRules(false); }}>
          <List size={16} aria-hidden="true" />{tab} list
        </button>
        {pending.size > 0 && <button type="button" aria-pressed={!showingRules && pendingOnly}
          aria-label={`Needs review (${pending.size})`}
          title={reviewReasons[field]} disabled={applying || reversing}
          onClick={() => {
            setShowingRules(false);
            setShowPending(true);
            setChangesRevision(undefined);
            setSearch('');
            tableView.clear();
          }}>
          <span>Needs review</span><span className="cleanup-badge" aria-hidden="true">{pending.size}</span>
        </button>}
        <button type="button" aria-pressed={showingRules} disabled={applying || reversing}
          onClick={() => setShowingRules(true)}><SlidersHorizontal size={16} aria-hidden="true" />{tab} rules</button>
      </div>
      {receipt?.action === 'redo' &&
        <span role="status" className="camera-receipt">{editLabel(receipt)} undone</span>}
      {applied && <div className="camera-receipt">
        <span role="status">
          {editLabel(receipt)} applied · {rows ? `${items(changed)} changed` :
            current?.error ? 'Count unavailable' : 'Checking changes…'}
        </span>
        {!!previous.size && <button type="button" className="btn btn-sm"
          aria-pressed={changesOnly && !showingRules}
          onClick={() => {
            // A hidden prior query must not reappear after the next save.
            setSearch('');
            tableView.clear();
            setShowPending(false);
            setChangesRevision(changesOnly && !showingRules ? undefined : revision);
            setShowingRules(false);
          }}>
          {changesOnly && !showingRules ? 'Show all' :
            `View ${previous.size} changed ${previous.size === 1 ? one : many}`}
        </button>}
      </div>}
      <ReviewHistory history={history} action={receipt?.action} label={tab}
        disabled={applying || reversing} reverse={reverseLast} />
    </div>}
    {receipt && historyError?.revision === revision && <div role="alert" className="error-banner">{historyError.text}</div>}
    {showingRules && (field === 'camera'
      ? <CameraRules step={step} select={setStep} editors={editors} rules={rules.camera}
          rows={rows?.map(row => row.camera!)} inspected={inspected?.camera} />
      : <MappingRules field={field} step={step} select={setStep} editors={editors} rules={rules[field]}
          rows={rows} inspected={inspected} />)}
    {!showingRules && !current && <p role="status">Loading {title.toLowerCase()}…</p>}
    {current?.error && <div role="alert" className="error-banner">{current.error}{' '}
      <button type="button" className="btn btn-sm" onClick={() => setAttempt(n => n + 1)}>Retry</button>
    </div>}
    {rows && <div hidden={showingRules}
      className={`camera-workspace ${field === 'camera' ? 'camera-models' : 'mapping-list'}${selected ? ' editing' : ''}`}>
      <div ref={table} className="table-wrap">
        <table className="data-table">
          {tableView.header}
          <tbody>
            {visible.map(row => {
              const before = applied ? previous.get(row.id) : undefined;
              const actions: RowActions = {
                editing: selected === row, disabled: !!selected || reversing || applying,
                open: !selected && expanded === row.id,
                toggle: () => setExpanded(expanded === row.id ? undefined : row.id),
                inspect: id => { setStep(id); setShowingRules(true); },
                rename: () => {
                  restore.current = { id: row.id, top: table.current?.scrollTop ?? 0 };
                  setSelection(row);
                },
              };
              return field === 'camera'
                ? <CameraRow key={row.id} row={row.camera!} before={before?.camera} {...actions} />
                : <MappingRow key={row.id} field={field} row={row} before={before} rules={rules[field]} {...actions} />;
            })}
            {!visible.length && <tr><td colSpan={field === 'camera' ? 6 : 4}>No matching {many}.</td></tr>}
          </tbody>
        </table>
      </div>
      {selected && <ExactEditor key={selected.id} row={selected} field={field} decisions={decisions} values={rows} rules={rules}
        selectionFilters={selectionFilters} checkFilterMatches={checkFilterMatches} cancel={close} commit={async (preview, repair) => {
          await save(preview.rules, repair);
          close();
        }} />}
    </div>}
  </PanelCard>;
}
