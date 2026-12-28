import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Globe2, SlidersHorizontal } from 'lucide-react';
import type { ReviewRow } from '../lib/cleanupReview';
import { bodyOptions, canDecideNow, canReview, groupFocalReports, lensGroupId, sameReport } from '../lib/lensQueue';
import { lensProfileFor } from '../lib/lensProfiles';
import type { LensReviewRow } from '../lib/lensReview';
import type { LensReviewState, LensReviewUpdate, LensReviewView } from '../lib/lensReviewState';
import { lensSpecKey, type LensSpecOverride } from '../lib/lensSpecOverrides';
import { LensSpecEditor } from './LensSpecEditor';
import { LensReportBatchEditor, type LensBatchFields } from './LensReportBatchEditor';
import type { LensReceipt } from '../lib/useCatalogSession';
import type { LensDecision, LensProfile } from '../types/photo';
import { ExactEditor } from './ExactEditor';
import { LensDecisionEditor, type DecisionTarget, type LensDecisionFields, decisionScope, lensDecisionFields, outcome } from './LensDecisionEditor';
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
  catalogId?: string;
  state: LensReviewState;
  updateState: (patch: LensReviewUpdate) => void;
  defaultName: string;
  scanAt?: string;
  itemCount: number;
  profiles: LensProfile[];
  lensReceipt?: LensReceipt;
  specifications: readonly LensSpecOverride[];
  onChangeSpecs: (model: string, maker: string, value: LensSpecOverride | null) => Promise<void>;
  onChange: (profile: LensProfile, label?: string) => Promise<void>;
}

type Group = ReturnType<typeof useLensGroups>['groups'][number];
type Selection = { specs: LensReviewRow } | { target: DecisionTarget } | { rename: ReviewRow } |
  { reports: { id: string; name: string; members: Group[] } } | 'reuse';
const filters = {
  review: { any: 'All pending', specs: 'Missing specifications', strong: 'Same body', possible: 'Possible matches', skipped: 'Skipped for now' },
  all: { any: 'All groups', specs: 'Missing specifications', custom: 'Custom specifications', named: 'Renamed', assigned: 'Has a decision', missing: 'Unknown brand' },
  decisions: { any: 'All decisions', active: 'Enabled', inactive: 'Disabled', unresolved: 'Left unresolved' },
};
const noDecisions: LensDecision[] = [];

export function LensReview({
  snapshotId, catalogId, defaultName, scanAt, itemCount, profiles, onChange, lensReceipt, review, specifications, onChangeSpecs,
  state, updateState,
}:
  LensReviewProps & { review: ReviewConfig }) {
  const { receipt, revision, rules, applying } = review;
  const saved = lensProfileFor(profiles, snapshotId, catalogId);
  const profile: LensProfile = {
    snapshotId, catalogId, name: saved?.name ?? defaultName, decisions: saved?.decisions ?? noDecisions,
    scanAt: scanAt ?? saved?.scanAt, itemCount,
  };
  const { decisions } = profile;
  const { rows, values, groups, pending, assigned, choices, loading, failure, retry } = useLensGroups(review, profiles);
  const { tab, step, search, filter, expanded, expandedReports, skipped } = state;
  const deferred = groups.filter(group => group.pending && skipped.has(group.id)).length;
  const remaining = pending - deferred;
  const view = tab ?? (pending ? 'review' : 'all');
  function update(patch: Partial<LensReviewState>) {
    updateState({ tab: view, ...patch });
  }
  const [editor, setEditor] = useState<{ selection: Exclude<Selection, { target: DecisionTarget }>; revision: number }>();
  const draft = state.decisionDraft?.revision === revision ? state.decisionDraft : undefined;
  const selection = draft ? { target: draft.target } : editor?.revision === revision ? editor.selection : undefined;
  const target = draft?.target;
  const rename = selection && selection !== 'reuse' && 'rename' in selection ? selection.rename : undefined;
  const specRow = selection && selection !== 'reuse' && 'specs' in selection ? selection.specs : undefined;
  const reports = selection && selection !== 'reuse' && 'reports' in selection ? selection.reports : undefined;
  const editingKey = specRow && lensSpecKey(specRow);
  const affected = editingKey ? rows.filter(row => lensSpecKey(row) === editingKey) : [];
  const [saving, setSaving] = useState(false);
  const busy = applying || saving;
  const [error, setError] = useState('');
  const [batchFields, setBatchFields] = useState<LensBatchFields>();
  const batchDirty = reports && batchFields && (batchFields.model !== reports.name || batchFields.brand || batchFields.omitted.size);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const discardAction = useRef<() => void>(undefined);
  const advanceQueue = useRef<string[] | undefined>(undefined);
  const dirty = draft && rows.length > 0 && JSON.stringify(draft.fields) !==
    JSON.stringify(lensDecisionFields(draft.target, profile.name, rows));
  function changeFields(patch: Partial<LensDecisionFields>) {
    updateState(({ decisionDraft }) => decisionDraft && decisionDraft.target === draft?.target && decisionDraft.revision === revision
      ? { decisionDraft: { ...decisionDraft, fields: { ...decisionDraft.fields, ...patch } } }
      : {});
  }
  const [changedRevision, setChangedRevision] = useState<number>();
  const history = lensReceipt ?? receipt;
  const applied = history?.action === 'undo';
  const changesOnly = applied && revision === changedRevision;
  const previous = useMemo(() => previousValues(receipt, values), [receipt, values]);
  const changed = [...previous.values()].reduce((n, row) => n + row.count, 0);
  // Session receipts retain the original immutable decisions. A disabled
  // or deleted decision has no current group, so highlight it in Decisions
  // when still present and keep the history action visible either way.
  const earlier = lensProfileFor(lensReceipt?.previousProfiles, snapshotId, catalogId);
  const recent = applied && lensReceipt ? decisions.filter(d => !earlier?.decisions.includes(d)) : [];
  const last = recent.length === 1 ? recent[0] : undefined;
  const query = search.trim().toLowerCase();
  const matches = (...parts: (string | undefined)[]) => !query || parts.some(v => v?.toLowerCase().includes(query));
  const matchingDecisions = decisions.filter(d =>
    (filter === 'any' || (filter === 'active' && d.enabled) || (filter === 'inactive' && !d.enabled) ||
      (filter === 'unresolved' && d.unresolved)) &&
    matches(d.cameraRaw, d.lensRaw, decisionScope(d), outcome(d)));
  const matching = groups.filter(({ id, value, row, pending, shortcut, missing }) => {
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
  const shown = changesOnly ? visible : groupFocalReports(visible);
  const queue = inReview ? shown.flatMap(entry => 'members' in entry ? entry.members : [entry]) : [];
  const actionable = (group: Group) => !group.row.decisionId && canReview(group.row);
  const targetId = target?.row && lensGroupId(target.row);
  const nextIds = queue.slice(queue.findIndex(group => group.id === targetId) + 1)
    .filter(actionable).map(group => group.id);
  const tableView = inDecisions ? decisionTable : groupTable;
  const table = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const restore = useRef<{ id: string; index: number; top: number; specs: boolean } | 'history' | null>(null);
  function remember(index: number, specs = false, groupId?: string) {
    const id = groupId ?? (inDecisions ? visibleDecisions[index].id : visible[index].id);
    restore.current = { id, index, top: table.current?.scrollTop ?? 0, specs };
  }
  useLayoutEffect(() => {
    if (selection || busy || loading || failure || error) return;
    if (advanceQueue.current) {
      const byId = new Map(queue.filter(actionable).map(group => [group.id, group]));
      const next = byId.get(advanceQueue.current.find(id => byId.has(id)) ?? '');
      advanceQueue.current = undefined;
      if (next) {
        open({ target: { row: next.row } }, visible.indexOf(next));
        const family = shown.find(group => 'members' in group && group.members.includes(next));
        if (family) update({ expandedReports: family.id });
        return;
      }
    }
    if (!restore.current) return;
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
    else if (!editor && !draft) restore.current = 'history';
    if (view === 'rules') changeView('decisions');
    setError('');
    if (selection !== 'reuse' && 'target' in selection) {
      const { target } = selection;
      setEditor(undefined);
      update({ tab: view === 'rules' ? 'decisions' : view,
        decisionDraft: { target, revision, fields: lensDecisionFields(target, profile.name, rows) } });
    } else {
      update({ tab: view === 'rules' ? 'decisions' : view, decisionDraft: undefined });
      if (selection !== 'reuse' && 'reports' in selection) {
        setBatchFields({ model: selection.reports.name, brand: '', omitted: new Set() });
      }
      setEditor({ selection, revision });
    }
  }
  function edit(decision: LensDecision, index?: number) {
    const row = assigned.get(decision.id) ?? rows.find(r => !r.decisionId && sameReport(decision, r));
    open({ target: { decision, row } }, index);
  }
  function close() {
    update({ decisionDraft: undefined });
    setEditor(undefined); setBatchFields(undefined); setError('');
  }
  function confirmDiscard(action: () => void) {
    if (busy) return;
    if (!dirty && !batchDirty) {
      action();
      return;
    }
    discardAction.current = action;
    discardDialog.current?.showModal();
    discardDialog.current?.querySelector('button')?.focus();
  }
  function cancel() {
    confirmDiscard(() => {
      if (!restore.current && target) {
        const index = inDecisions ? visibleDecisions.findIndex(d => d.id === target.decision?.id)
          : visible.findIndex(group => group.id === targetId);
        if (index >= 0) remember(index);
      }
      close();
    });
  }
  async function saveProfile(next: LensDecision[], label: string, name: string, advance = false) {
    if (busy) return;
    setSaving(true); setError(''); update({ tab: view });
    try {
      await onChange({ ...profile, decisions: next, name }, label);
      if (selection === 'reuse') changeView('decisions');
      if (advance) advanceQueue.current = nextIds;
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

  const position = new Map(visible.map(({ id }, index) => [id, index]));
  function renderRow({ id, row, value, shortcut, specKey, missing, identify }: Group, member = false) {
    const index = position.get(id)!;
    const choice = value.lens!.choice;
    const before = applied ? previous.get(id) : undefined;
    const canDecide = personal && identify && canDecideNow(row, decisions);
    return <LensRow key={id} row={row} value={value} rules={rules.lens} shortcut={shortcut} personal={personal} member={member}
      missing={missing} editSpecs={specKey ? () => open({ specs: row }, index) : undefined}
      before={before} changed={!!before || !!choice && recent.includes(choice) ||
        !!specKey && applied && lensReceipt?.specKey === specKey}
      selected={target?.row === row || rename === value || specRow === row} disabled={busy || !!selection}
      open={expanded === id && !selection} toggle={() => update({ expanded: expanded === id ? undefined : id })}
      inspect={step => update({ step, tab: 'rules' })}
      edit={() => open({ target: { row, decision: choice } }, index)}
      rename={() => open({ rename: value }, index)}
      reviewMatch={canDecide
        ? (model, brand) => open({ target: { row, suggestion: { model, brand } } }, index) : undefined}
      keepName={canDecide ? () => decide(row, index, row.lensRaw.trim()) : undefined}
      skip={inReview && filter !== 'skipped' ? () => {
        remember(index); updateState({ skipped: new Set(skipped).add(id) });
      } : undefined} />;
  }

  const sections: Record<LensReviewView, { label: string; count?: number }> = {
    review: { label: 'Needs review', count: values ? remaining : undefined },
    all: { label: 'All groups', count: values ? groups.length : undefined },
    decisions: { label: 'Decisions', count: decisions.length },
    rules: { label: 'Lens rules' },
  };
  const scope = catalogId ? 'this catalog' : 'this snapshot';
  const summary = inRules ? 'Use the pencil to edit a rule. Toggles and deletions take effect immediately.'
    : specRow ? 'Specifications follow this lens model across camera bodies.'
    : rename ? 'Preview the effects of a global rename before saving.'
    : selection === 'reuse' ? `Choose which decisions to copy into ${scope}.`
    : target || reports ? 'Choose an identification and check which items it covers.'
    : inDecisions ? `Decisions for ${scope} · ${profile.name}`
    : !pending && values ? 'No lenses need review · Select a source to see each step'
    : inReview ? `Skip defers a group for this session. Already correct saves a decision for ${scope}.`
    : `Review for ${scope} or rename across all catalogs.`;
  return <PanelCard className="camera-review lens-review" title="Lenses" ariaLabel="Lenses"
    subtitle={summary} onEscape={selection && !busy ? cancel : undefined}
    headerRight={rename || inRules || specRow ? <span className="camera-scope"><Globe2 size={14} /> Applies to all catalogs</span>
      : selection && !target ? <span className="camera-scope">{catalogId ? 'This catalog' : 'This snapshot only'}</span>
      : <ReviewSearch label={inDecisions ? 'Search decisions' : 'Search lenses'} value={search}
          input={searchBox} filtered={changesOnly} change={text => { updateState({ search: text }); setChangedRevision(undefined); }} />}>
    {!selection && <div className="camera-controls">
      <div className="camera-views" role="group" aria-label="Lens view">
        {(Object.keys(sections) as LensReviewView[]).map(key => {
          const { label, count } = sections[key];
          return <button type="button" key={key} aria-pressed={view === key} disabled={busy}
            aria-description={key === 'review' ? 'Report rows left to review in this session.'
              : key === 'all' ? 'Report rows, including separate saved scopes.' : undefined}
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
          {changesOnly ? 'Show all' :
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
    : selection === 'reuse' ? <LensReuse profile={profile} sources={profiles.filter(p => p !== saved)} cancel={close}
        busy={busy} error={error} save={(next, label) => saveProfile(next, label, profile.name)} />
    : values && <>
      {(!selection || target) && <div className="lens-filters">
        <select className="select" aria-label="Filter lenses" value={filter} disabled={busy}
          onChange={e => { update({ filter: e.target.value }); setChangedRevision(undefined); }}>
          {Object.entries(filters[view]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <span role="status">{inDecisions ? visibleDecisions.length + ' of ' + decisions.length +
          (decisions.length === 1 ? ' decision' : ' decisions') :
          shown.length + (shown.length === 1 ? ' group · ' : ' groups · ') +
          (shown.length !== visible.length ? visible.length + ' report rows · ' : '') +
          items(visible.reduce((sum, g) => sum + g.row.count, 0))}</span>
        {!selection && inReview && deferred > 0 && <>
          <span>{remaining} left now · {deferred} skipped</span>
          {filter === 'skipped'
            ? <button type="button" className="btn btn-sm" disabled={busy}
                onClick={() => update({ skipped: new Set(), filter: 'any' })}>Restore skipped</button>
            : <button type="button" className="btn btn-sm" disabled={busy}
                onClick={() => update({ filter: 'skipped', search: '' })}>Review skipped</button>}
        </>}
        {!selection && personal && profiles.some(p => p !== saved && p.decisions.some(d => d.enabled)) &&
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
              : shown.map(entry => {
                if (!('members' in entry)) return renderRow(entry);
                const { id, name, members } = entry;
                const openReports = expandedReports === id;
                const count = members.reduce((sum, { row }) => sum + row.count, 0);
                const reportCount = new Set(members.map(({ row }) => row.lensRaw)).size;
                const canReviewReports = personal && members.some(({ pending, row }) => pending && canDecideNow(row, decisions));
                const index = position.get(members[0].id)!;
                const specs = members.find(member => member.specKey && member.missing.length > 0);
                const sharedSpecs = specs && members.every(member => member.specKey === specs.specKey);
                return <Fragment key={id}>
                  <tr className="lens-report-family" aria-current={reports?.id === id}>
                    <td>
                      <button type="button" className="btn btn-sm btn-ghost" aria-expanded={openReports}
                        aria-label={`${openReports ? 'Hide' : 'Show'} ${reportCount} focal reports for ${name} · ${members[0].row.cameraRaw}`}
                        data-lens-row={id} disabled={busy || !!selection} onClick={() => update({ expandedReports: openReports ? undefined : id })}>
                        {openReports ? <ChevronDown size={16} /> : <ChevronRight size={16} />} {name}
                      </button>
                      <small>{members[0].row.cameraRaw}</small>
                    </td>
                    <td><small>{reportCount} focal reports</small></td>
                    <td className="num" data-unit={count === 1 ? 'item' : 'items'}>{count.toLocaleString()}</td>
                    <td>
                      <div className="lens-actions">
                        {sharedSpecs && <button className="btn btn-sm btn-primary" type="button"
                          data-lens-specs={id} disabled={busy || !!selection} onClick={() => {
                            open({ specs: specs.row });
                            remember(index, true, id);
                          }}>Shared specs</button>}
                        {canReviewReports && <button className="btn btn-sm" type="button" disabled={busy || !!selection}
                          onClick={() => { open({ reports: entry }); remember(index, false, id); }}>Review reports</button>}
                        {inReview && filter !== 'skipped' && <button type="button" className="btn btn-sm btn-ghost"
                          disabled={busy || !!selection} onClick={() => {
                            remember(index, false, id);
                            update({ skipped: new Set([...skipped, ...members.map(member => member.id)]) });
                          }}>Skip reports</button>}
                      </div>
                    </td>
                  </tr>
                  {openReports && members.map(member => renderRow(member, true))}
                </Fragment>;
              })}
              {!(inDecisions ? visibleDecisions : visible).length && <tr><td colSpan={4}>
                {query || filter !== 'any' || tableView.filtered ? <>No matches. <button type="button" className="btn btn-sm"
                  onClick={() => changeView(view)}>Clear filters</button></> :
                  inDecisions ? `No decisions in ${scope}.` :
                  inReview && remaining === 0 && deferred > 0
                    ? 'All remaining groups have been skipped for this session.'
                    : <>No more groups to review.{' '}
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
        {draft && target && <LensDecisionEditor key={target.decision?.id ?? targetId}
          target={target.row ? { ...target, row: rows.find(row => lensGroupId(row) === targetId) ?? target.row } : target}
          rows={rows} profile={profile} choices={choices} fields={draft.fields}
          changeFields={changeFields}
          canAdvance={nextIds.length > 0} busy={busy} error={error} clearError={() => setError('')}
          cancel={cancel} save={saveProfile} edit={decision => confirmDiscard(() => edit(decision))} />}
        {reports && batchFields && <LensReportBatchEditor name={reports.name} members={reports.members} rows={rows} decisions={decisions}
          busy={busy} error={error} clearError={() => setError('')} cancel={cancel}
          fields={batchFields} changeFields={patch => setBatchFields({ ...batchFields, ...patch })}
          save={(next, label) => void saveProfile(next, label, profile.name)} />}
        {rename && <ExactEditor key={rename.id} field="lens" row={rename} values={values} decisions={review.decisions}
          rules={rules} selectionFilters={review.selectionFilters} checkFilterMatches={review.checkFilterMatches}
          cancel={close} commit={async (preview, repair) => { await review.save(preview.rules, repair); close(); }} />}
      </div>
    </>}
    <dialog className="import-dialog" ref={discardDialog} aria-label="Discard lens draft?"
      onKeyDown={event => event.stopPropagation()} onClose={() => { discardAction.current = undefined; }}>
      <div className="dialog-body">
        <h4>Discard lens draft?</h4>
        <p>Your changes to this lens decision are unsaved.</p>
        <div className="camera-save">
          <button type="button" className="btn" onClick={() => discardDialog.current?.close()}>Keep editing</button>
          <button type="button" className="btn btn-danger-ghost" onClick={() => {
            const action = discardAction.current;
            discardDialog.current?.close();
            action?.();
          }}>Discard draft</button>
        </div>
      </div>
    </dialog>
  </PanelCard>;
}
