import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CleanupRules, LensDecision } from '../types/photo';
import type { CameraValue } from '../lib/cameraPreview';
import { previewReview, type ReviewField, type ReviewPreview, type ReviewRow } from '../lib/cleanupReview';
import { editableAlias } from '../lib/defaultCleanupRules';
import { duckdbEngine } from '../lib/duckdbEngine';
import { crop, items, lensScope, message, reviewLabels, source } from './reviewLabels';

function Comparison({ before, after, field, multiple }: {
  before: ReviewRow; after: ReviewRow; field: ReviewField; multiple: boolean;
}) {
  const factor = (v: CameraValue) => [crop(v), source[v.source]].filter(Boolean).join(' · ');
  const fields = field === 'camera' ? [
    ['Name', before.name, after.name],
    ['Brand', before.camera!.brand, after.camera!.brand],
    ['Crop factor', factor(before.camera!), factor(after.camera!)],
    ['Mount', before.camera!.mount, after.camera!.mount],
    ['Type', before.camera!.type, after.camera!.type],
  ] : field === 'cropFactor' ? [
    ['Crop factor', factor(before.camera!), factor(after.camera!)],
  ] : field === 'lens' ? [
    ['Name', before.lens!.model, after.lens!.model],
    ['Brand', before.lens!.brand, after.lens!.brand],
    ['Chart label', before.name, after.name],
  ] : field === 'lensBrand' ? [
    ['Brand', before.name, after.name],
    ['Chart label', before.lens!.chartName, after.lens!.chartName],
  ] : [[field === 'country' ? 'Name' : 'Brand', before.name, after.name]];
  return <div className="camera-comparison">
    {multiple && <strong>{[before.raw, lensScope(before), items(before.count)].filter(Boolean).join(' · ')}</strong>}
    {field === 'lens' && before.lens?.choice && <small>
      {before.lens.choice.unresolved ? 'Kept unresolved' : before.lens.choice.model
        ? 'Snapshot decision keeps the model' : 'Snapshot decision keeps the brand'}
    </small>}
    {fields.map(([label, from, to]) =>
      (from !== to || label === 'Name' || label === 'Brand' || label === 'Crop factor') &&
      <div key={label}><span>{label}</span>
        <span>{from === to ? from : <>{from} → <b>{to}</b></>}</span>
      </div>)}
  </div>;
}

interface EditorProps {
  rules: CleanupRules;
  field: ReviewField;
  decisions: readonly LensDecision[];
  values: ReviewRow[];
  row: ReviewRow;
  cancel: () => void;
  commit: (preview: ReviewPreview) => Promise<void>;
}

export function ExactEditor({ field, rules, decisions, values, row, cancel, commit }: EditorProps) {
  const labels = reviewLabels[field];
  const isName = field === 'camera' || field === 'country' || field === 'lens';
  const [key, setKey] = useState(row.key);
  const existing = editableAlias(rules[field], key);
  const initial = existing?.enabled ? existing.to : field === 'lensBrand'
    ? row.lens!.beforeFormatting : row.lensName?.mid ?? row.name;
  const [name, setName] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const [approved, setApproved] = useState<ReviewPreview>();
  // Object identity also invalidates an earlier request if the user types
  // A, B, then A again while a query is still running.
  const request = useMemo(() => ({ field, rules, values, decisions, key, name: name.trim() }),
    [field, rules, values, decisions, key, name]);
  const [result, setResult] = useState<{
    request: typeof request; preview?: ReviewPreview; error?: string;
  }>();
  const edited = !!request.name && request.name !== initial;

  useEffect(() => {
    if (!edited) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      previewReview(duckdbEngine, request.field, request.rules, request.values,
        request.decisions, request.key, request.name).then(
        preview => { if (!stale) setResult({ request, preview }); },
        error => { if (!stale) setResult({ request, error: message(error) }); }
      );
    }, 180);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [request, edited]);

  const current = result?.request === request ? result : undefined;
  const preview = current?.preview;
  const merged = preview?.merged.reduce((n, v) => n + v.count, 0) ?? 0;
  const canSave = preview && preview.changed > 0 && (!preview.willMerge || approved === preview) && !saving;
  const error = failure || current?.error;
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    // The preview can grow after focus has already moved to the text box.
    form.current?.scrollIntoView({ block: 'nearest' });
    if (error) form.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest' });
  }, [preview, error]);
  return <form ref={form} className="camera-editor" aria-label={isName ? 'Rename ' + labels.one : labels.action}
    onSubmit={async event => {
      event.preventDefault();
      if (!canSave || !preview) return;
      setSaving(true);
      setFailure('');
      try { await commit(preview); }
      catch (err) { setFailure(message(err)); setSaving(false); }
    }}>
    <div className="camera-editor-body">
      <div>
        <h4>{labels.action}{isName ? ' ' : ' for '}{row.raw}</h4>
        <p className="card-subtitle">{[
          row.camera?.type, row.camera?.mount, lensScope(row), items(row.count),
        ].filter(Boolean).join(' · ')}</p>
      </div>
      {field === 'cropFactor' && row.camera!.name !== 'Unknown' && row.camera!.name.trim() !== row.key &&
        <label>Match camera
          <select className="input" value={key} disabled={saving}
            onChange={event => {
              const key = event.target.value;
              const next = editableAlias(rules[field], key);
              // Switching the match must not copy an existing override
              // onto another camera without an explicit edit.
              if (name === initial) setName(next?.enabled ? next.to : row.name);
              setKey(key);
              setFailure('');
            }}>
            <option value={row.key}>Recorded · {row.key}</option>
            <option value={row.camera!.name.trim()}>Displayed · {row.camera!.name}</option>
          </select>
        </label>}
      {(row.raw !== key || existing || field !== 'camera') && <div>
        <span className="card-subtitle">{isName ? 'Exact match after initial replacements' :
          field === 'cropFactor' ? 'Exact override for' : 'Matches every model named'} </span>
        <code>{key}</code>
        {existing && <p className="card-subtitle">
          {existing.enabled ? 'Updates the existing rule' : 'Re-enables and updates the disabled rule'} for {existing.to}.
        </p>}
        {field === 'lens' && <p className="card-subtitle">Includes every camera with this match. Snapshot decisions keep their assigned fields.</p>}
        {field === 'country' && <p className="card-subtitle">Use a map country name to keep its shading. GPS coordinates stay unchanged.</p>}
        {field === 'lensBrand' && <p className="card-subtitle">
          {rules.lensBrand.postRegexes?.some(rx => rx.enabled) && 'Final formatting runs after this mapping. '}
          Snapshot decisions keep their assigned brands.
        </p>}
      </div>}
      <label>{labels.label}
        <input autoFocus className="input" value={name} required disabled={saving}
          onFocus={event => event.target.select()}
          onChange={event => { setName(event.target.value); setFailure(''); }} />
      </label>
      <div className="camera-impact" role="status">
        {!edited ? `Enter a new ${labels.label.toLowerCase()} to preview this snapshot.` :
          !current ? 'Checking the whole snapshot…' : preview && <>
            <strong>{items(preview.changed)} would change in this snapshot</strong>
            {preview.matched !== preview.changed && <> · {items(preview.matched)} matched</>}
            {preview.changed === 0 && <p>The final values are unchanged. Check the rules and their order.</p>}
          </>}
      </div>
      {preview && <>
        {preview.changes.map(change =>
          <Comparison key={change.before.id} {...change} field={field} multiple={preview.changes.length > 1} />)}
        {preview.willMerge && <div className="camera-merge">
          <strong>{merged
            ? `${items(merged)} already ${merged === 1 ? 'uses' : 'use'} ${preview.merged[0].name}.`
            : 'These entries will share one display name.'}</strong>
          {(field === 'camera' || field === 'lens' || preview.merged.length > 1 || preview.merged[0]?.raw !== preview.merged[0]?.name) &&
            preview.merged.map(v => <p key={v.id}>{v.raw}{v.lens && <> · {lensScope(v)}</>}
            {v.camera && <> · {v.camera.brand} · {crop(v.camera)} {source[v.camera.source]}</>} · {items(v.count)}
          </p>)}
          <p>{field === 'country'
            ? 'The country map, charts and filters will group these countries together.'
            : field === 'lens' ? 'Charts and filters will group these lenses together. Recorded reports stay separate.'
            : 'Charts and filters will group these cameras together. Recorded names stay separate.'}</p>
          <label><input type="checkbox" checked={approved === preview}
            onChange={event => setApproved(event.target.checked ? preview : undefined)} /> Merge these names</label>
        </div>}
      </>}
      {error && <p role="alert" className="error-banner">{error}</p>}
    </div>
    <div className="camera-save">
      <button className="btn" type="button" disabled={saving} onClick={cancel}>Cancel</button>
      <button className="btn btn-primary" disabled={!canSave}>{saving ? 'Saving…' : 'Save global ' + labels.edit.toLowerCase()}</button>
    </div>
  </form>;
}
