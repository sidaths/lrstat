import { ChevronDown } from 'lucide-react';
import { canRenameCountry, countryMapRows } from '../lib/countryPreview';
import { reviewCrop, type ReviewField, type ReviewRow } from '../lib/cleanupReview';
import { applyExactAlias, createDefaultCleanupRules } from '../lib/defaultCleanupRules';
import { isMissingLens } from '../lib/lensEvidence';
import type { FieldCleanupRules } from '../types/photo';
import { hasGlobalRename } from './CameraNameSteps';
import {
  RuleSteps, StepCards, useRevealRule, type ReviewEditors, type ReviewStep, type ReviewStage, type RowActions, type StepResult,
} from './CleanupSteps';
import { crop, lensScope, reviewLabels, source } from './reviewLabels';
import { ReviewTable } from './ReviewTable';

type Field = Exclude<ReviewField, 'camera' | 'lens'>;
const defaults = createDefaultCleanupRules();
const patterns: ReviewStage = {
  id: 'regexes', name: 'Fallback patterns',
  help: 'Use the first matching case-insensitive pattern when no exact mapping matches.',
};
const sensors: ReviewStage = {
  id: 'database', name: 'Sensor database',
  help: 'Fill gaps using sensor data for the recorded camera, then its cleaned name.',
};
const stages: Record<Field, ReviewStage[]> = {
  country: [
    { id: 'regexes', name: 'Initial replacements',
      help: 'Apply enabled patterns in order to the stored country. The snapshot can include countries inferred from GPS.' },
    { id: 'aliases', name: 'Exact aliases',
      help: 'Use the first enabled alias after replacements. Missing countries are excluded. Renaming leaves GPS coordinates intact.' },
    { id: 'database', name: 'Map regions',
      help: 'The map shades one region for all its names. Lists and filters keep the displayed names.' },
  ],
  cameraBrand: [
    { id: 'aliases', name: 'Exact mappings',
      help: 'Map the displayed camera name to a brand. All recorded cameras sharing that name use the same mapping.' },
    patterns, sensors,
  ],
  cropFactor: [
    { id: 'aliases', name: 'Exact overrides',
      help: 'Match either the recorded or displayed camera name. The first enabled match wins, even when both names have rules.' },
    { ...patterns, help: 'Check the recorded and displayed names against each pattern in order. The first valid match wins.' },
    sensors,
  ],
  lensBrand: [
    { id: 'aliases', name: 'Exact mappings',
      help: 'Map a cleaned lens model to a brand across catalogs. A brand assigned in Lenses takes priority in this snapshot.' },
    patterns,
    { id: 'database', name: 'Lens identification',
      help: 'LRStat also checks the lens description and camera. Use Lenses to edit decisions for one snapshot, body or date range.' },
    { id: 'postRegexes', name: 'Final formatting',
      help: 'Apply replacements in order to the identified brand. Skip unknown brands and brands assigned in Lenses.' },
  ],
};

interface Explanation {
  source: string;
  global?: boolean;
  aliasId?: string;
  patternId?: string;
  aliases: StepResult;
  regexes: StepResult;
  database: StepResult;
  postRegexes: StepResult;
}

const noMatch = { text: 'No match' };

function explain(field: Field, row: ReviewRow, rules: FieldCleanupRules): Explanation {
  const { raw, key, name, camera, lens } = row;
  if (field === 'country') {
    const alias = canRenameCountry(row) && rules.aliases.find(a => a.enabled && a.from === key);
    const replaced = key !== (raw.trim() || 'Unknown');
    const global = !!alias && applyExactAlias(key, defaults.country.aliases) !== name;
    return {
      source: global ? 'Global rename' : alias ? 'Exact alias' : replaced ? 'Initial replacement'
        : canRenameCountry(row) ? 'As recorded' : 'Missing country',
      global, aliasId: alias ? alias.id : undefined,
      aliases: alias ? { text: name, status: name !== key ? 'Changed' : undefined } : noMatch,
      regexes: { text: key, status: replaced ? 'Changed' : undefined },
      database: row.mapRegion ? { text: row.mapRegion } : noMatch, postRegexes: noMatch,
    };
  }

  const factor = field === 'cropFactor';
  const evidence = lens?.evidence;
  const resolved = lens?.beforeFormatting ?? name;
  const formatted = resolved !== name;
  const aliasId = factor ? camera!.cropAliasId : camera?.brandAliasId ?? evidence?.aliasId;
  const alias = rules.aliases.find(a => a.id === aliasId);
  const pattern = factor ? camera!.cropPattern : camera?.brandPattern ?? evidence?.pattern;
  const patternId = factor ? camera!.cropPatternId : camera?.brandPatternId ?? evidence?.patternId;
  const fallback = factor ? camera!.databaseCrop : camera?.databaseBrand ?? evidence?.fallback;
  const personal = evidence?.winner === 'decision';
  const exactWins = !!alias && (!evidence || evidence.winner === 'alias');
  const patternWins = evidence ? evidence.winner === 'pattern' : !exactWins && pattern != null;
  const global = exactWins && applyExactAlias(alias.from, defaults[field].aliases) !== alias.to;
  const source = personal ? 'Snapshot decision' : global ? (factor ? 'Global override' : 'Global mapping')
    : exactWins ? 'Exact mapping' : patternWins ? 'Fallback pattern' : evidence
      ? evidence.winner === 'unknown' ? 'Unresolved' : 'Lens identification'
      : fallback != null ? 'Sensor DB' : 'Unmatched';

  function candidate(value: string | number | null | undefined, won: boolean): StepResult {
    if (value == null) return noMatch;
    const text = factor ? reviewCrop(Number(value)) + '×' : String(value);
    const differs = factor ? Number(value) !== camera!.crop : value !== resolved;
    return { text, status: won ? 'Changed' : differs ? 'Overridden' : undefined };
  }

  return {
    source, global, aliasId: alias?.id, patternId: patternId ?? undefined,
    aliases: candidate(factor && alias ? camera!.crop : alias?.to, exactWins),
    regexes: candidate(pattern, patternWins),
    database: lens && !exactWins && !patternWins
      ? { text: resolved, status: personal || resolved !== 'Unknown' ? 'Changed' : undefined }
      : candidate(fallback, !exactWins && !patternWins),
    postRegexes: { text: name, status: formatted ? 'Changed' : undefined },
  };
}

export function mappingSubject(field: Field, row: ReviewRow) {
  if (field === 'country') return !row.raw.trim() || /^unknown$/i.test(row.raw.trim()) ? 'Missing country' : row.raw;
  return row.camera?.name ?? row.lens!.chartName;
}

function sourceLabel(details: Explanation) {
  return details.source + (details.postRegexes.status ? ' + formatting' : '');
}

export function mappingSource(field: Field, row: ReviewRow, rules: FieldCleanupRules) {
  return sourceLabel(explain(field, row, rules));
}

function result(field: Field, row: ReviewRow) {
  return field === 'cropFactor' ? crop(row.camera!) : row.name;
}

function explanationText(field: Field, row: ReviewRow) {
  if (field === 'country') return 'Replacements run before exact aliases. Country names do not change GPS coordinates.';
  if (field === 'lensBrand') return row.lens!.reason + '. Snapshot decisions take priority over global brand rules.';
  return stages[field][0].help;
}

export function MappingRow({ field, rules, row, before, editing, disabled, open, toggle, inspect, rename }: RowActions & {
  field: Field; rules: FieldCleanupRules; row: ReviewRow; before?: ReviewRow;
}) {
  const details = explain(field, row, rules);
  const labels = reviewLabels[field];
  const title = mappingSubject(field, row);
  const scope = lensScope(row);
  const raw = field !== 'country' && (row.camera?.name ?? row.lens?.model) !== row.raw && row.raw;
  const canEdit = field === 'country' ? canRenameCountry(row) : !!row.raw.trim() && row.key !== 'Unknown' &&
    !(row.lens && (isMissingLens(row.raw) || row.lens.evidence.winner === 'decision'));
  const current = result(field, row);
  const old = before && result(field, before);
  const oldSource = field === 'cropFactor' && before?.camera && before.camera.source !== row.camera?.source
    ? source[before.camera.source] : '';
  const renamed = row.camera && hasGlobalRename(row.camera);
  const matchKey = field === 'cropFactor' ? row.camera!.cropKey : row.key;
  const origin = <small className="camera-origin">
    <button type="button" aria-expanded={open} disabled={disabled} onClick={toggle}
      className={details.global ? 'camera-global-rename' : undefined}
      aria-label={`Why this ${labels.label.toLowerCase()} for ${row.raw || title}?`}>
      {sourceLabel(details)}<ChevronDown size={13} aria-hidden="true" />
    </button>
    {row.mapRegion && row.mapRegion !== current && <span> · Maps to {row.mapRegion}</span>}
  </small>;
  const displayed = <>
    {old && (old !== current || oldSource) &&
      <span className="camera-prior">{[old, oldSource].filter(Boolean).join(' · ')} → </span>}
    <strong>{current}</strong>
  </>;
  return <>
    <tr className={before ? 'camera-changed' : undefined} aria-current={editing} data-expanded={open || undefined}>
      <td>
        {before && <span className="camera-change-label">Last edit</span>}
        {before && mappingSubject(field, before) !== title && <span className="camera-prior">{mappingSubject(field, before)} → </span>}
        {title}
        {(raw || scope || renamed) && <small>
          {[raw, scope].filter(Boolean).join(' · ')}
          {renamed && <span className="camera-rename-scope">{raw && ' · '}Global rename</span>}
        </small>}
        <div className="camera-compact">{(old || current !== title) && displayed}{origin}</div>
      </td>
      <td>{displayed}{origin}</td>
      <td className="num">{row.count.toLocaleString()}</td>
      <td className="num">{canEdit ?
        <button type="button" className="btn btn-sm" aria-label={`${labels.action} ${row.raw}${scope ? ' · ' + scope : ''}`}
          data-review-id={row.id} disabled={disabled} onClick={rename}>
          {field === 'cropFactor' ? 'Override' : labels.action}
        </button> : row.lens?.evidence.winner === 'decision'
          ? <span title="Edit this snapshot decision in Lenses">In Lenses</span> : '—'}</td>
    </tr>
    {open && <tr><td colSpan={4}><div className="camera-explanation">
      <div>
        <strong>Recorded as {row.raw || 'Unknown'}</strong>
        {details.global && <span className="camera-rename-scope">
          {' · '}{details.source} applies{matchKey !== row.raw && <> to “{matchKey}”</>} in all catalogs
        </span>}
      </div>
      <StepCards stages={stages[field]} label={`How ${title} is displayed`}
        result={id => details[id]} open={inspect} />
      <p>{explanationText(field, row)}</p>
    </div></td></tr>}
  </>;
}

export function MappingRules({ field, rules, step, select, editors, rows, inspected }: {
  field: Field; rules: FieldCleanupRules; step: ReviewStep; select: (step: ReviewStep) => void;
  editors: ReviewEditors; rows?: ReviewRow[]; inspected?: ReviewRow;
}) {
  const active = stages[field].find(s => s.id === step)!;
  const details = inspected && explain(field, inspected, rules);
  const panel = useRevealRule(step, inspected);
  const matches = step === 'database' && field !== 'country' && rows?.map(row => {
    const info = explain(field, row, rules);
    return { row, source: sourceLabel(info), evidence: row.lens?.reason ?? info.database.text, displayed: result(field, row) };
  });
  return <div className="camera-rules" ref={panel}>
    <RuleSteps stages={stages[field]} label={reviewLabels[field].title + ' processing order'}
      step={step} inspected={!!inspected} rules={rules} select={select} />
    <div className="camera-step-help">
      {inspected && details && <p>
        <strong>{field === 'country' && step === 'database' ? inspected.name : inspected.raw || 'Unknown'} → {details[step].text}</strong>
        {details[step].status === 'Overridden' && <> · Overridden by {details.source.toLowerCase()}</>}
      </p>}
      {active.help}
    </div>
    {step === 'aliases' ? editors.aliases(details?.aliasId) : step === 'regexes' ? editors.regexes(details?.patternId)
      : step === 'postRegexes' ? editors.postRegexes
      : field === 'country' ? <div className="table-wrap country-map-regions">
        <ReviewTable ariaLabel="Country map regions" rows={countryMapRows()} columns={[
          { label: 'Map region', value: r => r.region },
          { label: 'Alternate names', value: r => r.names },
        ]}>
          {({ region, names }) => <tr key={region} className={region === inspected?.mapRegion ? 'camera-match' : undefined}>
            <td>{region}</td><td>{names || '—'}</td>
          </tr>}
        </ReviewTable>
      </div>
      : matches && <div className="table-wrap camera-database">
        <ReviewTable rows={matches} columns={[
          { label: 'Recorded', value: v => v.row.raw || 'Unknown', search: v => lensScope(v.row) },
          { label: field === 'lensBrand' ? 'Evidence' : 'Sensor database',
            value: v => field === 'cropFactor' ? reviewCrop(v.row.camera!.databaseCrop) : v.evidence,
            search: v => v.evidence },
          { label: 'Source', value: v => v.source },
          { label: 'Displayed', value: v => field === 'cropFactor' ? reviewCrop(v.row.camera!.crop) : v.displayed,
            search: v => v.displayed },
        ]}>
          {({ row, source, evidence, displayed }) =>
            <tr key={row.id} className={row === inspected ? 'camera-match' : undefined}>
              <td>{row.raw || 'Unknown'}{row.lens && <small>{lensScope(row)}</small>}</td>
              <td>{evidence}</td><td>{source}</td><td>{displayed}<small>{source}</small></td>
            </tr>}
        </ReviewTable>
      </div>}
  </div>;
}
