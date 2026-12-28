import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { duckdbEngine } from '../lib/duckdbEngine';
import { sameDecision } from '../lib/lensReuse';
import { lensScopesOverlap } from '../lib/lensProfiles';
import { bodyOptions, competingModels } from '../lib/lensQueue';
import { isMissingLens } from '../lib/lensEvidence';
import type { LensReviewRow } from '../lib/lensReview';
import type { LensDecision, LensProfile } from '../types/photo';
import { LensChoices, type useLensChoices } from './LensChoices';
import { items, message } from './reviewLabels';

export type DecisionTarget =
  | { row: LensReviewRow; decision?: LensDecision; suggestion?: { model: string; brand?: string } }
  | { row?: LensReviewRow; decision: LensDecision; suggestion?: never };

export function outcome(d: LensDecision) {
  if (d.unresolved) return 'Left unresolved';
  if (!d.model) return 'Brand only · ' + d.brand;
  return [d.model, d.brand].filter(Boolean).join(' · ');
}

export function dates(from?: string | null, to?: string | null) {
  if (!from && !to) return 'All dates';
  if (!from) return 'Through ' + to;
  if (!to) return 'From ' + from;
  return from === to ? from : from + ' – ' + to;
}

export function decisionScope(d: LensDecision) {
  return (d.body || 'All bodies') + ' · ' + dates(d.from, d.to);
}

export function lensDecisionFields({ row, decision, suggestion }: DecisionTarget, profileName: string, rows: LensReviewRow[]) {
  return {
    name: profileName,
    action: decision?.unresolved ? 'unresolved' : decision?.brand && !decision.model ? 'brand' : 'model',
    model: decision?.model ?? suggestion?.model ?? '',
    brand: decision?.brand ?? suggestion?.brand ?? '',
    body: decision ? decision.body ?? '' : bodyOptions(row!, rows).single ?? '',
    from: decision?.from ?? '',
    to: decision?.to ?? '',
    enabled: decision?.enabled ?? true,
  };
}

export type LensDecisionFields = ReturnType<typeof lensDecisionFields>;

type DecisionProps = {
  target: DecisionTarget;
  rows: LensReviewRow[];
  profile: LensProfile;
  choices: ReturnType<typeof useLensChoices>;
  busy: boolean;
  error: string;
  clearError: () => void;
  cancel: () => void;
  fields: LensDecisionFields;
  changeFields: (patch: Partial<LensDecisionFields>) => void;
  canAdvance: boolean;
  save: (decisions: LensDecision[], label: string, name: string, advance?: boolean) => void;
  edit: (d: LensDecision) => void;
};

export function LensDecisionEditor({ target: { row, decision }, profile, choices, rows, busy,
  error, clearError, fields, changeFields, canAdvance, save, edit, cancel }: DecisionProps) {
  const { cameraRaw, lensRaw } = decision ?? row!;
  const { total, single, known } = bodyOptions({ cameraRaw, lensRaw }, rows);
  const [id] = useState(() => decision?.id ?? crypto.randomUUID());
  const { name, action, model, brand, body, from, to, enabled } = fields;
  const [scopeOpen, setScopeOpen] = useState(!!(from || to));
  const form = useRef<HTMLFormElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);

  // A previous response (even for the same scope after an intervening
  // edit) cannot authorize a save while the new count is pending.
  const scope = useMemo(() => ({
    id, cameraRaw, lensRaw, body: body || undefined, from: from || undefined, to: to || undefined, enabled: true,
  }), [id, cameraRaw, lensRaw, body, from, to]);
  const [result, setResult] = useState<{ scope: typeof scope; count?: number; error?: string }>();
  const reversed = !!from && !!to && to < from;
  useEffect(() => {
    if (reversed) return;
    let current = true;
    duckdbEngine.previewLensDecisions([scope]).then(
      ([count]) => { if (current) setResult({ scope, count }); },
      err => { if (current) setResult({ scope, error: message(err) }); },
    );
    return () => { current = false; };
  }, [scope, reversed]);
  const preview = result?.scope === scope ? result : undefined;
  const count = preview?.count;
  const other = profile.decisions.filter(d => d.id !== id);
  const conflict = enabled && !reversed && other.find(d => d.enabled && lensScopesOverlap(d, scope));
  const narrow = enabled && action !== 'unresolved' && row && competingModels(row, body) && count === total;
  const draft: LensDecision = {
    ...scope, enabled,
    model: action === 'model' ? model.trim() : undefined,
    brand: action !== 'unresolved' ? brand.trim() || undefined : undefined,
    unresolved: action === 'unresolved' || undefined,
  };
  const invalidModel = action === 'model' && isMissingLens(model);
  const invalidBrand = (action === 'brand' || !!draft.brand) && isMissingLens(brand);
  const unchanged = decision && name.trim() === profile.name && sameDecision(decision, draft);
  const canSave = !busy && !unchanged && !invalidModel && !invalidBrand && name.trim() &&
    !reversed && !conflict && !narrow && (!enabled || !!count);
  const problem = error || (reversed ? 'The end date must follow the start date or be the same day.' : preview?.error);
  const canChooseBody = known.length > 0 && (!single || !!decision && decision.body !== single);
  const missing = total - known.reduce((n, [, value]) => n + value, 0);

  useLayoutEffect(() => {
    form.current?.scrollIntoView({ block: 'nearest' });
    const field = form.current?.querySelector<HTMLInputElement>('[role="combobox"]') ??
      form.current?.querySelector<HTMLElement>('select, [aria-pressed="true"]');
    field?.focus({ preventScroll: true });
    const pane = form.current?.querySelector('.camera-editor-body');
    if (!pane) return;
    // The footer stays visible. Reflowing the picker or scope on a
    // smaller screen can put the active field underneath it.
    const reveal = () => {
      const active = document.activeElement;
      if (active && pane.contains(active)) active.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('resize', reveal);
    window.visualViewport?.addEventListener('resize', reveal);
    return () => {
      window.removeEventListener('resize', reveal);
      window.visualViewport?.removeEventListener('resize', reveal);
    };
  }, []);
  useLayoutEffect(() => {
    if (problem) form.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest' });
  }, [problem]);

  return <form className="camera-editor lens-assignment" ref={form} aria-label={profile.catalogId ? 'Catalog decision' : 'Snapshot decision'} onChange={clearError}
    onSubmit={e => {
      e.preventDefault();
      if (!canSave) return;
      const next = decision ? profile.decisions.map(d => d.id === id ? draft : d) : [...other, draft];
      const label = !enabled ? 'Disabled ' + lensRaw : outcome(draft) + ' · ' + items(count!);
      save(next, label, name.trim(), !!nextButton.current && (e.nativeEvent as SubmitEvent).submitter === nextButton.current);
    }}>
    <div className="lens-editor-back">
      <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={cancel}>Back to lenses</button>
    </div>
    <div className="camera-editor-body">
      <div>
        <h4>{lensRaw}</h4>
        <small>{[cameraRaw, row?.mount, row && dates(row.firstDate, row.lastDate)].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="lens-scope-summary">
        <strong>{decisionScope(scope)}</strong>
        <button className="btn btn-sm" type="button" aria-expanded={scopeOpen}
          onClick={() => setScopeOpen(!scopeOpen)}>{scopeOpen ? 'Hide scope' : 'Edit scope'}</button>
      </div>
      {scopeOpen && <div className="lens-scope-fields">
        {canChooseBody && <label>Camera body
          <select className="select" disabled={busy} value={body} onChange={e => changeFields({ body: e.target.value })}>
            <option value="">All bodies ({total.toLocaleString()})</option>
            {known.map(([serial, n]) => <option key={serial} value={serial}>{serial} ({n.toLocaleString()})</option>)}
            {decision?.body && !known.some(([s]) => s === decision.body) &&
              <option value={decision.body}>{decision.body} (0)</option>}
          </select>
        </label>}
        {canChooseBody && <small>Body labels are recorded camera serials. Counts cover all dates.
          {missing > 0 && <> All bodies includes {items(missing)} without a serial.</>}</small>}
        <div className="lens-dates">
          <label>From<input className="input" type="date" value={from} disabled={busy} onChange={e => changeFields({ from: e.target.value })} /></label>
          <label>Through<input className="input" type="date" value={to} disabled={busy} onChange={e => changeFields({ to: e.target.value })} /></label>
        </div>
        <small>Both dates are inclusive. A date limit excludes undated items.</small>
      </div>}
      {conflict && <div className="lens-scope-warning" role="status">
        Overlaps {outcome(conflict)} · {decisionScope(conflict)}.
        <div><button className="btn btn-sm" type="button" disabled={busy} onClick={() => setScopeOpen(true)}>Narrow scope</button>{' '}
          <button className="btn btn-sm" type="button" disabled={busy} onClick={() => edit(conflict)}>Edit existing</button></div>
      </div>}
      {narrow && <div className="lens-scope-warning">Several lenses match. Choose a narrower body or date range, or leave this group unresolved.</div>}
      <div className="segmented" role="group" aria-label="Decision type">
        {Object.entries({ model: 'Assign model', brand: 'Brand only', unresolved: 'Leave unresolved' })
          .map(([value, title]) => <button key={value} type="button" aria-pressed={action === value}
            disabled={busy} onClick={() => { clearError(); changeFields({ action: value }); }}>{title}</button>)}
      </div>
      {action === 'unresolved'
        ? <p>Show the recorded description with an unknown brand. This saves a decision and stops further prompts for this scope.</p>
        : <LensChoices choices={choices} row={row} body={body} model={model} brand={brand} brandOnly={action === 'brand'}
            onModel={v => { clearError(); changeFields({ model: v }); }}
            onBrand={v => { clearError(); changeFields({ brand: v }); }} disabled={busy} />}
      {invalidModel && model.trim() && <small>Enter a model or choose Leave unresolved.</small>}
      {invalidBrand && brand.trim() && <small>Enter a brand or choose Leave unresolved.</small>}
      <details>
        <summary>Profile · {name}</summary>
        <label>Profile name<input className="input" required disabled={busy} value={name}
          onChange={e => changeFields({ name: e.target.value })} /></label>
      </details>
      {decision && <label><input type="checkbox" checked={enabled} disabled={busy}
        onChange={e => changeFields({ enabled: e.target.checked })} /> Enable decision</label>}
    </div>
    <div className="lens-footer">
      {problem && <p role="alert" className="error-banner">{problem}</p>}
      <p className="camera-impact" role="status">{!enabled ? 'This decision will be disabled.' : reversed ? 'Invalid date range' :
        count === undefined ? 'Checking scope…' : <><strong>{items(count)} of {total.toLocaleString()}</strong> in this snapshot
        {count < total && <> · {items(total - count)} outside this scope</>}</>}</p>
      <div className="camera-save">
        {decision && <button type="button" className="btn btn-sm btn-danger-ghost" disabled={busy}
          onClick={() => save(other, 'Deleted ' + lensRaw, profile.name)}>Delete decision</button>}
        <button type="button" className="btn" disabled={busy} onClick={cancel}>Cancel</button>
        <button className="btn btn-primary" disabled={!canSave}>Save decision</button>
        {canAdvance && <button ref={nextButton} className="btn btn-primary" disabled={!canSave}>Save and next</button>}
      </div>
    </div>
  </form>;
}
