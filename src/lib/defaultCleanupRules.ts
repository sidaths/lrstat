import type { AliasRule, CleanupRules, FieldCleanupRules, RegexRule } from '../types/photo';
import { IPHONE_MODEL_ALIASES } from './iphoneModelAliases';

/**
 * Default EXIF, brand, and location cleanup rules ported from Data/proc_lr_db.py
 * plus country normalization and camera/lens brand groupings discovered in ss.lrcat.
 */
export function createDefaultCleanupRules(): CleanupRules {
  return {
    camera: {
      regexes: [],
      aliases: [
        { id: 'cam-8', from: 'FC7303', to: 'DJI Mini 2', enabled: true },
        ...IPHONE_MODEL_ALIASES.map(([from, to]) => ({
          id: `cam-iphone-${from.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
          from,
          to,
          enabled: true,
        })),
      ],
      postRegexes: [
        {
          id: 'cam-post-rx-1',
          pattern: '^Sony Alpha\\s+',
          replacement: 'Sony α',
          enabled: true,
        },
      ],
    },
    lens: {
      regexes: [
        // Strip Hasselblad-style focal length suffix (e.g. "XCD 20-35E@32" -> "XCD 20-35E")
        { id: 'lens-rx-1', pattern: '@\\d+(\\.\\d+)?$', replacement: '', enabled: true },
        // Strip leading "Leica " prefix so M lenses match Q3 fixed-lens naming
        { id: 'lens-rx-2', pattern: '^Leica\\s+', replacement: '', enabled: true },
      ],
      aliases: [
        // Normalize reported models without inferring a model from its optics.
        { id: 'lens-14', from: '35mm F1.4 DG HSM Art', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-20', from: '50mm F1.4 EX DG HSM', to: 'Sigma 50mm F1.4 EX DG HSM', enabled: true },
        { id: 'lens-26', from: 'EF24-105/4L IS USM', to: 'EF24-105mm f/4L IS USM', enabled: true },
        { id: 'lens-29', from: 'APO Summicron-M 90mm f/2 ASPH', to: 'APO SUMMICRON-M 90mm f/2 ASPH', enabled: true },
        { id: 'lens-30', from: 'Summilux-M 75mm f/1.4', to: 'SUMMILUX-M 75mm f/1.4', enabled: true },
      ],
      postRegexes: [],
    },
    country: {
      regexes: [],
      aliases: [
        { id: 'ctry-1', from: 'United States of America', to: 'United States', enabled: true },
        { id: 'ctry-2', from: 'England', to: 'United Kingdom', enabled: true },
      ],
    },
    cameraBrand: {
      aliases: [],
      regexes: [
        { id: 'cam-brand-rx-7', pattern: '^Apple\\b|^iPhone|^iPad', replacement: 'Apple', enabled: true },
      ],
    },
    lensBrand: {
      postRegexes: [],
      aliases: [
        { id: 'lens-brand-3', from: '100-400mm F5-6.3 DG DN OS', to: 'Sigma', enabled: true },
        { id: 'lens-brand-9', from: 'E 28-200mm F2.8-5.6 A071', to: 'Tamron', enabled: true },
        { id: 'lens-brand-23', from: 'XCD 20-35E', to: 'Hasselblad', enabled: true },
      ],
      regexes: [
        // E and FE alone can describe the mount on another manufacturer's lens.
        { id: 'lens-brand-rx-1', pattern: '^Sony\\b|^(FE|E)\\s+(?:PZ\\s+\\d|\\d.*\\b(?:GM|G|ZA|OSS)\\b)', replacement: 'Sony', enabled: true },
        { id: 'lens-brand-rx-2', pattern: '^EF(-S|-M)?\\s*\\d|^RF(-S)?\\s*\\d|^Canon\\b', replacement: 'Canon', enabled: true },
        { id: 'lens-brand-rx-3', pattern: '^(APO[- ])?SUMMICRON|^SUMMILUX|^NOCTILUX|^ELMAR|^Leica\\b', replacement: 'Leica', enabled: true },
        { id: 'lens-brand-rx-4', pattern: '^Sigma\\b|\\bDG\\s+(DN|HSM)\\b|\\bEX\\s+(DG|HSM)\\b', replacement: 'Sigma', enabled: true },
        { id: 'lens-brand-rx-5', pattern: '^Tamron\\b|\\bDi\\s+(II|III|VC)\\b', replacement: 'Tamron', enabled: true },
        { id: 'lens-brand-rx-6', pattern: '^Nikkor\\b|^Nikon\\b', replacement: 'Nikon', enabled: true },
        { id: 'lens-brand-rx-7', pattern: '^Zeiss\\b', replacement: 'Zeiss', enabled: true },
        { id: 'lens-brand-rx-8', pattern: '^Samyang\\b|^Rokinon\\b', replacement: 'Samyang', enabled: true },
        { id: 'lens-brand-rx-9', pattern: '^Tokina\\b', replacement: 'Tokina', enabled: true },
        { id: 'lens-brand-rx-10', pattern: '^Mandler\\b', replacement: 'Mandler', enabled: true },
        { id: 'lens-brand-rx-11', pattern: '^Thypoch\\b', replacement: 'Thypoch', enabled: true },
        { id: 'lens-brand-rx-12', pattern: '^Viltrox\\b', replacement: 'Viltrox', enabled: true },
        { id: 'lens-brand-rx-13', pattern: '^XCD\\b|^Hasselblad\\b', replacement: 'Hasselblad', enabled: true },
        { id: 'lens-brand-rx-14', pattern: '^DJI\\b', replacement: 'DJI', enabled: true },
        { id: 'lens-brand-rx-15', pattern: '^iPhone|^iPad|^Apple\\b', replacement: 'Apple', enabled: true },
      ],
    },
    cropFactor: {
      aliases: [],
      regexes: [],
    },
  };
}

function mergeFieldRules(
  existing: Partial<FieldCleanupRules> | undefined,
  defaults: FieldCleanupRules
): FieldCleanupRules {
  if (!existing) {
    return {
      regexes: defaults.regexes.map((r) => ({ ...r })),
      aliases: defaults.aliases.map((a) => ({ ...a })),
      ...(defaults.postRegexes
        ? { postRegexes: defaults.postRegexes.map((r) => ({ ...r })) }
        : {}),
    };
  }
  const hasPost =
    Array.isArray(existing.postRegexes) || Array.isArray(defaults.postRegexes);
  return {
    regexes: Array.isArray(existing.regexes)
      ? existing.regexes.map((r) => ({ ...r }))
      : defaults.regexes.map((r) => ({ ...r })),
    aliases: Array.isArray(existing.aliases)
      ? existing.aliases.map((a) => ({ ...a }))
      : defaults.aliases.map((a) => ({ ...a })),
    ...(hasPost
      ? {
          postRegexes: Array.isArray(existing.postRegexes)
            ? existing.postRegexes.map((r) => ({ ...r }))
            : (defaults.postRegexes ?? []).map((r) => ({ ...r })),
        }
      : {}),
  };
}

/**
 * Ensures loaded/imported cleanup rules have all expected fields (including
 * cameraBrand, lensBrand, and cropFactor) by filling missing fields from defaults.
 */
export function normalizeCleanupRules(raw?: Partial<CleanupRules>): CleanupRules {
  const defaults = createDefaultCleanupRules();
  if (!raw) return defaults;
  return {
    camera: mergeFieldRules(raw.camera, defaults.camera),
    lens: mergeFieldRules(raw.lens, defaults.lens),
    country: mergeFieldRules(raw.country, defaults.country),
    cameraBrand: mergeFieldRules(raw.cameraBrand, defaults.cameraBrand),
    lensBrand: mergeFieldRules(raw.lensBrand, defaults.lensBrand),
    cropFactor: mergeFieldRules(raw.cropFactor, defaults.cropFactor),
  };
}

/** Applies an ordered list of global regex replacements to a trimmed string. */
export function applyRegexList(rawValue: string, regexes?: readonly RegexRule[]): string {
  if (!rawValue) return 'Unknown';
  let value = rawValue.trim();
  if (!value) return 'Unknown';

  for (const rx of regexes ?? []) {
    if (!rx.enabled || !rx.pattern) continue;
    try {
      value = value.replace(new RegExp(rx.pattern, 'g'), rx.replacement);
    } catch {
      // Ignore invalid user-entered regex patterns
    }
  }

  return value.trim() || 'Unknown';
}

// Imported lists can have a disabled duplicate before the effective rule.
// Row edits and the manual editor must update the same entry in place.
export function editableAlias(rules: FieldCleanupRules, key: string) {
  const matches = rules.aliases.filter(a => a.from === key);
  return matches.find(a => a.enabled) ?? matches[0];
}

export function withExactMapping(
  rules: CleanupRules, field: keyof CleanupRules, key: string, to: string,
): CleanupRules {
  const existing = editableAlias(rules[field], key);
  const aliases = existing
    ? rules[field].aliases.map(a => a === existing ? { ...a, to, enabled: true } : a)
    : [{ id: `${field}-alias-${Date.now()}`, from: key, to, enabled: true }, ...rules[field].aliases];
  return { ...rules, [field]: { ...rules[field], aliases } };
}

/** Returns the target string for the first enabled exact alias match, or `null`. */
export function applyExactAlias(
  value: string,
  aliases?: readonly AliasRule[]
): string | null {
  for (const alias of aliases ?? []) {
    if (alias.enabled && value === alias.from) {
      return alias.to;
    }
  }
  return null;
}

/**
 * Pure JS reference implementation matching the DuckDB SQL cleanup pipeline:
 * 1) Apply enabled pre-regexes in order,
 * 2) Match exact alias map,
 * 3) Apply enabled post-regexes in order.
 */
export function applyFieldCleanup(rawValue: string, rules: FieldCleanupRules): string {
  const preCleaned = applyRegexList(rawValue, rules.regexes);
  if (preCleaned === 'Unknown' && !rawValue?.trim()) return 'Unknown';
  const aliased = applyExactAlias(preCleaned, rules.aliases);
  const mid = aliased ?? preCleaned;
  return applyRegexList(mid, rules.postRegexes);
}

/**
 * Pure JS reference implementation matching the DuckDB SQL brand-grouping pipeline:
 * 1) Match exact alias map against the cleaned model name,
 * 2) Otherwise match the first enabled case-insensitive regex and return its replacement label,
 * 3) Fall back to 'Unknown'.
 */
export function applyBrandLookup(cleanedValue: string, rules: FieldCleanupRules): string {
  return matchBrandLookup(cleanedValue, rules, false).brand;
}

// Keep the matching rules for audit, even if an exact mapping supersedes
// the pattern. Ordinary label-only callers can stop at the first match.
export function matchBrandLookup(
  cleanedValue: string, rules: FieldCleanupRules, includeOverridden = true,
): { brand: string; alias?: AliasRule; pattern?: RegexRule } {
  const value = cleanedValue.trim();
  if (!value || value === 'Unknown') return { brand: 'Unknown' };

  const alias = rules.aliases.find(a => a.enabled && a.from === value);
  if (alias && !includeOverridden) return { brand: alias.to || 'Unknown', alias };

  for (const rx of rules.regexes) {
    if (!rx.enabled || !rx.pattern) continue;
    try {
      if (new RegExp(rx.pattern, 'i').test(value)) {
        return { brand: (alias ? alias.to : rx.replacement.trim()) || 'Unknown', alias, pattern: rx };
      }
    } catch {
      // Ignore invalid user-entered regex patterns
    }
  }

  return { brand: alias?.to || 'Unknown', alias };
}

/**
 * Parses a user-entered crop factor string (accepting an optional trailing `x`
 * or `×`), returning a 3-decimal number in `(0.1, 30]` or `null` if invalid.
 */
export function parseCropFactorValue(raw: string): number | null {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[x×]$/i, '')
    .trim();
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num <= 0.1 || num > 30) return null;
  const rounded = Math.round(num * 1000) / 1000;
  return rounded > 0.1 ? rounded : null;
}

// Both spellings are candidates. List order decides when they match
// different rules, even for an override specific to the recorded name.
export function matchCropAlias(rawCamera: string, cleanedCamera: string, rules: FieldCleanupRules) {
  const rawTrim = rawCamera.trim();
  const cleanTrim = cleanedCamera.trim();

  for (const alias of rules.aliases) {
    if (!alias.enabled || !alias.from) continue;
    if (alias.from === cleanTrim || alias.from === rawTrim) {
      const parsed = parseCropFactorValue(alias.to);
      if (parsed !== null) return { id: alias.id, key: alias.from, value: parsed };
    }
  }

  return null;
}

export function matchCropPattern(rawCamera: string, cleanedCamera: string, rules: FieldCleanupRules) {
  const rawTrim = rawCamera.trim();
  const cleanTrim = cleanedCamera.trim();
  for (const rx of rules.regexes) {
    if (!rx.enabled || !rx.pattern) continue;
    try {
      const re = new RegExp(rx.pattern, 'i');
      if ((cleanTrim && re.test(cleanTrim)) || (rawTrim && re.test(rawTrim))) {
        const parsed = parseCropFactorValue(rx.replacement);
        if (parsed !== null) return { id: rx.id, value: parsed };
      }
    } catch {
      // Ignore invalid user-entered regex patterns
    }
  }

  return null;
}

/** Exact aliases take priority over the first case-insensitive pattern. */
export function applyCropFactorOverride(
  rawCamera: string, cleanedCamera: string, rules?: FieldCleanupRules
): number | null {
  if (!rules) return null;
  return matchCropAlias(rawCamera, cleanedCamera, rules)?.value ??
    matchCropPattern(rawCamera, cleanedCamera, rules)?.value ?? null;
}

const CLEANUP_RULE_FIELDS = [
  'camera',
  'lens',
  'country',
  'cameraBrand',
  'lensBrand',
  'cropFactor',
] as const satisfies readonly (keyof CleanupRules)[];

function regexListsEqual(
  a: readonly RegexRule[] | undefined,
  b: readonly RegexRule[] | undefined
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  return left.every(
    (item, idx) =>
      item.pattern === right[idx].pattern &&
      item.replacement === right[idx].replacement &&
      item.enabled === right[idx].enabled
  );
}

function aliasListsEqual(
  a: readonly AliasRule[] | undefined,
  b: readonly AliasRule[] | undefined
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  return left.every(
    (item, idx) =>
      item.from === right[idx].from &&
      item.to === right[idx].to &&
      item.enabled === right[idx].enabled
  );
}

/**
 * Returns `true` when any field in `rules` differs in rule entries or enabled
 * state from `createDefaultCleanupRules()`, ignoring rule IDs and empty/undefined `postRegexes`.
 */
export function hasCleanupModifications(rules: CleanupRules): boolean {
  const defaults = createDefaultCleanupRules();
  return CLEANUP_RULE_FIELDS.some((field) => {
    const current = rules[field];
    const baseline = defaults[field];
    if (!current) return true;
    return (
      !regexListsEqual(current.regexes, baseline.regexes) ||
      !aliasListsEqual(current.aliases, baseline.aliases) ||
      !regexListsEqual(current.postRegexes, baseline.postRegexes)
    );
  });
}
