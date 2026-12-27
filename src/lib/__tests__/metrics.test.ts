import { expect, it } from 'vitest';
import type { MetricKey } from '../../types/photo';
import { METRICS } from '../explorerOptions';
import { metricIssue } from '../explorerRules';
import { formatMetricCell, metricSuffix } from '../metrics';

it('allows only additive metrics in slices and also shares in stacks', () => {
  const allowed = (chartType: 'pie' | 'stacked_bar') =>
    METRICS.filter(metric => !metricIssue({ chartType }, metric)).sort();
  expect(allowed('pie')).toEqual(['count', 'develop_actions', 'export_events', 'total_edit_seconds', 'total_megapixels']);
  expect(allowed('stacked_bar')).toEqual(['count', 'develop_actions', 'export_events', 'pct', 'total_edit_seconds', 'total_megapixels']);
  expect(METRICS.filter(metric => metricSuffix(metric) === '%').sort())
    .toEqual(['edited_rate', 'pct', 'pick_rate', 'rated_3_plus_rate', 'recorded_export_rate']);
});

it('keeps unavailable workspace metrics out of the query and export paths', () => {
  for (const metric of ['new_metric', 'constructor']) {
    expect(metricIssue({ chartType: 'table' }, metric as MetricKey)).toMatch(/choose/i);
  }
});

it('localizes tables and keeps the CSV numeric even when values are missing', () => {
  expect(formatMetricCell(1234.5, 'table')).toBe((1234.5).toLocaleString());
  expect(formatMetricCell(1234.5, 'csv')).toBe('1234.5');
  expect(formatMetricCell(null, 'table')).toBe('—');
  expect(formatMetricCell(null, 'csv')).toBe('');
  expect(formatMetricCell(0, 'csv')).toBe('0');
});
