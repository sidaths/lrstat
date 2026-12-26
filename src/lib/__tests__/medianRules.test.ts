import { describe, expect, it } from 'vitest';
import { medianAxis, medianOption } from '../medianRules';

const monthly = { chartType: 'line', xDim: 'year_month', metric: 'count' } as const;

describe('Explorer median reference lines', () => {
  it.each(['count', 'pct', 'cumulative'] as const)('defaults %s to the vertical photo median', metric => {
    const chart = { ...monthly, metric };
    expect(medianOption(chart)).toBe('x');
    expect(medianAxis(chart)).toBe('x');
    expect(medianAxis({ ...chart, median: 'off' })).toBeUndefined();
    expect(medianAxis({ ...chart, median: 'x' })).toBe('x');
  });

  it('keeps vertical lines on ordered axes, including precomputed charts', () => {
    expect(medianAxis({ chartType: 'area', metric: 'count' })).toBe('x');
    expect(medianOption({ ...monthly, sortOrder: 'metric_asc' })).toBeUndefined();
    expect(medianAxis({ ...monthly, median: 'x', sortOrder: 'metric_desc' })).toBeUndefined();
    expect(medianOption({ ...monthly, xDim: 'camera' })).toBeUndefined();
    expect(medianAxis({ ...monthly, xDim: 'camera', median: 'x' })).toBeUndefined();
  });

  it.each(['develop_actions', 'export_events'] as const)('defaults %s to a UTC date median on ordered timelines', metric => {
    const chart = { ...monthly, metric };
    expect(medianAxis(chart)).toBe('x');
    expect(medianOption({ ...chart, xDim: 'year', sortOrder: 'dim_desc' })).toBe('x');
    expect(medianAxis({ ...chart, median: 'off' })).toBeUndefined();
    for (const xDim of ['capture_year', 'month', 'hour', 'last_export_date', 'camera'] as const) {
      expect(medianOption({ ...chart, xDim })).toBeUndefined();
    }
    expect(medianOption({ ...chart, sortOrder: 'metric_desc' })).toBeUndefined();
    expect(medianOption({ ...chart, chartType: 'bar' })).toBeUndefined();
  });

  it.each([
    'avg_iso', 'median_iso', 'avg_focal_length', 'avg_focal_length_35mm',
    'avg_aperture', 'avg_aperture_35mm', 'avg_crop_factor',
  ] as const)('opts into a horizontal %s line independently of X and sort order', metric => {
    const chart = { chartType: 'area', xDim: 'camera', sortOrder: 'metric_desc', metric } as const;
    expect(medianOption(chart)).toBe('y');
    expect(medianAxis(chart)).toBeUndefined();
    expect(medianAxis({ ...chart, median: 'x' })).toBeUndefined();
    expect(medianAxis({ ...chart, median: 'y' })).toBe('y');
  });

  it('hides the control on unsupported charts and metrics', () => {
    for (const metric of ['pick_rate', 'rated_3_plus_rate', 'total_megapixels', 'distinct_days'] as const) {
      expect(medianOption({ ...monthly, metric })).toBeUndefined();
      expect(medianAxis({ ...monthly, metric, median: 'y' })).toBeUndefined();
    }
    expect(medianOption({ ...monthly, chartType: 'bar' })).toBeUndefined();
    expect(medianAxis({ ...monthly, metric: 'avg_iso', chartType: 'table', median: 'y' })).toBeUndefined();
  });
});
