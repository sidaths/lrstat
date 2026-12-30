import type { LensDecision, LensProfile } from '../types/photo';
import type { DuckDbEngine } from './duckdbEngine';
import { lensScopesOverlap } from './lensProfiles';

export interface LensReuseRow {
  decision: LensDecision;
  status: 'Compatible' | 'Already present' | 'Conflict' | 'No match';
  count: number;
  overlaps: LensDecision[];
}

// IDs belong to a profile. A matching name with a different body or date
// range is a conflict, even when today's matching photos happen to agree.
export function sameDecision(a: LensDecision, b: LensDecision) {
  return a.enabled === b.enabled && a.cameraRaw === b.cameraRaw && a.lensRaw === b.lensRaw
    && a.body === b.body && a.from === b.from && a.to === b.to
    && a.model?.trim() === b.model?.trim() && a.brand?.trim() === b.brand?.trim()
    && !!a.unresolved === !!b.unresolved;
}

// Preserve the original edit time through profile renames and copies.
// An explicit new choice, including a change of scope, gets this save's time.
export function stampLensDecisions(
  before: readonly LensDecision[], next: LensDecision[], updatedAt = new Date().toISOString(),
) {
  const prior = new Map(before.map(d => [d.id, d]));
  return next.map(d => {
    const existing = prior.get(d.id);
    if (existing && sameDecision(existing, d)) return existing;
    if (!existing && d.updatedAt) return d;
    return { ...d, updatedAt };
  });
}

export async function previewLensReuse(
  engine: Pick<DuckDbEngine, 'previewLensDecisions'>, source: LensProfile, target: LensProfile,
): Promise<LensReuseRow[]> {
  const active = source.decisions.filter(d => d.enabled);
  const current = target.decisions.filter(d => d.enabled);
  const counts = await engine.previewLensDecisions(active);
  return active.map((decision, index) => {
    const count = counts[index];
    const overlaps = current.filter(d => lensScopesOverlap(d, decision));
    const status = !count ? 'No match' : !overlaps.length ? 'Compatible'
      : overlaps.some(d => sameDecision(d, decision)) ? 'Already present' : 'Conflict';
    return { decision, status, count, overlaps };
  });
}

export function copyLensDecisions(
  current: readonly LensDecision[], rows: readonly LensReuseRow[], selected: ReadonlySet<string>,
): LensDecision[] {
  const additions = rows.filter(r => r.status === 'Compatible' && selected.has(r.decision.id));
  return [...current, ...additions.map(r => ({ ...r.decision, id: crypto.randomUUID() }))];
}
