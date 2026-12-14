import type { CleanupRules } from '../types/photo';
import { applyBrandLookup, applyExactAlias, applyFieldCleanup, createDefaultCleanupRules } from './defaultCleanupRules';
import { isMissingLens, matchesLensOptics, recognizeLens } from './lensEvidence';
import type { LensDecision } from './lensProfiles';

export type LensSource = 'confirmed' | 'inferred' | 'saved' | 'assigned' | 'unresolved' | 'missing';

export interface LensContext {
  decisionId: string | null;
  cameraRaw: string;
  lensRaw: string;
  model: string;
  // null means no rule matched. An explicit mapping to Unknown is meaningful.
  brand: string | null;
}

interface LensIdentity extends LensContext {
  brand: string;
  modelSource: LensSource;
  brandSource: LensSource;
  reason: string;
}

export interface LensBodyGroup extends LensIdentity {
  mount: string;
  body: string;
  count: number;
  firstDate: string | null;
  lastDate: string | null;
}

type LensCandidate = Pick<LensBodyGroup, 'body' | 'model' | 'brand' | 'count' | 'firstDate' | 'lastDate'>;

export interface LensReviewRow extends Omit<LensBodyGroup, 'body'> {
  bodies: string[];
  suggestions: LensCandidate[];
}

const defaults = createDefaultCleanupRules();

// The manufacturer's name may be the only identifying text. At least
// one model or family token must remain after removing simple optics.
function hasModelDetail(model: string, brand: string): boolean {
  const label = model.toLowerCase().replace(brand.toLowerCase(), '').trim();
  const detail = label.replace(/^(?:fe|e)\s+/i, '')
    .replace(/\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?\s*mm/i, '')
    .replace(/f\/?\d+(?:\.\d+)?(?:-f?\d+(?:\.\d+)?)?/i, '');
  return /\d/.test(label) && /[a-z]/i.test(detail);
}

function identify(context: LensContext, rules: CleanupRules): LensIdentity {
  const { cameraRaw, lensRaw, model } = context;
  const base = { cameraRaw, lensRaw, model, decisionId: null };
  const renamed = model !== applyFieldCleanup(lensRaw, defaults.lens);
  const defaultBrand = applyBrandLookup(model, defaults.lensBrand);
  const savedBrand = context.brand !== null && (context.brand === 'Unknown' || context.brand !== defaultBrand);
  const evidence = recognizeLens(cameraRaw, lensRaw);
  if (renamed || savedBrand) {
    // Preserve the text a saved brand rule matched. A new built-in
    // inference must not silently give that rule a different model.
    const known = evidence?.source === 'confirmed' ||
      (defaultBrand !== 'Unknown' && hasModelDetail(model, defaultBrand));
    return {
      ...base, modelSource: renamed ? 'saved' : known ? 'confirmed' : 'unresolved',
      brand: context.brand ?? 'Unknown', brandSource: context.brand === null ? 'unresolved' : 'saved',
      reason: 'Matched a saved cleanup rule',
    };
  }
  if (isMissingLens(lensRaw)) {
    return {
      ...base, model: 'Unknown', brand: 'Unknown', modelSource: 'missing', brandSource: 'missing',
      reason: 'Missing or placeholder lens description',
    };
  }
  if (evidence) {
    // The brand audit also accepts the canonical name of a built-in lens.
    const override = applyExactAlias(evidence.model, rules.lensBrand.aliases);
    return {
      ...base, model: evidence.model, brand: override ?? evidence.brand,
      modelSource: evidence.source, brandSource: override ? 'saved' : evidence.source,
      reason: override ? 'Matched a saved brand mapping' : evidence.reason,
    };
  }
  // The bundled formatting rule strips the Leica prefix. Keep reported brand
  // evidence even when the remaining name alone does not establish a model.
  const prefix = /^Leica\s+/i.test(lensRaw) ? applyBrandLookup(lensRaw, rules.lensBrand) : 'Unknown';
  const brand = context.brand ?? prefix;
  const confirmed = brand !== 'Unknown';
  return {
    ...base, brand, brandSource: confirmed ? 'confirmed' : 'unresolved',
    modelSource: confirmed && !!context.brand && hasModelDetail(model, brand) ? 'confirmed' : 'unresolved',
    reason: confirmed ? 'Brand or model identifier in the reported description' : 'No identifying brand or model code',
  };
}

function assign(base: LensIdentity, choice: LensDecision, rules: CleanupRules): LensIdentity {
  if (choice.unresolved) {
    return {
      ...base, model: isMissingLens(base.lensRaw) ? 'Unknown' : base.lensRaw, brand: 'Unknown',
      modelSource: 'unresolved', brandSource: 'unresolved', decisionId: choice.id,
      reason: 'Deliberately left unresolved',
    };
  }
  const model = choice.model?.trim() ?? base.model;
  let brand = choice.brand?.trim() ?? base.brand;
  let brandSource: LensSource = choice.brand ? 'assigned' : base.brandSource;
  if (!choice.brand && model !== base.model) {
    brand = applyBrandLookup(model, rules.lensBrand);
    if (brand === 'Unknown') brand = recognizeLens(base.cameraRaw, model)?.brand ?? 'Unknown';
    brandSource = brand === 'Unknown' ? 'unresolved' : 'assigned';
  }
  return {
    ...base, model, brand, brandSource, decisionId: choice.id,
    modelSource: choice.model ? 'assigned' : base.modelSource,
    reason: choice.model ? 'Model assigned in this profile' : 'Brand assigned in this profile',
  };
}

// All chart dimensions, CSV labels and linked filter values use the same
// readable key. Qualify ambiguous labels once across the whole catalog,
// before any filters. A literal label may itself look like a qualified key.
export function resolveLenses(
  contexts: LensContext[], rules: CleanupRules, decisions: readonly LensDecision[]
) {
  const byId = new Map(decisions.map(choice => [choice.id, choice]));
  const identities = contexts.map(context => {
    const base = identify(context, rules);
    return context.decisionId ? assign(base, byId.get(context.decisionId)!, rules) : base;
  });

  const brands = new Map<string, Set<string>>();
  for (const { model, brand } of identities) {
    const group = brands.get(model) ?? new Set<string>();
    group.add(brand);
    brands.set(model, group);
  }
  const keys = new Map<string, string>();
  const reserved = new Set(brands.keys());
  for (const model of [...brands.keys()].sort()) {
    const group = brands.get(model)!;
    for (const brand of [...group].sort()) {
      let key = model;
      if (group.size > 1) {
        key += ' · ' + brand;
        while (reserved.has(key)) key += ' ·';
        reserved.add(key);
      }
      keys.set(JSON.stringify([model, brand]), key);
    }
  }
  return identities.map(item => ({ ...item, key: keys.get(JSON.stringify([item.model, item.brand]))! }));
}

type Usage = Pick<LensBodyGroup, 'count' | 'firstDate' | 'lastDate'>;

function addUsage(group: Usage, item: Usage) {
  group.count += item.count;
  if (item.firstDate && (!group.firstDate || item.firstDate < group.firstDate)) group.firstDate = item.firstDate;
  if (item.lastDate && (!group.lastDate || item.lastDate > group.lastDate)) group.lastDate = item.lastDate;
}

// Only use reported identities from the same recorded body. Suggestions,
// personal decisions and generic camera names cannot seed further matches.
export function groupLensReview(rows: LensBodyGroup[]): LensReviewRow[] {
  const groups = new Map<string, LensReviewRow>();
  const evidence = new Map<string, LensBodyGroup[]>();
  const bodyKey = (camera: string, body: string) => JSON.stringify([camera, body]);
  for (const row of rows) {
    const { body, ...item } = row;
    const key = JSON.stringify([item.cameraRaw, item.lensRaw, item.decisionId]);
    const group = groups.get(key);
    if (group) {
      group.bodies.push(body);
      addUsage(group, item);
    } else {
      groups.set(key, { ...item, bodies: [body], suggestions: [] });
    }
    if (body && body !== 'Unknown' && !item.decisionId
        && item.modelSource === 'confirmed' && item.brandSource === 'confirmed') {
      const k = bodyKey(item.cameraRaw, body);
      const list = evidence.get(k) ?? [];
      list.push(row);
      evidence.set(k, list);
    }
  }
  for (const group of groups.values()) {
    if (group.decisionId || group.brandSource !== 'unresolved' || group.modelSource !== 'unresolved') continue;
    for (const body of group.bodies) {
      for (const item of evidence.get(bodyKey(group.cameraRaw, body)) ?? []) {
        const { model, brand, count, firstDate, lastDate } = item;
        if (!matchesLensOptics(group.lensRaw, model)) continue;
        const candidate = group.suggestions.find(s => s.body === body && s.model === model && s.brand === brand);
        if (candidate) addUsage(candidate, item);
        else group.suggestions.push({ body, model, brand, count, firstDate, lastDate });
      }
    }
    group.suggestions.sort((a, b) => b.count - a.count);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.lensRaw.localeCompare(b.lensRaw));
}
