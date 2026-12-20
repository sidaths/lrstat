import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  LENS_APERTURE_TYPE_ORDER,
  LENS_FOCAL_CLASS_ORDER,
  LENS_SPEED_ORDER,
  LENS_TRAIT_LABELS,
  LENS_TYPE_ORDER,
  classifyApertureType,
  classifyFocalCoverages,
  classifyLensSpeed,
  classifyLensType,
  classifyPrimaryFocalClass,
  classifyProjection,
  formatLensSpecSummary,
  parseLensSpecsFromName,
} from '../lensSpecsParser';

describe('canonical constants', () => {
  it('exports ordered classification arrays and trait labels', () => {
    expect(LENS_TYPE_ORDER).toEqual(['Prime', 'Zoom', 'Unknown']);
    expect(LENS_SPEED_ORDER).toEqual([
      'Fast (≤f/1.8)',
      'Bright (>f/1.8–f/2.8)',
      'Standard (>f/2.8–f/4)',
      'Slow (>f/4)',
      'Unknown',
    ]);
    expect(LENS_APERTURE_TYPE_ORDER).toEqual(['Constant', 'Variable', 'Unknown']);
    expect(LENS_FOCAL_CLASS_ORDER).toEqual([
      'Ultra-Wide (<24mm)',
      'Wide (24–<35mm)',
      'Standard (35–<70mm)',
      'Portrait (70–<135mm)',
      'Telephoto (135–<300mm)',
      'Super-Telephoto (300mm+)',
      'Unknown',
    ]);
    expect(LENS_TRAIT_LABELS).toEqual({
      is: 'Stabilized',
      macro: 'Macro',
      ts: 'Tilt-Shift',
      tc: 'Teleconverter',
      converter: 'Optical converter',
      mirror: 'Mirror / Reflex',
    });
  });
});

describe('parseLensSpecsFromName', () => {
  it('parses standard focal and aperture formats', () => {
    expect(parseLensSpecsFromName('Canon EF 24-70mm f/2.8L II USM')).toMatchObject({
      focal: [24, 70],
      maxAp: [2.8, 2.8],
      traits: [],
      fisheye: false,
    });
    expect(parseLensSpecsFromName('Canon EF 50mm f/1.4 USM')).toMatchObject({
      focal: [50, 50],
      maxAp: [1.4, 1.4],
    });
    expect(parseLensSpecsFromName('Canon EF 100-400mm f/4.5-5.6L IS II USM')).toMatchObject({
      focal: [100, 400],
      maxAp: [4.5, 5.6],
      traits: ['is'],
    });
    expect(parseLensSpecsFromName('Sigma 35/1.4 EX HSM')).toMatchObject({
      focal: [35, 35],
      maxAp: [1.4, 1.4],
    });
    expect(parseLensSpecsFromName('FE 24-70mm F2.8 GM')).toMatchObject({
      focal: [24, 70],
      maxAp: [2.8, 2.8],
    });
    expect(parseLensSpecsFromName('Fujinon XF 18-55mm f2.8-4.0 R LM OIS')).toMatchObject({
      focal: [18, 55],
      maxAp: [2.8, 4],
      traits: ['is'],
    });
    expect(parseLensSpecsFromName('E 35-150mm F2.0-F2.8 A058')).toMatchObject({
      focal: [35, 150],
      maxAp: [2, 2.8],
    });
    expect(parseLensSpecsFromName('GF35-70mmF4.5-5.6 WR')).toMatchObject({
      focal: [35, 70],
      maxAp: [4.5, 5.6],
    });
    expect(parseLensSpecsFromName('Canon EF-S 18-55mm 1:3.5-5.6 IS')).toMatchObject({
      focal: [18, 55],
      maxAp: [3.5, 5.6],
      traits: ['is'],
    });
  });

  it.each([
    ['smc Pentax-F 28mm f/2.8', [28, 28], [2.8, 2.8]],
    ['Pentax-F 28-80mm f/3.5-4.5', [28, 80], [3.5, 4.5]],
    ['smc Pentax-F 35-80mm f/4-5.6', [35, 80], [4, 5.6]],
    ['OLYMPUS M.12-200mm F3.5-6.3', [12, 200], [3.5, 6.3]],
  ])('keeps the full focal range and rated aperture for %s', (model, focal, maxAp) => {
    expect(parseLensSpecsFromName(model)).toMatchObject({ focal, maxAp });
    const { lenses } = JSON.parse(readFileSync('public/lensfun.json', 'utf8'));
    expect(lenses.find((lens: { model: string }) => lens.model === model)).toMatchObject({ focal, maxAp });
  });

  it('requires evidence for the combined optical range of a lens and converter', () => {
    const { version, lenses } = JSON.parse(readFileSync('public/lensfun.json', 'utf8'));
    expect(version).toBe(1);
    for (const model of [
      'Canon EF 70-200mm f/2.8L IS II USM + EF 2x extender III',
      'Nikon AF-S Nikkor 70-200mm f/2.8G ED VR II + 2x extender',
    ]) {
      expect(lenses.find((lens: { model: string }) => lens.model === model)).toMatchObject({
        focal: [140, 400], maxAp: [5.6, 5.6], traits: expect.arrayContaining(['tc']),
      });
      const offline = parseLensSpecsFromName(model);
      expect(offline.focal).toBeUndefined();
      expect(offline.maxAp).toBeUndefined();
    }
    const wide = { focal: [21, 21], maxAp: [2.8, 2.8], traits: ['converter'] };
    expect(lenses.find((lens: { model: string }) => lens.model === 'FE 21mm f/2.8')).toMatchObject(wide);
    expect(parseLensSpecsFromName('FE 21mm f/2.8')).toMatchObject(wide);
    expect(parseLensSpecsFromName('FE 28mm f/2 + Sony SEL075 UWC')).toMatchObject(wide);
    expect(parseLensSpecsFromName('Lens 140-400mm f/5.6 + 2x extender')).not.toHaveProperty('focal');
    expect(parseLensSpecsFromName('VCL-ECU1 ultra wide converter')).not.toHaveProperty('maxAp');
  });

  it('handles typographic dashes and spaced ranges', () => {
    expect(parseLensSpecsFromName('Tamron 24 – 70mm f/2.8 — 4.0')).toMatchObject({
      focal: [24, 70],
      maxAp: [2.8, 4],
    });
    expect(parseLensSpecsFromName('Zoom 70 - 200 mm F2.8 - F4.0')).toMatchObject({
      focal: [70, 200],
      maxAp: [2.8, 4],
    });
  });

  it('parses vintage and Leica shorthand', () => {
    expect(parseLensSpecsFromName('Leica Summicron-M 1:2/35 ASPH')).toMatchObject({
      focal: [35, 35],
      maxAp: [2, 2],
    });
    expect(parseLensSpecsFromName('Leica Elmarit 1:2.8/90')).toMatchObject({
      focal: [90, 90],
      maxAp: [2.8, 2.8],
    });
    expect(parseLensSpecsFromName('Leica Summilux-M 1:1.4/50')).toMatchObject({
      focal: [50, 50],
      maxAp: [1.4, 1.4],
    });
    expect(parseLensSpecsFromName('Zeiss Biogon 2/35 ZM')).toMatchObject({
      focal: [35, 35],
      maxAp: [2, 2],
    });
    expect(parseLensSpecsFromName('Elmar 3.5/50')).toMatchObject({
      focal: [50, 50],
      maxAp: [3.5, 3.5],
    });
    expect(parseLensSpecsFromName('f/2.8 24-70mm')).toMatchObject({
      focal: [24, 70],
      maxAp: [2.8, 2.8],
    });
    expect(parseLensSpecsFromName('Vario 1:3.5-5.6/18-55')).toMatchObject({
      focal: [18, 55],
      maxAp: [3.5, 5.6],
    });
  });

  it('guards against inverted ranges and invalid values', () => {
    const invertedAp = parseLensSpecsFromName('Broken 24-70mm f/32.0-4.0');
    expect(invertedAp.focal).toEqual([24, 70]);
    expect(invertedAp.maxAp).toBeUndefined();

    const invertedFocal = parseLensSpecsFromName('Broken 70-24mm f/2.8');
    expect(invertedFocal.focal).toBeUndefined();
    expect(invertedFocal.maxAp).toEqual([2.8, 2.8]);

    expect(parseLensSpecsFromName('0mm f/0').focal).toBeUndefined();
    expect(parseLensSpecsFromName('0mm f/0').maxAp).toBeUndefined();
    expect(parseLensSpecsFromName('2500mm f/4').focal).toBeUndefined();
    expect(parseLensSpecsFromName('50mm f/64').maxAp).toBeUndefined();
    expect(parseLensSpecsFromName('Micro 4/3 adapter').focal).toBeUndefined();
    expect(parseLensSpecsFromName('Micro 4/3 adapter').maxAp).toBeUndefined();
  });

  it('extracts only safe traits and fisheye hint without matching DC or MC', () => {
    expect(parseLensSpecsFromName('Sigma 18-35mm F1.8 DC HSM').traits).toEqual([]);
    expect(parseLensSpecsFromName('Minolta 50mm f/1.4 MC Rokkor').traits).toEqual([]);
    expect(parseLensSpecsFromName('Canon 50mm is sharp').traits).toEqual([]);
    expect(parseLensSpecsFromName('Lens 35mm ISO OSMO').traits).toEqual([]);

    expect(parseLensSpecsFromName('Canon EF 100mm f/2.8L Macro IS USM').traits).toEqual(['macro', 'is']);
    expect(parseLensSpecsFromName('Nikon AF-S VR Micro-Nikkor 105mm f/2.8G').traits).toEqual(['macro', 'is']);
    expect(parseLensSpecsFromName('Canon TS-E 24mm f/3.5L II').traits).toEqual(['ts']);
    expect(parseLensSpecsFromName('Nikon PC-E 45mm f/2.8D ED').traits).toEqual(['ts']);
    expect(parseLensSpecsFromName('Nikon PC Micro 85mm f/2.8D').traits).toEqual(['ts']);
    expect(parseLensSpecsFromName('Laowa 15mm f/4 Tilt-Shift').traits).toEqual(['ts']);

    for (const token of ['IS', 'VR', 'VRII', 'OSS', 'OIS', 'OS', 'VC', 'SR', 'Mega O.I.S.', 'Power O.I.S.', 'SteadyShot']) {
      expect(parseLensSpecsFromName(`Test 50mm f/1.8 ${token} II`).traits).toContain('is');
    }

    expect(parseLensSpecsFromName('Canon EF 70-200mm f/4L USM + 1.4x extender').traits).toEqual(['tc']);
    expect(parseLensSpecsFromName('Nikon TC-14E III').traits).toEqual(['tc']);
    expect(parseLensSpecsFromName('Nikon Reflex-Nikkor 500mm f/8').traits).toEqual(['mirror']);
    expect(parseLensSpecsFromName('Samyang 300mm f/6.3 Mirror').traits).toEqual(['mirror']);

    expect(parseLensSpecsFromName('Canon EF 8-15mm f/4L Fisheye USM').fisheye).toBe(true);
    expect(parseLensSpecsFromName('Canon EF 14mm f/2.8L II USM').fisheye).toBe(false);
  });
});

describe('classifiers', () => {
  it('classifies lens type', () => {
    expect(classifyLensType([50, 50])).toBe('Prime');
    expect(classifyLensType([24, 70])).toBe('Zoom');
    expect(classifyLensType(null)).toBe('Unknown');
    expect(classifyLensType([70, 24])).toBe('Unknown');
  });

  it('classifies lens speed at exact boundaries', () => {
    expect(classifyLensSpeed(1.4)).toBe('Fast (≤f/1.8)');
    expect(classifyLensSpeed(1.8)).toBe('Fast (≤f/1.8)');
    expect(classifyLensSpeed(1.9)).toBe('Bright (>f/1.8–f/2.8)');
    expect(classifyLensSpeed(2.8)).toBe('Bright (>f/1.8–f/2.8)');
    expect(classifyLensSpeed(3.3)).toBe('Standard (>f/2.8–f/4)');
    expect(classifyLensSpeed(4)).toBe('Standard (>f/2.8–f/4)');
    expect(classifyLensSpeed(4.1)).toBe('Slow (>f/4)');
    expect(classifyLensSpeed(null)).toBe('Unknown');
    expect(classifyLensSpeed(0)).toBe('Unknown');
  });

  it('classifies aperture type', () => {
    expect(classifyApertureType(null, null, 'Prime')).toBe('Unknown');
    expect(classifyApertureType(1.4, 1.4, 'Prime')).toBe('Constant');
    expect(classifyApertureType(2.8, null, 'Zoom')).toBe('Constant');
    expect(classifyApertureType(2.8, 2.84, 'Zoom')).toBe('Constant');
    expect(classifyApertureType(2.8, 4, 'Zoom')).toBe('Variable');
  });

  it('classifies primary focal class by geometric midpoint', () => {
    expect(classifyPrimaryFocalClass([14, 24])).toBe('Ultra-Wide (<24mm)'); // sqrt(336) = 18.3
    expect(classifyPrimaryFocalClass([24, 35])).toBe('Wide (24–<35mm)'); // sqrt(840) = 28.98
    expect(classifyPrimaryFocalClass([24, 70])).toBe('Standard (35–<70mm)'); // sqrt(1680) = 40.99
    expect(classifyPrimaryFocalClass([70, 200])).toBe('Portrait (70–<135mm)'); // sqrt(14000) = 118.3
    expect(classifyPrimaryFocalClass([100, 400])).toBe('Telephoto (135–<300mm)'); // sqrt(40000) = 200
    expect(classifyPrimaryFocalClass([300, 300])).toBe('Super-Telephoto (300mm+)');
    expect(classifyPrimaryFocalClass([150, 600])).toBe('Super-Telephoto (300mm+)'); // sqrt(90000) = 300
    expect(classifyPrimaryFocalClass([400, 400])).toBe('Super-Telephoto (300mm+)');
    expect(classifyPrimaryFocalClass(undefined)).toBe('Unknown');
  });

  it('classifies overlapping focal coverages', () => {
    expect(classifyFocalCoverages([24, 70])).toEqual([
      'Wide (24–<35mm)',
      'Standard (35–<70mm)',
      'Portrait (70–<135mm)',
    ]);
    expect(classifyFocalCoverages([16, 35])).toEqual([
      'Ultra-Wide (<24mm)',
      'Wide (24–<35mm)',
      'Standard (35–<70mm)',
    ]);
    expect(classifyFocalCoverages([100, 400])).toEqual([
      'Portrait (70–<135mm)',
      'Telephoto (135–<300mm)',
      'Super-Telephoto (300mm+)',
    ]);
    expect(classifyFocalCoverages([300, 300])).toEqual(['Super-Telephoto (300mm+)']);
    expect(classifyFocalCoverages(null)).toEqual([]);
  });

  it('classifies projection', () => {
    for (const type of ['fisheye', 'fisheye_thoby', 'equisolid', 'orthographic', 'stereographic'] as const) {
      expect(classifyProjection(type, false, true)).toBe('Fisheye');
    }
    expect(classifyProjection(undefined, true, true)).toBe('Fisheye');
    expect(classifyProjection('panoramic', false, true)).toBe('Panoramic');
    expect(classifyProjection('equirectangular', false, true)).toBe('Panoramic');
    expect(classifyProjection(undefined, false, true)).toBe('Rectilinear');
    expect(classifyProjection(undefined, false, false)).toBe('Unknown');
  });
});

describe('formatLensSpecSummary', () => {
  it('formats explicit metadata concisely', () => {
    expect(
      formatLensSpecSummary({ focal: [50, 50], maxAp: [1.4, 1.4], traits: ['is'] }),
    ).toBe('Prime · f/1.4 · Stabilized');
    expect(
      formatLensSpecSummary({ focal: [24, 70], maxAp: [2.8, 4], traits: ['macro'] }),
    ).toBe('Zoom · f/2.8–4 · Macro');
    expect(
      formatLensSpecSummary({ focal: [8, 15], maxAp: [4, 4], type: 'fisheye' }),
    ).toBe('Zoom · f/4 · Fisheye');
    expect(
      formatLensSpecSummary({ focal: [14, 14], type: 'panoramic', traits: ['is', 'is'] }),
    ).toBe('Prime · Panoramic · Stabilized');
  });

  it('falls back to parsing model name when structured fields are omitted', () => {
    expect(formatLensSpecSummary({ model: 'Canon EF 100mm f/2.8L Macro IS USM' })).toBe(
      'Prime · f/2.8 · Macro · Stabilized',
    );
    expect(formatLensSpecSummary({ model: 'Voigtländer Nokton 25mm f/0.95' })).toBe('Prime · f/0.95');
    expect(formatLensSpecSummary({ maxAp: [0.95, 0.98] })).toBe('f/0.95–0.98');
    expect(formatLensSpecSummary({ model: 'Unknown Glass' })).toBe('');
    expect(formatLensSpecSummary({})).toBe('');
  });
});
