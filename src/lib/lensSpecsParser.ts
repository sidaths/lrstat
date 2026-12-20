import { CONVERTER_PATTERN } from './lensEvidence';

export type LensProjectionType =
  | 'fisheye'
  | 'panoramic'
  | 'equirectangular'
  | 'orthographic'
  | 'stereographic'
  | 'equisolid'
  | 'fisheye_thoby';

export type LensTraitKey = 'macro' | 'ts' | 'is' | 'tc' | 'converter' | 'mirror';

export type LensTypeLabel = 'Prime' | 'Zoom' | 'Unknown';

export type LensSpeedLabel =
  | 'Fast (≤f/1.8)'
  | 'Bright (>f/1.8–f/2.8)'
  | 'Standard (>f/2.8–f/4)'
  | 'Slow (>f/4)'
  | 'Unknown';

export type LensApertureTypeLabel = 'Constant' | 'Variable' | 'Unknown';

export type LensFocalClassLabel =
  | 'Ultra-Wide (<24mm)'
  | 'Wide (24–<35mm)'
  | 'Standard (35–<70mm)'
  | 'Portrait (70–<135mm)'
  | 'Telephoto (135–<300mm)'
  | 'Super-Telephoto (300mm+)'
  | 'Unknown';

export type LensProjectionLabel = 'Rectilinear' | 'Fisheye' | 'Panoramic' | 'Unknown';

export const LENS_TYPE_ORDER: readonly LensTypeLabel[] = ['Prime', 'Zoom', 'Unknown'];

export const LENS_SPEED_ORDER: readonly LensSpeedLabel[] = [
  'Fast (≤f/1.8)',
  'Bright (>f/1.8–f/2.8)',
  'Standard (>f/2.8–f/4)',
  'Slow (>f/4)',
  'Unknown',
];

export const LENS_APERTURE_TYPE_ORDER: readonly LensApertureTypeLabel[] = [
  'Constant',
  'Variable',
  'Unknown',
];

export const LENS_FOCAL_CLASS_ORDER: readonly LensFocalClassLabel[] = [
  'Ultra-Wide (<24mm)',
  'Wide (24–<35mm)',
  'Standard (35–<70mm)',
  'Portrait (70–<135mm)',
  'Telephoto (135–<300mm)',
  'Super-Telephoto (300mm+)',
  'Unknown',
];

export const LENS_TRAIT_LABELS: Record<LensTraitKey, string> = {
  is: 'Stabilized',
  macro: 'Macro',
  ts: 'Tilt-Shift',
  tc: 'Teleconverter',
  converter: 'Optical converter',
  mirror: 'Mirror / Reflex',
};

const MAX_FOCAL_MM = 2000;
const MAX_APERTURE_F = 32;

const MACRO_PATTERN = /\bmacro\b|\bmicro-nikkor\b/i;
const TS_PATTERN = /\b(?:ts-e|pc-e|pc\s+micro|tilt[- ]?shift)\b/i;
// Case-sensitive to avoid matching the word "is" or model suffixes like "os".
// Never match ambiguous DC or MC.
const IS_PATTERN = /\b(?:IS|VR|VRII|OSS|OIS|OS|VC|SR|Mega\s*O\.?I\.?S\.?|Power\s*O\.?I\.?S\.?|SteadyShot)(?![A-Za-z0-9])/;
const MIRROR_PATTERN = /\b(?:reflex|mirror)\b/i;
const FISHEYE_PATTERN = /\bfisheye\b/i;
const SONY_21MM_CONVERTER =
  /^(?:sony\s+)?fe\s*21\s*mm\s*f\/?\s*2\.8$|^(?:sony\s+)?fe\s*28\s*mm\s*f\/?\s*2(?:\.0)?\s*\+\s*(?:sony\s+)?sel075\s*uwc$/i;
const TELECONVERTER_MODEL = /\b(?:tc-?(14|17|20)(?=[a-z\s]|$)|(?:ec|mc)-(14|20)\b)/i;
const TELECONVERTER_POWER = /(?<![\d.])(1\.4|1\.7|2(?:\.0)?)[\s]*[x×](?![a-z0-9])/i;

export function readTeleconverter(name: string): { base: string; multiplier: number } | undefined {
  const separator = name.indexOf('+');
  if (separator < 0) return undefined;
  const suffix = name.slice(separator + 1);
  // A single explicit rear teleconverter is needed to infer the optical change.
  if (suffix.includes('+') && !/tele\+\s*hd/i.test(suffix)) return undefined;
  const model = TELECONVERTER_MODEL.exec(suffix);
  const modelPower = model ? Number(model[1] ?? model[2]) / 10 : undefined;
  const power = TELECONVERTER_POWER.exec(suffix);
  const multiplier = power ? Number(power[1]) : modelPower;
  if (!multiplier || (modelPower && modelPower !== multiplier)) return undefined;
  return { base: name.slice(0, separator).replace(/\bextender\s*$/i, '').trim(), multiplier };
}


// 1:2/35, 1:2.8/90, 1:1.4/50, 1:3.5-5.6/18-55
const RATIO_SLASH_PATTERN =
  /\b1\s*:\s*(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*\/\s*(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?(?:\s*mm(?=$|[^a-z]))?/i;

// 24-70mm, 50mm, 100-400 mm, 18-55mmF3.5-5.6
const MM_FOCAL_PATTERN =
  /(?<!\d)(?<!\d\.)(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*mm(?=$|[^a-z]|f\s*\/?\d)/i;

// f/2.8, F2.8, f2.8-4.0, F2.0-F2.8, f/4.5-5.6, mmF4.5-5.6
const F_APERTURE_PATTERN =
  /(?:(?<![a-z-])|(?<=mm))f\s*\/?\s*(\d+(?:\.\d+)?)(?:\s*-\s*(?:f\s*\/?\s*)?(\d+(?:\.\d+)?))?/i;

// 18-55mm 1:3.5-5.6 (ratio immediately after mm)
const MM_RATIO_APERTURE_PATTERN =
  /mm\s+1\s*:\s*(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?/i;

// Focal-first slash: 35/1.4, 24-70/2.8, 70-200/2.8-4
const FOCAL_SLASH_AP_PATTERN =
  /(?<![a-z0-9.:/])(\d{2,4}(?:\.\d+)?)(?:\s*-\s*(\d{2,4}(?:\.\d+)?))?\s*\/\s*(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?(?![a-z0-9.])/i;

// Aperture-first slash (vintage/Leica shorthand): 2/35, 3.5/50, 2.8/90, 1.4/50
const AP_SLASH_FOCAL_PATTERN =
  /(?<![a-z0-9.:/])(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*\/\s*(\d{2,4}(?:\.\d+)?)(?:\s*-\s*(\d{2,4}(?:\.\d+)?))?(?![a-z0-9.])/i;

const FISHEYE_PROJECTIONS: ReadonlySet<LensProjectionType> = new Set([
  'fisheye',
  'fisheye_thoby',
  'equisolid',
  'orthographic',
  'stereographic',
]);

const PANORAMIC_PROJECTIONS: ReadonlySet<LensProjectionType> = new Set([
  'panoramic',
  'equirectangular',
]);

function isValidFocal(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MAX_FOCAL_MM;
}

function isValidAperture(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MAX_APERTURE_F;
}

function normalizeFocalPair(minRaw: string, maxRaw?: string): [number, number] | undefined {
  const min = Number(minRaw);
  const max = maxRaw === undefined ? min : Number(maxRaw);
  if (!isValidFocal(min) || !isValidFocal(max) || min > max) return undefined;
  return [min, max];
}

function normalizeAperturePair(wideRaw: string, teleRaw?: string): [number, number] | undefined {
  const wide = Number(wideRaw);
  const tele = teleRaw === undefined ? wide : Number(teleRaw);
  if (!isValidAperture(wide) || !isValidAperture(tele) || wide > tele) return undefined;
  return [wide, tele];
}

export function parseLensSpecsFromName(name: string): {
  focal?: [number, number];
  maxAp?: [number, number];
  traits: LensTraitKey[];
  fisheye: boolean;
} {
  const text = name.replace(/[–—−]/g, '-');

  let focal: [number, number] | undefined;
  let maxAp: [number, number] | undefined;

  let focalAttempted = false;
  let apAttempted = false;

  // 1. Leica / vintage ratio-slash shorthand: 1:2/35, 1:3.5-5.6/18-55
  const ratioSlash = RATIO_SLASH_PATTERN.exec(text);
  if (ratioSlash) {
    apAttempted = true;
    focalAttempted = true;
    maxAp = normalizeAperturePair(ratioSlash[1], ratioSlash[2]);
    focal = normalizeFocalPair(ratioSlash[3], ratioSlash[4]);
  }

  // 2. Standard focal length with "mm"
  if (!focalAttempted) {
    const mmFocal = MM_FOCAL_PATTERN.exec(text);
    if (mmFocal) {
      focalAttempted = true;
      focal = normalizeFocalPair(mmFocal[1], mmFocal[2]);
    }
  }

  // 3. Standard f-stop notation: f/2.8, F2.8, f2.8-4.0, F2.0-F2.8
  if (!apAttempted) {
    const fAp = F_APERTURE_PATTERN.exec(text);
    if (fAp) {
      apAttempted = true;
      maxAp = normalizeAperturePair(fAp[1], fAp[2]);
    } else {
      const mmRatio = MM_RATIO_APERTURE_PATTERN.exec(text);
      if (mmRatio) {
        apAttempted = true;
        maxAp = normalizeAperturePair(mmRatio[1], mmRatio[2]);
      }
    }
  }

  // 4. Slash shorthand without "mm" or "f/"
  if (!focalAttempted || !apAttempted) {
    const focalSlash = FOCAL_SLASH_AP_PATTERN.exec(text);
    if (focalSlash) {
      const first = Number(focalSlash[1]);
      const third = Number(focalSlash[3]);
      if (first >= 8 && third <= 16 && first > third) {
        if (!focalAttempted) {
          focalAttempted = true;
          focal = normalizeFocalPair(focalSlash[1], focalSlash[2]);
        }
        if (!apAttempted) {
          apAttempted = true;
          maxAp = normalizeAperturePair(focalSlash[3], focalSlash[4]);
        }
      }
    }
  }

  if (!focalAttempted || !apAttempted) {
    const apSlash = AP_SLASH_FOCAL_PATTERN.exec(text);
    if (apSlash) {
      const first = Number(apSlash[1]);
      const third = Number(apSlash[3]);
      const isPlainOne = apSlash[1] === '1';
      if (!isPlainOne && first > 0 && first <= 16 && third >= 10 && first < third) {
        if (!apAttempted) {
          apAttempted = true;
          maxAp = normalizeAperturePair(apSlash[1], apSlash[2]);
        }
        if (!focalAttempted) {
          focalAttempted = true;
          focal = normalizeFocalPair(apSlash[3], apSlash[4]);
        }
      }
    }
  }

  const traits: LensTraitKey[] = [];
  if (MACRO_PATTERN.test(text)) traits.push('macro');
  if (TS_PATTERN.test(text)) traits.push('ts');
  if (IS_PATTERN.test(text)) traits.push('is');
  const sonyWide = SONY_21MM_CONVERTER.test(text.trim());
  const teleconverter = /\b(?:teleconverter|extender)\b/i.test(text)
    || TELECONVERTER_MODEL.test(text) || readTeleconverter(text) !== undefined;
  const adapted = sonyWide || teleconverter || CONVERTER_PATTERN.test(text);
  if (adapted) {
    traits.push(teleconverter ? 'tc' : 'converter');
    // Sony's published SEL075UWC specifications give the combined values.
    // Other converter names can contain either bare or effective optics.
    focal = sonyWide ? [21, 21] : undefined;
    maxAp = sonyWide ? [2.8, 2.8] : undefined;
  }
  if (MIRROR_PATTERN.test(text)) traits.push('mirror');

  const fisheye = FISHEYE_PATTERN.test(text);

  const result: {
    focal?: [number, number];
    maxAp?: [number, number];
    traits: LensTraitKey[];
    fisheye: boolean;
  } = { traits, fisheye };
  if (focal) result.focal = focal;
  if (maxAp) result.maxAp = maxAp;
  return result;
}

export function classifyLensType(focal?: readonly [number, number] | null): LensTypeLabel {
  if (!focal || !isValidFocal(focal[0]) || !isValidFocal(focal[1]) || focal[0] > focal[1]) {
    return 'Unknown';
  }
  return focal[0] === focal[1] ? 'Prime' : 'Zoom';
}

export function classifyLensSpeed(wideF: number | null): LensSpeedLabel {
  if (wideF === null || !Number.isFinite(wideF) || wideF <= 0) return 'Unknown';
  if (wideF <= 1.8) return 'Fast (≤f/1.8)';
  if (wideF <= 2.8) return 'Bright (>f/1.8–f/2.8)';
  if (wideF <= 4) return 'Standard (>f/2.8–f/4)';
  return 'Slow (>f/4)';
}

export function classifyApertureType(
  wideF: number | null,
  teleF: number | null,
  lensType: LensTypeLabel,
): LensApertureTypeLabel {
  if (wideF === null || !Number.isFinite(wideF) || wideF <= 0) return 'Unknown';
  if (lensType === 'Prime' || teleF === null || Math.abs(teleF - wideF) < 0.05) {
    return 'Constant';
  }
  return 'Variable';
}

export function classifyPrimaryFocalClass(focal?: readonly [number, number] | null): LensFocalClassLabel {
  if (!focal || !isValidFocal(focal[0]) || !isValidFocal(focal[1]) || focal[0] > focal[1]) {
    return 'Unknown';
  }
  const mid = Math.sqrt(focal[0] * focal[1]);
  if (mid < 24) return 'Ultra-Wide (<24mm)';
  if (mid < 35) return 'Wide (24–<35mm)';
  if (mid < 70) return 'Standard (35–<70mm)';
  if (mid < 135) return 'Portrait (70–<135mm)';
  if (mid < 300) return 'Telephoto (135–<300mm)';
  return 'Super-Telephoto (300mm+)';
}

export function classifyFocalCoverages(
  focal?: readonly [number, number] | null,
): Exclude<LensFocalClassLabel, 'Unknown'>[] {
  if (!focal || !isValidFocal(focal[0]) || !isValidFocal(focal[1]) || focal[0] > focal[1]) {
    return [];
  }
  const [min, max] = focal;
  const bands: Exclude<LensFocalClassLabel, 'Unknown'>[] = [];
  if (min < 24) bands.push('Ultra-Wide (<24mm)');
  if (min < 35 && max >= 24) bands.push('Wide (24–<35mm)');
  if (min < 70 && max >= 35) bands.push('Standard (35–<70mm)');
  if (min < 135 && max >= 70) bands.push('Portrait (70–<135mm)');
  if (min < 300 && max >= 135) bands.push('Telephoto (135–<300mm)');
  if (max >= 300) bands.push('Super-Telephoto (300mm+)');
  return bands;
}

export function classifyProjection(
  type?: LensProjectionType,
  fisheyeHint?: boolean,
  matchedLensfun?: boolean,
): LensProjectionLabel {
  if ((type && FISHEYE_PROJECTIONS.has(type)) || fisheyeHint) return 'Fisheye';
  if (type && PANORAMIC_PROJECTIONS.has(type)) return 'Panoramic';
  if (matchedLensfun) return 'Rectilinear';
  return 'Unknown';
}

export function formatLensSpecSummary(ref: {
  focal?: readonly [number, number];
  maxAp?: readonly [number, number];
  type?: LensProjectionType;
  traits?: readonly LensTraitKey[];
  model?: string;
}): string {
  const parsed =
    ref.model && (ref.focal === undefined || ref.maxAp === undefined || ref.traits === undefined)
      ? parseLensSpecsFromName(ref.model)
      : undefined;

  const focal = ref.focal ?? parsed?.focal;
  const maxAp = ref.maxAp ?? parsed?.maxAp;
  const traits = ref.traits ?? parsed?.traits ?? [];

  const parts: string[] = [];

  const lensType = classifyLensType(focal);
  if (lensType !== 'Unknown') parts.push(lensType);

  if (maxAp && isValidAperture(maxAp[0]) && isValidAperture(maxAp[1]) && maxAp[0] <= maxAp[1]) {
    const [wide, tele] = maxAp.map(value => Number(value.toFixed(2)));
    parts.push(wide === tele ? `f/${wide}` : `f/${wide}–${tele}`);
  }

  const projection = classifyProjection(ref.type, parsed?.fisheye, false);
  if (projection === 'Fisheye' || projection === 'Panoramic') {
    parts.push(projection);
  }

  const seen = new Set<LensTraitKey>();
  for (const trait of traits) {
    if (seen.has(trait)) continue;
    seen.add(trait);
    parts.push(LENS_TRAIT_LABELS[trait]);
  }

  return parts.join(' · ');
}
