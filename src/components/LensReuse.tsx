import { useEffect, useId, useMemo, useState } from 'react';
import { duckdbEngine } from '../lib/duckdbEngine';
import { copyLensDecisions, previewLensReuse, type LensReuseRow } from '../lib/lensReuse';
import { formatProcessedTimestamp } from '../lib/snapshotMeta';
import type { LensDecision, LensProfile } from '../types/photo';
import { decisionScope, outcome } from './LensDecisionEditor';
import { useReviewTable } from './ReviewTable';
import { SearchableSelectDropdown } from './SearchableSelectDropdown';
import { items, message } from './reviewLabels';
import './LensReuse.css';

interface LensReuseProps {
  profile: LensProfile;
  sources: LensProfile[];
  cancel: () => void;
  save: (decisions: LensDecision[], label: string) => void;
  busy: boolean;
  error: string;
}

function snapshotDetails(profile: LensProfile, active?: number) {
  const date = formatProcessedTimestamp(profile.scanAt);
  return [
    date === '—' ? 'Scan date unavailable' : 'Scanned ' + date,
    profile.itemCount === undefined ? undefined : items(profile.itemCount),
    active === undefined ? undefined : active.toLocaleString() + (active === 1 ? ' active decision' : ' active decisions'),
    'ID ' + profile.snapshotId.slice(0, 8),
  ].filter(Boolean).join(' · ');
}

function scanTime(profile: LensProfile) {
  return profile.scanAt ? Date.parse(profile.scanAt) : Number.MIN_SAFE_INTEGER;
}

export function LensReuse({ profile, sources, cancel, save, busy, error }: LensReuseProps) {
  const choices = useMemo(() => sources.filter(p => p.snapshotId !== profile.snapshotId)
    .map(p => ({ profile: p, active: p.decisions.filter(d => d.enabled).length }))
    .filter(choice => choice.active > 0)
    .sort((a, b) => a.profile.name.localeCompare(b.profile.name)
      || scanTime(b.profile) - scanTime(a.profile)
      || a.profile.snapshotId.localeCompare(b.profile.snapshotId)), [sources, profile.snapshotId]);
  const [sourceId, setSourceId] = useState(() => choices.length === 1 ? choices[0].profile.snapshotId : '');
  const choice = choices.find(option => option.profile.snapshotId === sourceId);
  const source = choice?.profile;
  const [attempt, setAttempt] = useState(0);
  const groupId = useId();
  const detailsId = useId();
  const sourceLabelId = useId();
  const groups = useMemo(() => [{
    id: 'snapshots', label: '',
    options: choices.map(({ profile: option, active }) => ({
      value: option.snapshotId, label: option.name, description: snapshotDetails(option, active),
    })),
  }], [choices]);
  // A new profile may only be a temporary empty object created on render.
  // Keep the selection through a failed write, but never across a new scope.
  const decisions = profile.decisions.length ? profile.decisions : null;
  const request = useMemo(() => ({ source, profile }), [source, profile.snapshotId, decisions, attempt]);
  const [result, setResult] = useState<{
    request: typeof request; rows?: LensReuseRow[]; selected: Set<string>; error?: string;
  }>();

  useEffect(() => {
    if (!request.source) return;
    let stale = false;
    previewLensReuse(duckdbEngine, request.source, request.profile).then(
      rows => { if (!stale) setResult({ request, rows, selected: new Set() }); },
      err => { if (!stale) setResult({ request, error: message(err), selected: new Set() }); },
    );
    return () => { stale = true; };
  }, [request]);

  const current = result?.request === request ? result : undefined;
  const rows = current?.rows;
  const ready = rows?.filter(r => r.status === 'Compatible') ?? [];
  const conflicts = rows?.filter(r => r.status === 'Conflict').length ?? 0;
  const selected = current?.selected ?? new Set<string>();
  const total = ready.reduce((n, r) => n + (selected.has(r.decision.id) ? r.count : 0), 0);
  const table = useReviewTable(rows ?? [], [
    { label: 'Copy' },
    { label: 'Lens decision and scope', short: 'Decision', value: r => r.decision.lensRaw,
      search: r => [outcome(r.decision), r.decision.cameraRaw, decisionScope(r.decision), r.status].join(' ') },
    { label: 'Items', value: r => r.count, num: true },
  ], { disabled: busy });
  const shown = table.visible.filter(r => r.status === 'Compatible');
  const hidden = selected.size - shown.filter(r => selected.has(r.decision.id)).length;
  const all = shown.length > 0 && shown.every(r => selected.has(r.decision.id));
  const select = (ids: Set<string>) => { if (current) setResult({ ...current, selected: ids }); };
  const copy = () => {
    if (busy || !rows || !total) return;
    const label = selected.size === 1 ? 'Copied 1 decision' : `Copied ${selected.size} decisions`;
    save(copyLensDecisions(profile.decisions, rows, selected), label);
  };

  return <div className="lens-reuse">
    <div className="lens-reuse-profiles">
      <div className="lens-reuse-source">
        <label htmlFor={sourceLabelId}>Copy from</label>
        <SearchableSelectDropdown id={sourceLabelId} autoFocus value={source?.snapshotId ?? ''}
          ariaLabel={source ? 'Copy from ' + source.name : 'Copy from'} ariaDescribedBy={choice ? detailsId : undefined}
          placeholder="Choose a snapshot" searchPlaceholder="Search snapshots…" groups={groups}
          popoverClassName="lens-reuse-source-menu" popoverWidth={420} disabled={busy || !choices.length}
          onChange={id => { table.clear(); setSourceId(id); }} />
        {choice && <small id={detailsId}>{snapshotDetails(choice.profile, choice.active)}</small>}
      </div>
      <div>Copy into<strong>{profile.name}</strong><small>{snapshotDetails(profile)}</small></div>
    </div>
    <p className="card-subtitle">Compatible decisions match recorded items here without overlapping a saved choice.
      Check the lens and body before copying. The source snapshot and existing decisions stay intact.</p>
    {!choices.length && <p role="status">No other snapshot has active lens decisions.</p>}
    {source && !current && <p role="status">Checking bodies and dates in this snapshot…</p>}
    {current?.error && <div role="alert" className="error-banner">
      Could not compare decisions. {current.error}{' '}
      <button type="button" className="btn btn-sm" onClick={() => setAttempt(n => n + 1)}>Retry</button>
    </div>}
    {rows && <>
      <div className="lens-reuse-controls">
        <span role="status">{rows.length} active · {ready.length} compatible · {conflicts} {conflicts === 1 ? 'conflict' : 'conflicts'}</span>
        <button type="button" className="btn btn-sm" disabled={busy || !shown.length}
          onClick={() => {
            const next = new Set(selected);
            for (const { decision } of shown) {
              if (all) next.delete(decision.id);
              else next.add(decision.id);
            }
            select(next);
          }}>
          {table.filtered ? all ? 'Clear visible' : 'Select visible compatible' : all ? 'Clear selection' : 'Select compatible'}
        </button>
      </div>
      <div className="table-wrap">
        <table className="data-table" aria-label="Decisions to reuse">
          {table.header}
          <tbody>{!table.visible.length && <tr><td colSpan={3}>No matching decisions.</td></tr>}
          {table.visible.map(({ decision: d, count, overlaps, status }, index) => {
            const id = groupId + '-' + index;
            const canCopy = status === 'Compatible' && !busy;
            return <tr key={d.id}>
              <td><input type="checkbox" id={id} disabled={!canCopy} checked={selected.has(d.id)}
                onChange={event => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(d.id);
                  else next.delete(d.id);
                  select(next);
                }} /></td>
              <td>
                <div className="lens-reuse-result">
                  <label htmlFor={id}>
                    {d.lensRaw} → <strong>{outcome(d)}</strong>
                    <small>{d.cameraRaw} · {decisionScope(d)}</small>
                  </label>
                  <span className="badge" data-status={status}>{status}</span>
                </div>
                {status === 'Conflict' && overlaps.map(other => <small key={other.id}>
                  Overlaps <strong>{outcome(other)}</strong> · {decisionScope(other)}
                </small>)}
              </td>
              <td className="num">{count.toLocaleString()}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </>}
    {error && <div role="alert" className="error-banner">{error}</div>}
    <div className="lens-reuse-footer">
      {!!total && <span role="status">{items(total)} selected{hidden > 0 && <> · {hidden} {hidden === 1 ? 'decision' : 'decisions'} hidden by filters</>} · Undo reverses the whole copy</span>}
      <button type="button" className="btn btn-sm" onClick={cancel} disabled={busy}>Cancel</button>
      <button type="button" className="btn btn-sm btn-primary" disabled={busy || !total} onClick={copy}>
        {busy ? 'Copying…' : `Copy selected (${selected.size})`}
      </button>
    </div>
  </div>;
}
