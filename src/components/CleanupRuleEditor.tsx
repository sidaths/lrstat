import { CleanupUpdated } from './CleanupUpdated';
import { useLayoutEffect, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { AliasRule, CleanupRules, FieldCleanupRules, RegexRule } from '../types/photo';
import { ruleFields, withRuleDraft, type RuleDraft } from '../lib/cleanupRuleDraft';
import { parseCropFactorValue } from '../lib/defaultCleanupRules';
import { ReviewTable } from './ReviewTable';
import './CleanupRuleEditor.css';

type Section = keyof FieldCleanupRules;
type Rule = AliasRule | RegexRule;

interface Props {
  rules: CleanupRules;
  field: keyof CleanupRules;
  section: Section;
  title: string;
  revision: number;
  highlightId?: string;
  adding: RuleDraft;
  setAdding: (value: RuleDraft) => void;
  busy: boolean;
  apply: (build: () => CleanupRules, fail: (message: string) => void) => Promise<boolean>;
}

// A trailing space in a replacement like "Camera " changes the alias key.
function displayReplacement(value: string) {
  return !value || value.trim() !== value ? JSON.stringify(value) : value;
}

function ruleText(field: keyof CleanupRules, section: Section) {
  const crop = field === 'cropFactor';
  const brand = field === 'cameraBrand' || field === 'lensBrand';
  if (section === 'aliases') {
    const heading = crop ? 'Recorded or displayed camera'
      : field === 'cameraBrand' ? 'Cleaned Camera Model' : brand ? 'Cleaned Lens' : 'From';
    return {
      heading, result: crop ? 'Crop Factor' : brand ? 'Brand' : 'To',
      from: crop ? heading : brand ? heading + ' name' : 'Name after initial replacements',
      to: crop ? 'Crop factor (e.g. 1.5, 2.73)' : brand ? 'Brand name (e.g. Tamron)' : 'Clean display name',
      add: crop ? 'Add Override' : brand ? 'Add Mapping' : 'Add Alias',
      kind: 'alias', empty: 'aliases', height: crop || field === 'cameraBrand' || field === 'country' ? 360 : 280,
    };
  }
  if (section === 'postRegexes') {
    return {
      heading: 'Pattern', result: 'Replacement',
      from: field === 'camera' ? 'Regex pattern (e.g. ^Sony Alpha\\s+)'
        : field === 'lensBrand' ? 'Regex pattern (e.g. ^SIGMA$)' : 'Regex pattern (e.g. \\s+USM$)',
      to: field === 'camera' ? 'Replacement (e.g. Sony α)'
        : field === 'lensBrand' ? 'Replacement (e.g. Sigma)' : 'Replacement (empty to strip)',
      add: 'Add Post-Regex', kind: 'post-regex', empty: 'post-cleanup regex rules', height: 200,
    };
  }
  return {
    heading: 'Pattern', result: crop ? 'Crop Factor' : brand ? 'Brand' : 'Replacement',
    from: crop ? 'Regex pattern (e.g. ^Canon EOS R)' : brand ? 'Regex pattern (e.g. ^Sigma\\b)'
      : field === 'camera' ? 'Regex pattern (e.g. ^ILCE-)'
      : field === 'country' ? 'Regex pattern (e.g. ^UK$)' : 'Regex pattern (e.g. @\\d+$)',
    to: crop ? 'Crop factor (e.g. 1.0)' : brand ? 'Brand name (e.g. Sigma)' : 'Replacement (empty to strip)',
    add: crop || brand ? 'Add Pattern' : 'Add Regex', kind: 'regex', empty: 'regex rules', height: 220,
  };
}

export function CleanupRuleEditor({
  rules, field, section, revision, title, highlightId, adding, setAdding, busy, apply,
}: Props) {
  const [issue, setIssue] = useState<{ revision: number; message: string }>();
  const error = issue?.revision === revision ? issue.message : undefined;
  const [editing, setEditing] = useState<{ original: Rule; revision: number; draft: RuleDraft }>();
  const first = useRef<HTMLInputElement>(null);
  const returnTo = useRef<HTMLButtonElement | null>(null);
  const labels = ruleText(field, section);
  const aliases = section === 'aliases';
  const original = rules[field][section] ?? [];
  // Undo, reset or import can replace the underlying rule while the form
  // is open. Never copy a stale draft onto the new version.
  const edit = editing?.revision === revision ? editing : undefined;
  const draft = edit?.draft ?? adding;
  const before = edit && ruleFields(edit.original);
  const unchanged = !!before && before.from === draft.from && before.to === draft.to;
  const incomplete = !draft.from.trim() || (aliases && !draft.to.trim());
  const rows = original.map((rule, index) => {
    const { from, to } = ruleFields(rule);
    return { rule, index, from, to: aliases ? to : displayReplacement(to) };
  });

  useLayoutEffect(() => {
    if (edit) {
      first.current?.focus();
      first.current?.select();
    }
  }, [edit?.original]);

  useLayoutEffect(() => {
    if (!edit && !busy && returnTo.current) {
      const button = returnTo.current;
      returnTo.current = null;
      (button.isConnected ? button : first.current)?.focus();
    }
  }, [edit?.original, busy]);

  function save(build: () => CleanupRules) {
    setIssue(undefined);
    return apply(build, message => setIssue({ revision, message }));
  }

  function change(next: RuleDraft) {
    if (error) setIssue(undefined);
    if (edit) setEditing({ ...edit, draft: next });
    else setAdding(next);
  }

  function cancel() {
    setIssue(undefined);
    setEditing(undefined);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || unchanged || incomplete) return;
    const saved = await save(() => withRuleDraft(rules, field, section, draft, edit?.original));
    if (!saved) return;
    if (edit) setEditing(undefined);
    else setAdding({ from: '', to: '' });
  }

  function changeRule(target: Rule, action: 'toggle' | 'delete') {
    const next = action === 'delete' ? original.filter(rule => rule !== target)
      : original.map(rule => rule === target ? { ...rule, enabled: !rule.enabled } : rule);
    void save(() => ({ ...rules, [field]: { ...rules[field], [section]: next } }));
  }

  return <div className="cleanup-rule-editor">
    {error && <div className="error-banner" role="alert">{error}</div>}
    <CleanupUpdated at={edit?.original.updatedAt} />
    <form aria-label={edit ? 'Edit rule' : 'Add rule'} onSubmit={submit}
      onKeyDown={event => {
        if (edit && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) cancel();
        }
      }}>
      <input ref={first} className="input" aria-label={labels.heading} placeholder={labels.from}
        readOnly={busy} value={draft.from} onChange={e => change({ ...draft, from: e.target.value })} />
      <input className="input" aria-label={labels.result} placeholder={labels.to}
        readOnly={busy} value={draft.to} onChange={e => change({ ...draft, to: e.target.value })} />
      <div className="rule-form-actions">
        {edit && <button type="button" className="btn btn-sm" disabled={busy} onClick={cancel}>Cancel</button>}
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || unchanged || incomplete}>
          {!edit && <Plus size={14} aria-hidden="true" />}
          {edit ? 'Save edit' : labels.add}
        </button>
      </div>
    </form>
    <div className="table-wrap" style={{ maxBlockSize: labels.height }}>
      <ReviewTable rows={rows} ordered disabled={busy || !!edit}
        empty={`No ${labels.empty} for ${title.toLowerCase()}.`}
        columns={[
          { label: 'On', value: row => row.rule.enabled ? 'Enabled' : 'Disabled',
            search: row => row.rule.enabled ? 'On' : 'Off' },
          { label: labels.heading, value: row => row.from },
          { label: labels.result, value: row => field === 'cropFactor' ? parseCropFactorValue(row.to) ?? row.to : row.to },
          { label: 'Action', num: true },
        ]}>
        {({ rule, index, from, to }) => <tr key={index + ':' + rule.id} aria-current={edit?.original === rule || undefined}
          className={highlightId === rule.id ? 'camera-match' : undefined}>
          <td>
            <input type="checkbox" checked={rule.enabled} disabled={busy || !!edit}
              aria-label={`Toggle ${labels.kind} ${from}`} onChange={() => changeRule(rule, 'toggle')} />
          </td>
          <td>{aliases ? from : <code>{from}</code>}</td>
          <td>{aliases ? <strong>{to}</strong> : <code>{to}</code>}</td>
          <td className="num">
            <div className="rule-row-actions">
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !!edit} title="Edit rule"
                aria-label={`Edit ${labels.kind} ${from}`} onClick={event => {
                  setIssue(undefined);
                  returnTo.current = event.currentTarget;
                  setEditing({ original: rule, revision, draft: ruleFields(rule) });
                }}><Pencil size={14} aria-hidden="true" /></button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !!edit} title="Delete rule"
                aria-label={`Delete ${labels.kind} ${from}`} onClick={() => changeRule(rule, 'delete')}>
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          </td>
        </tr>}
      </ReviewTable>
    </div>
  </div>;
}
