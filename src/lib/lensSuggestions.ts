import type { LensDecision } from '../types/photo';
import {
  CONVERTER_PATTERN,
  isMissingLens,
  lensPrefixesCompatible,
  parseLensOptics,
  type ParsedLensOptics,
} from './lensEvidence';
import type { LensReviewRow } from './lensReview';
import type { LensProjectionType, LensTraitKey } from './lensSpecsParser';

export interface LensReference {
  brand: string;
  model: string;
  english?: string;
  mounts: string[];
  marketed?: string;
  type?: LensProjectionType;
  crop?: number;
  focal?: [number, number];
  maxAp?: [number, number];
  traits?: LensTraitKey[];
}

// Shortlisting accepts focal-only reports as weak clues. It is intentionally
// independent of the stricter resolver used to identify a lens.
function readLensOptics(label: string, generic = false) {
  return parseLensOptics(label, {
    generic,
    allowFocalOnly: true,
    allowSuffixes: generic ? ['OSS', 'G SSM'] : undefined,
  });
}

export interface CatalogLens extends LensReference {
  aliases: string[];
}

export interface PotentialLens extends LensReference {
  seen?: LensReviewRow;
  cameraMountOnly: boolean;
  basis: 'label' | 'optics' | 'focal';
  otherMount: boolean;
  slower: boolean;
}

const keyFor = (brand: string, model: string) => {
  const lower = model.toLowerCase();
  const maker = brand.toLowerCase();
  const name = lower.startsWith(maker + ' ') ? lower.slice(maker.length) : lower;
  return maker + ':' + name.replace(/f\//g, 'f').replace(/\s/g, '');
};

function fits(mount: string, options: string[]) {
  return options.includes(mount) || (mount === 'Canon EF-S' && options.includes('Canon EF'));
}

function displayName(lens: LensReference) {
  // Use a more specific translation when the identifier is just optics.
  // Otherwise preserve model codes that the English name sometimes omits.
  // A maker-prefixed spelling is useful even for malformed optics that
  // must stay out of the matching index.
  const bare = /^\d[\d. -]*mm\s*f\/?[\d. -]+$/i.test(lens.model);
  return lens.english && (readLensOptics(lens.model, true) ||
    (bare && lens.english === lens.brand + ' ' + lens.model)) ? lens.english : lens.model;
}

function isInterchangeable(mount: string) {
  return !!mount && mount !== 'Fixed Lens' && mount !== 'Unknown';
}

function rank(item: PotentialLens) {
  // Body mount is a clue. A photographer may have used an adapter.
  return (item.otherMount ? 8 : 0) + (item.slower ? 4 : 0)
    + (item.seen ? 0 : item.basis === 'label' ? 1 : 2);
}

// Build this index only for review. No candidates ever enter photos_clean.
// Both local and reference lenses are indexed by focal endpoints so that
// a 70mm prime and a 24–70mm zoom never enter the same shortlist.
export function lensOptions(
  rows: readonly LensReviewRow[], reference: readonly LensReference[], decisions: readonly LensDecision[] = [],
) {
  const brands = new Set<string>();
  const brandsByModel = new Map<string, string | null>();
  function complete(model: string, brand: string) {
    const known = !!brand && !isMissingLens(brand);
    if (known) brands.add(brand);
    if (!model || isMissingLens(model)) return;
    const previous = brandsByModel.get(model);
    brandsByModel.set(model, known && (previous === undefined || previous === brand) ? brand : null);
  }

  // An identical report can describe different adapted lenses on different
  // cameras. Offer prior names for completion and annotate their source.
  // Never feed these decisions into the matching index.
  const used = new Map<string, LensDecision[]>();
  const seenChoices = new Set<string>();
  for (const d of decisions) {
    if (!d.enabled || d.unresolved) continue;
    const key = JSON.stringify([d.lensRaw, d.cameraRaw, d.model, d.brand]);
    if (seenChoices.has(key)) continue;
    seenChoices.add(key);
    complete(d.model ?? '', d.brand ?? '');
    const list = used.get(d.lensRaw) ?? [];
    list.push(d);
    used.set(d.lensRaw, list);
  }

  type Entry = LensReference & { spec: ParsedLensOptics; seen?: LensReviewRow };
  const byFocal = new Map<string, Entry[]>();
  function index(lens: LensReference, seen?: LensReviewRow) {
    if (CONVERTER_PATTERN.test(lens.model) || CONVERTER_PATTERN.test(lens.english ?? '')) return;
    // Lensfun identifiers such as "LUMIX S 50/F1.8" have readable English
    // aliases. Never replace conflicting or invalid mm ranges, or turn a
    // translation into evidence from the photographer's own catalog.
    const primary = readLensOptics(lens.model);
    const spec = primary ?? (!seen && lens.english && !/\d\s*mm/i.test(lens.model)
      ? readLensOptics(lens.english) : null);
    if (!spec?.aperture) return;
    const list = byFocal.get(spec.focal) ?? [];
    list.push({ ...lens, spec, seen });
    byFocal.set(spec.focal, list);
  }
  const byName = new Map<string, Pick<LensReference, 'mounts' | 'marketed'>>();
  const marketedFor = (lens: Pick<LensReference, 'brand' | 'model'>) =>
    byName.get(keyFor(lens.brand, lens.model))?.marketed;
  for (const lens of reference) {
    for (const name of [lens.model, lens.english]) {
      if (!name) continue;
      const key = keyFor(lens.brand, name);
      const previous = byName.get(key);
      byName.set(key, previous ? {
        mounts: [...new Set([...previous.mounts, ...lens.mounts])],
        // Suppress dates on ambiguous aliases, including an undated variant.
        marketed: previous.marketed === lens.marketed ? lens.marketed : undefined,
      } : lens);
    }
  }
  for (const row of rows) {
    const bare = row.modelSource === 'unresolved';
    const maker = row.maker ?? row.brand;
    complete(bare ? '' : row.model, maker);
    if (!row.decisionId && row.brandSource === 'confirmed' &&
        row.modelSource === 'confirmed' && isInterchangeable(row.mount)) {
      // An EF lens previously seen on a Sony E camera may be adapted.
      // Prefer documented mounts to the other camera's mount when known.
      const mounts = byName.get(keyFor(maker, row.model))?.mounts ?? [row.mount];
      index({ brand: maker, model: row.model, mounts }, row);
    }
  }
  // An adapter can change even the reported optics or suffix. Keep every
  // reference searchable independently of the stricter evidence index.
  const catalog = new Map<string, CatalogLens>();
  for (const lens of reference) {
    const model = displayName(lens);
    complete(model, lens.brand);
    index(lens);
    // A generic EXIF identifier and a named record can save the same choice.
    const key = JSON.stringify([lens.brand, model]);
    const entry: CatalogLens = catalog.get(key) ?? { brand: lens.brand, model, mounts: [], aliases: [] };
    entry.mounts = [...new Set([...entry.mounts, ...lens.mounts])];
    if (lens.type && !entry.type) entry.type = lens.type;
    if (lens.crop !== undefined && (entry.crop === undefined || lens.crop < entry.crop)) entry.crop = lens.crop;
    if (lens.focal && !entry.focal) entry.focal = lens.focal;
    if (lens.maxAp && !entry.maxAp) entry.maxAp = lens.maxAp;
    if (lens.traits?.length) entry.traits = [...new Set([...(entry.traits ?? []), ...lens.traits])];
    for (const name of [lens.model, lens.english]) {
      if (name && name !== model && !entry.aliases.includes(name)) entry.aliases.push(name);
    }
    entry.marketed = marketedFor(entry);
    catalog.set(key, entry);
  }

  const potential = new Map<LensReviewRow, PotentialLens[]>();
  for (const row of rows) {
    if (row.decisionId || isMissingLens(row.lensRaw) || row.mount === 'Fixed Lens' ||
        ![row.brandSource, row.modelSource].some(source => source === 'saved' || source === 'unresolved')) continue;
    const known = row.brandSource === 'confirmed' ? (row.maker ?? row.brand).toLowerCase() : '';
    const raw = row.lensRaw.trim().toLowerCase();
    const text = known && raw.startsWith(known + ' ') ? raw.slice(known.length) : raw;
    const target = readLensOptics(text, true);
    if (!target) continue;
    const strong = new Set(row.suggestions.map(s => keyFor(s.brand, s.model)));
    const matches = new Map<string, PotentialLens>();
    for (const entry of byFocal.get(target.focal) ?? []) {
      const { brand, spec, mounts, seen } = entry;
      if (known && known !== brand.toLowerCase()) continue;
      if (target.aperture && target.aperture !== spec.aperture) continue;
      if (target.suffix && !(' ' + spec.suffix.replace(/\s+/g, ' ') + ' ').includes(' ' + target.suffix + ' ')) continue;
      const label = entry.model.toLowerCase();
      if (!lensPrefixesCompatible(target.prefix, spec.prefix)) continue;
      const model = displayName(entry);
      const key = keyFor(brand, model);
      if (strong.has(key)) continue;
      const match: PotentialLens = {
        brand, model, mounts, seen, marketed: byName.get(key)?.marketed,
        cameraMountOnly: !!seen && !byName.has(key),
        basis: raw === label ? 'label' : target.aperture ? 'optics' : 'focal',
        otherMount: isInterchangeable(row.mount) && !fits(row.mount, mounts),
        // Allow about one sixth of a stop for nominal vs recorded apertures.
        slower: !target.aperture && !!row.widest && spec.fastest !== null &&
          spec.fastest > row.widest * 1.06,
      };
      if (entry.type) match.type = entry.type;
      if (entry.crop !== undefined) match.crop = entry.crop;
      if (entry.focal) match.focal = entry.focal;
      if (entry.maxAp) match.maxAp = entry.maxAp;
      if (entry.traits?.length) match.traits = entry.traits;
      const prior = matches.get(key);
      if (!prior || rank(match) < rank(prior)) matches.set(key, match);
    }
    if (matches.size) potential.set(row, [...matches.values()].sort((a, b) => rank(a) - rank(b)));
  }
  return {
    brands: [...brands], models: [...brandsByModel.keys()], brandsByModel,
    potential, used, catalog: [...catalog.values()], marketedFor,
  };
}

interface LensShortcut {
  label: string;
  model?: string;
  brand?: string;
  strongCount: number;
  possibleCount: number;
  usedCount: number;
}

export function lensShortcut(row: LensReviewRow, options: ReturnType<typeof lensOptions>): LensShortcut | undefined {
  const strongCount = row.suggestions.length;
  const possibleCount = options.potential.get(row)?.length ?? 0;
  const usedCount = options.used.get(row.lensRaw)?.length ?? 0;
  const counts = { strongCount, possibleCount, usedCount };
  const strong = row.suggestions[0];
  // A one-click decision applies to the entire report. Unsupported bodies
  // and missing serials must still be reviewed, even with a unique match.
  const supported = new Set(row.suggestions.map(s => s.body));
  if (strong && row.bodies.size && [...row.bodies.keys()].every(body =>
    body.trim() && body !== 'Unknown' && supported.has(body)) &&
    row.suggestions.every(s => s.model === strong.model && s.brand === strong.brand)) {
    return { ...counts, label: 'Same body · ' + strong.model, model: strong.model, brand: strong.brand };
  }
  // A suggestion count is a route to inspect the alternatives. Only a
  // distinct same-body model is eligible for a one-click assignment.
  const label = strongCount ? `${strongCount} same-body match${strongCount === 1 ? '' : 'es'}` :
    possibleCount ? `${possibleCount} possible match${possibleCount === 1 ? '' : 'es'}` :
    usedCount ? `Used by you (${usedCount})` : '';
  return label ? { ...counts, label } : undefined;
}

function normalize(value: string) {
  return value.toLowerCase().replace(/f\//g, 'f').replace(/\s*[-–—]\s*/g, '-');
}

export function searchLenses<T extends CatalogLens | PotentialLens>(
  lenses: T[], query: string, brand = '', mount = '',
): T[] {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  return lenses.filter(lens => {
    if (brand && brand !== lens.brand || mount && !lens.mounts.includes(mount)) return false;
    if (!terms.length) return true;
    const extra = 'aliases' in lens ? lens.aliases : [lens.seen?.cameraRaw];
    const text = normalize([lens.brand, lens.model, ...lens.mounts, ...extra].join(' '));
    return terms.every(term => text.includes(term));
  });
}
