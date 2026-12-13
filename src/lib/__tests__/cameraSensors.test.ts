import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  lookupCameraMetadata,
  lookupCropFactor,
  normalizeCameraKey,
  type CameraSensorDb,
} from '../cameraSensors';

describe('cameraSensors', () => {
  const sampleDb: CameraSensorDb = {
    version: 1,
    generatedAt: '2026-12-13T00:00:00.000Z',
    sources: [],
    cameras: {
      canoneos5dmarkii: 1.0,
      canoneos350d: 1.622,
      sonyilce1: 1.0,
      sonydscrx100m4: 2.73,
      nikond50: 1.525,
      fc220: 5.64,
    },
  };

  it('normalizes camera keys to lowercase alphanumeric', () => {
    expect(normalizeCameraKey('Canon EOS 5D Mark II')).toBe('canoneos5dmarkii');
    expect(normalizeCameraKey('NIKON Z6_3')).toBe('nikonz63');
    expect(normalizeCameraKey('DSC-RX100M4')).toBe('dscrx100m4');
  });

  it('resolves exact, stripped-DIGITAL, Mark II/2, and brand-prefixed variants', () => {
    expect(lookupCropFactor(sampleDb, 'Canon EOS 5D Mark II')).toBe(1.0);
    expect(lookupCropFactor(sampleDb, 'Canon EOS 5D Mark 2')).toBe(1.0);
    expect(lookupCropFactor(sampleDb, 'Canon EOS 350D DIGITAL')).toBe(1.622);
    expect(lookupCropFactor(sampleDb, 'ILCE-1', 'Sony a1', 'Sony')).toBe(1.0);
    expect(lookupCropFactor(sampleDb, 'DSC-RX100M4', 'Sony RX100 Mark 4', 'Sony')).toBe(2.73);
    expect(lookupCropFactor(sampleDb, 'D50', undefined, 'Nikon')).toBe(1.525);
    expect(lookupCropFactor(sampleDb, 'FC220')).toBe(5.64);
    expect(lookupCropFactor(sampleDb, 'Unknown Camera Body')).toBeNull();
    expect(lookupCropFactor(null, 'Canon EOS 5D Mark II')).toBeNull();
  });

  it('ships a valid pruned v2 public/camera-sensors.json covering sensor metadata', () => {
    const dbPath = path.resolve(__dirname, '../../../public/camera-sensors.json');
    const raw = fs.readFileSync(dbPath, 'utf8');
    const db = JSON.parse(raw) as CameraSensorDb;

    expect(db.version).toBe(2);
    expect(Array.isArray(db.sources)).toBe(true);
    expect(db.sources).toHaveLength(3);
    expect(Object.keys(db.cameras).length).toBeGreaterThan(10000);

    // Full frame + metadata verification
    expect(lookupCameraMetadata(db, 'Canon EOS 5D Mark II')).toEqual({
      cropFactor: 1,
      brand: 'Canon',
      mount: 'Canon EF',
      type: 'DSLR',
      displayName: 'Canon EOS 5D Mark II',
    });
    expect(lookupCameraMetadata(db, 'ILCE-1M2')).toEqual({
      cropFactor: 1,
      brand: 'Sony',
      mount: 'Sony E',
      type: 'Mirrorless',
      displayName: 'Sony Alpha 1 II',
    });
    expect(lookupCropFactor(db, 'ILCE-7RM6')).toBe(1);
    expect(lookupCameraMetadata(db, 'LEICA Q3 43')).toEqual({
      cropFactor: 1,
      brand: 'Leica',
      mount: 'Fixed Lens',
      type: 'Compact',
      displayName: 'Leica Q3 43',
    });
    expect(lookupCameraMetadata(db, 'NIKON Z6_3')).toEqual({
      cropFactor: 1,
      brand: 'Nikon',
      mount: 'Nikon Z',
      type: 'Mirrorless',
      displayName: 'Nikon Z6III',
    });

    // APS-C
    expect(lookupCropFactor(db, 'Canon EOS 350D DIGITAL')).toBeCloseTo(1.62, 1);
    expect(lookupCropFactor(db, 'ILCE-5100')).toBeCloseTo(1.53, 1);
    expect(lookupCropFactor(db, 'NIKON D50')).toBeCloseTo(1.53, 1);

    // 1-inch compact
    expect(lookupCropFactor(db, 'DSC-RX100')).toBeCloseTo(2.73, 1);
    expect(lookupCropFactor(db, 'DSC-RX100M4')).toBeCloseTo(2.73, 1);

    // Medium format
    expect(lookupCameraMetadata(db, 'X2D II 100C')).toEqual({
      cropFactor: 0.79,
      brand: 'Hasselblad',
      mount: 'Hasselblad X',
      type: 'Mirrorless',
      displayName: 'Hasselblad X2D II 100C',
    });

    // Drones & small compacts
    expect(lookupCropFactor(db, 'FC220')).toBeGreaterThan(5);
    expect(lookupCameraMetadata(db, 'FC3582')?.type).toBe('Drone / Action');
    expect(lookupCameraMetadata(db, 'FC7303')?.brand).toBe('DJI');
    expect(lookupCropFactor(db, 'Canon PowerShot S110')).toBeCloseTo(4.6, 1);
    expect(lookupCameraMetadata(db, 'FinePix F610')?.brand).toBe('Fujifilm');
    expect(lookupCropFactor(db, 'FinePix F610')).toBeCloseTo(4.6, 1);
  });
});
