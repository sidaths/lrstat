import { afterEach, expect, it, vi } from 'vitest';
import { selectChartView } from '../chartViews';
import { DEFAULT_EXPLORER_CONFIG, primaryOrderGroups, seriesOrderGroups } from '../explorerOptions';
import { editExplorer } from '../explorerRules';
import { buildExplorerQuery, createDefaultFilters } from '../sqlQueryBuilder';
import { createNavigation, formatHash, formatViewLinkHash, parseUrlState } from '../urlState';
import { createDefaultWorkspace, loadWorkspace, parseWorkspaceImport } from '../workspaceStore';
import { workspaceWithLegacyDashboard } from './fixtures/legacyWorkspace';

afterEach(() => vi.unstubAllGlobals());

it('describes the effective order of names, dates and ranges on both axes', () => {
  const chart = { ...DEFAULT_EXPLORER_CONFIG, xDim: 'camera', breakdownDim: 'focal_length_35mm_bucket' } as const;
  const orders = primaryOrderGroups(chart).flatMap(g => g.options.map(o => o.label));
  expect(orders).toEqual(['Most frequent first', 'Least frequent first', 'Alphabetic A–Z', 'Alphabetic Z–A']);
  expect(primaryOrderGroups({ ...chart, metric: 'pct' })).toEqual(primaryOrderGroups(chart));
  expect(seriesOrderGroups('camera')[0].options.map(o => o.label)).toEqual([
    'Alphabetic A–Z', 'Alphabetic Z–A', 'Most frequent first',
  ]);
  expect(seriesOrderGroups(chart.breakdownDim)[0].options[0].label).toBe('Ascending');
  expect(primaryOrderGroups({ ...DEFAULT_EXPLORER_CONFIG, metric: 'cumulative' })
    .flatMap(g => g.options.map(o => o.label))).toEqual(['Oldest first', 'Newest first']);
});

it('keeps primary frequency distinct from metric value and series order in links and cards', () => {
  const hash = '#/explorer?e.type=bar&e.x=lens&e.m=pick_rate&e.sort=frequency_desc&e.series=dim_asc';
  const { state, warning } = parseUrlState(hash);
  expect(warning).toBe(false);
  expect(formatHash(state)).toBe(hash);
  const chart = state.explorer;
  expect(primaryOrderGroups(chart).flatMap(g => g.options.map(o => o.value))).toEqual([
    'metric_desc', 'metric_asc', 'frequency_desc', 'frequency_asc', 'dim_asc', 'dim_desc',
  ]);
  const workspace = workspaceWithLegacyDashboard();
  workspace.dashboards[0].charts[0].config = chart;
  expect(parseWorkspaceImport(JSON.stringify(workspace), workspace).dashboards[0].charts[0].config).toEqual(chart);
  expect(editExplorer(chart, { metric: 'pct' }).sortOrder).toBe('metric_desc');
  expect(editExplorer(chart, { xDim: 'year', metric: 'cumulative' }).sortOrder).toBe('dim_asc');
});

it.each(['asc', 'desc'] as const)('keeps frequency %s when the metric changes', direction => {
  const sortOrder = `metric_${direction}` as const;
  const frequency = `frequency_${direction}` as const;
  const count = { ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'lens', sortOrder } as const;
  const rate = editExplorer(count, { metric: 'pick_rate' });
  expect(rate.sortOrder).toBe(frequency);
  const pct = editExplorer(rate, { metric: 'pct' });
  expect(pct.sortOrder).toBe(sortOrder);
  expect(editExplorer(pct, { metric: 'avg_iso' }).sortOrder).toBe(frequency);
  expect(editExplorer(count, { metric: 'pick_rate', sortOrder }).sortOrder).toBe(sortOrder);
  expect(editExplorer({ ...count, sortOrder: 'dim_desc' }, { metric: 'pick_rate' }).sortOrder).toBe('dim_desc');
});

it('keeps a primary limit independent of the new breakdown budget', () => {
  const single = {
    ...DEFAULT_EXPLORER_CONFIG, chartType: 'bar', xDim: 'camera', breakdownDim: 'none', topN: 3,
  } as const;
  const grouped = editExplorer(single, { breakdownDim: 'lens' });
  expect(grouped).toMatchObject({ xTopN: 3, topN: DEFAULT_EXPLORER_CONFIG.topN });
  expect(editExplorer(grouped, { breakdownDim: 'none' })).toMatchObject({ topMode: 'count', topN: 3 });
  const limited = { ...single, topMode: 'percentile', topPercentile: 65 } as const;
  const breakdown = editExplorer(limited, { breakdownDim: 'lens' });
  expect(breakdown).toMatchObject({ xTopMode: 'percentile', xTopPercentile: 65 });
  expect(breakdown.topMode).toBeUndefined();
  expect(breakdown.topPercentile).toBeUndefined();
  expect(editExplorer(limited, { breakdownDim: 'year', topN: 4 })).toMatchObject({
    xTopMode: 'percentile', xTopPercentile: 65, topN: 4,
  });
});

it('saves the series order of each view in chart links', () => {
  const { state, warning } = parseUrlState(
    '#/explorer?e.sort=metric_asc&e.series=dim_desc&e.view=2&e.n=4' +
    '&e.alt.series=dim_asc&e.alt2.series=frequency&e.alt3.by=lens',
  );
  expect(warning).toBe(false);
  const orders = ['dim_asc', 'dim_desc', 'frequency', undefined];
  for (const [index, order] of orders.entries()) {
    const explorer = selectChartView(state.explorer, index);
    const hash = formatHash({ ...state, explorer });
    const restored = parseUrlState(hash);
    expect(restored.warning).toBe(false);
    expect(restored.state.explorer).toEqual(explorer);
    expect(restored.state.explorer.seriesOrder).toBe(order);
  }
  expect(state.explorer.sortOrder).toBe('metric_asc');
  expect(formatViewLinkHash(state)).toBe(formatHash(state));
});

it.each([
  'e.series=auto',
  'e.type=table&e.series=frequency',
  'e.by=none&e.series=dim_asc',
  'e.type=heatmap&e.series=dim_desc',
  'e.series=frequency&e.series=dim_asc',
])('drops unusable series order from a link with %s', query => {
  const { state, warning } = parseUrlState('#/explorer?' + query);
  expect(warning).toBe(true);
  expect(state.explorer).not.toHaveProperty('seriesOrder');
  expect(formatHash(state)).not.toContain('e.series=');
});

it('omits a grouped table’s series order when producing a link', () => {
  const state = {
    ...createNavigation(), tab: 'explorer' as const,
    explorer: { ...DEFAULT_EXPLORER_CONFIG, chartType: 'table' as const, seriesOrder: 'frequency' as const },
  };
  expect(formatHash(state)).toBe('#/explorer?e.type=table');
  expect(parseUrlState(formatHash(state)).state.explorer.breakdownDim).toBe('camera');
});

it('keeps display order separate from the query, category sorting and ranking', () => {
  const config = { ...DEFAULT_EXPLORER_CONFIG, xTopN: 3, topN: 4 };
  const ordered = editExplorer(config, { seriesOrder: 'frequency' });
  expect(ordered).toEqual({ ...config, seriesOrder: 'frequency' });
  const filters = createDefaultFilters();
  expect(buildExplorerQuery(ordered, filters)).toBe(buildExplorerQuery(config, filters));

  expect(editExplorer(ordered, { chartType: 'line', sortOrder: 'metric_desc' }))
    .toMatchObject({ seriesOrder: 'frequency', sortOrder: 'metric_desc' });
  expect(editExplorer(ordered, { xDim: 'year_month' }).seriesOrder).toBe('frequency');
  expect(editExplorer(ordered, { seriesOrder: undefined })).toEqual(config);

  expect(editExplorer(ordered, { breakdownDim: 'lens' })).not.toHaveProperty('seriesOrder');
  expect(editExplorer(ordered, { breakdownDim: 'none' })).not.toHaveProperty('seriesOrder');
  expect(editExplorer(ordered, { xDim: 'camera' })).not.toHaveProperty('seriesOrder');
  const table = editExplorer(ordered, { chartType: 'table' });
  expect(table.breakdownDim).toBe('camera');
  expect(table).not.toHaveProperty('seriesOrder');
  expect(editExplorer(table, { chartType: 'stacked_bar' })).not.toHaveProperty('seriesOrder');
});

it('restores and imports applicable series order for active and alternate views', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart] = current.dashboards[0].charts;
  const groupedTable = { ...chart.config, chartType: 'table' as const };
  chart.config = {
    ...chart.config,
    seriesOrder: 'dim_desc',
    viewSwitch: {
      active: 1,
      labels: ['Chart', 'Stack', 'Table'],
      alternates: [
        { ...chart.config, chartType: 'line', seriesOrder: 'dim_asc' },
        { ...groupedTable, seriesOrder: 'frequency' },
      ],
    },
  };
  const json = JSON.stringify(current);
  vi.stubGlobal('localStorage', { getItem: () => json });
  for (const workspace of [loadWorkspace(), parseWorkspaceImport(json, createDefaultWorkspace())]) {
    const restored = workspace.dashboards[0].charts[0].config;
    expect(restored.seriesOrder).toBe('dim_desc');
    expect(restored.viewSwitch?.alternates[0].seriesOrder).toBe('dim_asc');
    expect(restored.viewSwitch?.alternates[1]).toEqual(groupedTable);
  }
});

it('rejects malformed series order in workspace imports', () => {
  const current = workspaceWithLegacyDashboard();
  const [chart] = current.dashboards[0].charts;
  const invalid = { ...chart.config, seriesOrder: 'bogus' };
  const malformedActive = { ...chart, config: invalid };
  const malformedAlternate = { ...chart, config: {
    ...chart.config, viewSwitch: { active: 0, labels: ['One', 'Two'], alternates: [invalid] },
  } };
  for (const entry of [malformedActive, malformedAlternate]) {
    expect(() => parseWorkspaceImport(JSON.stringify({ savedCharts: [entry] }), current))
      .toThrow(/invalid .*chart at position 1/i);
  }
});
