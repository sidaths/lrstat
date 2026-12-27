import { useState } from 'react';
import type { ReviewStep } from '../components/CleanupSteps';
import type { DecisionTarget, LensDecisionFields } from '../components/LensDecisionEditor';

export type LensReviewView = 'review' | 'all' | 'decisions' | 'rules';
export interface LensReviewState {
  tab?: LensReviewView;
  step: ReviewStep;
  search: string;
  filter: string;
  skipped: ReadonlySet<string>;
  expanded?: string;
  expandedReports?: string;
  decisionDraft?: { target: DecisionTarget; revision: number; fields: LensDecisionFields };
}

export type LensReviewUpdate = Partial<LensReviewState> | ((current: LensReviewState) => Partial<LensReviewState>);

export function createLensReviewState(): LensReviewState {
  return { step: 'regexes', search: '', filter: 'any', skipped: new Set() };
}

export function useLensReviewState(snapshotId: string) {
  const [session, setSession] = useState(() => ({ snapshotId, state: createLensReviewState() }));
  if (session.snapshotId !== snapshotId) {
    setSession({ snapshotId, state: createLensReviewState() });
  }
  return {
    state: session.state,
    updateState: (patch: LensReviewUpdate) => setSession(current => current.snapshotId === snapshotId
      ? { snapshotId, state: { ...current.state, ...(typeof patch === 'function' ? patch(current.state) : patch) } }
      : current),
  };
}
