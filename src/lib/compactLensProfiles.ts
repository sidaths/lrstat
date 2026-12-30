import type { LensDecision, LensProfile } from '../types/photo';
import { lensScopesOverlap, validateLensDecisions } from './lensProfiles';
import { sameDecision } from './lensReuse';

type Choice = { decision: LensDecision; versions: Set<LensProfile> };

// The caller compares overlapping reports. A narrower assignment cannot
// supersede the rest of a broad scope, even with a later edit timestamp.
function supersedes(a: LensDecision, b: LensDecision) {
  return a.body === b.body && a.from === b.from && a.to === b.to
    && !!a.updatedAt && !!b.updatedAt && a.updatedAt > b.updatedAt;
}

function keepChoice(choice: Choice, alternatives: Choice[]) {
  const current = choice.decision;
  return alternatives.every(other => {
    if (choice === other || !lensScopesOverlap(current, other.decision)) return true;
    // A valid profile can keep disabled alternatives alongside an active
    // assignment. Copies of that same arrangement introduce no conflict.
    if ([...other.versions].every(version => choice.versions.has(version))) return true;
    return current.enabled ? supersedes(current, other.decision) : !supersedes(other.decision, current);
  });
}

// Decision IDs used to be local to each snapshot. Reserve even the IDs
// we have yet to visit so a generated suffix cannot steal an existing ID.
function uniqueIds(decisions: LensDecision[]) {
  const reserved = new Set(decisions.map(d => d.id));
  const used = new Set<string>();
  return decisions.map(d => {
    if (!used.has(d.id)) {
      used.add(d.id);
      return d;
    }
    let suffix = 2;
    while (reserved.has(d.id + '-' + suffix)) suffix++;
    const id = d.id + '-' + suffix;
    reserved.add(id);
    return { ...d, id };
  });
}

function mergeVersions(versions: LensProfile[]): LensProfile {
  const scanTime = (p: LensProfile) => p.scanAt ? Date.parse(p.scanAt) : Number.MIN_SAFE_INTEGER;
  const sorted = [...versions].sort((a, b) => scanTime(b) - scanTime(a) || a.snapshotId.localeCompare(b.snapshotId));
  const reports = new Map<string, Choice[]>();
  for (const profile of sorted) {
    for (const decision of profile.decisions) {
      const key = JSON.stringify([decision.cameraRaw, decision.lensRaw]);
      const choices = reports.get(key) ?? [];
      const match = choices.find(c => sameDecision(c.decision, decision));
      if (match) {
        match.versions.add(profile);
        if ((decision.updatedAt ?? '') > (match.decision.updatedAt ?? '')) match.decision = decision;
      } else {
        choices.push({ decision, versions: new Set([profile]) });
        reports.set(key, choices);
      }
    }
  }
  // Consider all versions together. A tie must not disappear in a pairwise
  // merge and let a third, older assignment silently become active.
  const retained: LensDecision[] = [];
  for (const choices of reports.values()) {
    for (const choice of choices) if (keepChoice(choice, choices)) retained.push(choice.decision);
  }
  const decisions = uniqueIds(retained);
  validateLensDecisions(decisions);
  return { ...sorted[0], decisions };
}

/** Compact validated profiles only after their catalog identities are known. */
export function compactLensProfiles(profiles: LensProfile[]): LensProfile[] {
  const catalogs = new Map<string, LensProfile[]>();
  for (const profile of profiles) {
    if (!profile.catalogId) continue;
    const versions = catalogs.get(profile.catalogId);
    if (versions) versions.push(profile);
    else catalogs.set(profile.catalogId, [profile]);
  }
  if (![...catalogs.values()].some(versions => versions.length > 1)) return profiles;
  return profiles.flatMap(profile => {
    const versions = profile.catalogId && catalogs.get(profile.catalogId);
    if (!versions || versions.length === 1) return profile;
    return versions[0] === profile ? mergeVersions(versions) : [];
  });
}
