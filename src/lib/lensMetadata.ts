import type { LensDecision } from '../types/photo';
import { isMissingLens } from './lensEvidence';
import { lensSpecKey, type LensSpecOverride } from './lensSpecOverrides';
import {
  LENS_TRAIT_LABELS,
  classifyApertureType,
  classifyFocalCoverages,
  classifyLensSpeed,
  classifyLensType,
  classifyPrimaryFocalClass,
  classifyProjection,
  parseLensSpecsFromName,
  type LensApertureTypeLabel,
  type LensFocalClassLabel,
  type LensProjectionLabel,
  type LensSpeedLabel,
  type LensTraitKey,
  type LensTypeLabel,
} from './lensSpecsParser';
import { originalLensIdentity, type LensSource } from './lensReview';
import type { LensReference } from './lensSuggestions';

type LensSpecSource = 'lensfun' | 'parsed' | 'observed' | 'unmatched' | 'user';

export interface ResolvedLensSpecs {
  /** Identity shared by the editor and resolver, independent of the chart label. */
  identity?: { model: string; maker: string };
  lensType: LensTypeLabel;
  focalMin: number | null;
  focalMax: number | null;
  focalClass: LensFocalClassLabel;
  focalClasses: Exclude<LensFocalClassLabel, 'Unknown'>[];
  maxApWide: number | null;
  maxApTele: number | null;
  speedClass: LensSpeedLabel;
  apertureType: LensApertureTypeLabel;
  projection: LensProjectionLabel;
  traits: string[];
  specSource: LensSpecSource;
  /** Endpoints seen in photos, which may only cover part of the rated zoom range. */
  observedFocal?: boolean;
}

export interface LensSpecIdentityInput {
  cameraRaw: string;
  lensRaw: string;
  decisionId: string | null;
  model: string;
  modelSource?: LensSource;
  brandSource?: LensSource;
  choice?: Pick<LensDecision, 'model' | 'brand' | 'unresolved'>;
  brand: string;
  maker?: string | null;
  beforeFormatting?: string | null;
}

export interface LensReferenceIndex {
  byBrandModel: Map<string, LensReference[]>;
  byModel: Map<string, LensReference[]>;
}

export interface ResolveLensSpecsOptions {
  cameraMountsByRaw?: ReadonlyMap<string, string>;
  observedFocalsByKey?: ReadonlyMap<string, { min: number; max: number }>;
  overrides?: readonly LensSpecOverride[];
}

export function lensMetadataKey(
  cameraRaw: string,
  lensRaw: string,
  decisionId: string | null,
): string {
  return `${cameraRaw}\0${lensRaw}\0${decisionId ?? ''}`;
}

function normalizeBrand(brand: string): string {
  return brand.trim().toLowerCase().replace(/\s+/g, '');
}

function normalizeModel(model: string, brand = ''): string {
  let text = model.trim().toLowerCase();
  const maker = brand.trim().toLowerCase();
  if (maker && maker !== 'unknown' && text.startsWith(maker + ' ')) {
    text = text.slice(maker.length).trimStart();
  }
  return text
    .replace(/[–—−]/g, '-')
    .replace(/f\//g, 'f')
    .replace(/(\d)\.0+(?=\D|$)/g, '$1')
    .replace(/[\s-]+/g, '')
    .replace(/[^a-z0-9.+:×x]/g, '');
}

function pushUnique(map: Map<string, LensReference[]>, key: string, lens: LensReference): void {
  if (!key) return;
  const list = map.get(key);
  if (!list) {
    map.set(key, [lens]);
    return;
  }
  if (!list.includes(lens)) {
    list.push(lens);
  }
}

export function indexLensReferenceDb(lenses: readonly LensReference[]): LensReferenceIndex {
  const byBrandModel = new Map<string, LensReference[]>();
  const byModel = new Map<string, LensReference[]>();

  for (const lens of lenses) {
    const brandKey = normalizeBrand(lens.brand);
    for (const rawName of [lens.model, lens.english]) {
      if (!rawName || !rawName.trim()) continue;
      const modelKey = normalizeModel(rawName, lens.brand);
      if (!modelKey) continue;
      if (brandKey) {
        pushUnique(byBrandModel, `${brandKey}:${modelKey}`, lens);
      }
      pushUnique(byModel, modelKey, lens);
      const fullModelKey = normalizeModel(rawName, '');
      if (fullModelKey && fullModelKey !== modelKey) {
        pushUnique(byModel, fullModelKey, lens);
      }
    }
  }

  return { byBrandModel, byModel };
}

function fitsMount(mount: string, options: readonly string[]): boolean {
  return options.includes(mount) || (mount === 'Canon EF-S' && options.includes('Canon EF'));
}

function candidateSignature(lens: LensReference): string {
  const parsed = parseLensSpecsFromName(lens.model);
  return JSON.stringify([
    lens.focal ?? parsed.focal,
    lens.maxAp ?? parsed.maxAp,
    lens.type ?? (parsed.fisheye ? 'fisheye' : null),
    [...(lens.traits ?? parsed.traits)].sort(),
  ]);
}

function pickUnambiguousCandidate(
  candidates: readonly LensReference[],
  cameraMount?: string,
): LensReference | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  let pool: readonly LensReference[] = candidates;
  if (cameraMount && cameraMount !== 'Unknown' && cameraMount !== 'Fixed Lens') {
    const mountMatches = candidates.filter((entry) => fitsMount(cameraMount, entry.mounts));
    if (mountMatches.length === 1) return mountMatches[0];
    if (mountMatches.length > 1) pool = mountMatches;
  }

  const firstSig = candidateSignature(pool[0]);
  if (pool.every((entry) => candidateSignature(entry) === firstSig)) {
    return pool[0];
  }
  return null;
}

function lookupLensReference(
  index: LensReferenceIndex,
  name: string,
  brandCandidates: readonly string[],
  cameraMount?: string,
  chosenBrand?: string,
): LensReference | null {
  for (const brand of brandCandidates) {
    const brandKey = normalizeBrand(brand);
    const modelKey = normalizeModel(name, brand);
    if (!brandKey || !modelKey) continue;
    const bucket = index.byBrandModel.get(`${brandKey}:${modelKey}`);
    if (bucket?.length) return pickUnambiguousCandidate(bucket, cameraMount);
  }
  if (chosenBrand) return null;

  const modelKeys = new Set(['', ...brandCandidates].map(brand => normalizeModel(name, brand)));
  const modelMatches = new Set<LensReference>();
  for (const key of modelKeys) {
    for (const entry of index.byModel.get(key) ?? []) modelMatches.add(entry);
  }
  return pickUnambiguousCandidate([...modelMatches], cameraMount);
}

function sharedIdentity(row: LensSpecIdentityInput, index: LensReferenceIndex) {
  if (row.choice?.unresolved) return;
  let model = row.model;
  let maker = row.beforeFormatting ?? row.maker ?? row.brand;
  if (row.modelSource === 'saved' && !row.choice?.model) {
    const original = originalLensIdentity(row.cameraRaw, row.lensRaw);
    if (lensSpecKey(original) && (row.brandSource === 'unresolved' ||
        normalizeBrand(maker) === normalizeBrand(original.maker))) {
      model = original.model;
      maker = original.maker;
    }
  }
  if (!lensSpecKey({ maker, model, modelSource: row.modelSource })) return;
  // Only collapse reference aliases when the maker and spelling identify
  // exactly one entry without consulting the current camera's mount.
  const bucket = index.byBrandModel.get(normalizeBrand(maker) + ':' + normalizeModel(model, maker));
  if (bucket?.length === 1 && lensSpecKey({ maker, model: bucket[0].model })) {
    model = bucket[0].model;
  }
  return { maker, model };
}

function buildTraits(
  traitKeys: Iterable<LensTraitKey>,
  projection: LensProjectionLabel,
): string[] {
  const out = new Set<string>();
  for (const key of traitKeys) {
    const label = LENS_TRAIT_LABELS[key];
    if (label) out.add(label);
  }
  if (projection === 'Fisheye') out.add('Fisheye');
  if (projection === 'Panoramic') out.add('Panoramic');
  return [...out].sort((a, b) => a.localeCompare(b));
}

function unknownLensSpecs(): ResolvedLensSpecs {
  return {
    lensType: 'Unknown',
    focalMin: null,
    focalMax: null,
    focalClass: 'Unknown',
    focalClasses: [],
    maxApWide: null,
    maxApTele: null,
    speedClass: 'Unknown',
    apertureType: 'Unknown',
    projection: 'Unknown',
    traits: [],
    specSource: 'unmatched',
  };
}

function isObservedZoom(observed: { min: number; max: number } | undefined): observed is {
  min: number;
  max: number;
} {
  if (!observed) return false;
  const { min, max } = observed;
  return (
    classifyLensType([min, max]) === 'Zoom' &&
    (max - min) / min > 0.05 &&
    max - min >= 1.5
  );
}

function uniqueStrings(values: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function resolveLensSpecs(
  identities: readonly LensSpecIdentityInput[],
  lensDb: readonly LensReference[],
  options?: ResolveLensSpecsOptions,
): Map<string, ResolvedLensSpecs> {
  const index = indexLensReferenceDb(lensDb);
  const resolved = new Map<string, ResolvedLensSpecs>();
  const overrides = new Map<string, LensSpecOverride>();
  for (const override of options?.overrides ?? []) {
    const key = lensSpecKey(override);
    if (key) overrides.set(key, override);
  }

  for (const row of identities) {
    const key = lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId);
    if (isMissingLens(row.model)) {
      resolved.set(key, unknownLensSpecs());
      continue;
    }

    const brands = uniqueStrings([row.beforeFormatting, row.brand]).filter(brand => !isMissingLens(brand));
    const mount = options?.cameraMountsByRaw?.get(row.cameraRaw);
    const lookup = (name: string) => row.choice?.unresolved
      ? null : lookupLensReference(index, name, brands, mount, row.choice?.brand);
    let match = lookup(row.model);
    let parsed = parseLensSpecsFromName(row.model);
    let hasParsed = Boolean(parsed.focal || parsed.maxAp || parsed.traits.length || parsed.fisheye);
    if (!match && !isMissingLens(row.lensRaw)) {
      const sameName = ['', ...brands].some(brand => {
        const modelKey = normalizeModel(row.model, brand);
        return modelKey && modelKey === normalizeModel(row.lensRaw, brand);
      });
      // A saved text-only alias can still identify the reported lens. A
      // personal model assignment defines a new identity for its scope.
      const displayAlias = row.modelSource === 'saved' && !hasParsed && !row.choice?.model;
      if (sameName || displayAlias) {
        match = lookup(row.lensRaw);
        if (!hasParsed) {
          parsed = parseLensSpecsFromName(row.lensRaw);
          hasParsed = Boolean(parsed.focal || parsed.maxAp || parsed.traits.length || parsed.fisheye);
        }
      }
    }

    const traits = match?.traits ?? parsed.traits;
    const adapted = traits.includes('tc') || traits.includes('converter');
    const identity = sharedIdentity(row, index);
    const overrideKey = overrides.size && identity ? lensSpecKey(identity) : null;
    const override = overrideKey ? overrides.get(overrideKey) : undefined;
    const typedAperture = override?.maxAp;
    const variableAperture = typedAperture && typedAperture[0] !== typedAperture[1];
    const editedType = override?.type ?? (override?.focal ? classifyLensType(override.focal)
      : variableAperture ? 'Zoom' : undefined);
    const observed = options?.observedFocalsByKey?.get(key);
    // Converter metadata can still report the bare lens. Only a resolved
    // system can provide its combined range.
    const useObserved = !match?.focal && !parsed.focal && !adapted && isObservedZoom(observed);
    const inferredFocal = match?.focal ?? parsed.focal ??
      (useObserved ? [observed.min, observed.max] as const : undefined);
    const inferredType = classifyLensType(inferredFocal);
    const lensType = editedType ?? inferredType;
    const focal = override?.focal ?? (lensType === inferredType ? inferredFocal : undefined);
    const inferredAperture = match?.maxAp ?? parsed.maxAp;
    const inconsistentAperture = override && lensType === 'Prime' && inferredAperture
      && inferredAperture[0] !== inferredAperture[1];
    const maxAp = typedAperture ?? (inconsistentAperture ? undefined : inferredAperture);
    const projection = classifyProjection(match?.type, !match?.type && parsed.fisheye,
      Boolean(match && (!adapted || match.focal)));
    const maxApWide = maxAp?.[0] ?? null;
    const maxApTele = maxAp?.[1] ?? null;

    resolved.set(key, {
      identity,
      lensType,
      focalMin: focal?.[0] ?? null,
      focalMax: focal?.[1] ?? null,
      focalClass: classifyPrimaryFocalClass(focal),
      focalClasses: classifyFocalCoverages(focal),
      maxApWide,
      maxApTele,
      speedClass: classifyLensSpeed(maxApWide),
      apertureType: typedAperture ? (variableAperture ? 'Variable' : 'Constant')
        : classifyApertureType(maxApWide, maxApTele, lensType),
      projection,
      traits: buildTraits(traits, projection),
      specSource: override ? 'user' : match ? 'lensfun' : hasParsed ? 'parsed' : useObserved ? 'observed' : 'unmatched',
      ...(useObserved && focal === inferredFocal ? { observedFocal: true } : {}),
    });
  }
  return resolved;
}
