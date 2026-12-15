import { describe, it, expect } from 'vitest';
import {
  applyBrandLookup,
  applyCropFactorOverride,
  applyFieldCleanup,
  applyRegexList,
  createDefaultCleanupRules,
  modifiedCleanupFields,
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

  it('normalizes lens formatting while retaining distinctive manufacturer and model codes', () => {
    expect(applyFieldCleanup('XCD 20-35E@32', rules.lens)).toBe('XCD 20-35E');
    expect(applyFieldCleanup('EF24-105/4L IS USM', rules.lens)).toBe('EF24-105mm f/4L IS USM');
    expect(applyFieldCleanup('35mm F1.4 DG HSM Art', rules.lens)).toBe('Sigma 35mm/1.4 DG HSM Art');
    expect(applyFieldCleanup('50mm F1.4 EX DG HSM', rules.lens)).toBe('Sigma 50mm F1.4 EX DG HSM');
    const contemporary = '100-400mm F5-6.3 DG DN OS | Contemporary 020';
    expect(applyFieldCleanup(contemporary, rules.lens)).toBe(contemporary);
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
  });

  it.each([
    '10.0-22.0 mm', '100.0 mm', '100mm F2.8 OSS', '100mm F2.8', '17-40mm F4',
    '17.0-85.0 mm', '20.7 mm', '24.0-105.0 mm', '26.3 mm f/2.2', '35.0 mm f/1.4',
    '35.0 mm f/2.0', '35.0 mm', '35mm F1.4 G SSM', '35mm F1.4', '35mm F2.0', '35mm',
    '50.0 mm f/1.4', '50mm F1.4', '50mm', '70-200mm F4 OSS', '70.0-200.0 mm',
    'E 21mm F2.8', '6.7 mm f/1.7', '10.4-37.1 mm f/1.8-4.9', '8.8-25.7 mm f/1.8-2.8',
  ])('keeps the reported lens description %s when the exact model is uncertain', lens => {
    expect(applyFieldCleanup(lens, rules.lens)).toBe(lens);
  });

  it('keeps a reported Sigma model separate from the DG HSM Art family', () => {
    const lens = 'Sigma 35/1.4 EX HSM';
    expect(applyFieldCleanup(lens, rules.lens)).toBe(lens);
    expect(applyBrandLookup(lens, rules.lensBrand)).toBe('Sigma');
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
      ['EF24-105mm f/4L IS USM', 'Canon'],
      ['SUMMILUX 1:1.7/28 ASPH.', 'Leica'],
      ['APO-SUMMICRON 1:2/43 ASPH.', 'Leica'],
      ['APO SUMMICRON-M 90mm f/2 ASPH', 'Leica'],
      ['NOCTILUX-M 50mm f/0.95 ASPH', 'Leica'],
      ['SUMMILUX-M 75mm f/1.4', 'Leica'],
      ['Mandler 35mm f/2', 'Mandler'],
      ['Mandler 50mm f/1.4 Pre-A', 'Mandler'],
      ['Samyang 14mm f/2.8 UMC', 'Samyang'],
      ['Sigma 35mm/1.4 DG HSM Art', 'Sigma'],
      ['100-400mm F5-6.3 DG DN OS', 'Sigma'],
      ['E 28-200mm F2.8-5.6 A071', 'Tamron'],
      ['TAMRON 25-200mm F2.8-5.6 A075 E', 'Tamron'],
      ['Nikkor Z 85mm f/1.8 S', 'Nikon'],
      ['Tokina 12-24mm F4', 'Tokina'],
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

  it.each([
    '28-100mm F1.8-4.9', '24-70mm F1.8-2.8', '30mm', '50-500mm', '70.0-200.0 mm f/2.8',
    '24.0-70.0 mm f/2.8', 'E 28-75mm F2.8-2.8', 'E 17-28mm F2.8-2.8', 'E 21mm F2.8',
    'FE 50mm F1.8', '50.0 mm f/1.8', '85.0 mm f/1.8', '18.0-55.0 mm f/3.5-5.6',
    '70.0-300.0 mm f/4.0-5.6', '20.0 mm f/1.8', '5.2-26.0 mm', '50.0 mm', '55.0-250.0 mm',
    '15-85mm F3.5-5.6 OSS', '12.0-24.0 mm f/4.0', '14mm', '24.0 mm f/1.4',
  ])('leaves the lens brand unknown for %s without manufacturer evidence', lens => {
    expect(applyBrandLookup(applyFieldCleanup(lens, rules.lens), rules.lensBrand)).toBe('Unknown');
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
    // A normalized override must still be valid when the workspace is read.
    expect(parseCropFactorValue('0.1004')).toBeNull();
    expect(parseCropFactorValue('0.1006')).toBe(0.101);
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

  it('lists the categories a global reset will change', () => {
    const defaults = createDefaultCleanupRules();
    expect(modifiedCleanupFields(defaults)).toEqual([]);

    const sameWithDifferentIds = createDefaultCleanupRules();
    sameWithDifferentIds.camera.aliases[0] = {
      ...sameWithDifferentIds.camera.aliases[0],
      id: 'different-id',
    };
    sameWithDifferentIds.lens.postRegexes = undefined;
    expect(modifiedCleanupFields(sameWithDifferentIds)).toEqual([]);

    const toggled = createDefaultCleanupRules();
    toggled.lens.regexes[0] = {
      ...toggled.lens.regexes[0],
      enabled: !toggled.lens.regexes[0].enabled,
    };
    expect(modifiedCleanupFields(toggled)).toEqual(['lens']);

    const addedAlias = createDefaultCleanupRules();
    addedAlias.country.aliases = [
      ...addedAlias.country.aliases,
      { id: 'c-new', from: 'Nippon', to: 'Japan', enabled: true },
    ];
    expect(modifiedCleanupFields(addedAlias)).toEqual(['country']);

    const addedCrop = createDefaultCleanupRules();
    addedCrop.cropFactor.aliases = [
      { id: 'cf-new', from: 'Custom Cam', to: '1.5', enabled: true },
    ];
    expect(modifiedCleanupFields(addedCrop)).toEqual(['cropFactor']);

    const editedPostRegex = createDefaultCleanupRules();
    editedPostRegex.lens.postRegexes = [
      { id: 'lens-post-1', pattern: '^Foo', replacement: 'Bar', enabled: true },
    ];
    expect(modifiedCleanupFields(editedPostRegex)).toEqual(['lens']);
    editedPostRegex.country = addedAlias.country;
    expect(modifiedCleanupFields(editedPostRegex)).toEqual(['lens', 'country']);
  });
});
