import { ChevronDown } from 'lucide-react';
import { applyExactAlias, createDefaultCleanupRules } from '../lib/defaultCleanupRules';
import type { ReviewRow } from '../lib/cleanupReview';
import type { FieldCleanupRules } from '../types/photo';
import { RuleSteps, StepCards, useRevealRule, type ReviewEditors, type ReviewStage, type ReviewStep, type StepResult } from './CleanupSteps';
import { lensScope } from './reviewLabels';
import { ReviewTable } from './ReviewTable';

const stages: ReviewStage[] = [
  { id: 'regexes', name: 'Initial replacements', help: 'Apply enabled patterns in order to the recorded lens description.' },
  { id: 'aliases', name: 'Exact aliases', help: 'Rename uses the text after initial replacements. Every camera with the same match uses this rule.' },
  { id: 'postRegexes', name: 'Final formatting', help: 'Apply patterns after the alias and before identifying the model and brand.' },
  { id: 'database', name: 'Identification', help: 'Check model and brand evidence, then apply the snapshot decision. Matching chart names may include a brand suffix.' },
];
const defaults = createDefaultCleanupRules().lens.aliases;

function explanation(row: ReviewRow, rules: FieldCleanupRules) {
  const { key, mid, model } = row.lensName!;
  const lens = row.lens!;
  const alias = rules.aliases.find(a => a.enabled && a.from === key);
  const custom = !!alias && applyExactAlias(key, defaults) !== mid;
  const protectedModel = !!(lens.choice?.model || lens.choice?.unresolved);
  const global = custom && !protectedModel;
  const overridden = protectedModel && model !== lens.model;
  const source = protectedModel ? 'Snapshot decision' : global ? 'Global rename' : alias ? 'Exact alias'
    : lens.model !== model ? 'Lens identification' : model !== mid ? 'Final formatting'
    : row.raw.trim() !== key ? 'Initial replacement' : 'As recorded';
  function result(step: ReviewStep): StepResult {
    switch (step) {
      case 'regexes':
        return { text: key, status: key !== (row.raw.trim() || 'Unknown') ? 'Changed' : undefined };
      case 'aliases':
        return alias ? { text: mid, status: mid === key ? undefined : overridden ? 'Overridden' : 'Changed' }
          : { text: 'No match' };
      case 'postRegexes':
        return { text: model, status: mid === model ? undefined : overridden ? 'Overridden' : 'Changed' };
      case 'database':
        return { text: row.name, status: row.name !== model ? 'Changed' : undefined };
    }
  }
  return { source, global, alias, result };
}

export function lensNameSource(row: ReviewRow, rules: FieldCleanupRules) {
  return explanation(row, rules).source;
}

export function LensSource({ row, rules, open, toggle, disabled }: {
  row: ReviewRow; rules: FieldCleanupRules; open: boolean; toggle: () => void; disabled: boolean;
}) {
  const { source, global } = explanation(row, rules);
  return <small className="camera-origin">
    <button type="button" aria-expanded={open} disabled={disabled} onClick={toggle}
      aria-label={'Why this name for ' + row.raw + ' · ' + lensScope(row) + '?'}
      className={global ? 'camera-global-rename' : undefined}>
      {source}<ChevronDown size={13} aria-hidden="true" />
    </button>
  </small>;
}

export function LensNameSteps({ row, rules, inspect }: {
  row: ReviewRow; rules: FieldCleanupRules; inspect: (step: ReviewStep) => void;
}) {
  const { global, result } = explanation(row, rules);
  return <div className="camera-explanation">
    <div>
      <strong>Recorded as {row.raw || 'Unknown'}</strong>
      {global && <span className="camera-rename-scope"> · Global rename applies to “{row.key}” in all catalogs</span>}
    </div>
    <StepCards stages={stages} label={'How ' + row.raw + ' is displayed'} result={result} open={inspect} />
    <p>{row.lens!.reason} · Brand {row.lens!.brand} · Chart label {row.name}</p>
  </div>;
}

export function LensRules({ rules, editors, step, select, rows, inspected }: {
  rules: FieldCleanupRules; editors: ReviewEditors; step: ReviewStep;
  select: (step: ReviewStep) => void; rows?: ReviewRow[]; inspected?: ReviewRow;
}) {
  const panel = useRevealRule(step, inspected);
  const detail = inspected && explanation(inspected, rules);
  return <div className="camera-rules" ref={panel}>
    <RuleSteps stages={stages} label="Lens name processing order" step={step}
      inspected={!!inspected} rules={rules} select={select} />
    <div className="camera-step-help">
      {detail && inspected && <p><strong>{inspected.raw} → {detail.result(step).text}</strong>
        {detail.result(step).status === 'Overridden' && ' · Overridden by a snapshot decision'}</p>}
      {stages.find(s => s.id === step)!.help}
    </div>
    {step === 'database' ? rows && <div className="table-wrap camera-database">
      <ReviewTable rows={rows} columns={[
        { label: 'Recorded', value: row => row.raw || 'Unknown', search: lensScope },
        { label: 'Evidence', value: row => row.lens!.reason },
        { label: 'Brand', value: row => row.lens!.brand },
        { label: 'Chart label', value: row => row.name },
      ]}>
        {row => <tr key={row.id} className={row === inspected ? 'camera-match' : undefined}>
          <td>{row.raw || 'Unknown'}<small>{lensScope(row)}</small></td>
          <td>{row.lens!.reason}</td><td>{row.lens!.brand}</td>
          <td>{row.name}<small>{row.lens!.brand}</small></td>
        </tr>}
      </ReviewTable>
    </div> : step === 'aliases' ? editors.aliases(detail?.alias?.id) :
      step === 'regexes' ? editors.regexes() : editors.postRegexes}
  </div>;
}
