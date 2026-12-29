import { expect, it } from 'vitest';
import type { MetricKey } from '../../types/photo';
import { DEFAULT_EXPLORER_CONFIG, METRICS } from '../explorerOptions';
import { editExplorer, metricIssue } from '../explorerRules';
import { countLabel, metricLabel } from '../metricPresentation';
import { formatMetricCell, metricSuffix } from '../metrics';

it('allows only additive metrics in slices and also shares in stacks', () => {
  const allowed = (chartType: 'pie' | 'stacked_bar') =>
    METRICS.filter(metric => !metricIssue({ chartType }, metric)).sort();
  const additive = [
    'count', 'develop_actions', 'export_events', 'pick_count', 'reject_count',
    'total_edit_seconds', 'total_megapixels', 'total_video_minutes',
  ];
  expect(allowed('pie')).toEqual(additive);
  expect(allowed('stacked_bar')).toEqual([...additive, 'pct'].sort());
  expect(METRICS.filter(metric => metricSuffix(metric) === '%').sort())
    .toEqual(['edited_rate', 'flag_coverage', 'pct', 'pick_rate', 'pick_share_of_flags', 'rated_3_plus_rate', 'recorded_export_rate']);
});

it.each(['pick_count', 'reject_count'] as const)('switches a photo ranking to %s without losing its direction', metric => {
  const chart = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'lens', breakdownDim: 'none',
    sortOrder: 'metric_desc', topN: 5 } as const;
  const next = editExplorer(chart, { metric });
  expect(next).toMatchObject({ metric, sortOrder: 'metric_desc', topN: 5 });
  expect(next.minGroupSize).toBeUndefined();
  expect(editExplorer(chart, { metric, sortOrder: 'frequency_desc' }).sortOrder).toBe('frequency_desc');
  expect(editExplorer({ ...chart, sortOrder: 'dim_asc' }, { metric }).sortOrder).toBe('dim_asc');
  const heatmap = editExplorer({ ...chart, chartType: 'heatmap', heatmapXOrder: 'metric_asc' }, { metric });
  expect(heatmap.heatmapXOrder).toBe('metric_asc');
  expect(metricLabel(next, 'photos')).toBe(metric === 'pick_count' ? 'Pick Count' : 'Reject Count');
  expect(countLabel(next, 'photos')).toBe('Photo Count');
  expect(countLabel(next, 'all')).toBe('Item Count');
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
