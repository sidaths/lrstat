import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Globe2, SlidersHorizontal } from 'lucide-react';
import type { ReviewRow } from '../lib/cleanupReview';
import { bodyOptions, canDecideNow, lensGroupId, sameReport } from '../lib/lensQueue';
import type { LensReviewRow } from '../lib/lensReview';
import { createLensReviewState, type LensReviewState, type LensReviewView } from '../lib/lensReviewState';
import { lensSpecKey, type LensSpecOverride } from '../lib/lensSpecOverrides';
import { LensSpecEditor } from './LensSpecEditor';
import type { LensReceipt } from '../lib/useCatalogSession';
import type { LensDecision, LensProfile } from '../types/photo';
import { ExactEditor } from './ExactEditor';
import { LensDecisionEditor, type DecisionTarget, decisionScope, outcome } from './LensDecisionEditor';
import { useReviewTable } from './ReviewTable';
import { LensRules, lensNameSource } from './LensNameSteps';
import { PanelCard } from './PanelCard';
import { LensReuse } from './LensReuse';
import { DecisionRow, LensRow, identification } from './LensRows';
import { editLabel, previousValues, ReviewHistory, ReviewSearch, type ReviewConfig } from './ReviewTools';
import { items, lensScope, message } from './reviewLabels';
import { useLensGroups } from './useLensGroups';
import './LensReview.css';

export interface LensReviewProps {
  snapshotId: string;
  state: LensReviewState;
  updateState: (patch: Partial<LensReviewState>) => void;
  handoff?: { label: string; back: () => void; resume: () => void };
  defaultName: string;
  profiles: LensProfile[];
  lensReceipt?: LensReceipt;
  specifications: readonly LensSpecOverride[];
  onChangeSpecs: (model: string, maker: string, value: LensSpecOverride | null) => Promise<void>;
  onChange: (profile: LensProfile, label?: string) => Promise<void>;
}

type Selection = { specs: LensReviewRow } | { target: DecisionTarget } | { rename: ReviewRow } | 'reuse';
const filters = {
  review: { any: 'All pending', specs: 'Missing specifications', strong: 'Same body', possible: 'Possible matches', skipped: 'Skipped for now' },
  all: { any: 'All groups', specs: 'Missing specifications', custom: 'Custom specifications', named: 'Renamed', assigned: 'Has a decision', missing: 'Unknown brand' },
  decisions: { any: 'All decisions', active: 'Enabled', inactive: 'Disabled', unresolved: 'Left unresolved' },
};

export function LensReview({
  snapshotId, defaultName, profiles, onChange, lensReceipt, review, specifications, onChangeSpecs,
  state, updateState, handoff,
}:
  LensReviewProps & { review: ReviewConfig }) {
  const { receipt, revision, rules, applying } = review;
  const profile = profiles.find(p => p.snapshotId === snapshotId) ?? { name: defaultName, snapshotId, decisions: [] };
  const { decisions } = profile;
  const { rows, values, groups, pending, assigned, choices, loading, failure, retry } = useLensGroups(review, profiles);
  // Opening a chart label is a visit to its reports. Keep the ordinary
  // review queue's view and search ready to resume afterwards.
  const [visit, setVisit] = useState(() => createLensReviewState('all'));
  const { tab, step, search, filter, expanded } = handoff ? visit : state;
  const { skipped } = state;
  const view = tab ?? (pending ? 'review' : 'all');
  function update(patch: Partial<LensReviewState>) {
    const next = { tab: view, ...patch };
    if (handoff) setVisit(current => ({ ...current, ...next }));
    else updateState(next);
  }
  const [editor, setEditor] = useState<{ selection: Selection; revision: number }>();
  const selection = editor?.revision === revision ? editor.selection : undefined;
  const target = selection && selection !== 'reuse' && 'target' in selection ? selection.target : undefined;
  const rename = selection && selection !== 'reuse' && 'rename' in selection ? selection.rename : undefined;
  const specRow = selection && selection !== 'reuse' && 'specs' in selection ? selection.specs : undefined;
  const editingKey = specRow && lensSpecKey(specRow);
  const affected = editingKey ? rows.filter(row => lensSpecKey(row) === editingKey) : [];
  const [saving, setSaving] = useState(false);
  const busy = applying || saving;
  const [error, setError] = useState('');
  const [changedRevision, setChangedRevision] = useState<number>();
  const history = lensReceipt ?? receipt;
  const applied = history?.action === 'undo';
  const changesOnly = applied && revision === changedRevision;
  const previous = useMemo(() => previousValues(receipt, values), [receipt, values]);
  const changed = [...previous.values()].reduce((n, row) => n + row.count, 0);
  // Session receipts retain the original immutable decisions. A disabled
  // or deleted decision has no current group, so highlight it in Decisions
  // when still present and keep the history action visible either way.
  const earlier = lensReceipt?.previousProfiles?.find(p => p.snapshotId === snapshotId);
  const recent = applied && lensReceipt ? decisions.filter(d => !earlier?.decisions.includes(d)) : [];
  const last = recent.length === 1 ? recent[0] : undefined;
  const query = search.trim().toLowerCase();
  const matches = (...parts: (string | undefined)[]) => !query || parts.some(v => v?.toLowerCase().includes(query));
  const matchingDecisions = decisions.filter(d =>
    (filter === 'any' || (filter === 'active' && d.enabled) || (filter === 'inactive' && !d.enabled) ||
      (filter === 'unresolved' && d.unresolved)) &&
    matches(d.cameraRaw, d.lensRaw, decisionScope(d), outcome(d)));
  const reportGroups = handoff ? groups.filter(group => group.value.name === handoff.label) : groups;
  const skippedReports = handoff ? new Set(reportGroups.map(g => g.id).filter(id => skipped.has(id))) : skipped;
  // A rename can move every affected report out of the original chart label.
  const matching = (changesOnly ? groups : reportGroups).filter(({ id, value, row, pending, shortcut, missing }) => {
    if (changesOnly) return previous.has(id);
    if (view === 'review') {
      if (!pending || skipped.has(id) !== (filter === 'skipped')) return false;
      if (filter === 'strong' && !shortcut?.strongCount || filter === 'possible' && !shortcut?.possibleCount) return false;
    }
    if (filter === 'specs' && !missing.length || filter === 'custom' && row.specs?.specSource !== 'user') return false;
    if (filter === 'assigned' && !row.decisionId || filter === 'named' && value.name === value.raw ||
      filter === 'missing' && row.brand !== 'Unknown') return false;
    return matches(value.raw, value.key, value.name, row.brand, row.mount, lensScope(value), shortcut?.label,
      previous.get(id)?.name, previous.get(id)?.lens?.brand);
  });

  const inRules = view === 'rules';
  const inDecisions = view === 'decisions';
  const inReview = view === 'review';
  const controls = { disabled: busy || !!selection };
  const reported = 'Reported lens and camera';
  const decisionTable = useReviewTable(matchingDecisions, [
    { label: reported, short: 'Report', value: d => d.lensRaw, search: d => d.cameraRaw },
    { label: 'Decision and scope', short: 'Decision', value: outcome,
      search: d => decisionScope(d) + (d.enabled ? '' : ' Disabled') },
    { label: 'Items', num: true, value: d => assigned.get(d.id)?.count ?? 0 },
    { label: 'Action', num: true },
  ], controls);
  const groupTable = useReviewTable(matching, [
    { label: reported, short: 'Report', value: g => g.row.lensRaw,
      search: g => [g.row.mount, lensScope(g.value)].join(' ') },
    { label: 'Identification', short: 'Identity', value: g => [
        g.row.model !== g.row.lensRaw ? g.row.model : '', identification(g.row, g.value.lens?.choice),
      ].filter(Boolean).join(' · '),
      search: g => [g.value.name,
        lensNameSource(g.value, rules.lens), g.shortcut?.label].join(' ') },
    { label: 'Items', num: true, value: g => g.row.count },
    { label: 'Action', num: true },
  ], controls);
  const visibleDecisions = decisionTable.visible;
  const visible = groupTable.visible;
  const tableView = inDecisions ? decisionTable : groupTable;
  const table = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { back.current?.focus(); }, []);
  const restore = useRef<{ id: string; index: number; top: number; specs: boolean } | 'history' | null>(null);
  function remember(index: number, specs = false) {
    const id = inDecisions ? visibleDecisions[index].id : visible[index].id;
    restore.current = { id, index, top: table.current?.scrollTop ?? 0, specs };
  }
  useLayoutEffect(() => {
    if (!restore.current || selection || busy || loading || failure || error) return;
    const saved = restore.current;
    restore.current = null;
    if (saved === 'history') {
      historyRef.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    } else if (table.current) {
      const list = table.current.querySelectorAll<HTMLTableRowElement>('tbody tr[aria-current]');
      // Sorting can move an edited row. If it left the queue, continue
      // at its former position instead.
      const selector = saved.specs ? '[data-lens-specs]' : '[data-lens-row]';
      const retained = Array.from(table.current.querySelectorAll<HTMLButtonElement>(selector))
        .find(button => (button.dataset.lensSpecs ?? button.dataset.lensRow) === saved.id);
      const next = retained ?? list[Math.min(saved.index, list.length - 1)]
        ?.querySelector<HTMLButtonElement>('[data-lens-specs], [data-lens-row]');
      table.current.scrollTop = saved.top;
      (next ?? searchBox.current)?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: 'nearest' });
    }
  });
  function changeView(next: LensReviewView) {
    tableView.clear();
    update({ tab: next, search: '', filter: 'any' });
    setChangedRevision(undefined); setError('');
    if (table.current) table.current.scrollTop = 0;
  }
  function open(selection: Selection, index?: number) {
    if (index !== undefined) remember(index, selection !== 'reuse' && 'specs' in selection);
    else if (!editor) restore.current = 'history';
    if (view === 'rules') changeView('decisions');
    else update({ tab: view });
    setError('');
    setEditor({ selection, revision });
  }
  function edit(decision: LensDecision, index?: number) {
    const row = assigned.get(decision.id) ?? rows.find(r => !r.decisionId && sameReport(decision, r));
    open({ target: { decision, row } }, index);
  }
  function close() {
    setEditor(undefined); setError('');
  }
  async function saveProfile(next: LensDecision[], label: string, name: string) {
    if (busy) return;
    setSaving(true); setError(''); update({ tab: view });
    try {
      await onChange({ snapshotId, decisions: next, name }, label);
      if (selection === 'reuse') changeView('decisions');
      close();
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  }
  function decide(row: LensReviewRow, index: number, model: string, brand?: string) {
    if (!canDecideNow(row, decisions)) return;
    remember(index);
    const { lensRaw, cameraRaw } = row;
    const decision = { id: crypto.randomUUID(), enabled: true, lensRaw, cameraRaw,
      body: bodyOptions(row, rows).single, model, brand };
    void saveProfile([...decisions, decision], outcome(decision) + ' · ' + items(row.count), profile.name);
  }
  async function reverse() {
    setSaving(true); setError('');
    try {
      await review.reverseEdit();
      restore.current = 'history';
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  }

  const personal = !!snapshotId;
  const sections: Record<LensReviewView, { label: string; count?: number }> = {
    review: { label: 'Needs review', count: values ? (handoff ? reportGroups.filter(g => g.pending).length : pending) : undefined },
    all: { label: 'All groups', count: values ? reportGroups.length : undefined },
    decisions: { label: 'Decisions', count: decisions.length },
    rules: { label: 'Lens rules' },
  };
  const summary = inRules ? 'Use the pencil to edit a rule. Toggles and deletions take effect immediately.'
    : specRow ? 'Specifications follow this lens model across camera bodies.'
    : rename ? 'Preview the effects of a global rename before saving.'
    : selection === 'reuse' ? 'Choose which decisions to copy into this snapshot.'
    : target ? 'Choose an identification and check which items it covers.'
    : inDecisions ? 'Decisions for this snapshot · ' + profile.name
    : handoff && changesOnly ? 'Lens groups changed in this snapshot by the last cleanup edit.'
    : handoff ? 'Lens reports across the whole snapshot. Gear counts use your current dashboard filters.'
    : !pending && values ? 'No lenses need review · Select a source to see each step'
    : inReview ? 'Check lens identities and missing specifications across the whole snapshot.'
    : 'Review for this snapshot or rename across all catalogs.';
  return <PanelCard className="camera-review lens-review" title="Lenses" ariaLabel="Lenses"
    subtitle={summary} onEscape={selection && !busy ? close : undefined}
    headerRight={rename || inRules || specRow ? <span className="camera-scope"><Globe2 size={14} /> Applies to all catalogs</span>
      : selection ? <span className="camera-scope">This snapshot only</span>
      : <ReviewSearch label={inDecisions ? 'Search decisions' : 'Search lenses'} value={search}
          input={searchBox} filtered={changesOnly} change={text => { update({ search: text }); setChangedRevision(undefined); }} />}>
    {handoff && <div className="lens-handoff">
      <span>From Gear · <strong>{handoff.label}</strong></span>
      <button type="button" className="btn btn-sm" ref={back} disabled={busy} onClick={handoff.back}>
        <ArrowLeft size={14} aria-hidden="true" /> Back to Gear
      </button>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={handoff.resume}>Resume lens review</button>
    </div>}
    {!selection && <div className="camera-controls">
      <div className="camera-views" role="group" aria-label="Lens view">
        {(Object.keys(sections) as LensReviewView[]).map(key => {
          const { label, count } = sections[key];
          return <button type="button" key={key} aria-pressed={view === key} disabled={busy}
            aria-label={count === undefined ? undefined : `${label} (${count})`} onClick={() => changeView(key)}>
            {key === 'rules' && <SlidersHorizontal size={16} aria-hidden="true" />}
            <span>{label}</span>
            {count !== undefined && <span className="cleanup-badge" aria-hidden="true">{count}</span>}
          </button>;
        })}
      </div>
      {history && <div className="camera-receipt">
        <span role="status">
          {receipt ? editLabel(receipt) : lensReceipt?.label} · {applied ? 'Saved' : 'Undone'}
          {receipt && applied && values && <> · {items(changed)} changed</>}
        </span>
        {last && <button type="button" className="btn btn-sm" disabled={busy || !values} onClick={() => edit(last)}>Edit</button>}
        {applied && previous.size > 0 && <button className="btn btn-sm" type="button" disabled={busy}
          onClick={() => { changeView('all'); if (!changesOnly) setChangedRevision(revision); }}>
          {changesOnly ? (handoff ? 'Show lens reports' : 'Show all') :
            'View ' + previous.size + ' changed lens ' + (previous.size === 1 ? 'group' : 'groups')}
        </button>}
      </div>}
      <ReviewHistory history={historyRef} label="Lens" action={history?.action} personal={!!lensReceipt && !lensReceipt.specKey}
        disabled={busy} reverse={reverse} />
    </div>}
    {!personal && <p role="status">This browser cannot identify the snapshot. Lens decisions are unavailable.</p>}
    {!selection && error && <div className="error-banner" role="alert">{error}</div>}
    {failure && <div className="error-banner" role="alert">{failure}{' '}
      <button className="btn btn-sm" type="button" onClick={retry}>Retry</button>
    </div>}
    {inRules ? <LensRules rules={rules.lens} editors={review.editors} step={step} select={step => update({ step })}
      rows={values} inspected={values?.find(r => r.id === expanded)} />
    : loading ? <p role="status">Loading lenses…</p>
    : selection === 'reuse' ? <LensReuse profile={profile} sources={profiles} cancel={close}
        busy={busy} error={error} save={(next, label) => saveProfile(next, label, profile.name)} />
    : values && <>
      {!selection && <div className="lens-filters">
        <select className="select" aria-label="Filter lenses" value={filter} disabled={busy}
          onChange={e => { update({ filter: e.target.value }); setChangedRevision(undefined); }}>
          {Object.entries(filters[view]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <span role="status">{inDecisions ? visibleDecisions.length + ' of ' + decisions.length +
          (decisions.length === 1 ? ' decision' : ' decisions') :
          visible.length + (visible.length === 1 ? ' group · ' : ' groups · ') +
          items(visible.reduce((sum, g) => sum + g.row.count, 0))}</span>
        {inReview && skippedReports.size > 0 && <button type="button" className="btn btn-sm" disabled={busy}
          onClick={() => {
            updateState({ skipped: new Set([...skipped].filter(id => !skippedReports.has(id))) });
            update({ filter: 'any' });
          }}>Restore skipped{handoff && ` (${skippedReports.size})`}</button>}
        {personal && profiles.some(p => p.snapshotId !== snapshotId && p.decisions.some(d => d.enabled)) &&
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => open('reuse')}>Reuse decisions</button>}
      </div>}
      <div className={'camera-workspace lens-workspace' + (selection ? ' editing' : '')}>
        <div className="table-wrap" ref={table}>
          <table className="data-table">
            {tableView.header}
            <tbody>
              {inDecisions ? visibleDecisions.map((d, index) =>
                <DecisionRow key={d.id} decision={d} count={assigned.get(d.id)?.count ?? 0}
                  disabled={busy || !!selection} changed={recent.includes(d)}
                  selected={target?.decision === d} edit={() => edit(d, index)} />)
              : visible.map(({ id, row, value, shortcut, specKey, missing, identify }, index) => {
                const choice = value.lens!.choice;
                const before = applied ? previous.get(id) : undefined;
                return <LensRow key={id} row={row} value={value} rules={rules.lens} shortcut={shortcut} personal={personal}
                  missing={missing} editSpecs={specKey ? () => open({ specs: row }, index) : undefined}
                  before={before} changed={!!before || !!choice && recent.includes(choice) ||
                    !!specKey && applied && lensReceipt?.specKey === specKey}
                  selected={target?.row === row || rename === value || specRow === row} disabled={busy || !!selection}
                  open={expanded === id && !selection} toggle={() => update({ expanded: expanded === id ? undefined : id })}
                  inspect={step => update({ step, tab: 'rules' })}
                  edit={() => open({ target: { row, decision: choice } }, index)}
                  rename={() => open({ rename: value }, index)}
                  quick={personal && identify && canDecideNow(row, decisions)
                    ? (model, brand) => decide(row, index, model, brand) : undefined}
                  skip={inReview && filter !== 'skipped' ? () => {
                    remember(index); updateState({ skipped: new Set(skipped).add(id) });
                  } : undefined} />;
              })}
              {!(inDecisions ? visibleDecisions : visible).length && <tr><td colSpan={4}>
                {query || filter !== 'any' || tableView.filtered ? <>No matches. <button type="button" className="btn btn-sm"
                  onClick={() => changeView(view)}>Clear filters</button></> :
                  inDecisions ? 'No decisions in this snapshot.' :
                  handoff && !reportGroups.length ? 'No reports currently use this chart label.' :
                  <>No more groups to review.{' '}
                    <button type="button" className="btn btn-sm" onClick={() => changeView('all')}>Browse all groups</button></>}
              </td></tr>}
            </tbody>
          </table>
        </div>
        {specRow && editingKey && <LensSpecEditor key={editingKey} row={specRow}
          current={specifications.find(spec => lensSpecKey(spec) === editingKey)}
          affectedCount={affected.reduce((n, row) => n + row.count, 0)}
          cameraCount={new Set(affected.map(row => row.cameraRaw)).size}
          busy={busy} onCancel={close} onSave={async value => {
            setSaving(true);
            try {
              const { model, maker = specRow.brand } = specRow.specs?.identity ?? specRow;
              await onChangeSpecs(model, maker, value);
              close();
            } finally {
              setSaving(false);
            }
          }} />}
        {target && <LensDecisionEditor key={target.decision?.id ?? lensGroupId(target.row!)}
          target={target} rows={rows} profile={profile} choices={choices}
          busy={busy} error={error} clearError={() => setError('')} cancel={close} save={saveProfile} edit={edit} />}
        {rename && <ExactEditor key={rename.id} field="lens" row={rename} values={values} decisions={review.decisions}
          rules={rules} cancel={close} commit={async preview => { await review.save(preview.rules); close(); }} />}
      </div>
    </>}
  </PanelCard>;
}
