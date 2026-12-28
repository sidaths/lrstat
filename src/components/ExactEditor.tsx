import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CleanupRules, LensDecision } from '../types/photo';
import {
  planRenameFilterCheck, StaleRenameFilterCheck, type CleanupSelectionFilters, type FilterRepair,
  type RenameFilterCounts, type RenameFilterPlan,
} from '../lib/cleanupFilterImpact';
import type { CameraValue } from '../lib/cameraPreview';
import { previewReview, type ReviewField, type ReviewPreview, type ReviewRow } from '../lib/cleanupReview';
import { editableAlias } from '../lib/defaultCleanupRules';
import { duckdbEngine } from '../lib/duckdbEngine';
import { filterKey } from '../lib/urlState';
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
  selectionFilters: CleanupSelectionFilters;
  field: ReviewField;
  decisions: readonly LensDecision[];
  values: ReviewRow[];
  row: ReviewRow;
  cancel: () => void;
  commit: (preview: ReviewPreview, repair?: FilterRepair) => Promise<void>;
  checkFilterMatches: (rules: CleanupRules, plan: RenameFilterPlan) => Promise<RenameFilterCounts[]>;
}

export function ExactEditor({ field, rules, decisions, values, row, selectionFilters, cancel, commit, checkFilterMatches }: EditorProps) {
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
  const [checked, setChecked] = useState<{ plan: RenameFilterPlan; counts?: RenameFilterCounts[]; error?: string }>();
  const [updateActive, setUpdateActive] = useState<RenameFilterPlan>();
  const [updateSaved, setUpdateSaved] = useState<RenameFilterPlan>();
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
  const { active, saved } = selectionFilters;
  const plan = useMemo(() => preview && planRenameFilterCheck(field, preview, { active, saved }), [field, preview, active, saved]);
  const filterCheck = checked?.plan === plan ? checked : undefined;
  const activeScope = plan?.scopes.find(scope => !scope.saved);
  const savedScopes = plan?.scopes.filter(scope => scope.saved) ?? [];
  const eligible = plan?.scopes.flatMap((scope, i) => filterCheck?.counts?.[i].repaired === undefined ? [] : [scope]) ?? [];
  const activeRepair = eligible.find(scope => !scope.saved)?.repair;
  const savedRepairs = eligible.flatMap(scope => scope.saved && scope.repair ? [{
    id: scope.saved.id, name: scope.saved.name, before: scope.saved.filterKey,
    after: filterKey({ ...scope.filters, ...scope.repair.after }),
  }] : []);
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
      const repair: FilterRepair | undefined = plan?.mapping && {
        mapping: plan.mapping,
        active: updateActive === plan ? activeRepair : undefined,
        activeFilterKey: updateActive === plan && activeRepair ? filterKey(active) : undefined,
        saved: updateSaved === plan ? savedRepairs : [],
      };
      try { await commit(preview, repair && (repair.active || repair.saved.length) ? repair : undefined); }
      catch (err) {
        if (err instanceof StaleRenameFilterCheck) {
          setChecked(undefined);
          setUpdateActive(undefined);
          setUpdateSaved(undefined);
        }
        setFailure(message(err));
        setSaving(false);
      }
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
        {field === 'country' && <p className="card-subtitle">Recognized names shade their map region automatically. GPS coordinates stay unchanged.</p>}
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
      {plan && plan.scopes.length > 0 &&
        <div className="camera-merge" aria-label="Filter matches">
          <strong>This change can affect matching items.</strong>
          {activeScope && <p>Current filters include {activeScope.labels.join(', ')}.</p>}
          {savedScopes.length > 0 && <p>Saved selections affected include {savedScopes.map(scope => scope.saved!.name).join(', ')}.</p>}
          {!filterCheck?.counts && <button type="button" className="btn" disabled={saving || (!!filterCheck && !filterCheck.error)}
            onClick={async () => {
              if (!preview) return;
              setFailure('');
              setChecked({ plan });
              try {
                const counts = await checkFilterMatches(preview.rules, plan);
                setChecked(previous => previous?.plan === plan ? { plan, counts } : previous);
              } catch (error) {
                setChecked(previous => previous?.plan === plan ? { plan, error: message(error) } : previous);
              }
            }}>{filterCheck && !filterCheck.error ? 'Checking filter matches…' : 'Check filter matches'}</button>}
          {filterCheck?.error && <p role="alert">{filterCheck.error}</p>}
          {filterCheck?.counts && <>
            <p role="status">Matching items in this snapshot</p>
            <ul>{plan.scopes.map((scope, i) => {
              const { before, after, repaired } = filterCheck.counts![i];
              return <li key={scope.saved?.id ?? 'active'}>
                <strong>{scope.saved ? `“${scope.saved.name}”` : 'Current filters'}</strong> · {scope.labels.join(', ')}
                <div>{before.toLocaleString()} before · {after.toLocaleString()} after rename
                  {repaired !== undefined ? ` · ${repaired.toLocaleString()} with repair` : ' · Review these filter names individually'}
                </div>
              </li>;
            })}</ul>
            {eligible.length > 0 && plan.mapping && <p>Replace “{plan.mapping.from}” with “{plan.mapping.to}” to keep the same matching items.</p>}
            {activeRepair && <label>
              <input type="checkbox" disabled={saving} checked={updateActive === plan}
                onChange={event => setUpdateActive(event.target.checked ? plan : undefined)} /> Update current filters
            </label>}
            {savedRepairs.length > 0 && <label>
              <input type="checkbox" disabled={saving} checked={updateSaved === plan}
                onChange={event => setUpdateSaved(event.target.checked ? plan : undefined)} /> Update saved filters for {savedRepairs.map(repair => `“${repair.name}”`).join(', ')}
            </label>}
          </>}
        </div>}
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
