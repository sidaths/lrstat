import { useEffect, useId, useMemo, useState } from 'react';
import { duckdbEngine } from '../lib/duckdbEngine';
import { copyLensDecisions, previewLensReuse, type LensReuseRow } from '../lib/lensReuse';
import type { LensDecision, LensProfile } from '../types/photo';
import { decisionScope, outcome } from './LensDecisionEditor';
import { useReviewTable } from './ReviewTable';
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

function profileName(profile: LensProfile) {
  return profile.name + ' · ' + profile.snapshotId.slice(0, 8);
}

export function LensReuse({ profile, sources, cancel, save, busy, error }: LensReuseProps) {
  const choices = sources.filter(p => p.snapshotId !== profile.snapshotId && p.decisions.some(d => d.enabled));
  const [sourceId, setSourceId] = useState(() => choices.length === 1 ? choices[0].snapshotId : '');
  const source = choices.find(p => p.snapshotId === sourceId);
  const [attempt, setAttempt] = useState(0);
  const groupId = useId();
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
      <label>Copy from
        <select autoFocus className="select" value={source?.snapshotId ?? ''} disabled={busy || !choices.length}
          onChange={e => { table.clear(); setSourceId(e.target.value); }}>
          {!source && <option value="" disabled>Choose a snapshot</option>}
          {choices.map(p => <option key={p.snapshotId} value={p.snapshotId}>{profileName(p)}</option>)}
        </select>
      </label>
      <div>Copy into<strong>{profileName(profile)}</strong></div>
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
