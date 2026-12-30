import type { RefObject } from 'react';
import { Redo2, Search, Undo2 } from 'lucide-react';
import type { CleanupSelectionFilters, FilterRepair, RenameFilterCounts, RenameFilterPlan } from '../lib/cleanupFilterImpact';
import { reviewChanged, type ReviewRow } from '../lib/cleanupReview';
import type { CleanupReceipt } from '../lib/useCatalogSession';
import type { CleanupRules, LensDecision } from '../types/photo';
import type { ReviewEditors } from './CleanupSteps';
import { reviewLabels } from './reviewLabels';

export interface ReviewConfig {
  decisions: readonly LensDecision[];
  selectionFilters: CleanupSelectionFilters;
  rules: CleanupRules;
  revision: number;
  save: (rules: CleanupRules, repair?: FilterRepair) => Promise<void>;
  checkFilterMatches: (rules: CleanupRules, plan: RenameFilterPlan) => Promise<RenameFilterCounts[]>;
  applying: boolean;
  editors: ReviewEditors;
  receipt?: CleanupReceipt;
  reverseEdit: () => Promise<void>;
}

const historyActions = [
  { action: 'undo', label: 'Undo', Icon: Undo2 },
  { action: 'redo', label: 'Redo', Icon: Redo2 },
] as const;

export function editLabel({ edit: { field, kind } }: CleanupReceipt) {
  const mapping = field !== 'country' && field !== 'camera' && field !== 'lens';
  switch (kind) {
    case 'rename': return reviewLabels[field].edit;
    case 'aliases': return mapping ? (field === 'cropFactor' ? 'Exact overrides' : 'Exact mappings') : 'Exact aliases';
    case 'regexes': return mapping ? 'Fallback patterns' : 'Initial replacements';
    case 'postRegexes': return 'Final formatting';
  }
}

export function previousValues(receipt: CleanupReceipt | undefined, rows: ReviewRow[] | undefined) {
  const changed = new Map<string, ReviewRow>();
  if (!receipt || !rows) return changed;
  const current = new Map(rows.map(row => [row.id, row]));
  for (const before of receipt.rows) {
    const after = current.get(before.id);
    if (after && reviewChanged(receipt.edit.field, before, after)) changed.set(before.id, before);
  }
  return changed;
}

export function ReviewHistory({ label, action, disabled, reverse, history, personal }: {
  label: string; action?: 'undo' | 'redo'; disabled: boolean; reverse: () => void;
  history: RefObject<HTMLDivElement | null>; personal?: boolean;
}) {
  return <div ref={history} className="camera-history" role="group" aria-label={label + ' edit history'}>
    {historyActions.map(({ action: kind, label: command, Icon }) => {
      const available = action === kind;
      const scope = personal ? 'in this lens profile' : 'across all catalogs';
      return <button key={kind} type="button" className={available ? 'btn btn-primary' : 'btn'}
        disabled={!available || disabled} onClick={reverse}
        title={available ? `${command} the last ${label.toLowerCase()} edit ${scope}` : `No ${label.toLowerCase()} edit to ${kind}`}>
        <Icon size={16} aria-hidden="true" /> {command}
      </button>;
    })}
  </div>;
}

export function ReviewSearch({ label, value, change, input, filtered }: {
  label: string; value: string; change: (value: string) => void;
  input: RefObject<HTMLInputElement | null>; filtered?: boolean;
}) {
  return <span className="camera-search">
    <Search size={14} aria-hidden="true" />
    <input className="input" type="search" aria-label={label} placeholder={label + '…'}
      ref={input} value={value} onChange={e => change(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Escape' && (value || filtered) && !e.nativeEvent.isComposing) {
          e.preventDefault(); e.stopPropagation(); change('');
        }
      }} />
  </span>;
}
