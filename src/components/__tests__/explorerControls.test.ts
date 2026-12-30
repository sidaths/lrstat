import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { configureExplorer, editExplorer } from '../../lib/explorerRules';
import { buildCountryMapData, buildCountryMapOption, buildSeriesOption } from '../../lib/chartOptions';
import { createDefaultFilters } from '../../lib/sqlQueryBuilder';
import type { ExplorerChartConfig, MetricKey } from '../../types/photo';
import { ExplorerView } from '../ExplorerView';
import { CustomDashboardView } from '../CustomDashboardView';
import { buildExplorerCardOptions } from '../EChart';

const base: ExplorerChartConfig = {
  chartType: 'pie', xDim: 'year', breakdownDim: 'camera', yDim: 'month',
  metric: 'pick_rate', topN: 10, sortOrder: 'dim_asc', hideUnknown: true,
};
const shared = { filters: createDefaultFilters(), theme: 'light' as const, onCrossFilter: () => {} };
function render(changes: Partial<ExplorerChartConfig>) {
  return renderToStaticMarkup(createElement(ExplorerView, {
    ...shared, revision: 0, config: configureExplorer({ ...base, ...changes }),
    edited: false, onLoadPreset: () => {},
    onChangeConfig: () => {}, onSaveChart: async () => undefined, onOpenDashboard: () => {}, onCreateDashboard: () => {},
    onUpdateCard: async () => true, dashboards: [],
  }));
}

describe('Explorer compatibility', () => {
  it.each(['calendar', 'heatmap', 'world_map'] as const)('offers one shared color scale selector for %s', chartType => {
    const adaptive = render({ chartType });
    expect(adaptive.match(/aria-label="Color scaling mode"/g)).toHaveLength(1);
    expect(adaptive).toMatch(/aria-pressed="true">Adaptive<\/button>/);
    expect(render({ chartType, colorScale: 'linear' })).toMatch(/aria-pressed="true">Linear<\/button>/);
  });

  it('hides color scaling on the hourly bar chart', () => {
    expect(render({ chartType: 'calendar', calendarPeriod: '2024-01-01' })).not.toContain('Color scaling mode');
    expect(render({ chartType: 'calendar', calendarOpen: 'day' })).not.toContain('Color scaling mode');
  });

  it('remembers a series percentile when temporarily switching to Top N', () => {
    const percentile = configureExplorer({
      ...base, chartType: 'bar', xDim: 'lens', topMode: 'percentile', topPercentile: 73,
    });
    const count = editExplorer(percentile, { topMode: 'count' });
    expect(count).toMatchObject({ topMode: 'count', topN: 10 });
    expect(editExplorer(count, { topMode: 'percentile' }).topPercentile).toBe(73);
  });

  it('waits for the selected rate before offering a CSV export', () => {
    const html = render({ chartType: 'table', metric: 'pick_rate' });
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-label="Download underlying data as CSV"/);
  });

  it('keeps a large doughnut out of the renderer without reducing its data', () => {
    const config = { chartType: 'pie', xDim: 'city', metric: 'count' } as const;
    const rows = Array.from({ length: 1256 }, (_, i) => ({
      x_val: `City ${i + 1}`, series_val: 'Total', metric_val: i + 1, row_count: i + 1,
    }));
    expect(buildExplorerCardOptions(config, rows, [], 'light')).toMatchObject({
      option: {}, emptyMessage: expect.stringMatching(/1,256 slices.*40 or fewer.*CSV/),
    });
    expect(rows).toHaveLength(1256);
    expect(buildExplorerCardOptions(config, rows.slice(0, 40), [], 'light').option.series).toHaveLength(1);
  });

  it('checks both heatmap axes and their full matrix even when most cells are empty', () => {
    const config = { chartType: 'heatmap', xDim: 'city', yDim: 'lens', metric: 'count' } as const;
    const cells = (columns: number, rows: number) => Array.from({ length: columns }, (_, i) => ({
      x_val: `City ${i + 1}`, y_val: `Lens ${i % rows + 1}`, metric_val: i + 1,
    }));
    for (const [columns, rows] of [[1254, 12], [50, 49], [120, 48]]) {
      const data = cells(columns, rows);
      expect(buildExplorerCardOptions(config, [], data, 'dark')).toMatchObject({
        option: {}, emptyMessage: expect.stringContaining(`${columns.toLocaleString()} columns × ${rows} rows`),
      });
      expect(data).toHaveLength(columns);
    }
    expect(buildExplorerCardOptions(config, [], cells(120, 25), 'dark').option.series).toHaveLength(1);
  });

  it.each([
    ['pick_rate', 'Pick Rate (%)'], ['rated_3_plus_rate', 'Rated 3★ or Higher (%)'],
  ] as const)('names %s in Explorer and treats it as a rate', (metric, label) => {
    const html = render({ chartType: 'line', metric });
    expect(html).toContain(label);
    const rows = [{ x_val: 'Jan', series_val: 'Total', metric_val: 25, row_count: 4 }];
    const options = buildSeriesOption({ chartType: 'line', xDim: 'month', metric }, rows, 'light');
    expect(options.series).toHaveLength(1); // Never weight a median by group percentages.
    const heatmap = buildExplorerCardOptions({ chartType: 'heatmap', metric }, [], [
      { x_val: '2026', y_val: 'Jan', metric_val: 0.17 },
    ], 'light').option as {
      tooltip: { formatter: (p: unknown) => string };
      visualMap: { formatter: (value: number) => string };
    };
    expect(heatmap.tooltip.formatter({ value: [0, 0, 0.17] })).toContain('0.17%');
    expect(heatmap.visualMap.formatter(1)).toBe('0.17%');
  });

  it('places heatmap cells on canonical axes and leaves unmeasured cells blank', () => {
    const options = buildExplorerCardOptions({
      chartType: 'heatmap', xDim: 'month', yDim: 'aperture_bucket', metric: 'avg_iso',
    }, [], [
      { x_val: 'Dec', y_val: 'Unknown', metric_val: 100 },
      { x_val: 'Jan', y_val: 'f/1.8–2.0', metric_val: 200 },
      { x_val: 'Jun', y_val: 'f/18+', metric_val: null },
    ], 'light').option as {
      xAxis: { data: string[] };
      yAxis: { data: string[] };
      series: { data: number[][] }[];
    };
    expect(options.xAxis.data).toEqual([
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ]);
    expect(options.yAxis.data).toEqual([
      '<=f/1.4', 'f/1.8–2.0', 'f/2.2–2.8', 'f/3.2–4.0', 'f/4.5–5.6',
      'f/6.3–8.0', 'f/9–11', 'f/13–16', 'f/18+', 'Unknown',
    ]);
    expect(options.series[0].data.map(point => point.slice(0, 3)))
      .toEqual([[11, 9, 100], [0, 1, 200]]);
  });

  it.each(['bar', 'table', 'world_map'] as const)('asks for a new metric on a saved combined %s', chartType => {
    // JSON workspaces can still contain the removed option.
    const config = { ...base, chartType, metric: 'keeper_rate' as MetricKey };
    const html = renderToStaticMarkup(createElement(CustomDashboardView, {
      ...shared, onUpdateCharts: async () => true, onEditInExplorer: () => {},
      onRemoveCard: async () => true, removedCards: [], onRestoreCard: async () => true, onTransferCard: async () => true, dashboards: [],
      dashboard: { id: 'custom', name: 'Custom Board', icon: 'layout-grid', charts: [{ id: 'old', title: 'My old chart', config, width: 'full', createdAt: '2026-01-01' }] },
    }));
    for (const view of [html, render(config)]) {
      expect(view).toContain('Keeper Rate combined flags and stars');
      expect(view).not.toContain('undefined ·');
      expect(view).not.toContain('keeper_rate');
    }
    expect(render(config)).not.toContain('Download underlying data');
  });

  it.each(['pick_rate', 'rated_3_plus_rate', 'avg_iso', 'median_iso', 'distinct_days', 'cumulative'] as MetricKey[])(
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
    expect(map).toContain('Download underlying data');
    expect(map).toContain('>Log</button>');
    const heatmap = render({ chartType: 'heatmap' });
    expect(heatmap).not.toContain('id="exp-sort"');
    expect(heatmap).not.toContain('id="exp-topn"');
    expect(heatmap).not.toContain('>Log</button>');
  });

  it('uses the same country measurements for WebGL cards and the Canvas fallback', () => {
    const rows = [
      { x_val: 'France', series_val: 'Total', metric_val: 62.5, row_count: 8 },
      { x_val: 'Egypt', series_val: 'Total', metric_val: 0, row_count: 4 },
      { x_val: 'Japan', series_val: 'Total', metric_val: null, row_count: 1 },
    ];
    const countryMap = buildCountryMapData(
      { chartType: 'world_map', metric: 'pick_rate', colorScale: 'linear' },
      rows, 'dark'
    );
    expect(countryMap.entries).toMatchObject([
      { name: 'France', rawValue: 62.5, value: 1 },
      { name: 'Egypt', rawValue: 0, value: 0 },
    ]);
    const option = buildCountryMapOption(countryMap, 'dark');
    expect(option.series).toMatchObject([{ type: 'map', data: countryMap.entries }]);
  });

  it('preserves zero and missing data and reports exact raw values on the log map', () => {
    const data = buildCountryMapData({ chartType: 'world_map', metric: 'count', colorScale: 'log' }, [
      { x_val: 'Spain', series_val: 'Total', metric_val: 99, row_count: 99 },
      { x_val: 'France', series_val: 'Total', metric_val: 9, row_count: 9 },
      { x_val: 'Egypt', series_val: 'Total', metric_val: 0, row_count: 4 },
      { x_val: 'Japan', series_val: 'Total', metric_val: null, row_count: 1 },
    ], 'light');
    expect(data.entries).toMatchObject([
      { name: 'Spain', rawValue: 99, value: 1 }, { name: 'France', rawValue: 9, value: 0.5 },
      { name: 'Egypt', rawValue: 0, value: 0 },
    ]);
    expect(data.formatScale(0.5)).toBe('9');
    const option = buildCountryMapOption(data, 'light');
    expect(option.series).toMatchObject([{ type: 'map', data: data.entries }]);
    expect(option.visualMap).toMatchObject({ text: ['Log · 99', '0'] });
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
      ...shared, onUpdateCharts: async () => true, onEditInExplorer: () => {},
      onRemoveCard: async () => true, removedCards: [], onRestoreCard: async () => true, onTransferCard: async () => true, dashboards: [],
      dashboard: { id: 'custom', name: 'Custom Board', icon: 'layout-grid', charts: [{ id: 'test', title: 'Old chart', config: base, width: 'full', createdAt: '2026-01-01' }] },
    }));
    expect(html).toContain('additive');
    expect(html).toContain('Open Old chart in Chart Explorer');
  });
});
