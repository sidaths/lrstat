import type { LensDecision, LensProfile } from '../types/photo';
import { isMissingLens } from './lensEvidence';

// A filename and even a body serial can recur across different catalogues.
// Hash exactly the saved bytes. Without Web Crypto, leave profiles detached.
export async function snapshotFingerprint(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) return '';
  try {
    const view = bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : bytes.slice();
    const digest = await crypto.subtle.digest('SHA-256', view);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !value.includes('\0');
}

function isCalendarDate(value: unknown): boolean {
  if (!hasText(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const decisionFields = new Set([
  'id', 'cameraRaw', 'lensRaw', 'body', 'from', 'to', 'model', 'brand', 'unresolved', 'enabled',
]);

// Keep validation, inline warnings and the reuse comparison in agreement.
// Callers choose active decisions. Bodies are optional and dates inclusive.
export function lensScopesOverlap(a: LensDecision, b: LensDecision): boolean {
  return a.cameraRaw === b.cameraRaw && a.lensRaw === b.lensRaw
    && (!a.body || !b.body || a.body === b.body)
    && (!a.from || !b.to || a.from <= b.to)
    && (!a.to || !b.from || a.to >= b.from);
}

// Validate imported JSON as strictly as new decisions. In particular, a
// misspelled scope field must never widen an assignment to the entire group.
export function validateLensDecisions(decisions: readonly LensDecision[]): void {
  if (!Array.isArray(decisions)) throw new Error('Expected a list of lens decisions.');
  const ids = new Set<string>();
  const active = new Map<string, LensDecision[]>();
  for (const d of decisions) {
    if (!d || !hasText(d.id) || typeof d.enabled !== 'boolean'
      || (d.unresolved !== undefined && typeof d.unresolved !== 'boolean')
      || Object.keys(d).some(k => !decisionFields.has(k))) {
      throw new Error('Invalid lens decision.');
    }
    if (ids.has(d.id)) throw new Error('Duplicate lens decision ID.');
    ids.add(d.id);
    if (!hasText(d.cameraRaw) || !hasText(d.lensRaw) || (d.body !== undefined && !hasText(d.body))) {
      throw new Error('Specify the recorded camera and lens and a valid body if selected.');
    }
    if ((d.from !== undefined && !isCalendarDate(d.from)) || (d.to !== undefined && !isCalendarDate(d.to))) {
      throw new Error('Use valid lens assignment dates in YYYY-MM-DD format.');
    }
    if (d.from && d.to && d.from > d.to) throw new Error('The start date cannot be after the end date.');
    const choices = [d.model, d.brand].filter(value => value !== undefined);
    if (d.unresolved) {
      if (choices.length) {
        throw new Error('An unresolved lens cannot also have an assigned model or brand.');
      }
    } else {
      if (isMissingLens(d.lensRaw)) throw new Error('Cannot assign a lens to a missing description.');
      if (!choices.length || choices.some(value => !hasText(value) || isMissingLens(value))) {
        throw new Error('Choose a lens model or brand, or leave this lens unresolved.');
      }
    }

    // Every photo must match at most one enabled decision. Raw keys stay
    // exact, omitted bodies match all bodies and both date bounds are inclusive.
    if (!d.enabled) continue;
    const key = JSON.stringify([d.cameraRaw, d.lensRaw]);
    const group = active.get(key) ?? [];
    if (group.some(other => lensScopesOverlap(d, other))) {
      throw new Error(`Lens decisions overlap for ${d.lensRaw} on ${d.cameraRaw}. Narrow the body or dates.`);
    }
    group.push(d);
    active.set(key, group);
  }
}

export function normalizeLensProfiles(raw: unknown, mode: 'import' | 'restore' = 'import'): LensProfile[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    if (mode === 'restore') return [];
    throw new Error('Expected a list of lens profiles.');
  }
  const profiles = new Map<string, LensProfile>();
  const seen = new Set<string>();
  for (const profile of raw) {
    try {
      if (!profile || !hasText(profile.snapshotId) || !/^[a-f0-9]{64}$/.test(profile.snapshotId)
        || !hasText(profile.name)) {
        throw new Error('Invalid lens profile name or snapshot fingerprint.');
      }
      const { snapshotId, name, scanAt, itemCount, decisions } = profile;
      if (seen.has(snapshotId)) {
        profiles.delete(snapshotId);
        throw new Error('Duplicate lens profiles for one snapshot.');
      }
      seen.add(snapshotId);
      validateLensDecisions(decisions);
      const normalized: LensProfile = { snapshotId, name, decisions };
      // Optional display information must not invalidate a saved decision.
      if (hasText(scanAt) && Number.isFinite(Date.parse(scanAt))) normalized.scanAt = scanAt;
      if (Number.isSafeInteger(itemCount) && itemCount >= 0) normalized.itemCount = itemCount;
      profiles.set(snapshotId, normalized);
    } catch (error) {
      // Reject an import as a whole. A damaged local profile should not
      // reset unrelated snapshots, aliases, charts or theme preferences.
      if (mode === 'import') throw error;
    }
  }
  return [...profiles.values()];
}
