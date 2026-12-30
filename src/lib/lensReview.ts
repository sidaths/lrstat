import type { AliasRule, CleanupRules, LensDecision, RegexRule } from '../types/photo';
import { applyBrandLookup, applyFieldCleanup, createDefaultCleanupRules, matchBrandLookup } from './defaultCleanupRules';
import type { ResolvedLensSpecs } from './lensMetadata';
import { isMissingLens, matchesLensOptics, recognizeLens } from './lensEvidence';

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

// A second lookup can replace the one on the cleaned model in DuckDB.
// Record this at the branch that uses it. Equal labels do not tell us
// which rule was used, or even which model was tested.
interface LensResolution extends LensIdentity {
  lookup?: { key: string; alias?: AliasRule; pattern?: RegexRule };
  fallback?: string;
  usedFallback?: boolean;
}

export interface LensBodyGroup extends LensIdentity {
  /** Maker used for identification when the displayed brand has been formatted. */
  maker?: string;
  mount: string;
  body: string;
  count: number;
  /** Smallest valid f-number actually used, independent of the lens rating. */
  widest?: number | null;
  firstDate: string | null;
  lastDate: string | null;
}

type LensCandidate = Pick<LensBodyGroup, 'body' | 'model' | 'brand' | 'count' | 'firstDate' | 'lastDate'>;

export interface LensReviewRow extends Omit<LensBodyGroup, 'body'> {
  /** Published optical evidence for this exact camera, report and decision. */
  specs?: ResolvedLensSpecs;
  /** Body counts across dates, including rows with no serial. */
  bodies: Map<string, number>;
  suggestions: LensCandidate[];
  /** Only available when deliberately reopening a personal decision. */
  editEvidence?: LensCandidate[];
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

function identify(context: LensContext, rules: CleanupRules): LensResolution {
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
      reason: 'Matched a saved cleanup rule', fallback: evidence?.brand,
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
    const alias = rules.lensBrand.aliases.find(a => a.enabled && a.from === evidence.model);
    return {
      ...base, model: evidence.model, brand: alias?.to ?? evidence.brand,
      modelSource: evidence.source, brandSource: alias ? 'saved' : evidence.source,
      reason: alias ? 'Matched a saved brand mapping' : evidence.reason,
      lookup: { key: evidence.model, alias }, fallback: evidence.brand, usedFallback: !alias,
    };
  }
  // The bundled formatting rule strips the Leica prefix. Keep reported brand
  // evidence even when the remaining name alone does not establish a model.
  const prefix = context.brand === null && /^Leica\s+/i.test(lensRaw)
    ? matchBrandLookup(lensRaw, rules.lensBrand) : undefined;
  const brand = context.brand ?? prefix?.brand ?? 'Unknown';
  const confirmed = brand !== 'Unknown';
  return {
    ...base, brand, brandSource: confirmed ? 'confirmed' : 'unresolved',
    modelSource: confirmed && !!context.brand && hasModelDetail(model, brand) ? 'confirmed' : 'unresolved',
    reason: confirmed ? 'Brand or model identifier in the reported description' : 'No identifying brand or model code',
    lookup: prefix && { key: prefix.alias?.from ?? model, alias: prefix.alias, pattern: prefix.pattern },
  };
}

// An exact display rename may have removed the only maker or model text.
// Recover an independently identified report for its optical settings.
export function originalLensIdentity(cameraRaw: string, lensRaw: string) {
  const model = applyFieldCleanup(lensRaw, defaults.lens);
  const brand = applyBrandLookup(model, defaults.lensBrand);
  const original = identify({ cameraRaw, lensRaw, model, decisionId: null,
    brand: brand === 'Unknown' ? null : brand }, defaults);
  return { model: original.model, maker: original.brand, modelSource: original.modelSource };
}

function assign(base: LensResolution, choice: LensDecision, rules: CleanupRules): LensResolution {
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
  let { lookup, fallback, usedFallback } = base;
  if (!choice.brand && model !== base.model) {
    const match = matchBrandLookup(model, rules.lensBrand);
    lookup = { key: model, alias: match.alias, pattern: match.pattern };
    fallback = recognizeLens(base.cameraRaw, model)?.brand;
    usedFallback = match.brand === 'Unknown' && !!fallback;
    brand = usedFallback ? fallback! : match.brand;
    brandSource = brand === 'Unknown' ? 'unresolved' : 'assigned';
  }
  return {
    ...base, model, brand, brandSource, decisionId: choice.id, lookup, fallback, usedFallback,
    modelSource: choice.model ? 'assigned' : base.modelSource,
    reason: choice.model ? 'Model assigned in this profile' : 'Brand assigned in this profile',
  };
}

// Resolve the evidence before any display formatting. Changing a brand
// spelling must never affect which lens was identified.
export function resolveLenses(
  contexts: LensContext[], rules: CleanupRules, decisions: readonly LensDecision[]
) {
  const byId = new Map(decisions.map(choice => [choice.id, choice]));
  return contexts.map(context => {
    const base = identify(context, rules);
    const choice = context.decisionId ? byId.get(context.decisionId) : undefined;
    if (context.decisionId && !choice) throw new Error('Lens decisions changed. Refresh the review.');
    const beforeDecision = choice && { model: base.model, brand: base.brand };
    return { ...(choice ? assign(base, choice, rules) : base), choice, beforeDecision };
  });
}

export type LensLabelInput = { brand: string; model: string; choice?: LensDecision };

// A model-only choice can still derive its maker from the rules. Respect
// explicit assignments and keep missing evidence out of catch-all patterns.
export function canFormatBrand(row: LensLabelInput) {
  return !row.choice?.brand && !row.choice?.unresolved && row.brand !== 'Unknown';
}

// The final spelling determines which models need a suffix. Qualify once
// across the whole catalog, even in previews of a single rule or name.
export function labelLenses<T extends LensLabelInput>(rows: T[], formatted: ReadonlyMap<string, string>) {
  const identities = rows.map(row => ({
    ...row, beforeFormatting: row.brand,
    brand: canFormatBrand(row) ? formatted.get(row.brand) ?? row.brand : row.brand,
  }));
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
  return identities.map(item => ({ ...item, chartName: keys.get(JSON.stringify([item.model, item.brand]))! }));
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
      group.bodies.set(body, (group.bodies.get(body) ?? 0) + item.count);
      if (item.widest != null && (group.widest == null || item.widest < group.widest)) {
        group.widest = item.widest;
      }
      addUsage(group, item);
    } else {
      groups.set(key, { ...item, bodies: new Map([[body, item.count]]), suggestions: [] });
    }
    if (body.trim() && body !== 'Unknown' && !item.decisionId
        && item.modelSource === 'confirmed' && item.brandSource === 'confirmed') {
      const k = bodyKey(item.cameraRaw, body);
      const list = evidence.get(k) ?? [];
      list.push(row);
      evidence.set(k, list);
    }
  }
  for (const group of groups.values()) {
    if (!group.decisionId && (group.brandSource !== 'unresolved' || group.modelSource !== 'unresolved')) continue;
    const matches: LensCandidate[] = [];
    for (const body of group.bodies.keys()) {
      for (const item of evidence.get(bodyKey(group.cameraRaw, body)) ?? []) {
        const { model, count, firstDate, lastDate } = item;
        const brand = item.maker ?? item.brand;
        if (!matchesLensOptics(group.lensRaw, model)) continue;
        const candidate = matches.find(s => s.body === body && s.model === model && s.brand === brand);
        if (candidate) addUsage(candidate, item);
        else matches.push({ body, model, brand, count, firstDate, lastDate });
      }
    }
    matches.sort((a, b) => b.count - a.count);
    if (group.decisionId) group.editEvidence = matches;
    else group.suggestions = matches;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.lensRaw.localeCompare(b.lensRaw));
}
