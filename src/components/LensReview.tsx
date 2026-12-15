import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Search, Undo2, X } from 'lucide-react';
import { duckdbEngine } from '../lib/duckdbEngine';
import { isMissingLens } from '../lib/lensEvidence';
import { validateLensDecisions } from '../lib/lensProfiles';
import type { LensReviewRow } from '../lib/lensReview';
import type { LensDecision, LensProfile } from '../types/photo';
import './LensReview.css';

export interface LensReviewProps {
  snapshotId: string;
  defaultName: string;
  profiles: LensProfile[];
  cleanupVersion: number;
  onChange: (profile: LensProfile) => Promise<void>;
}

type Selection =
  | { row: LensReviewRow; decision?: LensDecision }
  | { row?: LensReviewRow; decision: LensDecision }
  | 'reuse';
type Save = (decisions: LensDecision[], name: string) => void;

const sources = {
  confirmed: 'Confirmed', inferred: 'Inferred', saved: 'Saved rule',
  assigned: 'User assigned', unresolved: 'Unresolved', missing: 'Missing',
};

function dates(first?: string | null, last?: string | null) {
  if (!first && !last) return 'All dates';
  if (!first) return 'Through ' + last;
  if (!last) return 'From ' + first;
  return first === last ? first : first + ' – ' + last;
}

function outcome(d: LensDecision) {
  if (d.unresolved) return 'Leave unresolved';
  return [d.model, d.brand].filter(Boolean).join(' · ');
}

function scope(d: LensDecision) {
  return (d.body ? 'One body' : 'All bodies') + ' · ' + dates(d.from, d.to);
}

function Resolution({ row }: { row: LensReviewRow }) {
  if (row.modelSource === 'missing') return <small>{row.reason}</small>;
  if (row.brandSource === 'unresolved' && row.modelSource === 'unresolved') {
    return <div>{row.decisionId ? 'Left unresolved' : 'Model and brand unresolved'}</div>;
  }
  return <>
    <div>{row.modelSource === 'unresolved' ? 'Model unresolved' : row.model + ' · ' + sources[row.modelSource]}</div>
    <small>{row.brand === 'Unknown' ? 'Brand unresolved' : row.brand + ' · ' + sources[row.brandSource]}</small>
  </>;
}

// Only show counts for the exact scope being edited. In particular, a slower
// response for "All bodies" must never enable saving a narrower selection.
function usePreview(scopes: LensDecision[]): { counts?: number[]; error?: string } {
  const [result, setResult] = useState<{ scopes: LensDecision[]; counts?: number[]; error?: string }>();
  useEffect(() => {
    let current = true;
    duckdbEngine.previewLensDecisions(scopes).then(
      counts => { if (current) setResult({ scopes, counts }); },
      error => { if (current) setResult({ scopes, error: String(error) }); }
    );
    return () => { current = false; };
  }, [scopes]);
  return result?.scopes === scopes ? result : {};
}

function DecisionEditor({ selection, rows, profile, save }: {
  selection: Exclude<Selection, 'reuse'>;
  rows: LensReviewRow[];
  profile: LensProfile;
  save: Save;
}) {
  const { row, decision } = selection;
  const { lensRaw, cameraRaw } = decision ?? row!;
  const [id] = useState(() => decision?.id ?? crypto.randomUUID());
  const [name, setName] = useState(profile.name);
  const initialAction = decision?.brand && !decision.model ? 'brand' : 'model';
  const [action, setAction] = useState(decision?.unresolved ? 'unknown' : initialAction);
  const [model, setModel] = useState(decision?.model ?? '');
  const [brand, setBrand] = useState(decision?.brand ?? '');
  const [body, setBody] = useState(decision?.body ?? '');
  const [allBodies, setAllBodies] = useState(!!decision && !decision.body);
  const [from, setFrom] = useState(decision?.from ?? '');
  const [to, setTo] = useState(decision?.to ?? '');
  const [enabled, setEnabled] = useState(decision?.enabled ?? true);
  const scopes = useMemo(() => [{
    id, cameraRaw, lensRaw, enabled: true, body: body || undefined, from: from || undefined, to: to || undefined,
  }], [id, cameraRaw, lensRaw, body, from, to]);
  const { counts, error } = usePreview(scopes);
  const count = counts?.[0];
  const related = rows.filter(r => r.cameraRaw === cameraRaw && r.lensRaw === lensRaw);
  const bodies = new Set(related.flatMap(r => [...r.bodies.keys()]));
  if (decision?.body) bodies.add(decision.body);
  const missingSerial = bodies.has('') || bodies.has('Unknown');
  bodies.delete('');
  bodies.delete('Unknown');
  const multipleBodies = bodies.size + Number(missingSerial) > 1;
  const suggestions = row?.suggestions.filter(s => !body || s.body === body) ?? [];
  const competing = new Set(suggestions.map(s => JSON.stringify([s.model, s.brand]))).size > 1;
  const narrowScope = competing && action !== 'unknown' && count !== undefined && count >= row!.count;
  const other = profile.decisions.filter(d => d.id !== id);
  const knownBrand = rows.find(r => r.model === model.trim() &&
    (r.brandSource === 'confirmed' || r.brandSource === 'inferred'))?.brand;
  const draft: LensDecision = {
    ...scopes[0], enabled,
    model: action === 'model' ? model.trim() : undefined,
    brand: action !== 'unknown' ? brand.trim() || undefined : undefined,
    unresolved: action === 'unknown' || undefined,
  };
  const canSave = (!enabled || (!!count && !narrowScope && (!multipleBodies || body || allBodies))) && !!name.trim();

  return <form className="lens-form" onSubmit={e => {
    e.preventDefault();
    if (canSave) save([...other, draft], name.trim());
  }}>
    <div className="lens-evidence">
      <strong>{lensRaw}</strong>
      <small>{cameraRaw}{row && <> · {row.mount} · {row.count.toLocaleString()} items in this group</>}</small>
      {row && <>
        <Resolution row={row} />
        <small>{row.reason}</small>
      </>}
    </div>
    {!!suggestions.length && <div className="lens-form-group">
      <strong>{multipleBodies && !body ? 'Possible matches by body' : 'Possible matches on the same body'}</strong>
      {suggestions.map(s => (
        <button type="button" className="btn lens-suggestion" key={JSON.stringify([s.body, s.model, s.brand])}
          onClick={() => {
            if (multipleBodies) { setBody(s.body); setAllBodies(false); }
            setAction('model');
            setModel(s.model);
            setBrand(s.brand);
          }}>
          <span>{s.model}<small>{s.brand} · {s.count.toLocaleString()} other items
            {multipleBodies && ' · Body ' + s.body}
            {s.firstDate && ' · ' + dates(s.firstDate, s.lastDate)}</small></span>
          <span>Use match</span>
        </button>
      ))}
    </div>}
    <div className="lens-form-group">
      <div className="segmented" role="group" aria-label="Decision">
        {Object.entries({ model: 'Assign model', brand: 'Assign brand only', unknown: 'Leave unresolved' })
          .map(([key, label]) => <button key={key} type="button" aria-pressed={action === key}
            onClick={() => setAction(key)}>{label}</button>)}
      </div>
      <div className="lens-fields lens-names">
        {action === 'model' && <label>Lens model
          <input className="input" required value={model} onChange={e => setModel(e.target.value)} />
        </label>}
        {action !== 'unknown' && <label>Lens brand{action === 'model' && ' (optional)'}
          <input className="input" required={action === 'brand'} value={brand} onChange={e => setBrand(e.target.value)} />
        </label>}
      </div>
      {action === 'unknown' && <small>Keep the reported description and prevent automatic identification.</small>}
      {action === 'brand' && <small>Keep the model from the catalog and cleanup rules.</small>}
      {action === 'model' && knownBrand && brand.trim() && knownBrand.toLowerCase() !== brand.trim().toLowerCase() &&
        <small role="status">This model is also listed as {knownBrand}. Saving will use {brand.trim()} for this group.</small>}
    </div>
    <div className="lens-form-group">
      <strong>Scope in this snapshot</strong>
      <div className="lens-fields">
        <label>Camera body
          <select className="select" value={body} onChange={e => { setBody(e.target.value); setAllBodies(false); }}>
            <option value="">All bodies</option>
            {[...bodies].map(serial => <option key={serial} value={serial}>{serial}</option>)}
          </select>
        </label>
        <label>From<input type="date" className="input" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></label>
        <label>Through<input type="date" className="input" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></label>
      </div>
      <small>{bodies.size} recorded body {bodies.size === 1 ? 'serial' : 'serials'}{missingSerial && ' · Missing serials included in all bodies'}
        {row?.firstDate && ' · ' + dates(row.firstDate, row.lastDate)}</small>
      {multipleBodies && !body && <label className="lens-inline">
        <input type="checkbox" checked={allBodies} onChange={e => setAllBodies(e.target.checked)} />
        Apply to all bodies with this camera and description
      </label>}
      {narrowScope && <small>Several lenses match. Narrow the body or dates, or leave this group unresolved.</small>}
      {related.some(r => r.decisionId && r.decisionId !== id) &&
        <small>Other decisions cover this lens and camera. Choose a different body or date range to avoid overlap.</small>}
    </div>
    <label>Profile name<input className="input" required value={name} onChange={e => setName(e.target.value)} /></label>
    {decision && <label className="lens-inline">
      <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Enable decision
    </label>}
    <div className={error ? 'error-banner' : 'lens-impact'} role="status">
      {error || (count === undefined ? 'Checking scope…' :
        <>{count.toLocaleString()} matching items across this snapshot · {enabled ? outcome(draft) || 'Awaiting decision' : 'Disabled'}</>)}
    </div>
    <div className="lens-actions">
      {decision && <button type="button" className="btn btn-danger-ghost" onClick={() => save(other, profile.name)}>Delete decision</button>}
      <button className="btn btn-primary" disabled={!canSave}>Save decision</button>
    </div>
  </form>;
}

function ReuseProfile({ choices, profile, save }: { choices: LensProfile[]; profile: LensProfile; save: Save }) {
  const [sourceId, setSourceId] = useState(choices[0].snapshotId);
  const [selected, setSelected] = useState<string[]>([]);
  const source = choices.find(p => p.snapshotId === sourceId) ?? choices[0];
  const active = useMemo(() => source.decisions.filter(d => d.enabled), [source]);
  const { counts, error } = usePreview(active);
  const additions = active.filter((d, i) => counts?.[i] && selected.includes(d.id));
  return <div className="lens-form">
    <label>Copy from
      <select className="select" value={sourceId} onChange={e => { setSourceId(e.target.value); setSelected([]); }}>
        {choices.map(p => <option key={p.snapshotId} value={p.snapshotId}>{p.name} · {p.snapshotId.slice(0, 8)}</option>)}
      </select>
    </label>
    <p>Choose active decisions to copy to <strong>{profile.name}</strong>. Existing decisions stay in place.</p>
    {!counts ? <p role="status">{error || 'Checking matches…'}</p> :
      <div className="lens-form-group">
        {active.map((d, i) => <label key={d.id} className="lens-inline">
          <input type="checkbox" disabled={!counts[i]} checked={selected.includes(d.id)} onChange={e =>
            setSelected(e.target.checked ? [...selected, d.id] : selected.filter(id => id !== d.id))} />
          <span>{d.cameraRaw} · {d.lensRaw} → {outcome(d)}
            <small>{scope(d)} · {counts[i].toLocaleString()} matching items</small>
          </span>
        </label>)}
      </div>}
    <div className="lens-actions">
      <button className="btn btn-primary" disabled={!counts || !additions.length} onClick={() => save([
        ...profile.decisions, ...additions.map(d => ({ ...d, id: crypto.randomUUID() })),
      ], profile.name)}>Copy selected ({additions.length})</button>
    </div>
  </div>;
}

function outside(e: PointerEvent<HTMLDialogElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

export function LensReview({ snapshotId, defaultName, profiles, cleanupVersion, onChange }: LensReviewProps) {
  const currentProfile = profiles.find(p => p.snapshotId === snapshotId);
  const profile = currentProfile ?? { snapshotId, name: defaultName, decisions: [] };
  const choices = profiles.filter(p => p.snapshotId !== snapshotId && p.decisions.some(d => d.enabled));
  const [rows, setRows] = useState<LensReviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('review');
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<Selection>();
  // An imported workspace can replace the profile without changing the
  // snapshot. An undo from the previous workspace must never overwrite it.
  const [change, setChange] = useState<{ before: LensProfile; after?: LensDecision[] }>();
  const undo = change && change.after === currentProfile?.decisions ? change.before : undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    duckdbEngine.queryLensReview().then(
      data => { if (current) { setRows(data); setLoading(false); } },
      err => { if (current) { setError(String(err)); setRows([]); setLoading(false); } }
    );
    return () => { current = false; };
  }, [cleanupVersion, snapshotId]);

  const save = async (decisions: LensDecision[], name: string, revert = false) => {
    setError('');
    setBusy(true);
    try {
      validateLensDecisions(decisions);
      await onChange({ snapshotId, name, decisions });
      setChange(revert ? undefined : { before: profile, after: decisions.length ? decisions : undefined });
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const open = (next: Selection) => {
    setError('');
    setSelection(next);
    dialog.current?.showModal();
  };
  const pending = rows.filter(r => !r.decisionId && !isMissingLens(r.lensRaw)
    && [r.modelSource, r.brandSource].some(s => s === 'saved' || s === 'unresolved'));
  const matches = (...values: (string | undefined)[]) =>
    values.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const visible = (view === 'review' ? pending : rows).filter(r => matches(r.cameraRaw, r.lensRaw, r.model, r.brand));
  const saved = profile.decisions.filter(d => matches(d.cameraRaw, d.lensRaw, d.model, d.brand));
  const editing = selection && selection !== 'reuse' && selection.decision;
  const tabs = {
    review: 'Needs review (' + pending.length + ')',
    decisions: 'Decisions (' + profile.decisions.length + ')',
    all: 'All groups',
  };

  return <section className="card lens-review" aria-label="Lens review">
    <div className="lens-toolbar">
      <div>
        <h2 className="card-title">Lens review</h2>
        <p className="card-subtitle">{profile.name} · All items in this snapshot, regardless of filters</p>
      </div>
      <div className="lens-actions">
        {undo && <button className="btn btn-sm" disabled={busy || loading} onClick={() => void save(undo.decisions, undo.name, true)}>
          <Undo2 size={14} aria-hidden="true" /> Undo
        </button>}
        {choices.length > 0 && <button className="btn btn-sm" disabled={!snapshotId || busy || loading} onClick={() => open('reuse')}>Reuse profile</button>}
      </div>
    </div>
    <div className="lens-toolbar">
      <div className="segmented" role="group" aria-label="Lens groups">
        {Object.entries(tabs)
          .map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>)}
      </div>
      <label className="filter-field"><Search size={14} aria-hidden="true" />
        <input type="text" aria-label="Search lens groups" placeholder="Search lens or camera…" value={query} onChange={e => setQuery(e.target.value)} />
      </label>
    </div>
    {!snapshotId && <p className="card-subtitle">This browser cannot identify the snapshot. Lens decisions are unavailable.</p>}
    {!selection && error && <p className="error-banner" role="alert">{error}</p>}
    <div className="table-wrap" aria-busy={loading}>
      <table className="data-table">
        <thead><tr>
          <th>Reported lens and camera</th><th>{view === 'decisions' ? 'Decision and scope' : 'Current identification'}</th>
          <th className="num">Items</th><th className="num">Action</th>
        </tr></thead>
        <tbody>
          {view === 'decisions' ? saved.map(d => {
            const row = rows.find(r => r.decisionId === d.id);
            return <tr key={d.id}>
              <td>{d.lensRaw}<small>{d.cameraRaw}</small></td>
              <td>{outcome(d)} {!d.enabled && <span className="badge">Disabled</span>}<small>{scope(d)}</small></td>
              <td className="num">{(row?.count ?? 0).toLocaleString()}</td>
              <td className="num"><button className="btn btn-sm" disabled={busy || loading} onClick={() => open({ row, decision: d })}>Edit</button></td>
            </tr>;
          }) : visible.map(r => {
            const decision = profile.decisions.find(d => r.decisionId === d.id);
            return <tr key={JSON.stringify([r.cameraRaw, r.lensRaw, r.decisionId])}>
              <td>{r.lensRaw}<small>{r.cameraRaw} · {r.mount}</small></td>
              <td><Resolution row={r} />
                {r.suggestions.length > 0 && <small className="lens-match">{r.suggestions.length === 1
                  ? 'Possible match · ' + r.suggestions[0].model : 'Several possible matches'}</small>}
              </td>
              <td className="num">{r.count.toLocaleString()}</td>
              <td className="num">{r.cameraRaw.trim() && !isMissingLens(r.lensRaw) &&
                <button className="btn btn-sm" disabled={!snapshotId || busy || loading} onClick={() => open({ row: r, decision })}>
                  {decision ? 'Edit' : 'Review'}
                </button>}</td>
            </tr>;
          })}
          {!(view === 'decisions' ? saved.length : visible.length) &&
            <tr><td colSpan={4}>{loading ? 'Loading lenses…' : 'No matching groups.'}</td></tr>}
        </tbody>
      </table>
    </div>
    <dialog ref={dialog} className="import-dialog lens-dialog" aria-labelledby="lens-review-title"
      {...({ closedby: busy ? 'none' : 'any' } as Record<string, string>)}
      onCancel={e => { if (busy) e.preventDefault(); }}
      onClose={() => { setSelection(undefined); setError(''); }}
      onPointerDown={e => { pressedOutside.current = !('closedBy' in HTMLDialogElement.prototype) && outside(e); }}
      onPointerUp={e => { if (!busy && pressedOutside.current && outside(e)) e.currentTarget.close(); }}>
      <div className="dialog-body">
        <div className="dialog-header">
          <h1 id="lens-review-title">{selection === 'reuse' ? 'Reuse lens profile' : editing ? 'Edit decision' : 'Review lens'}</h1>
          <button className="btn btn-ghost" disabled={busy} aria-label="Close lens review" onClick={() => dialog.current?.close()}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <fieldset disabled={busy} onChange={() => setError('')}>
          {selection === 'reuse' ? choices.length > 0 && <ReuseProfile choices={choices} profile={profile} save={save} /> :
            selection && <DecisionEditor selection={selection} rows={rows} profile={profile} save={save} />}
        </fieldset>
        {error && <p className="error-banner" role="alert">{error}</p>}
      </div>
    </dialog>
  </section>;
}
