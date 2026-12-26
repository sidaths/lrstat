interface LensEvidence {
  model: string;
  brand: string;
  source: 'confirmed' | 'inferred';
  reason: string;
}

export function isMissingLens(lensRaw: string): boolean {
  return /^(?:unknown|-+|0(?:\.0+)?\s*mm(?:\s*f\/?0(?:\.0+)?)?)?$/i.test(lensRaw.trim());
}

// Global brand mappings and shared specifications need a usable lens label.
export function isPlaceholderLensLabel(label: string): boolean {
  return isMissingLens(label) ||
    /^(?:n\/?a|none|unknown\s+(?:maker|brand|model|lens)|unidentified|unresolved|unspecified|missing|other)$/i.test(label.trim());
}

/** An EF-S body accepts EF lenses in addition to EF-S lenses. */
export function fitsLensMount(bodyMount: string, lensMounts: readonly string[]): boolean {
  return lensMounts.includes(bodyMount) || (bodyMount === 'Canon EF-S' && lensMounts.includes('Canon EF'));
}

// A compact camera may report the equivalent focal range in its lens name.
// Only group verified combinations. Leave the measured EXIF values alone.
const builtInLenses = [
  // https://www.sony.co.uk/electronics/support/compact-cameras-dsc-rx-series/dsc-rx100/specifications
  {
    camera: 'DSC-RX100',
    labels: ['28-100mm F1.8-4.9', '10.4-37.1 mm f/1.8-4.9'],
    model: 'ZEISS Vario-Sonnar T* 10.4-37.1mm f/1.8-4.9',
  },
  // https://www.sony.co.uk/electronics/support/compact-cameras-dsc-rx-series/dsc-rx100m4/specifications
  {
    camera: 'DSC-RX100M4',
    labels: ['24-70mm F1.8-2.8', '8.8-25.7 mm f/1.8-2.8'],
    model: 'ZEISS Vario-Sonnar T* 8.8-25.7mm f/1.8-2.8',
  },
  // https://www.sony.co.uk/electronics/support/compact-cameras-dsc-rx-series/dsc-rx1rm2/specifications
  {
    camera: 'DSC-RX1RM2',
    labels: ['35mm F2.0', '35.0 mm f/2.0'],
    model: 'ZEISS Sonnar T* 35mm f/2',
  },
];

// https://www.tamron.com/global/consumer/lenses/a057/
// https://www.tamron.com/global/consumer/lenses/a058/
const tamronSignatures = new Map([
  ['E 150-500mm F5-6.7 A057', 'A057'],
  ['E 35-150mm F2.0-F2.8 A058', 'A058'],
]);

export function recognizeLens(cameraRaw: string, lensRaw: string): LensEvidence | null {
  const label = lensRaw.trim();
  const code = tamronSignatures.get(label);
  if (code) {
    return {
      model: label, brand: 'Tamron', source: 'confirmed',
      reason: `Reported optics and model code match Tamron ${code}`,
    };
  }
  const fixed = builtInLenses.find(l => l.camera === cameraRaw.trim() && l.labels.includes(label));
  if (!fixed) return null;
  return {
    model: `${fixed.model} (${fixed.camera})`, brand: 'Zeiss', source: 'inferred',
    reason: `Matches the built-in lens of the ${fixed.camera}`,
  };
}

export const CONVERTER_PATTERN = /(?:\+|converter|extender|\b(?:TC|EC)-?\d)/i;

export interface ParsedLensOptics {
  focal: string;
  aperture: string;
  fastest: number | null;
  suffix: string;
  prefix?: 'E' | 'FE';
}

// Compare both ends of the reported focal and maximum aperture ranges.
// A constant f/2.8 may be written F2.8-2.8, and a prime has one focal length.
const OPTICS_PATTERN = /(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?\s*mm(?:\s*(?:f\/?|\/)(\d+(?:\.\d+)?)(?:-(?:f\/?)?(\d+(?:\.\d+)?))?)?/i;

export function parseLensOptics(
  label: string,
  options: { generic?: boolean; allowFocalOnly?: boolean; allowSuffixes?: readonly string[] } = {},
): ParsedLensOptics | null {
  if (CONVERTER_PATTERN.test(label)) return null;
  const { generic = false, allowFocalOnly = false, allowSuffixes } = options;
  // A spaced or typographic dash must not turn one end of a zoom into a prime.
  let text = label.trim().replace(/\s*[-–—]\s*/g, '-');
  const prefix = /^(?:Sony\s+)?(FE|E)\s+/i.exec(text)?.[1].toUpperCase() as 'E' | 'FE' | undefined;
  if (generic) text = text.replace(/^(?:E|FE)\s+/i, '');
  // Some named Sigma primes are recorded as "35/1.4 EX HSM".
  if (!generic) text = text.replace(/\b(\d{2,3})\/(\d\.\d+)\b/, '$1mm f/$2');
  const match = OPTICS_PATTERN.exec(text);
  if (!match || (generic && match.index !== 0)) return null;
  const [, short, long = short, wide, narrow = wide] = match;
  if (!allowFocalOnly && !wide) return null;
  const suffix = text.slice(match.index + match[0].length).trim().toUpperCase();
  // A generic label must contain only optics unless a suffix is explicitly allowed.
  if (generic && suffix && !allowSuffixes?.includes(suffix)) return null;
  const values = (wide ? [short, long, wide, narrow] : [short, long]).map(Number);
  if (!values.every(value => value > 0 && Number.isFinite(value))) return null;
  if (+short > +long || (wide && +wide > +narrow)) return null;
  return {
    focal: `${+short}/${+long}`,
    aperture: wide ? `${+wide}/${+narrow}` : '',
    fastest: wide ? +wide : null,
    suffix,
    prefix,
  };
}

export function lensPrefixesCompatible(a?: 'E' | 'FE', b?: 'E' | 'FE'): boolean {
  return !(a && b && a !== b);
}

// Only suggest matches for review against explicitly identified lenses.
export function matchesLensOptics(generic: string, named: string): boolean {
  const g = parseLensOptics(generic, { generic: true, allowFocalOnly: false });
  const n = parseLensOptics(named, { generic: false, allowFocalOnly: false });
  return Boolean(
    g && n && g.focal === n.focal && g.aperture === n.aperture && lensPrefixesCompatible(g.prefix, n.prefix),
  );
}
