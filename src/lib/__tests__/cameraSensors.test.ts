import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  lookupCameraMetadata,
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
    expect(lookupCameraMetadata(sampleDb, 'Canon EOS 5D Mark II')?.cropFactor).toBe(1.0);
    expect(lookupCameraMetadata(sampleDb, 'Canon EOS 5D Mark 2')?.cropFactor).toBe(1.0);
    expect(lookupCameraMetadata(sampleDb, 'Canon EOS 350D DIGITAL')?.cropFactor).toBe(1.622);
    expect(lookupCameraMetadata(sampleDb, 'ILCE-1', 'Sony a1', 'Sony')?.cropFactor).toBe(1.0);
    expect(lookupCameraMetadata(sampleDb, 'DSC-RX100M4', 'Sony RX100 Mark 4', 'Sony')?.cropFactor).toBe(2.73);
    expect(lookupCameraMetadata(sampleDb, 'D50', undefined, 'Nikon')?.cropFactor).toBe(1.525);
    expect(lookupCameraMetadata(sampleDb, 'FC220')?.cropFactor).toBe(5.64);
    expect(lookupCameraMetadata(sampleDb, 'Unknown Camera Body')).toBeNull();
    expect(lookupCameraMetadata(null, 'Canon EOS 5D Mark II')).toBeNull();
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
    expect(lookupCameraMetadata(db, 'ILCE-7RM6')?.cropFactor).toBe(1);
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
    expect(lookupCameraMetadata(db, 'Canon EOS 350D DIGITAL')?.cropFactor).toBeCloseTo(1.62, 1);
    expect(lookupCameraMetadata(db, 'ILCE-5100')?.cropFactor).toBeCloseTo(1.53, 1);
    expect(lookupCameraMetadata(db, 'NIKON D50')?.cropFactor).toBeCloseTo(1.53, 1);

    // 1-inch compact
    expect(lookupCameraMetadata(db, 'DSC-RX100')?.cropFactor).toBeCloseTo(2.73, 1);
    expect(lookupCameraMetadata(db, 'DSC-RX100M4')?.cropFactor).toBeCloseTo(2.73, 1);

    // Medium format
    expect(lookupCameraMetadata(db, 'X2D II 100C')).toEqual({
      cropFactor: 0.79,
      brand: 'Hasselblad',
      mount: 'Hasselblad X',
      type: 'Mirrorless',
      displayName: 'Hasselblad X2D II 100C',
    });

    // Drones & small compacts
    expect(lookupCameraMetadata(db, 'FC220')?.cropFactor).toBeGreaterThan(5);
    expect(lookupCameraMetadata(db, 'FC3582')?.type).toBe('Drone / Action');
    expect(lookupCameraMetadata(db, 'FC7303')?.brand).toBe('DJI');
    expect(lookupCameraMetadata(db, 'Canon PowerShot S110')?.cropFactor).toBeCloseTo(4.6, 1);
    expect(lookupCameraMetadata(db, 'FinePix F610')?.brand).toBe('Fujifilm');
    expect(lookupCameraMetadata(db, 'FinePix F610')?.cropFactor).toBeCloseTo(4.6, 1);
  });
});
