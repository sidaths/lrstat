interface LensEvidence {
  model: string;
  brand: string;
  source: 'confirmed' | 'inferred';
  reason: string;
}

export function isMissingLens(lensRaw: string): boolean {
  return /^(?:unknown|-+|0(?:\.0+)?\s*mm(?:\s*f\/?0(?:\.0+)?)?)?$/i.test(lensRaw.trim());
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

// Compare both ends of the reported focal and maximum aperture ranges.
// A constant f/2.8 may be written F2.8-2.8, and a prime has one focal length.
const optics = /(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?\s*mm\s*(?:f\/?|\/)(\d+(?:\.\d+)?)(?:-(?:f\/?)?(\d+(?:\.\d+)?))?/i;

function opticsKey(label: string, generic: boolean): string | null {
  // A spaced or typographic dash must not turn one end of a zoom into a prime.
  const text = label.trim().replace(/^(?:E|FE)\s+/i, '').replace(/\s*[-–—]\s*/g, '-');
  const match = optics.exec(text);
  // A generic label must contain only optics. Don't discard a model suffix.
  if (!match || (generic && match[0] !== text)) return null;
  const [, short, long = short, wide, narrow = wide] = match;
  const values = [short, long, wide, narrow].map(Number);
  return values.every(value => value > 0 && Number.isFinite(value)) ? values.join('/') : null;
}

// Only suggest matches for review against explicitly identified lenses.
export function matchesLensOptics(generic: string, named: string): boolean {
  const key = opticsKey(generic, true);
  return key !== null && key === opticsKey(named, false);
}
