import type { AliasRule, CleanupRules, FieldCleanupRules, RegexRule } from '../types/photo';

/**
 * Default EXIF, brand, and location cleanup rules ported from Data/proc_lr_db.py
 * plus country normalization and camera/lens brand groupings discovered in ss.lrcat.
 */
export function createDefaultCleanupRules(): CleanupRules {
  return {
    camera: {
      regexes: [
        { id: 'cam-rx-1', pattern: 'NIKON', replacement: 'Nikon', enabled: true },
        { id: 'cam-rx-2', pattern: 'LEICA', replacement: 'Leica', enabled: true },
      ],
      aliases: [
        { id: 'cam-1', from: 'Canon EOS 350D DIGITAL', to: 'Canon EOS 350D', enabled: true },
        { id: 'cam-2', from: 'Canon EOS 400D DIGITAL', to: 'Canon EOS 400D', enabled: true },
        { id: 'cam-3', from: 'DSC-RX100', to: 'Sony RX100', enabled: true },
        { id: 'cam-4', from: 'DSC-RX100M4', to: 'Sony RX100 Mark 4', enabled: true },
        { id: 'cam-5', from: 'DSC-RX1RM2', to: 'Sony RX1R Mark 2', enabled: true },
        { id: 'cam-6', from: 'EOS 60D', to: 'Canon EOS 60D', enabled: true },
        { id: 'cam-7', from: 'FC220', to: 'DJI Mavic Pro', enabled: true },
        { id: 'cam-8', from: 'FC7303', to: 'DJI Mini 2', enabled: true },
        { id: 'cam-9', from: 'FC3582', to: 'DJI Mini 3 Pro', enabled: true },
        { id: 'cam-10', from: 'ILCE-1', to: 'Sony a1', enabled: true },
        { id: 'cam-11', from: 'ILCE-1M2', to: 'Sony a1 Mark 2', enabled: true },
        { id: 'cam-12', from: 'ILCE-5100', to: 'Sony a5100', enabled: true },
        { id: 'cam-13', from: 'ILCE-7CR', to: 'Sony a7CR', enabled: true },
        { id: 'cam-14', from: 'ILCE-7R', to: 'Sony a7R', enabled: true },
        { id: 'cam-15', from: 'ILCE-7RM2', to: 'Sony a7R Mark 2', enabled: true },
        { id: 'cam-16', from: 'ILCE-7RM4', to: 'Sony a7R Mark 4', enabled: true },
        { id: 'cam-17', from: 'ILCE-7RM5', to: 'Sony a7R Mark 5', enabled: true },
        { id: 'cam-18', from: 'ILCE-7RM6', to: 'Sony a7R Mark 6', enabled: true },
        { id: 'cam-19', from: 'Nikon Z6_3', to: 'Nikon Z6 III', enabled: true },
        { id: 'cam-20', from: 'iPhone18,2', to: 'iPhone 17 Pro Max', enabled: true },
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
    },
    country: {
      regexes: [],
      aliases: [
        { id: 'ctry-1', from: 'United States of America', to: 'United States', enabled: true },
        { id: 'ctry-2', from: 'England', to: 'United Kingdom', enabled: true },
      ],
    },
    cameraBrand: {
      aliases: [
        { id: 'cam-brand-1', from: 'X2D II 100C', to: 'Hasselblad', enabled: true },
        { id: 'cam-brand-2', from: 'FinePix F610', to: 'Fujifilm', enabled: true },
      ],
      regexes: [
        { id: 'cam-brand-rx-1', pattern: '^Canon\\b', replacement: 'Canon', enabled: true },
        { id: 'cam-brand-rx-2', pattern: '^Sony\\b', replacement: 'Sony', enabled: true },
        { id: 'cam-brand-rx-3', pattern: '^Nikon\\b', replacement: 'Nikon', enabled: true },
        { id: 'cam-brand-rx-4', pattern: '^Leica\\b', replacement: 'Leica', enabled: true },
        { id: 'cam-brand-rx-5', pattern: '^DJI\\b', replacement: 'DJI', enabled: true },
        { id: 'cam-brand-rx-6', pattern: '^Hasselblad\\b|^X[12]D\\b', replacement: 'Hasselblad', enabled: true },
        { id: 'cam-brand-rx-7', pattern: '^Apple\\b|^iPhone|^iPad', replacement: 'Apple', enabled: true },
        { id: 'cam-brand-rx-8', pattern: '^Fujifilm\\b|^FinePix\\b|^GFX\\d', replacement: 'Fujifilm', enabled: true },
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
  defaults: FieldCleanupRules,
  appendNewDefaults: boolean
): FieldCleanupRules {
  if (!existing) {
    return {
      regexes: defaults.regexes.map((r) => ({ ...r })),
      aliases: defaults.aliases.map((a) => ({ ...a })),
    };
  }
  const regexes: RegexRule[] = Array.isArray(existing.regexes)
    ? existing.regexes.map((r) => ({ ...r }))
    : defaults.regexes.map((r) => ({ ...r }));
  const aliases: AliasRule[] = Array.isArray(existing.aliases)
    ? existing.aliases.map((a) => ({ ...a }))
    : defaults.aliases.map((a) => ({ ...a }));

  if (appendNewDefaults) {
    const existingRxIds = new Set(regexes.map((r) => r.id));
    const existingRxPatterns = new Set(regexes.map((r) => r.pattern));
    for (const r of defaults.regexes) {
      if (!existingRxIds.has(r.id) && !existingRxPatterns.has(r.pattern)) {
        regexes.push({ ...r });
      }
    }

    const existingAliasIds = new Set(aliases.map((a) => a.id));
    const existingAliasFroms = new Set(aliases.map((a) => a.from));
    for (const a of defaults.aliases) {
      if (!existingAliasIds.has(a.id) && !existingAliasFroms.has(a.from)) {
        aliases.push({ ...a });
      }
    }
  }

  return { regexes, aliases };
}

/**
 * Ensures loaded/imported cleanup rules have all expected fields (including
 * cameraBrand and lensBrand) and migrates v1 workspaces by appending new
 * default camera/lens rules without overwriting existing user rules.
 */
export function normalizeCleanupRules(
  raw?: Partial<CleanupRules>,
  migrateFromV1 = false
): CleanupRules {
  const defaults = createDefaultCleanupRules();
  if (!raw) return defaults;
  const shouldMigrateDefaults = migrateFromV1 || !raw.cameraBrand || !raw.lensBrand;
  return {
    camera: mergeFieldRules(raw.camera, defaults.camera, shouldMigrateDefaults),
    lens: mergeFieldRules(raw.lens, defaults.lens, shouldMigrateDefaults),
    country: mergeFieldRules(raw.country, defaults.country, false),
    cameraBrand: mergeFieldRules(raw.cameraBrand, defaults.cameraBrand, false),
    lensBrand: mergeFieldRules(raw.lensBrand, defaults.lensBrand, false),
    cropFactor: mergeFieldRules(raw.cropFactor, defaults.cropFactor, false),
  };
}

/**
 * Pure JS reference implementation matching the DuckDB SQL cleanup pipeline:
 * 1) Apply enabled regexes in order, 2) Match exact alias map.
 */
export function applyFieldCleanup(rawValue: string, rules: FieldCleanupRules): string {
  if (!rawValue) return 'Unknown';
  let value = rawValue.trim();
  if (!value) return 'Unknown';

  for (const rx of rules.regexes) {
    if (!rx.enabled || !rx.pattern) continue;
    try {
      value = value.replace(new RegExp(rx.pattern, 'g'), rx.replacement);
    } catch {
      // Ignore invalid user-entered regex patterns
    }
  }

  for (const alias of rules.aliases) {
    if (alias.enabled && value === alias.from) {
      return alias.to;
    }
  }

  return value || 'Unknown';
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
