import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  indexLensReferenceDb,
  lensMetadataKey,
  resolveLensSpecs,
  type LensSpecIdentityInput,
} from '../lensMetadata';
import type { LensReference } from '../lensSuggestions';

function identity(overrides: Partial<LensSpecIdentityInput> = {}): LensSpecIdentityInput {
  return {
    cameraRaw: 'EOS 5D Mark IV',
    lensRaw: 'EF 24-70mm f/2.8L II USM',
    decisionId: null,
    model: 'EF 24-70mm f/2.8L II USM',
    brand: 'Canon',
    ...overrides,
  };
}

const sampleDb: LensReference[] = [
  {
    brand: 'Canon',
    model: 'Canon EF 24-70mm f/2.8L II USM',
    mounts: ['Canon EF'],
    focal: [24, 70],
    maxAp: [2.8, 2.8],
  },
  {
    brand: 'Canon',
    model: 'Canon EF 135mm f/2L',
    english: 'Canon EF 135mm f/2 L USM',
    mounts: ['Canon EF'],
    focal: [135, 135],
    maxAp: [2, 2],
  },
  {
    brand: 'Canon',
    model: 'Canon EF 8-15mm f/4L Fisheye USM',
    mounts: ['Canon EF'],
    type: 'fisheye',
    focal: [8, 15],
    maxAp: [4, 4],
  },
  {
    brand: 'Zeiss',
    model: 'Planar T* 50mm f/1.4',
    mounts: ['Canon EF'],
    focal: [50, 50],
    maxAp: [1.4, 1.4],
  },
  {
    brand: 'Nikon',
    model: 'AF-S DX VR Zoom-Nikkor 18-55mm f/3.5-5.6G',
    mounts: ['Nikon F'],
    focal: [18, 55],
    maxAp: [3.5, 5.6],
    traits: ['is'],
  },
  {
    brand: 'Acme',
    model: 'Acme 50mm',
    mounts: ['Canon EF'],
    focal: [50, 50],
    maxAp: [1.4, 1.4],
  },
  {
    brand: 'Acme',
    model: 'Acme 50mm',
    mounts: ['Sony E'],
    focal: [50, 50],
    maxAp: [1.8, 1.8],
  },
  {
    brand: 'Acme',
    model: 'Acme 50mm',
    mounts: ['Nikon Z'],
    focal: [50, 50],
    maxAp: [1.2, 1.2],
  },
  {
    brand: 'Acme',
    model: 'Acme Macro 90mm f/2.8',
    mounts: ['Canon EF', 'Nikon F'],
    focal: [90, 90],
    maxAp: [2.8, 2.8],
    traits: ['macro'],
  },
  {
    brand: 'Acme',
    model: 'Acme Macro 90mm f/2.8',
    mounts: ['Sony E'],
    focal: [90, 90],
    maxAp: [2.8, 2.8],
    traits: ['macro'],
  },
  {
    brand: 'Minimal',
    model: 'Minimal 100mm f/2.8 Macro IS',
    mounts: ['Canon EF'],
  },
  {
    brand: 'Pano',
    model: 'Pano 14mm f/4',
    mounts: ['Leica L'],
    type: 'panoramic',
    focal: [14, 14],
    maxAp: [4, 4],
  },
  {
    brand: 'Beta',
    model: 'Beta Special',
    mounts: ['Sony E'],
    focal: [35, 35],
    maxAp: [1.4, 1.4],
  },
  {
    brand: 'Beta',
    model: 'Beta Special',
    mounts: ['Sony E'],
    focal: [50, 50],
    maxAp: [1.8, 1.8],
  },
  {
    brand: 'BrandA',
    model: 'BrandA 35mm f/2',
    mounts: ['Canon EF'],
    focal: [35, 35],
    maxAp: [2, 2],
  },
  {
    brand: 'BrandB',
    model: 'BrandB 35mm f/2',
    mounts: ['Sony E'],
    focal: [35, 35],
    maxAp: [2, 2],
  },
];

describe('lensMetadataKey', () => {
  it('encodes cameraRaw, lensRaw, and decisionId with null bytes', () => {
    expect(lensMetadataKey('A7 IV', 'FE 35mm f/1.4 GM', null)).toBe('A7 IV\0FE 35mm f/1.4 GM\0');
    expect(lensMetadataKey('A7 IV', 'FE 35mm f/1.4 GM', 'dec-42')).toBe(
      'A7 IV\0FE 35mm f/1.4 GM\0dec-42',
    );
  });
});

describe('indexLensReferenceDb', () => {
  it('indexes brand+model, brand+english, and model-only keys with normalization', () => {
    const idx = indexLensReferenceDb(sampleDb);
    expect(idx.byBrandModel.get('canon:ef135mmf2l')).toHaveLength(1);
    expect(idx.byBrandModel.get('canon:ef135mmf2lusm')).toHaveLength(1);
    expect(idx.byBrandModel.get('canon:ef2470mmf2.8liiusm')).toHaveLength(1);
    expect(idx.byModel.get('ef135mmf2lusm')).toHaveLength(1);
    expect(idx.byModel.get('canonef135mmf2lusm')).toHaveLength(1);
    expect(idx.byModel.get('35mmf2')).toHaveLength(2);
  });
});

describe('resolveLensSpecs — Tier 1 (Lensfun)', () => {
  it('resolves exact brand+model match with constant zoom specs', () => {
    const row = identity();
    const map = resolveLensSpecs([row], sampleDb);
    const specs = map.get(lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId));

    expect(specs).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Zoom',
      focalMin: 24,
      focalMax: 70,
      maxApWide: 2.8,
      maxApTele: 2.8,
      apertureType: 'Constant',
    });
    expect(specs?.focalClasses.length).toBeGreaterThan(0);
    expect(specs?.traits).toEqual([]);
  });

  it('matches via english name and normalizes f/2.0 vs f/2', () => {
    const row = identity({
      brand: 'Canon',
      model: 'EF 135mm f/2.0 L USM',
      lensRaw: 'EF 135mm f/2.0 L USM',
    });
    const specs = resolveLensSpecs([row], sampleDb).get(
      lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId),
    );

    expect(specs).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Prime',
      focalMin: 135,
      focalMax: 135,
      maxApWide: 2,
      maxApTele: 2,
    });
  });

  it('uses beforeFormatting brand before formatted display brand', () => {
    const row = identity({
      brand: 'Zeiss Optics',
      beforeFormatting: 'Zeiss',
      model: 'Planar T* 50mm f/1.4',
      lensRaw: '50mm f/1.4',
    });
    const specs = resolveLensSpecs([row], sampleDb).get(
      lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId),
    );

    expect(specs).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Prime',
      focalMin: 50,
      focalMax: 50,
      maxApWide: 1.4,
    });
  });

  it('uses the report for a saved text-only display alias', () => {
    const row = identity({
      brand: 'Nikon',
      model: 'Unknown Alias',
      modelSource: 'saved',
      lensRaw: 'AF-S DX VR Zoom-Nikkor 18-55mm f/3.5-5.6G',
    });
    const specs = resolveLensSpecs([row], sampleDb).get(
      lensMetadataKey(row.cameraRaw, row.lensRaw, row.decisionId),
    );

    expect(specs).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Zoom',
      focalMin: 18,
      focalMax: 55,
      maxApWide: 3.5,
      maxApTele: 5.6,
      apertureType: 'Variable',
      traits: ['Stabilized', 'Variable aperture'],
    });
  });

  it('adds Fisheye and Panoramic labels to sorted traits', () => {
    const fishRow = identity({
      model: 'EF 8-15mm f/4L Fisheye USM',
      lensRaw: 'EF 8-15mm f/4L Fisheye USM',
    });
    const panoRow = identity({
      brand: 'Pano',
      model: 'Pano 14mm f/4',
      lensRaw: 'Pano 14mm f/4',
    });
    const map = resolveLensSpecs([fishRow, panoRow], sampleDb);

    expect(map.get(lensMetadataKey(fishRow.cameraRaw, fishRow.lensRaw, null))).toMatchObject({
      specSource: 'lensfun',
      traits: ['Fisheye'],
    });
    expect(map.get(lensMetadataKey(panoRow.cameraRaw, panoRow.lensRaw, null))).toMatchObject({
      specSource: 'lensfun',
      traits: ['Panoramic'],
    });
  });

  it('tie-breaks multi-candidate matches by camera mount, including Canon EF-S fitting Canon EF', () => {
    const efSRow = identity({
      cameraRaw: 'EOS 80D',
      brand: 'Acme',
      model: 'Acme 50mm',
      lensRaw: 'Acme 50mm',
    });
    const sonyRow = identity({
      cameraRaw: 'ILCE-7M4',
      brand: 'Acme',
      model: 'Acme 50mm',
      lensRaw: 'Acme 50mm',
    });
    const mounts = new Map([
      ['EOS 80D', 'Canon EF-S'],
      ['ILCE-7M4', 'Sony E'],
    ]);
    const map = resolveLensSpecs([efSRow, sonyRow], sampleDb, { cameraMountsByRaw: mounts });

    expect(map.get(lensMetadataKey('EOS 80D', 'Acme 50mm', null))).toMatchObject({
      specSource: 'lensfun',
      maxApWide: 1.4,
    });
    expect(map.get(lensMetadataKey('ILCE-7M4', 'Acme 50mm', null))).toMatchObject({
      specSource: 'lensfun',
      maxApWide: 1.8,
    });
  });

  it('keeps the EF candidate unambiguous on an EF body when another uses EF-S', () => {
    const row = identity({ cameraRaw: 'EOS 5D', brand: 'Acme', model: 'Acme 50mm', lensRaw: 'Acme 50mm' });
    const refs: LensReference[] = [
      { brand: 'Acme', model: 'Acme 50mm', mounts: ['Canon EF'], maxAp: [1.4, 1.4] },
      { brand: 'Acme', model: 'Acme 50mm', mounts: ['Canon EF-S'], maxAp: [1.8, 1.8] },
    ];
    const map = resolveLensSpecs([row], refs, { cameraMountsByRaw: new Map([['EOS 5D', 'Canon EF']]) });
    expect(map.get(lensMetadataKey(row.cameraRaw, row.lensRaw, null))).toMatchObject({
      specSource: 'lensfun', maxApWide: 1.4,
    });
  });

  it('rejects ambiguous multi-candidate matches when distinct optics remain after mount tie-break', () => {
    const ambiguousRow = identity({
      cameraRaw: 'ILCE-7M4',
      brand: 'Beta',
      model: 'Beta Special',
      lensRaw: 'Beta Special',
    });
    const mounts = new Map([['ILCE-7M4', 'Sony E']]);
    const specs = resolveLensSpecs([ambiguousRow], sampleDb, { cameraMountsByRaw: mounts }).get(
      lensMetadataKey('ILCE-7M4', 'Beta Special', null),
    );

    expect(specs?.specSource).toBe('unmatched');
    expect(specs?.lensType).toBe('Unknown');
  });

  it('rejects ambiguous brandless match without mount tie-break', () => {
    const row = identity({
      cameraRaw: 'Unknown Cam',
      brand: 'Unknown',
      model: 'Acme 50mm',
      lensRaw: 'Acme 50mm',
    });
    const specs = resolveLensSpecs([row], sampleDb).get(
      lensMetadataKey('Unknown Cam', 'Acme 50mm', null),
    );

    expect(specs).toMatchObject({
      specSource: 'parsed',
      lensType: 'Prime',
      focalMin: 50,
      focalMax: 50,
      maxApWide: null,
      maxApTele: null,
    });
  });

  it('accepts duplicate records that share the exact same optical signature', () => {
    const row = identity({
      cameraRaw: 'Unknown Cam',
      brand: 'Acme',
      model: 'Acme Macro 90mm f/2.8',
      lensRaw: 'Acme Macro 90mm f/2.8',
    });
    const specs = resolveLensSpecs([row], sampleDb).get(
      lensMetadataKey('Unknown Cam', 'Acme Macro 90mm f/2.8', null),
    );

    expect(specs).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Prime',
      focalMin: 90,
      focalMax: 90,
      maxApWide: 2.8,
      traits: ['Macro'],
    });
  });

  it('supplements missing focal, maxAp, and traits from name parsing on Lensfun matches', () => {
    const row = identity({
      brand: 'Minimal',
      model: 'Minimal 100mm f/2.8 Macro IS',
      lensRaw: 'Minimal 100mm f/2.8 Macro IS',
    });
    const specs = resolveLensSpecs([row], sampleDb).get(
      lensMetadataKey(row.cameraRaw, row.lensRaw, null),
    );

    expect(specs).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Prime',
      focalMin: 100,
      focalMax: 100,
      maxApWide: 2.8,
      traits: ['Macro', 'Stabilized'],
    });
  });
});

describe('resolveLensSpecs — Tier 2 (Name parse)', () => {
  it('parses unmatched third-party and built-in compact lenses from name', () => {
    const compact = identity({
      cameraRaw: 'DSC-RX100M4',
      brand: 'Zeiss',
      model: 'ZEISS Vario-Sonnar T* 8.8-25.7mm f/1.8-2.8 (DSC-RX100M4)',
      lensRaw: '24-70mm F1.8-2.8',
    });
    const thirdParty = identity({
      cameraRaw: 'ILCE-7M4',
      brand: 'Viltrox',
      model: 'Viltrox AF 85mm f/1.8 Macro OSS',
      lensRaw: '85mm F1.8',
    });
    const map = resolveLensSpecs([compact, thirdParty], sampleDb);

    expect(map.get(lensMetadataKey(compact.cameraRaw, compact.lensRaw, null))).toMatchObject({
      specSource: 'parsed',
      lensType: 'Zoom',
      focalMin: 8.8,
      focalMax: 25.7,
      maxApWide: 1.8,
      maxApTele: 2.8,
      apertureType: 'Variable',
      traits: ['Variable aperture'],
    });
    expect(map.get(lensMetadataKey(thirdParty.cameraRaw, thirdParty.lensRaw, null))).toMatchObject(
      {
        specSource: 'parsed',
        lensType: 'Prime',
        focalMin: 85,
        focalMax: 85,
        maxApWide: 1.8,
        traits: ['Macro', 'Stabilized'],
      },
    );
  });

  it('uses a chosen model without filling from a conflicting report or its traits', () => {
    const rawModel = 'Canon EF 100-400mm f/4.5-5.6L IS II USM';
    const rows = ['My own lens 50mm f/1.4', 'Canon EF 50mm f/1.8 STM', 'Custom Cine Lens'].map((model, i) =>
      identity({ lensRaw: rawModel, model, decisionId: String(i), choice: { model } }));
    const { lenses } = JSON.parse(readFileSync('public/lensfun.json', 'utf8'));
    const selected = resolveLensSpecs(rows, lenses);
    expect([...selected.values()]).toMatchObject([
      { specSource: 'parsed', focalMin: 50, focalMax: 50, maxApWide: 1.4, traits: [] },
      { specSource: 'lensfun', focalMin: 50, focalMax: 50, maxApWide: 1.8, traits: [] },
      { specSource: 'unmatched', focalMin: null, focalMax: null, maxApWide: null, traits: [] },
    ]);
  });

  it('does not choose between matching records with conflicting traits', () => {
    const row = identity({ lensRaw: 'Custom 35mm f/2', model: 'Custom 35mm f/2', brand: 'Custom' });
    const reference = { model: row.model, brand: row.brand, mounts: ['Canon EF'] };
    const cases: LensReference[] = [
      { ...reference, traits: ['is'] },
      { ...reference, traits: ['macro'] },
    ];
    expect([...resolveLensSpecs([row], cases).values()]).toMatchObject([
      { specSource: 'parsed', focalMin: 35, maxApWide: 2, traits: [] },
    ]);
  });
});

describe('resolveLensSpecs — Tier 3 (Observed EXIF focal spread)', () => {
  it('detects zoom from observed EXIF spread without guessing aperture', () => {
    const row = identity({
      cameraRaw: 'Body A',
      brand: 'Unknown',
      model: 'Mystery Lens',
      lensRaw: 'Mystery Lens',
    });
    const observed = new Map([['Body A\0Mystery Lens\0', { min: 24, max: 70 }]]);
    const specs = resolveLensSpecs([row], sampleDb, { observedFocalsByKey: observed }).get(
      lensMetadataKey('Body A', 'Mystery Lens', null),
    );

    expect(specs).toMatchObject({
      specSource: 'observed',
      lensType: 'Zoom',
      focalMin: 24,
      focalMax: 70,
      maxApWide: null,
      maxApTele: null,
      speedClass: 'Unknown',
      apertureType: 'Unknown',
    });
    expect(specs?.focalClasses.length).toBeGreaterThan(0);
  });

  it('ignores small EXIF focal jitter within prime tolerance', () => {
    const smallAbs = identity({
      cameraRaw: 'Body A',
      brand: 'Unknown',
      model: 'Jitter A',
      lensRaw: 'Jitter A',
    });
    const smallRel = identity({
      cameraRaw: 'Body B',
      brand: 'Unknown',
      model: 'Jitter B',
      lensRaw: 'Jitter B',
    });
    const observed = new Map([
      ['Body A\0Jitter A\0', { min: 10, max: 11.2 }], // >5% rel, <1.5mm abs
      ['Body B\0Jitter B\0', { min: 100, max: 104 }], // 4% rel, >=1.5mm abs
    ]);
    const map = resolveLensSpecs([smallAbs, smallRel], sampleDb, { observedFocalsByKey: observed });

    expect(map.get(lensMetadataKey('Body A', 'Jitter A', null))?.specSource).toBe('unmatched');
    expect(map.get(lensMetadataKey('Body B', 'Jitter B', null))?.specSource).toBe('unmatched');
  });

  it('upgrades parsed lens with missing focal to Zoom while preserving parsed maxAp and traits', () => {
    const row = identity({
      cameraRaw: 'Body A',
      brand: 'Custom',
      model: 'Custom f/2.8 OS Lens',
      lensRaw: 'Custom f/2.8 OS Lens',
    });
    const observed = new Map([['Body A\0Custom f/2.8 OS Lens\0', { min: 70, max: 200 }]]);
    const specs = resolveLensSpecs([row], sampleDb, { observedFocalsByKey: observed }).get(
      lensMetadataKey('Body A', 'Custom f/2.8 OS Lens', null),
    );

    expect(specs).toMatchObject({
      specSource: 'parsed',
      lensType: 'Zoom',
      focalMin: 70,
      focalMax: 200,
      maxApWide: 2.8,
      maxApTele: 2.8,
      apertureType: 'Constant',
    });
    expect(specs?.traits).toContain('Stabilized');
  });

  it('does not override a known prime with observed spread', () => {
    const row = identity({
      cameraRaw: 'Body A',
      brand: 'Canon',
      model: 'EF 50mm f/1.8 STM',
      lensRaw: 'EF 50mm f/1.8 STM',
    });
    const observed = new Map([['Body A\0EF 50mm f/1.8 STM\0', { min: 24, max: 105 }]]);
    const specs = resolveLensSpecs([row], sampleDb, { observedFocalsByKey: observed }).get(
      lensMetadataKey('Body A', 'EF 50mm f/1.8 STM', null),
    );

    expect(specs).toMatchObject({
      specSource: 'parsed',
      lensType: 'Prime',
      focalMin: 50,
      focalMax: 50,
    });
  });
});

describe('resolveLensSpecs — Unknown & missing lenses', () => {
  it('returns unmatched Unknown specs for placeholder lens labels', () => {
    const placeholders = ['', 'Unknown', '---', '0mm', '0.0 mm f/0'];
    const rows = placeholders.map((label, i) =>
      identity({ cameraRaw: `Cam ${i}`, lensRaw: label, model: label, brand: 'Unknown' }),
    );
    const map = resolveLensSpecs(rows, sampleDb);

    for (const row of rows) {
      expect(map.get(lensMetadataKey(row.cameraRaw, row.lensRaw, null))).toEqual({
        lensType: 'Unknown',
        focalMin: null,
        focalMax: null,
        focalClass: 'Unknown',
        focalClasses: [],
        maxApWide: null,
        maxApTele: null,
        speedClass: 'Unknown',
        apertureType: 'Unknown',
        traits: [],
        specSource: 'unmatched',
      });
    }
  });
});

describe('resolveLensSpecs — real public/lensfun.json lookups', () => {
  const { lenses } = JSON.parse(readFileSync('public/lensfun.json', 'utf8')) as {
    lenses: LensReference[];
  };

  it('resolves common Canon, Nikon, and Sony lenses from lensfun.json', () => {
    const rows = [
      identity({
        cameraRaw: 'EOS 5D Mark IV',
        brand: 'Canon',
        model: 'Canon EF 135mm f/2L',
        lensRaw: 'EF135mm f/2L USM',
      }),
      identity({
        cameraRaw: 'EOS R5',
        brand: 'Canon',
        model: 'Canon EF 100-400mm f/4.5-5.6L IS II USM',
        lensRaw: 'EF100-400mm f/4.5-5.6L IS II USM',
      }),
      identity({
        cameraRaw: 'ILCE-7M4',
        brand: 'Sony',
        model: 'E 10-18mm f/4 OSS',
        lensRaw: 'E 10-18mm F4 OSS',
      }),
      identity({
        cameraRaw: 'NIKON V1',
        brand: 'Nikon',
        model: '1 Nikkor 32mm f/1.2',
        lensRaw: '1 Nikkor 32mm f/1.2',
      }),
    ];
    const map = resolveLensSpecs(rows, lenses);

    expect(map.get(lensMetadataKey('EOS 5D Mark IV', 'EF135mm f/2L USM', null))).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Prime',
      focalMin: 135,
      focalMax: 135,
      maxApWide: 2,
    });
    expect(
      map.get(lensMetadataKey('EOS R5', 'EF100-400mm f/4.5-5.6L IS II USM', null)),
    ).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Zoom',
      focalMin: 100,
      focalMax: 400,
      maxApWide: 4.5,
      maxApTele: 5.6,
      apertureType: 'Variable',
      traits: expect.arrayContaining(['Stabilized']),
    });
    expect(map.get(lensMetadataKey('ILCE-7M4', 'E 10-18mm F4 OSS', null))).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Zoom',
      focalMin: 10,
      focalMax: 18,
      maxApWide: 4,
      maxApTele: 4,
      apertureType: 'Constant',
    });
    expect(map.get(lensMetadataKey('NIKON V1', '1 Nikkor 32mm f/1.2', null))).toMatchObject({
      specSource: 'lensfun',
      lensType: 'Prime',
      focalMin: 32,
      focalMax: 32,
      maxApWide: 1.2,
    });
  });
});

describe('loadLensDb', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.resetModules();
  });

  const data = { version: 1, lenses: sampleDb.slice(0, 2) };
  const response = (body: unknown) => ({ ok: true, json: async () => body });

  it('shares one request and caches the validated reference after success', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(data));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { loadLensDb } = await import('../lensReferenceDb');

    const pending = loadLensDb();
    expect(loadLensDb()).toBe(pending);
    expect(await pending).toHaveLength(2);
    expect(await loadLensDb()).toBe(await pending);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/lensfun\.json$/);
  });

  it.each([
    { ok: false, status: 503 },
    response({ ...data, version: 2 }),
    response({ version: 1, lenses: [null] }),
    response({ version: 1, lenses: [{ ...sampleDb[0], focal: [70, 24] }] }),
    response({ version: 1, lenses: [{ ...sampleDb[0], traits: ['Made up'] }] }),
  ])('discards an invalid response so a later request can succeed', async invalid => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValueOnce(invalid).mockResolvedValueOnce(response(data));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { loadLensDb } = await import('../lensReferenceDb');

    await expect(loadLensDb()).resolves.toBeNull();
    await expect(loadLensDb()).resolves.toBe(data.lenses);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('bounds a stalled response body and permits a retry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true, json: () => new Promise(() => {}),
    }).mockResolvedValueOnce(response(data));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();
    const { loadLensDb } = await import('../lensReferenceDb');

    const stalled = loadLensDb();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(stalled).resolves.toBeNull();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    await expect(loadLensDb()).resolves.toBe(data.lenses);
  });
});
