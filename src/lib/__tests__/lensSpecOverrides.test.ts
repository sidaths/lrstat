import { describe, expect, it } from 'vitest';
import { lensMetadataKey, resolveLensSpecs, type LensSpecIdentityInput } from '../lensMetadata';
import { lensSpecKey, normalizeLensSpecOverrides, validateLensSpecOverride, type LensSpecOverride } from '../lensSpecOverrides';
import type { LensReference } from '../lensSuggestions';

const lens = { maker: 'Acme', model: 'Helios Classic' };

function identity(fields: Partial<LensSpecIdentityInput> = {}): LensSpecIdentityInput {
  return {
    cameraRaw: 'Body A', lensRaw: 'First report', decisionId: null,
    brand: lens.maker, model: lens.model, modelSource: 'assigned', ...fields,
  };
}

const metadataKey = (row: LensSpecIdentityInput) => lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId);

describe('lensSpecKey', () => {
  it('uses the named model and pre-format maker independent of the camera, report or decision', () => {
    const key = lensSpecKey(lens);
    expect(key).not.toBeNull();
    expect(lensSpecKey(identity({ brand: 'Renamed Acme', beforeFormatting: 'Acme' }))).toBe(key);
    expect(lensSpecKey({ ...lens, brand: 'Formatted Acme' })).toBe(key);
    expect(lensSpecKey({ ...lens, maker: ' Acme ', model: ' Helios Classic ' })).toBe(key);
    expect(lensSpecKey({ maker: 'ACME', model: 'Acme Helios   classic' })).toBe(key);
    expect(lensSpecKey({ ...lens, model: 'Helios Classic II' })).not.toBe(key);
    expect(lensSpecKey({ ...lens, maker: 'Another maker' })).not.toBe(key);
  });

  it.each([
    { modelSource: 'missing' }, { modelSource: 'unresolved' },
    { maker: 'Unknown', brand: 'Canon' }, { beforeFormatting: 'Unknown', brand: 'Canon' },
    { model: 'Unknown lens' }, { model: 'Acme' }, { model: 'Acme camera lens' },
    { model: 'Acme 50mm F/1.8' }, { model: 'Acme 50mmF1.8' }, { model: 'EF24–70/2.8' },
    { model: 'Acme FE 24–70mm f/3.5-5.6' }, { model: '---' }, { model: 'Acme 24–70mm f/2.8 Macro' },
  ] as const)('rejects insufficient identification for %j', fields => {
    expect(lensSpecKey(identity(fields))).toBeNull();
  });
});

describe('lens specification validation', () => {
  it.each([
    [{ type: 'Prime', focal: [50, 50], maxAp: [0.95, 0.95] }],
    [{ type: 'Zoom', focal: [24, 70], maxAp: [2.8, 4] }],
    [{ type: 'Zoom' }], [{ maxAp: [3.5, 5.6] }], [{ focal: [50, 50] }],
  ])('accepts complete and partial overrides %j', fields => {
    const override = { ...lens, ...fields };
    expect(() => validateLensSpecOverride(override)).not.toThrow();
    expect(normalizeLensSpecOverrides([override])).toEqual([override]);
  });

  it.each([
    [{ type: 'Unknown' }, 'Prime or Zoom'], [{}, 'Enter a lens type'],
    [{ focal: [70, 24] }, 'wide to telephoto'], [{ maxAp: [4, 2.8] }, 'wide to telephoto'],
    [{ focal: [0, 24] }, 'positive numbers'], [{ focal: ['24', 70] }, 'positive numbers'],
    [{ focal: [24, Infinity] }, 'positive numbers'], [{ focal: [24, 2001] }, 'positive numbers'],
    [{ maxAp: [2.8, 60] }, 'positive numbers'], [{ maxAp: [NaN, 2.8] }, 'positive numbers'],
    [{ focal: [24] }, 'two positive numbers'], [{ maxAp: null }, 'two positive numbers'],
    [{ type: 'Prime', focal: [24, 70] }, 'fixed focal length'],
    [{ type: 'Zoom', focal: [50, 50] }, 'different wide and telephoto focal lengths'],
    [{ type: 'Prime', maxAp: [2.8, 4] }, 'constant maximum aperture'],
    [{ focal: [50, 50], maxAp: [2.8, 4] }, 'constant maximum aperture'],
    [{ type: 'Prime', cameraRaw: 'Body A' }, 'Invalid lens specification fields'],
    [{ type: 'Prime', maker: 'Unknown' }, 'specific lens maker and model'],
  ])('rejects %j', (fields, reason) => {
    expect(() => normalizeLensSpecOverrides([{ ...lens, ...fields }])).toThrow(reason);
  });

  it('rejects duplicate imports and restores only independent valid entries from damaged saved data', () => {
    const duplicate = { ...lens, maker: ' Acme ', type: 'Zoom' };
    const good = { maker: 'Acme', model: 'Vesta', focal: [85, 85] };
    const copies = [{ ...lens, type: 'Prime' }, duplicate];
    expect(normalizeLensSpecOverrides(undefined)).toEqual([]);
    expect(() => normalizeLensSpecOverrides(null)).toThrow('Expected a list');
    expect(() => normalizeLensSpecOverrides(copies)).toThrow('Duplicate lens specifications');
    expect(normalizeLensSpecOverrides(null, 'restore')).toEqual([]);
    const restored = normalizeLensSpecOverrides([null, ...copies, good, { model: 'Damaged' }], 'restore');
    expect(restored).toEqual([good]);
    expect(restored[0].focal).not.toBe(good.focal);
  });
});

describe('resolveLensSpecs with overrides', () => {
  it('shares unambiguous reference aliases, but never guesses between multiple models', () => {
    const ref = { brand: 'Canon', model: 'Canon EF 50mm f/1.8 MkII', english: 'Canon EF 50mm f/1.8 II', mounts: ['EF'] };
    const row = identity({ brand: ref.brand, model: ref.english });
    const overrides: LensSpecOverride[] = [{ model: ref.model, maker: ref.brand, maxAp: [2, 2] }];
    const specs = resolveLensSpecs([row], [ref], { overrides }).get(metadataKey(row));
    expect(specs).toMatchObject({ identity: { maker: ref.brand, model: ref.model }, maxApWide: 2 });
    expect(lensSpecKey({ ...row, specs })).toBe(lensSpecKey(overrides[0]));
    const rival = { ...ref, model: 'Canon EF 50mm f/1.8 MkIII', mounts: ['RF'] };
    const ambiguous = resolveLensSpecs([row], [ref, rival], { overrides }).get(metadataKey(row));
    expect(ambiguous?.specSource).not.toBe('user');
  });

  it('retains the original specification across a display rename but respects reassignment', () => {
    const row = identity({ brand: 'Unknown', brandSource: 'unresolved', model: 'Portrait',
      lensRaw: 'Canon EF Studio 7', modelSource: 'saved' });
    const overrides: LensSpecOverride[] = [{ maker: 'Canon', model: 'EF Studio 7', focal: [85, 85] }];
    const rename = resolveLensSpecs([row], [], { overrides }).get(metadataKey(row));
    expect(rename).toMatchObject({ specSource: 'user', focalMin: 85 });
    expect(lensSpecKey({ ...row, specs: rename })).toBe(lensSpecKey(overrides[0]));
    const reassigned = { ...row, modelSource: 'assigned' as const, choice: { model: row.model, brand: 'Acme' } };
    expect(resolveLensSpecs([reassigned], [], { overrides }).get(metadataKey(row))?.specSource).toBe('unmatched');
  });

  it('applies one exact model override across bodies, preserving names, and excludes unresolved identities', () => {
    const first = identity();
    const second = identity({ cameraRaw: 'Body B', lensRaw: 'Second report', decisionId: 'b',
      brand: 'New display brand', beforeFormatting: 'Acme' });
    const different = identity({ cameraRaw: 'Body C', model: 'Helios Classic II' });
    const unresolved = identity({ cameraRaw: 'Body D', modelSource: 'unresolved' });
    const override: LensSpecOverride = { ...lens, focal: [50, 50], maxAp: [0.95, 0.95] };
    const result = resolveLensSpecs([first, second, different, unresolved], [], { overrides: [override] });
    for (const row of [first, second]) {
      expect(result.get(metadataKey(row))).toMatchObject({
        specSource: 'user', lensType: 'Prime', focalMin: 50, focalMax: 50,
        focalClass: 'Standard (35–<70mm)', focalClasses: ['Standard (35–<70mm)'],
        maxApWide: 0.95, maxApTele: 0.95, apertureType: 'Constant', speedClass: 'Fast (≤f/1.8)',
      });
    }
    expect(second).toMatchObject({ lensRaw: 'Second report', brand: 'New display brand', model: lens.model });
    expect(result.get(metadataKey(different))?.specSource).toBe('unmatched');
    expect(result.get(metadataKey(unresolved))?.specSource).toBe('unmatched');
  });

  it('preserves a compatible rated range while applying a variable aperture and refreshing derived classes', () => {
    const row = identity({ model: 'Helios Classic 24-70mm f/2.8 OS' });
    const override: LensSpecOverride = { ...lens, model: row.model, maxAp: [4.01, 4.03] };
    const result = resolveLensSpecs([row], [], { overrides: [override] });
    expect(result.get(metadataKey(row))).toMatchObject({
      specSource: 'user', lensType: 'Zoom', focalMin: 24, focalMax: 70,
      focalClasses: ['Wide (24–<35mm)', 'Standard (35–<70mm)', 'Portrait (70–<135mm)'],
      maxApWide: 4.01, maxApTele: 4.03, apertureType: 'Variable', speedClass: 'Slow (>f/4)',
      traits: ['Stabilized', 'Variable aperture'],
    });
    expect(resolveLensSpecs([row], []).get(metadataKey(row))).toMatchObject({
      specSource: 'parsed', maxApWide: 2.8, maxApTele: 2.8, apertureType: 'Constant',
      traits: ['Stabilized'],
    });
  });

  it('prefers a supplied focal range to Lensfun while keeping compatible automatic optical metadata', () => {
    const row = identity();
    const reference: LensReference = { model: lens.model, brand: lens.maker, mounts: ['Test mount'],
      focal: [50, 50], maxAp: [2.8, 2.8], traits: ['macro'] };
    const override: LensSpecOverride = { ...lens, focal: [18, 120] };
    const [specs] = resolveLensSpecs([row], [reference], { overrides: [override] }).values();
    expect(specs).toMatchObject({
      specSource: 'user', lensType: 'Zoom', focalMin: 18, focalMax: 120, focalClass: 'Standard (35–<70mm)',
      maxApWide: 2.8, maxApTele: 2.8, apertureType: 'Constant', traits: ['Macro'],
    });
  });

  it('marks observed EXIF endpoints and drops them and an inferred variable aperture for a prime', () => {
    const row = identity({ model: 'Helios Classic f/3.5-5.6' });
    const key = metadataKey(row);
    const override: LensSpecOverride = { ...lens, model: row.model, type: 'Prime' };
    const observedFocalsByKey = new Map([[key, { min: 24, max: 70 }]]);
    const automatic = resolveLensSpecs([row], [], { observedFocalsByKey }).get(key);
    expect(automatic).toMatchObject({ specSource: 'parsed', lensType: 'Zoom', observedFocal: true, focalMin: 24 });
    expect(automatic?.traits).toContain('Variable aperture');
    const corrected = resolveLensSpecs([row], [], { observedFocalsByKey, overrides: [override] }).get(key);
    expect(corrected).toMatchObject({
      specSource: 'user', lensType: 'Prime', focalMin: null, focalMax: null,
      focalClasses: [], focalClass: 'Unknown', maxApWide: null, maxApTele: null,
      speedClass: 'Unknown', apertureType: 'Unknown',
    });
    expect(corrected?.observedFocal).toBeUndefined();
    expect(corrected?.traits).not.toContain('Variable aperture');
  });

  it('does not retain a fixed inferred focal length with an explicitly variable aperture', () => {
    const row = identity({ model: 'Helios Classic 50mm' });
    const override: LensSpecOverride = { ...lens, model: row.model, maxAp: [3.5, 5.6] };
    const result = resolveLensSpecs([row], [], { overrides: [override] });
    expect(result.get(metadataKey(row))).toMatchObject({
      specSource: 'user', lensType: 'Zoom', focalMin: null, focalMax: null,
      maxApWide: 3.5, maxApTele: 5.6, apertureType: 'Variable',
    });
  });
});
