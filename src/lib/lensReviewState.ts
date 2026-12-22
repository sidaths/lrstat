import { useState } from 'react';
import type { ReviewStep } from '../components/CleanupSteps';

export type LensReviewView = 'review' | 'all' | 'decisions' | 'rules';
export interface LensReviewState {
  tab?: LensReviewView;
  step: ReviewStep;
  search: string;
  filter: string;
  skipped: ReadonlySet<string>;
  expanded?: string;
}

export function createLensReviewState(tab?: LensReviewView): LensReviewState {
  return { tab, step: 'regexes', search: '', filter: 'any', skipped: new Set() };
}

export function useLensReviewState(snapshotId: string) {
  const [session, setSession] = useState(() => ({ snapshotId, state: createLensReviewState() }));
  if (session.snapshotId !== snapshotId) {
    setSession({ snapshotId, state: createLensReviewState() });
  }
  return {
    state: session.state,
    updateState: (patch: Partial<LensReviewState>) => setSession(current =>
      current.snapshotId === snapshotId ? { snapshotId, state: { ...current.state, ...patch } } : current),
  };
}
