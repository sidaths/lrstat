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

    const med = decodeApexShutter(6.965784);
    expect(formatShutterLabel(med)).toBe('1/125s');

    // Negative APEX Tv -> exposure > 1 second (e.g. Tv = -2 -> 4 seconds)
    const longExp = decodeApexShutter(-2);
    expect(longExp).toBe(4);
    expect(formatShutterLabel(longExp)).toBe('4s');
    expect(bucketShutter(longExp)).toBe('>1–10s');

    const veryLong = decodeApexShutter(-4.90689);
    expect(formatShutterLabel(veryLong)).toBe('30s');
    expect(bucketShutter(veryLong)).toBe('>10s');
  });

  it.each([
    [10.965784, '1/2000s', '<=1/2000s'],
    [8.965784, '1/500s', '>1/2000–1/500s'],
    [6.965784, '1/125s', '>1/500–1/125s'],
    [4.906891, '1/30s', '>1/125–1/30s'],
    [-3.321928, '10s', '>1–10s'],
  ] as const)('keeps six-decimal APEX Tv %s in its nominal shutter bucket', (tv, label, bucket) => {
    const seconds = decodeApexShutter(tv);
    expect(seconds).toBe(2 ** -tv);
    expect(formatShutterLabel(seconds)).toBe(label);
    expect(bucketShutter(seconds)).toBe(bucket);
  });

  it.each([
    [1 / 2000, '<=1/2000s', '>1/2000–1/500s'],
    [1 / 500, '>1/2000–1/500s', '>1/500–1/125s'],
    [1 / 125, '>1/500–1/125s', '>1/125–1/30s'],
    [1 / 30, '>1/125–1/30s', '>1/30–1/4s'],
    [1 / 4, '>1/30–1/4s', '>1/4–1s'],
    [1, '>1/4–1s', '>1–10s'],
    [10, '>1–10s', '>10s'],
  ] as const)('allows only half a millionth of a stop at %s seconds', (seconds, bucket, next) => {
    const tv = -Math.log2(seconds);
    expect(bucketShutter(decodeApexShutter(tv - 0.5e-6))).toBe(bucket);
    expect(bucketShutter(decodeApexShutter(tv - 0.51e-6))).toBe(next);
  });

  it.each([
    [1 / 8000, '<=1/2000s'],
    [1 / 2000, '<=1/2000s'],
    [1 / 1600, '>1/2000–1/500s'],
    [1 / 500, '>1/2000–1/500s'],
    [1 / 400, '>1/500–1/125s'],
    [1 / 125, '>1/500–1/125s'],
    [1 / 100, '>1/125–1/30s'],
    [1 / 30, '>1/125–1/30s'],
    [1 / 25, '>1/30–1/4s'],
    [1 / 4, '>1/30–1/4s'],
    [0.3, '>1/4–1s'],
    [1, '>1/4–1s'],
    [1.3, '>1–10s'],
    [10, '>1–10s'],
    [10.1, '>10s'],
    [null, 'Unknown'],
    [0, 'Unknown'],
    [-1, 'Unknown'],
    [NaN, 'Unknown'],
    [Infinity, 'Unknown'],
  ])('places %s seconds in the labelled shutter interval', (seconds, bucket) => {
    expect(bucketShutter(seconds)).toBe(bucket);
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

  it('retains the recorded 1904 midnight on videos only so Media can include it', () => {
    const bad = parseCaptureTime('1904-01-01T00:00');
    expect(bad.dateValid).toBe(false);
    expect(bad.year).toBeNull();

    expect(parseCaptureTime('1904-01-01T00:00:00.000+05:30', true)).toMatchObject({
      dateValid: true, year: 1904, month: 1, day: 1, hour: 0, dayOfWeek: 5,
    });
    expect(parseCaptureTime('1904-02-30T00:00', true).dateValid).toBe(false);
  });

  it('extracts calendar fields from a local timestamp', () => {
    const good = parseCaptureTime('2026-01-23T14:35:10');
    expect(good.dateValid).toBe(true);
    expect(good.year).toBe(2026);
    expect(good.month).toBe(1);
    expect(good.day).toBe(23);
    expect(good.hour).toBe(14);
    expect(good.dayOfWeek).toBe(5); // Friday
  });

  it('retains historical dates and distinguishes a date-only scan from midnight', () => {
    expect(parseCaptureTime('1948-02-29')).toMatchObject({
      dateValid: true, year: 1948, month: 2, day: 29, hour: null, dayOfWeek: 0,
    });
    expect(parseCaptureTime('1904-01-01T00:05:00')).toMatchObject({
      dateValid: true, year: 1904, month: 1, day: 1, hour: 0, dayOfWeek: 5,
    });
    expect(parseCaptureTime('1904-01-01T00:00:00.000Z').dateValid).toBe(false);
    expect(parseCaptureTime('1970-01-01').dateValid).toBe(true);
    expect(parseCaptureTime('2000-02-29 00:00:00.125+05:30')).toMatchObject({
      dateValid: true, year: 2000, month: 2, day: 29, hour: 0, dayOfWeek: 2,
    });
  });

  it.each([
    '1900-02-29',
    '2023-02-29T10:30:00',
    '2024-04-31',
    '2024-01-01 extra',
    '2024-01-01T24:00',
    '2024-01-01T12:60',
    '2024-01-01T12:00:60',
    '9999-01-01',
  ])('rejects invalid capture time %s without leaking calendar dimensions', (captureTime) => {
    expect(parseCaptureTime(captureTime)).toEqual({
      captureTime, dateValid: false, year: null, month: null, day: null,
      hour: null, dayOfWeek: null,
    });
  });

  it('extracts trip/shoot name from nested date folders', () => {
    expect(extractShootName('2026', 'Events/2026.05.02-04 Field trip/2026-05-03/')).toBe('2026.05.02-04 Field trip');
    expect(extractShootName('2024', '2024.05 Studio/')).toBe('2024.05 Studio');
    expect(extractShootName('Lobby', '')).toBe('Lobby');
  });
});
