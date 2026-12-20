import { describe, expect, it } from 'vitest';
import { chartIssue, metricIssue } from '../../../lib/explorerRules';
import {
  CAMERA_MOUNTS_CONFIG,
  formatGearMedianAperture,
  formatGearMedianFocal,
  formatSharePct,
  GEAR_CHART_CONFIGS,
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

  describe('GEAR_CHART_CONFIGS', () => {
    it('defines valid stacked_hbar configs with expected breakdowns', () => {
      expect(GEAR_CHART_CONFIGS).toHaveLength(6);

      for (const cfg of GEAR_CHART_CONFIGS) {
        expect(metricIssue(cfg, cfg.metric)).toBeNull();
        expect(chartIssue(cfg)).toBeNull();
        expect(cfg.chartType).toBe('stacked_hbar');
        expect(cfg.hideUnknown).toBe(true);
      }

      expect([
        TOP_CAMERAS_CONFIG.xTopN,
        TOP_LENSES_CONFIG.xTopN,
        TOP_CAMERA_BRANDS_CONFIG.xTopN,
        TOP_LENS_BRANDS_CONFIG.xTopN,
        SENSOR_FORMATS_CONFIG.xTopN,
        CAMERA_MOUNTS_CONFIG.xTopN,
      ]).toEqual([15, 15, undefined, undefined, undefined, undefined]);

      expect([
        TOP_CAMERAS_CONFIG.topN,
        TOP_LENSES_CONFIG.topN,
        TOP_CAMERA_BRANDS_CONFIG.topN,
        TOP_LENS_BRANDS_CONFIG.topN,
        SENSOR_FORMATS_CONFIG.topN,
        CAMERA_MOUNTS_CONFIG.topN,
      ]).toEqual([50, 50, 12, 12, 12, 12]);

      expect([
        [TOP_CAMERAS_CONFIG.xDim, TOP_CAMERAS_CONFIG.breakdownDim],
        [TOP_LENSES_CONFIG.xDim, TOP_LENSES_CONFIG.breakdownDim],
        [TOP_CAMERA_BRANDS_CONFIG.xDim, TOP_CAMERA_BRANDS_CONFIG.breakdownDim],
        [TOP_LENS_BRANDS_CONFIG.xDim, TOP_LENS_BRANDS_CONFIG.breakdownDim],
        [SENSOR_FORMATS_CONFIG.xDim, SENSOR_FORMATS_CONFIG.breakdownDim],
        [CAMERA_MOUNTS_CONFIG.xDim, CAMERA_MOUNTS_CONFIG.breakdownDim],
      ]).toEqual([
        ['camera', 'lens'],
        ['lens', 'camera'],
        ['camera_brand', 'sensor_format'],
        ['lens_brand', 'camera_brand'],
        ['sensor_format', 'camera_brand'],
        ['camera_mount', 'camera_brand'],
      ]);
    });
  });
});
