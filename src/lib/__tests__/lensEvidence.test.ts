import { describe, expect, it } from 'vitest';
import { isMissingLens, matchesLensOptics, recognizeLens } from '../lensEvidence';

describe('reported lens evidence', () => {
  it.each(['E 150-500mm F5-6.7 A057', 'E 35-150mm F2.0-F2.8 A058'])(
    'retains the complete Tamron signature %s without consulting the body mount',
    model => {
      expect(recognizeLens('Unknown', model)).toMatchObject({
        model, brand: 'Tamron', source: 'confirmed', reason: expect.stringContaining(model.slice(-4)),
      });
    }
  );

  it.each([
    ['DSC-RX100', '28-100mm F1.8-4.9', '10.4-37.1 mm f/1.8-4.9'],
    ['DSC-RX100M4', '24-70mm F1.8-2.8', '8.8-25.7 mm f/1.8-2.8'],
    ['DSC-RX1RM2', '35mm F2.0', '35.0 mm f/2.0'],
  ])('groups only the verified built-in lens spellings on %s', (camera, first, second) => {
    const lens = recognizeLens(camera, first);
    expect(lens).toMatchObject({
      model: expect.stringContaining(camera), brand: 'Zeiss', source: 'inferred',
      reason: expect.stringContaining(camera),
    });
    expect(recognizeLens(camera, second)).toEqual(lens);
    expect(recognizeLens('ILCE-7R', first)).toBeNull();
    expect(recognizeLens('iPhone 15 Pro', second)).toBeNull();
  });

  it.each([
    'A057', 'E 150-500mm F5-6.7', 'E 150-500mm F5-6.7 A058', 'E 35-150mm F2.0-F2.8 A058X',
    '24-70mm F1.8-2.8', '35mm F2.0', '35mm', 'Unknown', '----', '',
  ])('leaves incomplete or conflicting evidence unresolved on a fixed camera (%s)', lens => {
    expect(recognizeLens('DSC-RX100', lens)).toBeNull();
  });

  it('separates missing metadata from generic descriptions and very short focal lengths', () => {
    for (const item of ['', '  ', ' Unknown ', '----', '0.0 mm', '0.0 mm f/0.0']) {
      expect(isMissingLens(item)).toBe(true);
    }
    for (const item of ['35mm', '0.2-0.4 mm', '20.7 mm', '10.0-22.0 mm']) {
      expect(isMissingLens(item)).toBe(false);
    }
  });
});

describe('optical evidence for review suggestions', () => {
  it.each([
    ['24.0-70.0 mm f/2.8', 'TAMRON SP 24-70mm F2.8 Di VC USD A007N'],
    ['12.0-24.0 mm f/4.0', 'Tokina AT-X 124 PRO DX 12-24mm F4(IF)'],
    ['70.0-200.0 mm f/2.8', 'TAMRON SP 70-200mm F2.8 Di VC USD A009N'],
    ['70.0-300.0 mm f/4.0-5.6', 'TAMRON SP 70-300mm F4-5.6 Di VC USD A005N'],
    ['E 28-75mm F2.8-2.8', 'Tamron 28-75mm F/2.8 Di III'],
    ['FE 35mm F1.8', 'Sony FE 35mm F1.8'],
    ['35mm F1.4', 'Sigma 35/1.4 EX HSM'],
    ['50.0 mm f/1.8', 'EF50mm f/1.8 II'],
  ])('suggests an exact optics match for %s without identifying it', (generic, named) => {
    expect(matchesLensOptics(generic, named)).toBe(true);
    expect(recognizeLens('Unknown', generic)).toBeNull();
  });

  it.each([
    ['35mm', 'Sigma 35mm F1.4 Art'],
    ['35mm F1.4', 'Sigma 35mm'],
    ['24.0-105.0 mm', 'EF24-105mm f/4L IS USM'],
    ['70-300mm F4-5.6', 'Tamron 70-300mm F4'],
    ['70-300mm F4-5.6', 'Tamron 70-300mm F4-6.3'],
    ['70-300mm F4-5.6', 'Tamron 70-300mm F4.5-5.6'],
    ['70mm F2.8', 'Tamron 24-70mm F2.8'],
    ['70mm F2.8', 'Tamron 24 – 70mm F2.8'],
    ['70-300mm F4', 'Tamron 70-300mm F4–5.6'],
    ['24-70mm F2.8', 'Tamron 24-75mm F2.8'],
    ['35mm F1.4 G SSM', 'Sigma 35mm F1.4 Art'],
    ['E 35mm F1.8', 'FE 35mm F1.8'],
    ['E 35mm F1.8', 'Sony FE 35mm F1.8'],
    ['35mm F1.4', 'Sigma 35mm F1.4 + 1.4x'],
    ['35mm F1.4', 'Canon EF 35mm F1.4 extender'],
    ['35mm F1.4', 'Sony 35mm F1.4 converter'],
    ['35mm F1.4', 'Fujinon 35mm F1.4 TC-14'],
    ['35mm F1.4', 'Zuiko 35mm F1.4 EC-20'],
    ['70-24mm F2.8', 'Tamron 70-24mm F2.8'],
    ['70-300mm F5.6-4.0', 'Tamron 70-300mm F5.6-4.0'],
    ['0.0 mm f/0.0', 'Unknown 0.0 mm f/0.0'],
  ])('rejects insufficient or contradictory evidence for %s against %s', (generic, named) => {
    expect(matchesLensOptics(generic, named)).toBe(false);
  });
});
