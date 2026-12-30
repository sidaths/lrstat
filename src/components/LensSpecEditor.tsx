import { CleanupUpdated } from './CleanupUpdated';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { LensReviewRow } from '../lib/lensReview';
import { validateLensSpecOverride, type LensSpecOverride } from '../lib/lensSpecOverrides';
import { items, message } from './reviewLabels';
import './LensSpecEditor.css';

type Props = {
  row: LensReviewRow;
  current?: LensSpecOverride;
  affectedCount: number;
  cameraCount: number;
  busy: boolean;
  onSave: (value: LensSpecOverride | null) => Promise<void>;
  onCancel: () => void;
};

type PairMode = 'automatic' | 'single' | 'range';
type PairDraft = { mode: PairMode; first: string; last: string };
type Pair = [number, number];

const focalFields = {
  legend: 'Focal length', single: 'Fixed focal length', range: 'Zoom range',
  fixed: 'Focal length (mm)', wide: 'Wide focal length (mm)', tele: 'Telephoto focal length (mm)',
  example: '50', wideExample: '24', teleExample: '70',
};
const apertureFields = {
  legend: 'Rated maximum aperture', single: 'Constant', range: 'Variable',
  fixed: 'Rated maximum aperture (f-number)', wide: 'Wide maximum aperture (f-number)',
  tele: 'Telephoto maximum aperture (f-number)', example: '2.8', wideExample: '3.5', teleExample: '5.6',
};

function pairDraft(pair?: Pair): PairDraft {
  if (!pair) return { mode: 'automatic', first: '', last: '' };
  const [first, last] = pair;
  return { mode: first === last ? 'single' : 'range', first: String(first), last: String(last) };
}

function readPair({ mode, first, last }: PairDraft, equalError: string): Pair | undefined {
  if (mode === 'automatic') return undefined;
  const start = Number(first);
  if (mode === 'single') return [start, start];
  const end = Number(last);
  if (start === end) throw new Error(equalError);
  return [start, end];
}

function samePair({ mode, first, last }: PairDraft, pair?: Pair): boolean {
  if (mode === 'automatic' || !pair) return mode === 'automatic' && !pair;
  const [start, end] = pair;
  return mode === (start === end ? 'single' : 'range') &&
    start === Number(first) && (mode === 'single' || end === Number(last));
}

function statusLabel(automatic: boolean, hasOverride: boolean, changed: boolean, value?: string, source = 'Inferred') {
  if (!automatic) return hasOverride && !changed ? 'Saved override' : 'Manual entry';
  if (hasOverride) return 'Automatic value recalculated on save';
  return value ? `${value} · ${source}` : 'Missing';
}

function formatPair(first?: number | null, last?: number | null) {
  return first == null || last == null ? undefined : first === last ? `${first}` : `${first}–${last}`;
}

function PairFields({ fields, draft, change, hint, busy }: {
  fields: typeof focalFields;
  draft: PairDraft;
  change: (value: PairDraft) => void;
  hint: string;
  busy: boolean;
}) {
  const id = useId();
  const range = draft.mode === 'range';
  return <fieldset className="lens-spec-field" disabled={busy}>
    <legend>{fields.legend}</legend>
    <small id={id}>{hint}</small>
    <select className="select" aria-label={fields.legend + ' mode'} aria-describedby={id} value={draft.mode}
      onChange={e => change({ ...draft, mode: e.target.value as PairMode })}>
      <option value="automatic">Automatic</option>
      <option value="single">{fields.single}</option>
      <option value="range">{fields.range}</option>
    </select>
    {draft.mode !== 'automatic' && <div className={'lens-spec-numbers' + (range ? ' is-range' : '')}>
      <label>{range ? fields.wide : fields.fixed}
        <input className="input" type="number" step="any" inputMode="decimal" required value={draft.first}
          placeholder={range ? fields.wideExample : fields.example} onChange={e => change({ ...draft, first: e.target.value })} />
      </label>
      {range && <label>{fields.tele}
        <input className="input" type="number" step="any" inputMode="decimal" required value={draft.last}
          placeholder={fields.teleExample} onChange={e => change({ ...draft, last: e.target.value })} />
      </label>}
    </div>}
  </fieldset>;
}

export function LensSpecEditor({ row, current, affectedCount, cameraCount, busy, onSave, onCancel }: Props) {
  const [type, setType] = useState<NonNullable<LensSpecOverride['type']> | ''>(current?.type ?? '');
  const [focal, setFocal] = useState(() => pairDraft(current?.focal));
  const [maxAp, setMaxAp] = useState(() => pairDraft(current?.maxAp));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef<HTMLFormElement>(null);
  const typeField = useRef<HTMLSelectElement>(null);
  const typeHint = useId();
  const scopeHint = useId();
  const locked = saving || busy;
  const typeChanged = type !== (current?.type ?? '');
  const focalChanged = !samePair(focal, current?.focal);
  const apertureChanged = !samePair(maxAp, current?.maxAp);
  const changed = typeChanged || focalChanged || apertureChanged;
  const { specs } = row;
  const { model, maker = row.brand } = specs?.identity ?? row;
  const fromFocal = focal.mode === 'single' ? 'Prime' : focal.mode === 'range' ? 'Zoom' : undefined;
  const draftType = fromFocal ?? (maxAp.mode === 'range' ? 'Zoom' : undefined);
  const inferredType = specs?.lensType !== 'Unknown' ? specs?.lensType : undefined;
  const inferredFocal = formatPair(specs?.focalMin, specs?.focalMax);
  const inferredAperture = formatPair(specs?.maxApWide, specs?.maxApTele);
  const focalSource = specs?.observedFocal ? 'Observed in photos · provisional' : 'Inferred';
  const typeHintText = !type && draftType
    ? draftType + (fromFocal ? ' · From entered focal length' : ' · From entered aperture')
    : statusLabel(!type, !!current?.type || !!current?.focal || current?.maxAp?.[0] !== current?.maxAp?.[1],
      typeChanged, inferredType, focalSource);
  const selectedType = type || draftType;
  const focalConflict = focal.mode === 'automatic' && inferredFocal && selectedType && selectedType !== inferredType;
  const apertureConflict = maxAp.mode === 'automatic' && inferredAperture && selectedType === 'Prime'
    && specs?.maxApWide !== specs?.maxApTele;

  useLayoutEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' });
    typeField.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (error) ref.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  async function save(clear = false) {
    if (locked) return;
    setError('');
    try {
      const next: LensSpecOverride = { model, maker };
      if (!clear) {
        const focalPair = readPair(focal, 'The telephoto focal length must be longer than the wide focal length.');
        const aperturePair = readPair(maxAp, 'Choose Constant when the wide and telephoto f-numbers are the same.');
        if (type) next.type = type;
        if (focalPair) next.focal = focalPair;
        if (aperturePair) next.maxAp = aperturePair;
      }
      const override = next.type || next.focal || next.maxAp ? next : null;
      if (override) validateLensSpecOverride(override);
      setSaving(true);
      await onSave(override);
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  }

  return <form className="camera-editor lens-spec-editor" aria-label="Lens specifications" aria-describedby={scopeHint}
    ref={ref} onChange={() => setError('')} onSubmit={e => { e.preventDefault(); if (changed) void save(); }}>
    <div className="camera-editor-body">
      <div className="lens-spec-heading">
        <h4>{model}</h4>
        <small>{maker}</small>
        <CleanupUpdated at={current?.updatedAt} />
      </div>
      <div className="lens-spec-scope" id={scopeHint}>
        <strong>All camera bodies and catalogs</strong>
        <small>{items(affectedCount)} on {cameraCount.toLocaleString()} {cameraCount === 1 ? 'camera model' : 'camera models'} in this snapshot.</small>
      </div>
      <small>Enter the specifications you know. Automatic fields use available lens information.</small>
      <div className="lens-spec-type">
        <label htmlFor={typeHint + '-control'}>Lens type</label>
        <small id={typeHint}>{typeHintText}</small>
        <select className="select" ref={typeField} disabled={locked} id={typeHint + '-control'} aria-describedby={typeHint}
          value={type} onChange={e => setType(e.target.value as typeof type)}>
          <option value="">Automatic</option>
          <option value="Prime">Prime</option>
          <option value="Zoom">Zoom</option>
        </select>
      </div>
      <PairFields fields={focalFields} draft={focal} change={setFocal} busy={locked}
        hint={focalConflict && !current?.focal ? 'Incompatible focal length will be cleared'
          : statusLabel(focal.mode === 'automatic', !!current?.focal, focalChanged, inferredFocal && `${inferredFocal} mm`, focalSource)} />
      <PairFields fields={apertureFields} draft={maxAp} change={setMaxAp} busy={locked}
        hint={apertureConflict && !current?.maxAp ? 'Variable maximum aperture will be cleared'
          : statusLabel(maxAp.mode === 'automatic', !!current?.maxAp, apertureChanged, inferredAperture && `f/${inferredAperture}`)} />
    </div>
    <div className="lens-spec-footer">
      {error && <p role="alert" className="error-banner">{error}</p>}
      <div className="camera-save">
        {current && <button type="button" className="btn btn-sm btn-danger-ghost" disabled={locked}
          onClick={() => void save(true)}>Clear overrides</button>}
        <button type="button" className="btn" disabled={locked} onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" disabled={locked || !changed}>{saving ? 'Saving…' : 'Save specifications'}</button>
      </div>
    </div>
  </form>;
}
