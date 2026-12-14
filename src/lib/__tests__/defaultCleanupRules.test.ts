import { describe, it, expect } from 'vitest';
import {
  applyBrandLookup,
  applyCropFactorOverride,
  applyFieldCleanup,
  applyRegexList,
  createDefaultCleanupRules,
  hasCleanupModifications,
  normalizeCleanupRules,
  parseCropFactorValue,
} from '../defaultCleanupRules';

describe('defaultCleanupRules', () => {
  const rules = createDefaultCleanupRules();

  it('normalizes non-DB camera names, baked iPhone identifiers, and default Sony Alpha post-regex', () => {
    expect(applyFieldCleanup('FC7303', rules.camera)).toBe('DJI Mini 2');
    expect(applyFieldCleanup('iPhone18,2', rules.camera)).toBe('iPhone 17 Pro Max');
    expect(applyFieldCleanup('iPhone18,4', rules.camera)).toBe('iPhone Air');
    expect(applyFieldCleanup('iPhone16,2', rules.camera)).toBe('iPhone 15 Pro Max');
    expect(applyFieldCleanup('iPhone14,2', rules.camera)).toBe('iPhone 13 Pro');
    expect(applyFieldCleanup('iPhone1,1', rules.camera)).toBe('iPhone');
    expect(applyFieldCleanup('ILCE-1M2', rules.camera)).toBe('ILCE-1M2');
    expect(applyRegexList('Sony Alpha 7R IV', rules.camera.postRegexes)).toBe('Sony α7R IV');
    expect(applyRegexList('Sony Alpha 1 II', rules.camera.postRegexes)).toBe('Sony α1 II');
    expect(applyRegexList('Sony Alpha 5100', rules.camera.postRegexes)).toBe('Sony α5100');
    expect(applyRegexList('Sony RX100 IV', rules.camera.postRegexes)).toBe('Sony RX100 IV');

    const stagedRules = {
      regexes: [{ id: 'pre', pattern: '^RAW_', replacement: '', enabled: true }],
      aliases: [{ id: 'mid', from: 'BODY1', to: 'Sony Alpha 9', enabled: true }],
      postRegexes: [{ id: 'post', pattern: '^Sony Alpha\\s+', replacement: 'Sony α', enabled: true }],
    };
    expect(applyFieldCleanup('RAW_BODY1', stagedRules)).toBe('Sony α9');
    expect(applyFieldCleanup('Sony Alpha 7C', stagedRules)).toBe('Sony α7C');
  });

  it('normalizes lens names including Leica prefix/casing, DJI Mini 3 Pro, and RX100', () => {
    expect(applyFieldCleanup('XCD 20-35E@32', rules.lens)).toBe('XCD 20-35E');
    expect(applyFieldCleanup('24.0-105.0 mm', rules.lens)).toBe('EF24-105mm f/4L IS USM');
    expect(applyFieldCleanup('35mm', rules.lens)).toBe('Sigma 35mm/1.4 DG HSM Art');
    expect(applyFieldCleanup('E 21mm F2.8', rules.lens)).toBe('Zeiss Loxia 21mm f/2.8');
    expect(applyFieldCleanup('6.7 mm f/1.7', rules.lens)).toBe('DJI Mini 3 Pro (6.7mm f/1.7)');
    expect(applyFieldCleanup('Leica APO SUMMICRON-M 90mm f/2 ASPH', rules.lens)).toBe(
      'APO SUMMICRON-M 90mm f/2 ASPH'
    );
    expect(applyFieldCleanup('Leica APO Summicron-M 90mm f/2 ASPH', rules.lens)).toBe(
      'APO SUMMICRON-M 90mm f/2 ASPH'
    );
    expect(applyFieldCleanup('Leica NOCTILUX-M 50mm f/0.95 ASPH', rules.lens)).toBe(
      'NOCTILUX-M 50mm f/0.95 ASPH'
    );
    expect(applyFieldCleanup('Leica NOCTILUX-M 35mm f/1.2 ASPH', rules.lens)).toBe(
      'NOCTILUX-M 35mm f/1.2 ASPH'
    );
    expect(applyFieldCleanup('Summilux-M 75mm f/1.4', rules.lens)).toBe('SUMMILUX-M 75mm f/1.4');
    expect(applyFieldCleanup('10.4-37.1 mm f/1.8-4.9', rules.lens)).toBe('28-100mm F1.8-4.9');
    expect(applyFieldCleanup('8.8-25.7 mm f/1.8-2.8', rules.lens)).toBe('24-70mm F1.8-2.8');
    expect(applyFieldCleanup('70.0-200.0 mm f/2.8', rules.lens)).toBe('70.0-200.0 mm f/2.8');
  });

  it('normalizes country aliases', () => {
    expect(applyFieldCleanup('United States of America', rules.country)).toBe('United States');
    expect(applyFieldCleanup('England', rules.country)).toBe('United Kingdom');
    expect(applyFieldCleanup('', rules.country)).toBe('Unknown');
  });

  it('maps Apple smartphone names via regex fallback while leaving DB brands to camera_metadata', () => {
    expect(applyBrandLookup('iPhone 17 Pro Max', rules.cameraBrand)).toBe('Apple');
    expect(applyBrandLookup('Canon EOS 5D Mark II', rules.cameraBrand)).toBe('Unknown');
    expect(applyBrandLookup('Unknown', rules.cameraBrand)).toBe('Unknown');
  });

  it('maps lenses to expected brands including user overrides and unchipped unknowns', () => {
    const cases: [string, string][] = [
      ['FE 24-70mm F2.8 GM II', 'Sony'],
      ['FE 16-35mm F4 ZA OSS', 'Sony'],
      ['E PZ 16-50mm F3.5-5.6 OSS', 'Sony'],
      ['28-100mm F1.8-4.9', 'Sony'],
      ['24-70mm F1.8-2.8', 'Sony'],
      ['EF24-105mm f/4L IS USM', 'Canon'],
      ['5.2-26.0 mm', 'Canon'],
      ['50.0 mm', 'Canon'],
      ['55.0-250.0 mm', 'Canon'],
      ['15-85mm F3.5-5.6 OSS', 'Canon'],
      ['SUMMILUX 1:1.7/28 ASPH.', 'Leica'],
      ['APO-SUMMICRON 1:2/43 ASPH.', 'Leica'],
      ['APO SUMMICRON-M 90mm f/2 ASPH', 'Leica'],
      ['NOCTILUX-M 50mm f/0.95 ASPH', 'Leica'],
      ['SUMMILUX-M 75mm f/1.4', 'Leica'],
      ['Mandler 35mm f/2', 'Mandler'],
      ['Mandler 50mm f/1.4 Pre-A', 'Mandler'],
      ['12.0-24.0 mm f/4.0', 'Tokina'],
      ['14mm', 'Samyang'],
      ['24.0 mm f/1.4', 'Samyang'],
      ['Samyang 14mm f/2.8 UMC', 'Samyang'],
      ['Sigma 35mm/1.4 DG HSM Art', 'Sigma'],
      ['100-400mm F5-6.3 DG DN OS', 'Sigma'],
      ['30mm', 'Sigma'],
      ['50-500mm', 'Sigma'],
      ['70.0-200.0 mm f/2.8', 'Tamron'],
      ['24.0-70.0 mm f/2.8', 'Tamron'],
      ['E 28-75mm F2.8-2.8', 'Tamron'],
      ['E 28-200mm F2.8-5.6 A071', 'Tamron'],
      ['E 17-28mm F2.8-2.8', 'Tamron'],
      ['TAMRON 25-200mm F2.8-5.6 A075 E', 'Tamron'],
      ['50.0 mm f/1.8', 'Nikon'],
      ['85.0 mm f/1.8', 'Nikon'],
      ['18.0-55.0 mm f/3.5-5.6', 'Nikon'],
      ['70.0-300.0 mm f/4.0-5.6', 'Nikon'],
      ['20.0 mm f/1.8', 'Nikon'],
      ['Zeiss Sonnar T* 2/35', 'Zeiss'],
      ['Zeiss Loxia 21mm f/2.8', 'Zeiss'],
      ['DJI Mini 3 Pro (6.7mm f/1.7)', 'DJI'],
      ['Thypoch Simera 75mm f/1.4 ASPH', 'Thypoch'],
      ['XCD 20-35E', 'Hasselblad'],
      ['Viltrox 26mm F2.8 FE', 'Viltrox'],
      ['iPhone 15 Pro Max back triple camera 6.86mm f/1.78', 'Apple'],
      ['----', 'Unknown'],
      ['0.0 mm f/0.0', 'Unknown'],
      ['0.0 mm', 'Unknown'],
      ['Unknown', 'Unknown'],
    ];
    for (const [lens, brand] of cases) {
      expect(applyBrandLookup(lens, rules.lensBrand)).toBe(brand);
    }
  });

  it('fills missing CleanupRules fields with defaults while preserving provided rules', () => {
    const partial = {
      camera: {
        regexes: [{ id: 'custom-rx', pattern: '^CUSTOM\\s+', replacement: 'Custom ', enabled: true }],
        aliases: [{ id: 'custom-cam', from: 'MyCam', to: 'Custom Cam', enabled: true }],
      },
      lens: {
        regexes: [],
        aliases: [{ id: 'custom-lens', from: 'OldLens', to: 'NewLens', enabled: true }],
      },
      country: { regexes: [], aliases: [] },
    };
    const normalized = normalizeCleanupRules(partial);
    expect(normalized.camera.regexes.map((r) => r.id)).toEqual(['custom-rx']);
    expect(normalized.camera.aliases.map((a) => a.id)).toEqual(['custom-cam']);
    expect(normalized.lens.aliases.map((a) => a.id)).toEqual(['custom-lens']);
    expect(normalized.cameraBrand.regexes.length).toBeGreaterThan(0);
    expect(normalized.lensBrand.regexes.length).toBeGreaterThan(0);
    expect(normalized.cropFactor).toEqual({ aliases: [], regexes: [] });
    expect(normalized.camera.postRegexes?.length).toBeGreaterThan(0);
    expect(normalized.lens.postRegexes).toEqual([]);
  });

  it('parses and applies crop factor overrides for exact and regex rules', () => {
    expect(parseCropFactorValue('1.5')).toBe(1.5);
    expect(parseCropFactorValue('2.73×')).toBe(2.73);
    expect(parseCropFactorValue('0.79x')).toBe(0.79);
    expect(parseCropFactorValue('0')).toBeNull();
    expect(parseCropFactorValue('35')).toBeNull();
    expect(parseCropFactorValue('abc')).toBeNull();

    const cropRules = {
      aliases: [
        { id: 'cf-1', from: 'Custom Body', to: '1.3', enabled: true },
        { id: 'cf-2', from: 'ILCE-7RM4', to: '1.2', enabled: false },
        { id: 'cf-3', from: 'Bad Value', to: 'not-a-number', enabled: true },
      ],
      regexes: [
        { id: 'cf-rx-1', pattern: '^iPhone\\s+15', replacement: '4.5', enabled: true },
        { id: 'cf-rx-2', pattern: '^Disabled', replacement: '2.0', enabled: false },
      ],
    };

    expect(applyCropFactorOverride('RAW-CAM', 'Custom Body', cropRules)).toBe(1.3);
    expect(applyCropFactorOverride('Custom Body', 'Renamed Body', cropRules)).toBe(1.3);
    expect(applyCropFactorOverride('ILCE-7RM4', 'Sony a7R Mark 4', cropRules)).toBeNull();
    expect(applyCropFactorOverride('Bad Value', 'Bad Value', cropRules)).toBeNull();
    expect(applyCropFactorOverride('iPhone 15 Pro Max', 'iPhone 15 Pro Max', cropRules)).toBe(4.5);
    expect(applyCropFactorOverride('Disabled Cam', 'Disabled Cam', cropRules)).toBeNull();
  });

  it('detects whether cleanup rules differ from defaults', () => {
    const defaults = createDefaultCleanupRules();
    expect(hasCleanupModifications(defaults)).toBe(false);

    const sameWithDifferentIds = createDefaultCleanupRules();
    sameWithDifferentIds.camera.aliases[0] = {
      ...sameWithDifferentIds.camera.aliases[0],
      id: 'different-id',
    };
    sameWithDifferentIds.lens.postRegexes = undefined;
    expect(hasCleanupModifications(sameWithDifferentIds)).toBe(false);

    const toggled = createDefaultCleanupRules();
    toggled.lens.regexes[0] = {
      ...toggled.lens.regexes[0],
      enabled: !toggled.lens.regexes[0].enabled,
    };
    expect(hasCleanupModifications(toggled)).toBe(true);

    const addedAlias = createDefaultCleanupRules();
    addedAlias.country.aliases = [
      ...addedAlias.country.aliases,
      { id: 'c-new', from: 'Nippon', to: 'Japan', enabled: true },
    ];
    expect(hasCleanupModifications(addedAlias)).toBe(true);

    const addedCrop = createDefaultCleanupRules();
    addedCrop.cropFactor.aliases = [
      { id: 'cf-new', from: 'Custom Cam', to: '1.5', enabled: true },
    ];
    expect(hasCleanupModifications(addedCrop)).toBe(true);

    const editedPostRegex = createDefaultCleanupRules();
    editedPostRegex.lens.postRegexes = [
      { id: 'lens-post-1', pattern: '^Foo', replacement: 'Bar', enabled: true },
    ];
    expect(hasCleanupModifications(editedPostRegex)).toBe(true);
  });
});
