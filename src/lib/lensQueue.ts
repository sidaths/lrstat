import type { LensDecision } from '../types/photo';
import { lensSpecKey } from './lensSpecOverrides';
import { isMissingLens } from './lensEvidence';
import type { LensReviewRow } from './lensReview';

type Report = Pick<LensDecision, 'cameraRaw' | 'lensRaw'>;
type Group = Report & Pick<LensReviewRow, 'decisionId'>;
export const sameReport = (a: Report, b: Report) => a.cameraRaw === b.cameraRaw && a.lensRaw === b.lensRaw;
export const lensGroupId = (row: Group) => JSON.stringify([row.cameraRaw, row.lensRaw, row.decisionId]);

export function canReview(row: Report) {
  return !!row.cameraRaw.trim() && row.cameraRaw !== 'Unknown' && !isMissingLens(row.lensRaw);
}

type SpecRow = Pick<LensReviewRow, 'model' | 'maker' | 'modelSource' | 'specs'> & { brand?: string };

// A report can be identified but still lack its rated specifications.
// Don't ask users to confirm the absence of traits or infer a projection.
export function missingLensSpecs(row: SpecRow): string[] {
  const { specs } = row;
  if (!specs || isMissingLens(row.model)) return [];
  const missing = [];
  if (specs.focalMin === null || specs.focalMax === null || specs.observedFocal) missing.push('focal length');
  if (specs.maxApWide === null || specs.maxApTele === null) missing.push('maximum aperture');
  return missing;
}

// Coverage and identification are separate questions. A consistent fixed
// lens report can be useful even when we cannot establish a manufacturer.
export function pendingLenses<T extends Group & SpecRow & Pick<LensReviewRow, 'mount' | 'modelSource' | 'brandSource'>>(
  rows: readonly T[],
) {
  const fixed = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.mount !== 'Fixed Lens' || isMissingLens(row.lensRaw)) continue;
    const reports = fixed.get(row.cameraRaw) ?? new Set<string>();
    reports.add(row.lensRaw.trim());
    fixed.set(row.cameraRaw, reports);
  }
  return rows.filter(row => {
    // A fixed camera can report a consistent name but omit the rating.
    // Prompt for that gap when the user can edit or identify the model.
    // Respect an explicit decision to leave an ambiguous report alone.
    if (missingLensSpecs(row).length && (lensSpecKey(row) || (!row.decisionId && canReview(row)))) return true;
    if (row.decisionId || !canReview(row)) return false;
    const reports = fixed.get(row.cameraRaw);
    if (reports?.size === 1) return false;
    return row.modelSource === 'unresolved' || row.brandSource === 'unresolved' ||
      (!!reports && row.modelSource !== 'confirmed' && row.modelSource !== 'inferred' && row.modelSource !== 'saved');
  });
}

// A previous date-limited assignment splits a report into multiple rows.
// The editor's scope selector and its preview both refer to the whole report.
export function bodyOptions(report: Report, rows: LensReviewRow[]) {
  const counts = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    if (!sameReport(report, row)) continue;
    for (const [serial, n] of row.bodies) {
      total += n;
      if (serial.trim() && serial !== 'Unknown') counts.set(serial, (counts.get(serial) ?? 0) + n);
    }
  }
  const known = [...counts].sort(([a], [b]) => a.localeCompare(b));
  return { total, known, single: known.length === 1 && known[0][1] === total ? known[0][0] : undefined };
}

export function competingModels(row: LensReviewRow, body?: string) {
  const models = (row.editEvidence ?? row.suggestions).filter(s => !body || s.body === body).map(s => JSON.stringify([s.model, s.brand]));
  return new Set(models).size > 1;
}

export function canDecideNow(row: LensReviewRow, decisions: readonly LensDecision[]) {
  return canReview(row) && !row.decisionId && !competingModels(row)
    && !decisions.some(d => d.enabled && sameReport(d, row));
}

type QueueGroup = { row: LensReviewRow; value: { key: string } };
type FocalReportGroup<T> = { id: string; name: string; members: T[] };

// Group only observed focal suffixes removed by the active name rules. An alias or coincidentally shared display name alone is insufficient.
export function groupFocalReports<T extends QueueGroup>(visible: readonly T[]): (T | FocalReportGroup<T>)[] {
  const groups = new Map<string, FocalReportGroup<T>>();
  const ordered: (T | FocalReportGroup<T>)[] = [];
  for (const member of visible) {
    const { row, value } = member;
    const base = row.lensRaw.replace(/@\d+(?:\.\d+)?$/, '');
    if (base !== value.key || !canReview(row)) {
      ordered.push(member);
      continue;
    }
    const id = JSON.stringify([row.cameraRaw, base]);
    const group = groups.get(id);
    if (group) {
      group.members.push(member);
    } else {
      const entry = { id, name: base, members: [member] };
      groups.set(id, entry);
      ordered.push(entry);
    }
  }
  return ordered.flatMap<T | FocalReportGroup<T>>(entry => {
    if (!('members' in entry)) return [entry];
    return new Set(entry.members.map(member => member.row.lensRaw)).size > 1 ? [entry] : entry.members;
  });
}
