import { describe, expect, it } from 'vitest';
import { chartIssue, metricIssue } from '../../../lib/explorerRules';
import {
  CAMERA_MOUNTS_CONFIG,
  formatGearMedianAperture,
  formatGearMedianFocal,
  formatSharePct,
  LENS_SPEED_CLASSES_CONFIG,
  LENS_TYPES_CONFIG,
  SENSOR_FORMATS_CONFIG,
  TOP_CAMERA_BRANDS_CONFIG,
  TOP_CAMERAS_CONFIG,
  TOP_LENS_BRANDS_CONFIG,
  TOP_LENSES_CONFIG,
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

  it.each([
    ['camera', 'lens', 15, 50, TOP_CAMERAS_CONFIG],
    ['lens', 'camera', 15, 50, TOP_LENSES_CONFIG],
    ['camera_brand', 'sensor_format', undefined, 12, TOP_CAMERA_BRANDS_CONFIG],
    ['lens_brand', 'camera_brand', undefined, 12, TOP_LENS_BRANDS_CONFIG],
    ['sensor_format', 'camera_brand', undefined, 12, SENSOR_FORMATS_CONFIG],
    ['camera_mount', 'camera_brand', undefined, 12, CAMERA_MOUNTS_CONFIG],
    ['lens_type', 'lens_speed_class', undefined, 12, LENS_TYPES_CONFIG],
    ['lens_speed_class', 'lens_type', undefined, 12, LENS_SPEED_CLASSES_CONFIG],
  ] as const)('stacks %s by %s with independent limits', (xDim, breakdownDim, xTopN, topN, config) => {
    expect(metricIssue(config, config.metric)).toBeNull();
    expect(chartIssue(config)).toBeNull();
    expect(config).toMatchObject({
      chartType: 'stacked_hbar', hideUnknown: true, showUnknownBreakdown: true,
      xDim, breakdownDim, topN,
    });
    expect(config.xTopN).toBe(xTopN);
  });
});
