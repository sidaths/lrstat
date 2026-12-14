import { describe, it, expect } from 'vitest';
import {
  decodeApexAperture,
  bucketAperture,
  decodeApexShutter,
  formatShutterLabel,
  bucketShutter,
  bucketFocalLength,
  bucketIso,
  classifyOrientation,
  classifySensorFormat,
  parseCaptureTime,
  extractShootName,
} from '../exifFormat';

describe('exifFormat', () => {
  it('decodes Lightroom APEX aperture values accurately', () => {
    expect(decodeApexAperture(2.970854)).toBe(2.8);
    expect(decodeApexAperture(4.0)).toBe(4);
    expect(decodeApexAperture(4.970854)).toBe(5.6);
    expect(decodeApexAperture(null)).toBeNull();
    expect(bucketAperture(1.4)).toBe('<=f/1.4');
    expect(bucketAperture(2.8)).toBe('f/2.2–2.8');
    expect(bucketAperture(8.0)).toBe('f/6.3–8.0');
  });

  it('decodes both fast shutter speeds and negative-Tv long exposures', () => {
    const fast = decodeApexShutter(10.965784);
    expect(fast).not.toBeNull();
    expect(formatShutterLabel(fast)).toBe('1/2000s');
    expect(bucketShutter(fast)).toBe('<=1/2000s');

    const med = decodeApexShutter(6.965784);
    expect(formatShutterLabel(med)).toBe('1/125s');
    expect(bucketShutter(med)).toBe('1/250–1/125s');

    // Negative APEX Tv -> exposure > 1 second (e.g. Tv = -2 -> 4 seconds)
    const longExp = decodeApexShutter(-2);
    expect(longExp).toBe(4);
    expect(formatShutterLabel(longExp)).toBe('4s');
    expect(bucketShutter(longExp)).toBe('2–10s');

    const veryLong = decodeApexShutter(-4.90689);
    expect(formatShutterLabel(veryLong)).toBe('30s');
    expect(bucketShutter(veryLong)).toBe('>10s');
  });

  it('buckets focal lengths into the 11 expected ranges', () => {
    expect(bucketFocalLength(14)).toBe('0–14 mm');
    expect(bucketFocalLength(24)).toBe('15–24 mm');
    expect(bucketFocalLength(28)).toBe('25–34 mm');
    expect(bucketFocalLength(35)).toBe('35–49 mm');
    expect(bucketFocalLength(50)).toBe('50–69 mm');
    expect(bucketFocalLength(85)).toBe('70–99 mm');
    expect(bucketFocalLength(105)).toBe('100–150 mm');
    expect(bucketFocalLength(200)).toBe('151–200 mm');
    expect(bucketFocalLength(250)).toBe('201–300 mm');
    expect(bucketFocalLength(400)).toBe('301–400 mm');
    expect(bucketFocalLength(600)).toBe('400+ mm');
    expect(bucketFocalLength(null)).toBe('Unknown');
  });

  it('buckets ISO and classifies orientation', () => {
    expect(bucketIso(64)).toBe('<=100');
    expect(bucketIso(100)).toBe('<=100');
    expect(bucketIso(400)).toBe('250–400');
    expect(bucketIso(6400)).toBe('4000–6400');
    expect(bucketIso(12800)).toBe('8000+');
    expect(classifyOrientation(6000, 4000)).toBe('Landscape');
    expect(classifyOrientation(4000, 6000)).toBe('Portrait');
    expect(classifyOrientation(4000, 4000)).toBe('Square');
    expect(classifyOrientation(null, null)).toBe('Unknown');
  });

  it('classifies sensor crop factors into format buckets', () => {
    expect(classifySensorFormat(0.79)).toBe('Medium Format');
    expect(classifySensorFormat(1.0)).toBe('Full Frame');
    expect(classifySensorFormat(1.005)).toBe('Full Frame');
    expect(classifySensorFormat(1.3)).toBe('APS-H');
    expect(classifySensorFormat(1.53)).toBe('APS-C');
    expect(classifySensorFormat(1.62)).toBe('APS-C');
    expect(classifySensorFormat(2.0)).toBe('Micro Four Thirds');
    expect(classifySensorFormat(2.73)).toBe('1-inch');
    expect(classifySensorFormat(4.6)).toBe('Compact / Small');
    expect(classifySensorFormat(5.64)).toBe('Compact / Small');
    expect(classifySensorFormat(null)).toBe('Unknown');
  });

  it('flags epoch-bug 1904 dates as invalid while parsing valid timestamps', () => {
    const bad = parseCaptureTime('1904-01-01T00:00');
    expect(bad.dateValid).toBe(false);
    expect(bad.year).toBeNull();

    const good = parseCaptureTime('2026-01-23T14:35:10');
    expect(good.dateValid).toBe(true);
    expect(good.year).toBe(2026);
    expect(good.month).toBe(1);
    expect(good.day).toBe(23);
    expect(good.hour).toBe(14);
    expect(good.dayOfWeek).toBe(5); // Friday
  });

  it('extracts trip/shoot name from nested date folders', () => {
    expect(extractShootName('2026', '2026.01.17-26 Tenerife/2026-01-23/')).toBe('2026.01.17-26 Tenerife');
    expect(extractShootName('2024', '2024.05 Faroe Islands/')).toBe('2024.05 Faroe Islands');
    expect(extractShootName('Lobby', '')).toBe('Lobby');
  });
});
