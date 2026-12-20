import { describe, expect, it } from 'vitest';
import {
  formatGearMedianAperture,
  formatGearMedianFocal,
  formatSharePct,
} from '../gearStats';

describe('gearStats', () => {
  describe('formatGearMedianFocal', () => {
    it('formats positive focal lengths and handles null/invalid values', () => {
      expect(formatGearMedianFocal(35)).toBe('35 mm');
      expect(formatGearMedianFocal(35.5)).toBe('35.5 mm');
      expect(formatGearMedianFocal(50.04)).toBe('50 mm');
      expect(formatGearMedianFocal(null)).toBe('—');
      expect(formatGearMedianFocal(0)).toBe('—');
      expect(formatGearMedianFocal(-12)).toBe('—');
      expect(formatGearMedianFocal(Number.NaN)).toBe('—');
    });
  });

  describe('formatGearMedianAperture', () => {
    it('formats positive f-stops and handles null/invalid values', () => {
      expect(formatGearMedianAperture(2.8)).toBe('f/2.8');
      expect(formatGearMedianAperture(4)).toBe('f/4');
      expect(formatGearMedianAperture(1.42)).toBe('f/1.4');
      expect(formatGearMedianAperture(null)).toBe('—');
      expect(formatGearMedianAperture(0)).toBe('—');
      expect(formatGearMedianAperture(-2)).toBe('—');
      expect(formatGearMedianAperture(Number.POSITIVE_INFINITY)).toBe('—');
    });
  });

  describe('formatSharePct', () => {
    it('formats percentage shares and guards against non-positive totals', () => {
      expect(formatSharePct(423, 1000)).toBe('42.3%');
      expect(formatSharePct(1, 2)).toBe('50.0%');
      expect(formatSharePct(0, 100)).toBe('0.0%');
      expect(formatSharePct(10, 0)).toBe('0.0%');
      expect(formatSharePct(10, -5)).toBe('0.0%');
      expect(formatSharePct(-5, 100)).toBe('0.0%');
      expect(formatSharePct(Number.NaN, 100)).toBe('0.0%');
    });
  });
});
