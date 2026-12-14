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
        { id: 'lens-1', from: '10.0-22.0 mm', to: 'EF-S10-22mm f/3.5-4.5 USM', enabled: true },
        { id: 'lens-2', from: '100-400mm F5-6.3 DG DN OS | Contemporary 020', to: '100-400mm F5-6.3 DG DN OS', enabled: true },
        { id: 'lens-3', from: '100.0 mm', to: 'EF100mm f/2.8 Macro USM', enabled: true },
        { id: 'lens-4', from: '100mm F2.8 OSS', to: 'EF100mm f/2.8L IS Macro USM', enabled: true },
        { id: 'lens-5', from: '100mm F2.8', to: 'EF100mm f/2.8 Macro USM', enabled: true },
        { id: 'lens-6', from: '17-40mm F4', to: 'EF17-40mm f/4L USM', enabled: true },
        { id: 'lens-7', from: '17.0-85.0 mm', to: 'EF-S17-85mm f/4-5.6 IS USM', enabled: true },
        { id: 'lens-8', from: '20.7 mm', to: 'DJI Mini 2 (20.7mm f/2.8)', enabled: true },
        { id: 'lens-9', from: '24.0-105.0 mm', to: 'EF24-105mm f/4L IS USM', enabled: true },
        { id: 'lens-10', from: '26.3 mm f/2.2', to: 'DJI Mavic Pro (26.3mm f/2.2)', enabled: true },
        { id: 'lens-11', from: '35.0 mm f/1.4', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-12', from: '35.0 mm f/2.0', to: 'Zeiss Sonnar T* 2/35', enabled: true },
        { id: 'lens-13', from: '35.0 mm', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-14', from: '35mm F1.4 DG HSM Art', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-15', from: '35mm F1.4 G SSM', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-16', from: '35mm F1.4', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-17', from: '35mm F2.0', to: 'Zeiss Sonnar T* 2/35', enabled: true },
        { id: 'lens-18', from: '35mm', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-19', from: '50.0 mm f/1.4', to: 'Sigma 50/1.4 EX HSM', enabled: true },
        { id: 'lens-20', from: '50mm F1.4 EX DG HSM', to: 'Sigma 50/1.4 EX HSM', enabled: true },
        { id: 'lens-21', from: '50mm F1.4', to: 'Sigma 50/1.4 EX HSM', enabled: true },
        { id: 'lens-22', from: '50mm', to: 'Sigma 50/1.4 EX HSM', enabled: true },
        { id: 'lens-23', from: '70-200mm F4 OSS', to: 'FE 70-200mm F4 G OSS', enabled: true },
        { id: 'lens-24', from: '70.0-200.0 mm', to: 'EF70-200mm f/4L USM', enabled: true },
        { id: 'lens-25', from: 'E 21mm F2.8', to: 'Zeiss Loxia 21mm f/2.8', enabled: true },
        { id: 'lens-26', from: 'EF24-105/4L IS USM', to: 'EF24-105mm f/4L IS USM', enabled: true },
        { id: 'lens-27', from: 'Sigma 35/1.4 EX HSM', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-28', from: '6.7 mm f/1.7', to: 'DJI Mini 3 Pro (6.7mm f/1.7)', enabled: true },
        { id: 'lens-29', from: 'APO Summicron-M 90mm f/2 ASPH', to: 'APO SUMMICRON-M 90mm f/2 ASPH', enabled: true },
        { id: 'lens-30', from: 'Summilux-M 75mm f/1.4', to: 'SUMMILUX-M 75mm f/1.4', enabled: true },
        { id: 'lens-31', from: '10.4-37.1 mm f/1.8-4.9', to: '28-100mm F1.8-4.9', enabled: true },
        { id: 'lens-32', from: '8.8-25.7 mm f/1.8-2.8', to: '24-70mm F1.8-2.8', enabled: true },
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
      aliases: [
        { id: 'lens-brand-1', from: '28-100mm F1.8-4.9', to: 'Sony', enabled: true },
        { id: 'lens-brand-2', from: '24-70mm F1.8-2.8', to: 'Sony', enabled: true },
        { id: 'lens-brand-3', from: '100-400mm F5-6.3 DG DN OS', to: 'Sigma', enabled: true },
        { id: 'lens-brand-4', from: '30mm', to: 'Sigma', enabled: true },
        { id: 'lens-brand-5', from: '50-500mm', to: 'Sigma', enabled: true },
        { id: 'lens-brand-6', from: '70.0-200.0 mm f/2.8', to: 'Tamron', enabled: true },
        { id: 'lens-brand-7', from: '24.0-70.0 mm f/2.8', to: 'Tamron', enabled: true },
        { id: 'lens-brand-8', from: 'E 28-75mm F2.8-2.8', to: 'Tamron', enabled: true },
        { id: 'lens-brand-9', from: 'E 28-200mm F2.8-5.6 A071', to: 'Tamron', enabled: true },
        { id: 'lens-brand-10', from: 'E 17-28mm F2.8-2.8', to: 'Tamron', enabled: true },
        { id: 'lens-brand-11', from: '50.0 mm f/1.8', to: 'Nikon', enabled: true },
        { id: 'lens-brand-12', from: '85.0 mm f/1.8', to: 'Nikon', enabled: true },
        { id: 'lens-brand-13', from: '18.0-55.0 mm f/3.5-5.6', to: 'Nikon', enabled: true },
        { id: 'lens-brand-14', from: '70.0-300.0 mm f/4.0-5.6', to: 'Nikon', enabled: true },
        { id: 'lens-brand-15', from: '20.0 mm f/1.8', to: 'Nikon', enabled: true },
        { id: 'lens-brand-16', from: '5.2-26.0 mm', to: 'Canon', enabled: true },
        { id: 'lens-brand-17', from: '50.0 mm', to: 'Canon', enabled: true },
        { id: 'lens-brand-18', from: '55.0-250.0 mm', to: 'Canon', enabled: true },
        { id: 'lens-brand-19', from: '15-85mm F3.5-5.6 OSS', to: 'Canon', enabled: true },
        { id: 'lens-brand-20', from: '12.0-24.0 mm f/4.0', to: 'Tokina', enabled: true },
        { id: 'lens-brand-21', from: '14mm', to: 'Samyang', enabled: true },
        { id: 'lens-brand-22', from: '24.0 mm f/1.4', to: 'Samyang', enabled: true },
        { id: 'lens-brand-23', from: 'XCD 20-35E', to: 'Hasselblad', enabled: true },
      ],
      regexes: [
        { id: 'lens-brand-rx-1', pattern: '^FE\\b|^E\\s+(PZ\\s+)?\\d|^Sony\\b', replacement: 'Sony', enabled: true },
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
  const value = cleanedValue.trim();
  if (!value || value === 'Unknown') return 'Unknown';

  for (const alias of rules.aliases) {
    if (alias.enabled && value === alias.from) {
      return alias.to || 'Unknown';
    }
  }

  for (const rx of rules.regexes) {
    if (!rx.enabled || !rx.pattern) continue;
    try {
      if (new RegExp(rx.pattern, 'i').test(value)) {
        return rx.replacement.trim() || 'Unknown';
      }
    } catch {
      // Ignore invalid user-entered regex patterns
    }
  }

  return 'Unknown';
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
  return Math.round(num * 1000) / 1000;
}

/**
 * Resolves a user-configured crop factor override for a camera body:
 * 1) Exact enabled alias match on cleaned or raw camera name,
 * 2) Case-insensitive enabled regex match on cleaned or raw camera name.
 */
export function applyCropFactorOverride(
  rawCamera: string,
  cleanedCamera: string,
  rules?: FieldCleanupRules
): number | null {
  if (!rules) return null;
  const rawTrim = rawCamera.trim();
  const cleanTrim = cleanedCamera.trim();

  for (const alias of rules.aliases) {
    if (!alias.enabled || !alias.from) continue;
    if (alias.from === cleanTrim || alias.from === rawTrim) {
      const parsed = parseCropFactorValue(alias.to);
      if (parsed !== null) return parsed;
    }
  }

  for (const rx of rules.regexes) {
    if (!rx.enabled || !rx.pattern) continue;
    try {
      const re = new RegExp(rx.pattern, 'i');
      if ((cleanTrim && re.test(cleanTrim)) || (rawTrim && re.test(rawTrim))) {
        const parsed = parseCropFactorValue(rx.replacement);
        if (parsed !== null) return parsed;
      }
    } catch {
      // Ignore invalid user-entered regex patterns
    }
  }

  return null;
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
