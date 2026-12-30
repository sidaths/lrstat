import { pointerOutsideDialog } from '../lib/useModalDialog';
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { PanelHeader } from './PanelCard';
import { CleanupReview } from './CleanupReview';
import { CleanupRuleEditor } from './CleanupRuleEditor';
import type { RuleDraft } from '../lib/cleanupRuleDraft';
import type { CleanupNeeds } from '../lib/cleanupNeeds';
import { reviewLabels, reviewReasons } from './reviewLabels';
import { lensProfileFor } from '../lib/lensProfiles';
import { LensReview, type LensReviewProps } from './LensReview';
import { createDefaultCleanupRules, modifiedCleanupFields } from '../lib/defaultCleanupRules';
import type { CleanupEdit, CleanupReceipt } from '../lib/useCatalogSession';
import type { ReviewConfig } from './ReviewTools';
import type { CleanupRules, FieldCleanupRules } from '../types/photo';

export type CleanupField = keyof CleanupRules;

const categoryTitles: Record<CleanupField, string> = {
  camera: 'Camera Models', lens: 'Lenses',
  cameraBrand: reviewLabels.cameraBrand.title, lensBrand: reviewLabels.lensBrand.title,
  cropFactor: reviewLabels.cropFactor.title, country: reviewLabels.country.title,
};

type RuleSection = keyof FieldCleanupRules | 'reset';
type RuleDrafts = Partial<Record<keyof FieldCleanupRules, RuleDraft>>;

function ResetCleanupRules({ fields, disabled, reset }: {
  fields: CleanupField[]; disabled: boolean; reset: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  return <>
    <button type="button" className="btn btn-sm btn-ghost" disabled={disabled || !fields.length}
      aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>Reset all cleanup rules</button>
    <dialog ref={dialog} className="import-dialog" aria-labelledby="reset-rules-title"
      aria-describedby="reset-rules-scope" {...({ closedby: 'any' } as Record<string, string>)}
      onPointerDown={e => { pressedOutside.current = !('closedBy' in HTMLDialogElement.prototype) && pointerOutsideDialog(e.currentTarget, e); }}
      onPointerUp={e => { if (pressedOutside.current && pointerOutsideDialog(e.currentTarget, e)) e.currentTarget.close(); }}>
      <div className="dialog-body" style={{ textAlign: 'start' }}>
        <div className="dialog-header"><h1 id="reset-rules-title">Reset all cleanup rules?</h1></div>
        <p id="reset-rules-scope">
          This restores the default rules for all catalogs in this workspace.
          You will lose your changes to <strong>{fields.map(f => categoryTitles[f]).join(', ')}</strong>.
        </p>
        <p>Saved lens decisions and custom lens specifications stay in place. You cannot undo this reset.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className="btn btn-danger-ghost" disabled={disabled}
            onClick={() => { dialog.current?.close(); reset(); }}>Reset all rules</button>
        </div>
      </div>
    </dialog>
  </>;
}

interface CleanupManagerViewProps {
  needs: CleanupNeeds;
  selectionFilters: ReviewConfig['selectionFilters'];
  field: CleanupField;
  onChangeField: (field: CleanupField) => void;
  rules: CleanupRules;
  lensReview: LensReviewProps;
  cleanupVersion?: number;
  onChangeRules: (next: CleanupRules, edit?: CleanupEdit, repair?: Parameters<ReviewConfig['save']>[1]) => Promise<void>;
  checkFilterMatches: ReviewConfig['checkFilterMatches'];
  cleanupReceipt?: CleanupReceipt;
  reverseCleanupEdit: () => Promise<void>;
}

export function CleanupManagerView(props: CleanupManagerViewProps) {
  const categoryToFocus = useRef<CleanupField | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<CleanupField, RuleDrafts>>>({});
  const { field } = props;
  // Remount the category's editors and review state, but keep new rules
  // in their original field and section when the user returns.
  return <CleanupFieldEditor key={field} {...props} categoryToFocus={categoryToFocus}
    drafts={drafts[field]} setDraft={(section, value) => setDrafts(previous => ({
      ...previous, [field]: { ...previous[field], [section]: value },
    }))} clearDrafts={() => setDrafts({})} />;
}

function CleanupFieldEditor({
  needs,
  selectionFilters,
  field,
  onChangeField,
  rules,
  lensReview,
  cleanupVersion = 0,
  onChangeRules,
  checkFilterMatches,
  cleanupReceipt,
  reverseCleanupEdit,
  categoryToFocus,
  drafts,
  setDraft,
  clearDrafts,
}: CleanupManagerViewProps & {
  categoryToFocus: RefObject<CleanupField | null>;
  drafts?: RuleDrafts;
  setDraft: (section: keyof FieldCleanupRules, value: RuleDraft) => void;
  clearDrafts: () => void;
}) {
  const [resetError, setResetError] = useState('');
  const [applying, setApplying] = useState(false);
  const selectedCategory = useRef<HTMLButtonElement>(null);
  const modified = useMemo(() => modifiedCleanupFields(rules), [rules]);
  const decisions = useMemo(() => lensProfileFor(lensReview.profiles, lensReview.snapshotId, lensReview.catalogId)?.decisions ?? [],
    [lensReview.snapshotId, lensReview.catalogId, lensReview.profiles]);

  useLayoutEffect(() => {
    // The keyed editor remounts on a category change. Keep Tab anchored to
    // the activated button, without moving focus on a history change.
    if (categoryToFocus.current === field) selectedCategory.current?.focus({ preventScroll: true });
    categoryToFocus.current = null;
  }, [categoryToFocus, field]);

  async function applyRules(section: RuleSection, build: () => CleanupRules, fail: (message: string) => void) {
    if (applying) return false;
    setApplying(true);
    setResetError('');
    try {
      const next = build();
      // A normalized no-op must leave the user's last Undo intact.
      if (next === rules) return true;
      await onChangeRules(next, section !== 'reset' ? { field, kind: section } : undefined);
      if (section === 'reset') clearDrafts();
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      fail(`Could not apply cleanup rules. ${detail}`);
      return false;
    } finally {
      setApplying(false);
    }
  }

  function editor(section: keyof FieldCleanupRules, highlightId?: string) {
    return <CleanupRuleEditor key={section} section={section} field={field} rules={rules}
      revision={cleanupVersion} title={categoryTitles[field]} highlightId={highlightId}
      adding={drafts?.[section] ?? { from: '', to: '' }}
      setAdding={value => setDraft(section, value)}
      busy={applying} apply={(build, fail) => applyRules(section, build, fail)} />;
  }

  const historyCategory = cleanupReceipt?.edit.field ?? (lensReview.lensReceipt ? 'lens' : undefined);
  const historyAction = (cleanupReceipt ?? lensReview.lensReceipt)?.action === 'redo' ? 'Redo' : 'Undo';
  const review: ReviewConfig = {
    rules, revision: cleanupVersion, applying, decisions, selectionFilters,
    save: (next, repair) => onChangeRules(next, { field, kind: 'rename' }, repair), checkFilterMatches,
    receipt: cleanupReceipt?.edit.field === field ? cleanupReceipt : undefined,
    reverseEdit: async () => { await reverseCleanupEdit(); setResetError(''); },
    editors: {
      regexes: id => editor('regexes', id), aliases: id => editor('aliases', id),
      postRegexes: editor('postRegexes'),
    },
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="card cleanup-categories">
        <PanelHeader
          title="EXIF, Brand &amp; Location Cleanup Rules"
          subtitle={lensReview.catalogId
            ? 'Rules apply to all catalogs. Lens decisions carry over when you reimport this catalog.'
            : 'Rules apply to all catalogs. Lens decisions override them in one snapshot.'}
          cornerActions={<ResetCleanupRules fields={modified} disabled={applying}
            reset={() => void applyRules('reset', createDefaultCleanupRules, setResetError)} />}
        />
        <div className="segmented" role="group" aria-label="Rule category">
          {(['camera', 'lens', 'cameraBrand', 'lensBrand', 'cropFactor', 'country'] as CleanupField[]).map(f => (
            <button
              key={f}
              ref={field === f ? selectedCategory : undefined}
              type="button"
              disabled={applying}
              aria-pressed={field === f}
              aria-description={needs[f].size ? (f === 'lens'
                ? `${needs.lens.size} report rows for review, including skipped rows. ${reviewReasons.lens}`
                : `${needs[f].size} for review. ${reviewReasons[f]}`) : undefined}
              title={needs[f].size ? reviewReasons[f] : undefined}
              onClick={({ currentTarget }) => {
                if (f !== field && currentTarget === currentTarget.ownerDocument.activeElement) {
                  categoryToFocus.current = f;
                }
                onChangeField(f);
              }}
            >
              {categoryTitles[f]}
              {needs[f].size > 0 && <span className="cleanup-badge" aria-hidden="true">{needs[f].size}</span>}
            </button>
          ))}
        </div>
        {historyCategory && historyCategory !== field && (
          <div className="camera-receipt" role="status">
            <span>{historyAction} for the latest change is available in {categoryTitles[historyCategory]}.</span>
            <button type="button" className="btn btn-sm" disabled={applying}
              onClick={() => {
                categoryToFocus.current = historyCategory;
                onChangeField(historyCategory);
              }}>Open {categoryTitles[historyCategory]}</button>
          </div>
        )}
        {resetError && <div className="error-banner" role="alert">{resetError}</div>}
      </section>

      {field === 'lens'
        ? <LensReview key={lensReview.snapshotId} {...lensReview} review={review} />
        : <CleanupReview field={field} pending={needs[field]} {...review} />}
    </div>
  );
}
