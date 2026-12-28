import { CleanupUpdated } from './CleanupUpdated';
import type { ReviewRow } from '../lib/cleanupReview';
import { isMissingLens } from '../lib/lensEvidence';
import { canReview } from '../lib/lensQueue';
import type { LensReviewRow } from '../lib/lensReview';
import type { FieldCleanupRules, LensDecision } from '../types/photo';
import type { ReviewStep } from './CleanupSteps';
import type { lensShortcut } from './LensChoices';
import { decisionScope, outcome } from './LensDecisionEditor';
import { LensNameSteps, LensSource } from './LensNameSteps';
import { items, lensScope } from './reviewLabels';

type Actions = {
  changed: boolean;
  selected: boolean;
  disabled: boolean;
  edit: () => void;
};

export function DecisionRow({ decision, count, changed, selected, disabled, edit }: Actions & {
  decision: LensDecision; count: number;
}) {
  return <tr className={changed ? 'camera-changed' : undefined} aria-current={selected}>
    <td>{changed && <span className="camera-change-label">Last edit</span>}
      <strong>{decision.lensRaw}</strong><small>{decision.cameraRaw}</small></td>
    <td>{!decision.enabled && <strong>Disabled · </strong>}{outcome(decision)}
      <small>{decisionScope(decision)}</small>
      <CleanupUpdated at={decision.updatedAt} /></td>
    <td className="num" data-unit={count === 1 ? 'item' : 'items'}>{count.toLocaleString()}</td>
    <td className="num">
      <button className="btn btn-sm" type="button" aria-label={'Edit ' + decision.lensRaw + ' · ' + decisionScope(decision)}
        data-lens-row={decision.id} disabled={disabled} onClick={edit}>Edit</button>
    </td>
  </tr>;
}

export function identification(row: LensReviewRow, decision?: LensDecision) {
  if (decision?.unresolved) return 'Left unresolved';
  if (row.brand === 'Unknown') return 'Unknown brand';
  return !decision && row.modelSource === 'unresolved' ? row.brand + ' · Model unresolved' : row.brand;
}

export function LensRow({ row, value, rules, shortcut, before, changed, selected, disabled, edit, rename,
  open, toggle, inspect, reviewMatch, keepName, skip, personal, missing, editSpecs, member }: Actions & {
  missing: string[]; editSpecs?: () => void;
  member?: boolean;
  row: LensReviewRow; value: ReviewRow; rules: FieldCleanupRules;
  shortcut?: ReturnType<typeof lensShortcut>; before?: ReviewRow; personal: boolean;
  rename: () => void; open: boolean; toggle: () => void; inspect: (step: ReviewStep) => void;
  reviewMatch?: (model: string, brand?: string) => void;
  keepName?: () => void; skip?: () => void;
}) {
  const { raw, name, lens } = value;
  const decision = lens!.choice;
  const identity = raw + ' · ' + lensScope(value);
  const scope = (row.bodies.size > 1 ? 'All bodies · ' : '') + items(row.count);
  const action = decision ? 'Edit' : 'Review';
  const previousModel = before?.lens?.model;
  const modelChanged = previousModel && previousModel !== row.model;
  return <>
    <tr className={[changed && 'camera-changed', member && 'lens-report-member'].filter(Boolean).join(' ') || undefined}
      aria-current={selected} data-expanded={open || undefined}>
      <td>
        {changed && <span className="camera-change-label">Last edit</span>}
        <strong>{raw || 'Unknown'}</strong>
        <small>{[row.cameraRaw, row.mount].filter(Boolean).join(' · ')}</small>
        {decision && <small>{decision.brand && !decision.model && 'Brand only · '}{decisionScope(decision)}</small>}
      </td>
      <td>
        {modelChanged && <span className="camera-prior">{previousModel} → </span>}
        {(row.model !== raw || modelChanged) && <strong>{row.model} · </strong>}
        {before && before.lens!.brand !== row.brand && <span className="camera-prior">{before.lens!.brand} → </span>}
        {identification(row, decision)}
        {(name !== row.model || before && before.name !== before.lens!.model) &&
          <small>Chart label · {before && before.name !== name && <>{before.name} → </>}{name}</small>}
        {missing.length > 0 && <small>
          Missing {missing.join(' and ')}{!editSpecs && ' · Identify the model and maker first'}
        </small>}
        {row.specs?.specSource === 'user' && <small>Custom specifications</small>}
        <LensSource row={value} rules={rules} open={open} toggle={toggle} disabled={disabled} />
        {shortcut && <small className="camera-origin">
          <button type="button" disabled={disabled || !personal} onClick={edit}>{shortcut.label}</button>
        </small>}
      </td>
      <td className="num" data-unit={row.count === 1 ? 'item' : 'items'}>{row.count.toLocaleString()}</td>
      <td>
        <div className="lens-actions">
          {reviewMatch && shortcut?.model && <button type="button" className="btn btn-sm btn-primary"
            title={shortcut.model + ' · ' + scope} disabled={disabled}
            onClick={() => reviewMatch(shortcut.model!, shortcut.brand)}>Apply match ({items(row.count)})</button>}
          <div className="lens-common-actions">
            {editSpecs && <button type="button" className={'btn btn-sm' + (missing.length ? ' btn-primary' : '')}
              disabled={disabled} onClick={editSpecs} data-lens-specs={value.id}
              aria-label={'Specifications for ' + row.model + ' · ' + lensScope(value)}
              title="Edit specifications for this model across all cameras">Specs</button>}
            {canReview(row) && <button type="button" className="btn btn-sm" data-lens-row={value.id}
              aria-label={action + ' ' + identity} disabled={disabled || !personal} onClick={edit}
              title="Decide for this snapshot">{action}</button>}
            {keepName && <button type="button" className="btn btn-sm" disabled={disabled}
              title={'Keep the recorded name in this snapshot · ' + scope}
              onClick={keepName}>Already correct</button>}
            {skip ? <button type="button" className="btn btn-sm btn-ghost" disabled={disabled} onClick={skip}>
              Skip for now
            </button> : !isMissingLens(raw) && value.key && value.key !== 'Unknown' &&
              <button type="button" className="btn btn-sm" aria-label={'Rename ' + identity}
                title="Rename in all catalogs" disabled={disabled} onClick={rename}>Rename</button>}
          </div>
        </div>
        {keepName && row.bodies.size > 1 && <small className="lens-reach">Already correct applies to all bodies</small>}
      </td>
    </tr>
    {open && <tr><td colSpan={4}><LensNameSteps row={value} rules={rules} inspect={inspect} /></td></tr>}
  </>;
}
