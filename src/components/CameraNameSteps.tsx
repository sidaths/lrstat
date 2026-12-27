import { RuleSteps, StepCards, useRevealRule, type ReviewEditors, type ReviewStep, type StepResult } from './CleanupSteps';
import { applyExactAlias, createDefaultCleanupRules } from '../lib/defaultCleanupRules';
import type { CameraValue } from '../lib/cameraPreview';
import type { FieldCleanupRules } from '../types/photo';
import { ReviewTable } from './ReviewTable';

const stages = [
  { id: 'regexes', name: 'Initial replacements',
    help: 'Run enabled patterns in order on the recorded name. The result is the text used for exact aliases.' },
  { id: 'aliases', name: 'Exact aliases',
    help: 'Use the first enabled alias matching the result of step 1. Rename in the camera list creates or updates an alias here.' },
  { id: 'database', name: 'Camera database',
    help: 'Use a database name only when no alias matched and step 1 left the name unchanged. Sensor lookup checks the recorded camera first and can use the replacement when the recorded name has no match.' },
  { id: 'postRegexes', name: 'Final formatting',
    help: 'Run enabled patterns in order after choosing a name. Charts, filters and camera brand rules use this final text.' },
] as const;

export const nameSources = {
  alias: 'Exact alias', normalized: 'Initial replacement', database: 'Camera database',
  recorded: 'As recorded', missing: 'Missing name',
};

// Rename and the alias editor write the same global rule. Compare the
// winning mapping with the bundled one, since editing can retain its ID.
const bundledAliases = createDefaultCleanupRules().camera.aliases;

export function hasGlobalRename(row: CameraValue) {
  return row.nameSource === 'alias' && applyExactAlias(row.key, bundledAliases) !== row.mid;
}

function stepResult(step: ReviewStep, row: CameraValue): StepResult {
  const recorded = row.raw.trim() || 'Unknown';
  switch (step) {
    case 'regexes':
      return { text: row.key, status: row.key !== recorded ? 'Changed' : undefined };
    case 'aliases':
      if (row.nameSource !== 'alias') return { text: 'No match' };
      return { text: row.mid, status: row.mid !== row.key ? 'Changed' : undefined };
    case 'database': {
      const text = row.databaseName;
      if (!text) return { text: 'No database name' };
      // A database match can repeat either the original or the chosen
      // spelling. Only a genuinely different alternative was overridden.
      if (text === recorded) return { text };
      if (row.nameSource === 'database') return { text, status: 'Changed' };
      return { text, status: text !== row.mid ? 'Overridden' : undefined };
    }
    case 'postRegexes':
      return { text: row.name, status: row.name !== row.mid ? 'Changed' : undefined };
  }
}

export function CameraNameSteps({ row, open }: {
  row: CameraValue; open: (step: ReviewStep) => void;
}) {
  return <div className="camera-explanation">
    <div>
      <strong>Recorded as {row.raw || 'Unknown'}</strong>
      {hasGlobalRename(row) && <span className="camera-rename-scope">
        {' · '}Global rename applies{row.key !== row.raw && <> to “{row.key}”</>} in all catalogs
      </span>}
    </div>
    <StepCards stages={stages} label={`How ${row.raw || 'Unknown'} is displayed`}
      result={step => stepResult(step, row)} open={open} />
    <p>Brand rules use the final name. Crop rules check both recorded and final names.
      For each, exact matches take priority over patterns, then the sensor database fills any gaps.</p>
  </div>;
}

export function CameraRules({ step, select, editors, rules, rows, inspected }: {
  step: ReviewStep; select: (step: ReviewStep) => void; editors: ReviewEditors;
  rules: FieldCleanupRules; rows?: CameraValue[]; inspected?: CameraValue;
}) {
  const matches = rows?.filter(row => row.databaseName).map(row => ({
    row, source: hasGlobalRename(row) ? 'Global rename' : nameSources[row.nameSource],
  }));
  const result = inspected && stepResult(step, inspected);
  const active = stages.find(s => s.id === step)!;
  const alias = inspected?.nameSource === 'alias'
    ? rules.aliases.find(a => a.enabled && a.from === inspected.key) : undefined;
  const panel = useRevealRule(step, inspected);
  return <div className="camera-rules" ref={panel}>
    <RuleSteps stages={stages} label="Camera name processing order" step={step}
      inspected={!!inspected} rules={rules} select={select} />
    <div className="camera-step-help">
      {inspected && result && <p>
        <strong>{inspected.raw || 'Unknown'} → {result.text}</strong>
        {result.status === 'Overridden' && <> · Overridden by {nameSources[inspected.nameSource].toLowerCase()}</>}
      </p>}
      {active.help}
    </div>
    {step === 'database'
      ? matches && <div className="table-wrap camera-database">
        <ReviewTable rows={matches} empty="No recorded camera has a database name." columns={[
          { label: 'Recorded', value: v => v.row.raw },
          { label: 'Database name', value: v => v.row.databaseName! },
          { label: 'Name source', value: v => v.source },
          { label: 'Displayed', value: v => v.row.name },
        ]}>
          {({ row, source }) => <tr key={row.raw} className={row === inspected ? 'camera-match' : undefined}>
            <td>{row.raw}</td><td>{row.databaseName}</td>
            <td>{source}</td><td>{row.name}<small>{source}</small></td>
          </tr>}
        </ReviewTable>
      </div>
      : step === 'postRegexes' ? editors.postRegexes
      : step === 'aliases' ? editors.aliases(alias?.id) : editors.regexes()}
  </div>;
}
