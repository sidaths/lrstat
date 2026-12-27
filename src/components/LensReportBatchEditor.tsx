import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { duckdbEngine } from '../lib/duckdbEngine';
import { isMissingLens } from '../lib/lensEvidence';
import { bodyOptions, canDecideNow, lensGroupId, sameReport } from '../lib/lensQueue';
import type { LensReviewRow } from '../lib/lensReview';
import type { LensDecision } from '../types/photo';
import { decisionScope } from './LensDecisionEditor';
import { items, message } from './reviewLabels';

type Member = { row: LensReviewRow; pending: boolean; identify: boolean; shortcut?: { model?: string; brand?: string } };

export type LensBatchFields = { model: string; brand: string; omitted: ReadonlySet<string> };

export function LensReportBatchEditor({ name, members, rows, decisions, busy, error, clearError, cancel, save,
  fields, changeFields }: {
  name: string; members: readonly Member[]; rows: LensReviewRow[]; decisions: LensDecision[];
  busy: boolean; error: string; clearError: () => void; cancel: () => void;
  save: (decisions: LensDecision[], label: string) => void;
  fields: LensBatchFields; changeFields: (patch: Partial<LensBatchFields>) => void;
}) {
  const { model, brand, omitted } = fields;
  const modelInput = useRef<HTMLInputElement>(null);
  const candidates = useMemo(() => members.map(member => {
    const { row, pending } = member;
    const existing = decisions.find(d => d.enabled && (d.id === row.decisionId || sameReport(d, row)));
    const reason = existing ? 'Existing decision · ' + decisionScope(existing)
      : !pending ? 'Already identified'
      : !canDecideNow(row, decisions) ? 'Ambiguous identification · Review individually' : undefined;
    const scope = reason ? undefined : {
      id: crypto.randomUUID(), enabled: true, cameraRaw: row.cameraRaw, lensRaw: row.lensRaw,
      body: bodyOptions(row, rows).single,
    };
    return { member, reason, scope };
  }), [members, rows, decisions]);
  const scopes = useMemo(() => candidates.flatMap(c => c.scope ? [c.scope] : []), [candidates]);
  const [result, setResult] = useState<{ scopes: typeof scopes; counts?: number[]; error?: string }>();
  const preview = result?.scopes === scopes ? result : undefined;

  useEffect(() => {
    if (!scopes.length) return;
    let current = true;
    duckdbEngine.previewLensDecisions(scopes).then(
      counts => { if (current) setResult({ scopes, counts }); },
      err => { if (current) setResult({ scopes, error: message(err) }); },
    );
    return () => { current = false; };
  }, [scopes]);
  useLayoutEffect(() => {
    modelInput.current?.closest('form')?.scrollIntoView({ block: 'nearest' });
    modelInput.current?.focus({ preventScroll: true });
  }, []);

  const counts = new Map(scopes.map((scope, index) => [scope.id, preview?.counts?.[index]]));
  const reviewed = candidates.map(({ member, reason, scope }) => {
    const { row, shortcut } = member;
    const count = scope ? counts.get(scope.id) : undefined;
    const incompatible = row.suggestions.length > 0 && (
      shortcut?.model !== model.trim() || !!brand.trim() && shortcut?.brand !== brand.trim()
    );
    const renamed = !member.identify && (row.model !== model.trim() || !!brand.trim() && brand.trim() !== row.maker);
    const problem = reason ?? (incompatible ? 'Conflicting or partial same-body evidence · Review individually'
      : renamed ? 'Different from the current identification · Review individually'
      : count !== undefined && count !== row.count ? 'Scope differs from this report · Review individually' : undefined);
    const available = !!scope && !problem && count === row.count;
    const id = lensGroupId(row);
    return { row, scope, id, problem, available, selected: available && !omitted.has(id) };
  });
  const selected = reviewed.flatMap(r => r.selected ? [r] : []);
  const count = selected.reduce((n, r) => n + r.row.count, 0);
  const valid = !busy && selected.length > 0 && !isMissingLens(model) && (!brand.trim() || !isMissingLens(brand));
  return <form className="camera-editor lens-assignment" aria-label="Focal report decisions" onChange={clearError} onSubmit={e => {
    e.preventDefault();
    if (!valid) return;
    const edits = selected.map(({ scope }) => ({ ...scope!, model: model.trim(), brand: brand.trim() || undefined }));
    save([...decisions, ...edits], 'Lens decisions · ' + model.trim() + ' · ' + items(count));
  }}>
    <div className="lens-editor-back">
      <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={cancel}>Back to lenses</button>
    </div>
    <div className="camera-editor-body">
      <h4>{name}</h4>
      <p>Assign one model to the selected reports. Each keeps its recorded lens, camera and scope.</p>
      {members.some(member => member.pending && !member.identify) &&
        <p>Confirming a model leaves its missing specifications in Needs review.</p>}
      <label>Lens model<input ref={modelInput} className="input" required value={model} disabled={busy}
        onChange={e => changeFields({ model: e.target.value })} /></label>
      <label>Lens brand (optional)<input className="input" value={brand} disabled={busy}
        onChange={e => changeFields({ brand: e.target.value })} /></label>
      <ul className="lens-batch-members">
        {reviewed.map(({ row, scope, id, selected, available, problem }) => <li key={id}>
          <label>
            <input type="checkbox" checked={selected} disabled={busy || !available} onChange={e => {
              const next = new Set(omitted);
              if (e.target.checked) next.delete(id);
              else next.add(id);
              changeFields({ omitted: next });
            }} />
            <span><strong>{row.lensRaw}</strong>
              <small>{items(row.count)}{scope && ' · ' + decisionScope(scope)}</small>
              {problem && <small>{problem}</small>}
            </span>
          </label>
        </li>)}
      </ul>
    </div>
    <div className="lens-footer">
      {(error || preview?.error) && <p className="error-banner" role="alert">{error || preview?.error}</p>}
      <p className="camera-impact" role="status">
        {scopes.length > 0 && !preview ? 'Checking scopes…'
          : <><strong>{items(count)}</strong> across {selected.length} {selected.length === 1 ? 'report' : 'reports'}</>}
      </p>
      <div className="camera-save">
        <button type="button" className="btn" disabled={busy} onClick={cancel}>Cancel</button>
        <button className="btn btn-primary" disabled={!valid}>Save decisions</button>
      </div>
    </div>
  </form>;
}
