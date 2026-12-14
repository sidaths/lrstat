import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildSeriesOption } from '../../lib/chartOptions';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import type { ExplorerChartConfig, MetricKey } from '../../types/photo';
import { ExplorerView } from '../ExplorerView';
import { CustomDashboardView } from '../CustomDashboardView';

const base: ExplorerChartConfig = {
  chartType: 'pie', xDim: 'year', breakdownDim: 'camera', yDim: 'month',
  metric: 'keeper_rate', topN: 10, sortOrder: 'dim_asc', hideUnknown: true,
};
const shared = { filters: createDefaultFilters(), theme: 'light' as const };
function render(changes: Partial<ExplorerChartConfig>) {
  return renderToStaticMarkup(createElement(ExplorerView, {
    ...shared, seedConfig: { ...base, ...changes }, onSaveChart: () => {},
  }));
}

describe('Explorer compatibility', () => {
  it.each(['keeper_rate', 'avg_iso', 'median_iso', 'distinct_days', 'cumulative'] as MetricKey[])(
    'does not add %s across groups to form a pie slice', metric => {
      const options = buildSeriesOption({ chartType: 'pie', metric }, [
        { x_val: '2022', series_val: 'A', metric_val: 75, row_count: 4 },
        { x_val: '2022', series_val: 'B', metric_val: 90, row_count: 10 },
      ], 'light');
      expect(options.series).toBeUndefined();
    }
  );

  it.each(['pie', 'treemap', 'stacked_bar', 'stacked_hbar_100'] as const)(
    'explains incompatible %s measurements before export or save', chartType => {
      const html = render({ chartType });
      expect(html).toContain('additive');
      expect(html).not.toContain('Download underlying data');
      expect(html).toMatch(/<button[^>]*disabled[^>]*>[^]*?<span>Save<\/span>/);
    }
  );

  it('offers only relevant controls for single-level charts and heatmaps', () => {
    const pie = render({ metric: 'count' });
    expect(pie).not.toContain('id="exp-breakdown"');
    expect(pie).toContain('Download underlying data');
    const map = render({ chartType: 'world_map' });
    expect(map).not.toContain('id="exp-breakdown"');
    expect(map).toContain('Country');
    const heatmap = render({ chartType: 'heatmap' });
    expect(heatmap).not.toContain('id="exp-sort"');
    expect(heatmap).not.toContain('id="exp-topn"');
  });

  it('keeps cumulative counts on ordered dimensions', () => {
    const invalid = render({ chartType: 'line', xDim: 'lens', metric: 'cumulative' });
    expect(invalid).toContain('ordered dimension');
    const valid = render({ chartType: 'line', metric: 'cumulative' });
    expect(valid).toContain('Download underlying data');
    expect(valid).toContain('id="exp-topn"');
  });

  it('explains an invalid saved chart without silently changing its metric', () => {
    const html = renderToStaticMarkup(createElement(CustomDashboardView, {
      ...shared, onUpdateCharts: () => {}, onEditInExplorer: () => {},
      charts: [{ id: 'test', title: 'Old chart', config: base, width: 'full', createdAt: '2026-01-01' }],
    }));
    expect(html).toContain('additive');
    expect(html).toContain('Open Old chart in Chart Explorer');
  });
});
