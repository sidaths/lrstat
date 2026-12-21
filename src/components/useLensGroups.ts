import { useEffect, useMemo, useState } from 'react';
import { queryReviewValues } from '../lib/cleanupReview';
import { duckdbEngine } from '../lib/duckdbEngine';
import { lensSpecKey } from '../lib/lensSpecOverrides';
import { lensGroupId, missingLensSpecs, pendingLenses } from '../lib/lensQueue';
import type { LensReviewRow } from '../lib/lensReview';
import type { LensProfile } from '../types/photo';
import { lensShortcut, useLensChoices } from './LensChoices';
import type { ReviewConfig } from './ReviewTools';
import { message } from './reviewLabels';

const empty: LensReviewRow[] = [];

// The identity query groups by reported camera, lens and decision. The
// separate body counts supply evidence without changing the rename key.
async function loadGroups({ rules, decisions }: Pick<ReviewConfig, 'rules' | 'decisions'>) {
  const [rows, values] = await Promise.all([
    duckdbEngine.queryLensReview(),
    queryReviewValues(duckdbEngine, 'lens', rules, decisions),
  ]);
  const byId = new Map(values.map(value => [value.id, value]));
  const inputs = rows.map(row => {
    const id = lensGroupId(row);
    const value = byId.get(id);
    if (!value || value.count !== row.count || byId.size !== rows.length) {
      throw new Error('Lens counts changed during review. Retry to refresh them.');
    }
    return { id, row, value };
  });
  return { rows, values, inputs, reference: duckdbEngine.lensReference };
}

export function useLensGroups({ revision, rules, decisions }: ReviewConfig, profiles: LensProfile[]) {
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ revision, rules, decisions, attempt }), [revision, rules, decisions, attempt]);
  const [result, setResult] = useState<{
    request: typeof request; data?: Awaited<ReturnType<typeof loadGroups>>; error?: string;
  }>();
  useEffect(() => {
    let stale = false;
    loadGroups(request).then(
      data => { if (!stale) setResult({ request, data }); },
      error => { if (!stale) setResult({ request, error: message(error) }); },
    );
    return () => { stale = true; };
  }, [request]);
  const current = result?.request === request ? result : undefined;
  const rows = current?.data?.rows ?? empty;
  const allDecisions = useMemo(() => profiles.flatMap(p => p.decisions), [profiles]);
  const choices = useLensChoices(rows, allDecisions, current?.data?.reference);
  const pending = useMemo(() => new Set(pendingLenses(rows)), [rows]);
  const groups = useMemo(() => current?.data?.inputs.map(group => {
    const needsReview = pending.has(group.row);
    const specKey = lensSpecKey(group.row);
    const missing = missingLensSpecs(group.row);
    // A model with incomplete optics needs specifications, not another
    // identity shortcut. Keep suggestions for unresolved reports.
    const identify = needsReview && !specKey;
    return {
      ...group, pending: needsReview, specKey, missing, identify,
      shortcut: identify ? lensShortcut(group.row, choices) : undefined,
    };
  }) ?? [], [current, choices, pending]);
  const assigned = useMemo(() => new Map(rows.flatMap(row =>
    row.decisionId ? [[row.decisionId, row] as const] : [])), [rows]);
  return {
    groups, rows, values: current?.data?.values, choices, assigned, pending: pending.size,
    loading: !current, failure: current?.error, retry: () => setAttempt(n => n + 1),
  };
}
