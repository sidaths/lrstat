import { expect, it } from 'vitest';
import { buildCountryMapData, buildCountryMapOption, buildHeatmapEChartOption, buildSeriesOption, editTimeAxis } from '../chartOptions';
import type { EChartsOption } from '../echartsCore';

function tooltip(option: EChartsOption, params: unknown): string {
  const { formatter } = option.tooltip as { formatter?: (params: unknown) => string };
  expect(formatter).toBeTypeOf('function');
  return formatter!(params);
}

const reading = { x_val: '2022', series_val: 'Day & <night>', metric_val: 320, row_count: 3, eligible_count: 2 };

it.each(['line', 'bar', 'area', 'hbar'] as const)('reports coverage per visible series on %s charts', chartType => {
  const config = { chartType, xDim: 'year', breakdownDim: 'camera', metric: 'avg_iso' } as const;
  const rows = [
    reading,
    { ...reading, series_val: 'Other', metric_val: null, eligible_count: 0 },
    { ...reading, x_val: '2023', metric_val: 400, eligible_count: 3 },
  ];
  const option = buildSeriesOption(config, rows, 'dark');
  const html = tooltip(option, [
    { axisValue: '2022', seriesName: reading.series_val, value: 320 },
    { axisValue: '2022', seriesName: 'Other', value: '-' },
  ]);
  expect(html).toContain('Day &amp; &lt;night&gt;');
  expect(html).toContain('320');
  expect(html).toContain('2 of 3 photos measured');
  expect(html).toContain('0 of 3 photos measured');
  expect(html).not.toContain('NaN');
  expect(html).not.toContain('Total');
  const complete = tooltip(option, [{ axisValue: '2023', seriesName: reading.series_val, value: 400 }]);
  expect(complete).toContain('400');
  expect(complete).not.toContain('measured');
});

it('keeps percentages and totals alongside the denominator for grouped assignments', () => {
  const config = { chartType: 'stacked_bar', xDim: 'year', breakdownDim: 'keyword', metric: 'pct' } as const;
  const row = { x_val: '2023', series_val: 'Other', metric_val: 66.67, row_count: 2, denominator_count: 3 };
  const option = buildSeriesOption(config, [row], 'dark');
  const html = tooltip(option, [{ axisValue: '2023', seriesName: 'Other', value: 66.67 }]);
  expect(html).toContain('66.67%');
  expect(html).toContain('2 of 3 keyword assignments');
  expect(html).toContain('Total');
});

it.each(['stacked_bar_100', 'stacked_hbar_100'] as const)(
  'preserves within-X percentages on %s without taking a share of a share', chartType => {
    const config = { chartType, xDim: 'year', breakdownDim: 'camera', metric: 'pct' } as const;
    const rows = [
      { x_val: '2023', series_val: 'A', metric_val: 33.33, row_count: 1, denominator_count: 3 },
      { x_val: '2023', series_val: 'B', metric_val: 66.67, row_count: 2, denominator_count: 3 },
    ];
    const option = buildSeriesOption(config, rows, 'dark');
    expect(option.series).toMatchObject([
      { name: 'B', data: [66.67] },
      { name: 'A', data: [33.33] },
    ]);
    expect(chartType === 'stacked_bar_100' ? option.yAxis : option.xAxis).toMatchObject({ max: 100 });
    const html = tooltip(option, rows.map(row => ({
      axisValue: row.x_val, seriesName: row.series_val, value: row.metric_val,
    })));
    expect(html).toContain('33.33%');
    expect(html).not.toContain('of 3 photos');
    expect(html).toContain('100%');
    expect(html).not.toContain('% (');
  }
);

it.each(['stacked_bar_100', 'stacked_hbar_100'] as const)(
  'calculates visible totals from the original counts and denominator on %s', chartType => {
    const counts = ['A', 'B', 'Other'].map(series_val => ({
      x_val: '2024', series_val, metric_val: 1, row_count: 1,
      ...(series_val === 'Other' ? { series_is_remainder: true as const } : {}),
    }));
    const shares = counts.map(row => ({ ...row, metric_val: 33.33, denominator_count: 3 }));
    const entries = counts.map(({ series_val }) => ({ axisValue: '2024', seriesName: series_val, value: 33.33 }));
    const config = { chartType, xDim: 'year', breakdownDim: 'camera' } as const;
    const fromCounts = buildSeriesOption({ ...config, metric: 'count' }, counts, 'light');
    const fromShares = buildSeriesOption({ ...config, metric: 'pct' }, shares, 'light');
    expect(fromCounts.series).toEqual(fromShares.series);
    for (const option of [fromCounts, fromShares]) {
      expect(tooltip(option, entries)).toContain('>100%<');
      const withoutRemainder = tooltip(option, entries.slice(0, 2));
      expect(withoutRemainder).toContain('>66.67%<');
      expect(withoutRemainder).not.toContain('>Other<');
      expect(withoutRemainder).not.toContain('% (');
    }
  }
);

it('rounds each count share and its visible total to the same hundredth', () => {
  const rows = [
    { x_val: '2024', series_val: 'A', metric_val: 23, row_count: 23 },
    { x_val: '2024', series_val: 'B', metric_val: 3977, row_count: 3977 },
  ];
  const option = buildSeriesOption({ chartType: 'stacked_bar_100', metric: 'count' }, rows, 'light');
  expect(option.series).toMatchObject([{ name: 'B', data: [99.43] }, { name: 'A', data: [0.58] }]);
  const html = tooltip(option, [{ axisValue: '2024', seriesName: 'A', value: 0.58 }]);
  expect(html.match(/>0\.58%</g)).toHaveLength(2);
});

it('distinguishes a very small share from an empty series', () => {
  const rows = [
    { x_val: '2024', series_val: 'A', metric_val: 1, row_count: 1 },
    { x_val: '2024', series_val: 'B', metric_val: 29999, row_count: 29999 },
  ];
  const option = buildSeriesOption({ chartType: 'stacked_bar_100', metric: 'count' }, rows, 'light');
  const html = tooltip(option, [
    { axisValue: '2024', seriesName: 'A', value: 0 },
    { axisValue: '2024', seriesName: 'Absent', value: 0 },
  ]);
  expect(html).not.toContain('Absent');
  expect(html.match(/&lt;0\.01%/g)).toHaveLength(2);
});

it('uses one share and preserves measured coverage and MP units on a 100% megapixel stack', () => {
  const rows = [
    { ...reading, metric_val: 48.1 },
    { ...reading, series_val: 'Other', metric_val: 15.9 },
  ];
  const option = buildSeriesOption({ chartType: 'stacked_bar_100', metric: 'total_megapixels' }, rows, 'dark');
  expect(option.series).toMatchObject([{ data: [75.16] }, { data: [24.84] }]);
  const html = tooltip(option, [{ axisValue: '2022', seriesName: reading.series_val, value: 75.16 }]);
  expect(html.match(/75\.16% \(48\.1 MP\)/g)).toHaveLength(2);
  expect(html).toContain('2 of 3 photos measured');
});

it.each(['pie', 'treemap'] as const)('identifies assignments in %s categories and escapes names', chartType => {
  const config = { chartType, xDim: 'keyword', metric: 'count' } as const;
  const row = { x_val: 'A < B', series_val: 'Total', metric_val: 3, row_count: 3 };
  const option = buildSeriesOption(config, [row], 'light');
  const html = tooltip(option, { name: row.x_val, value: 3, percent: 75 });
  expect(html).toContain('A &lt; B');
  expect(html).toContain('3 keyword assignments');
  if (chartType === 'pie') expect(html).toContain('75% of visible total');
  else expect(html).not.toContain('%');
});

it.each(['count', 'total_megapixels'] as const)('names the pie denominator for %s without extra notes', metric => {
  const row = { x_val: 'A & B', series_val: 'Total', metric_val: 3, row_count: 3 };
  const option = buildSeriesOption({ chartType: 'pie', metric }, [row], 'light');
  const html = tooltip(option, { name: row.x_val, value: 3, percent: 75 });
  expect(html).toContain('A &amp; B');
  expect(html).toContain('75% of visible total');
  expect(html).not.toContain('measured');
});

it('matches a heatmap value to its own population after skipping empty cells', () => {
  const cells = [
    { x_val: 'Missing', y_val: 'Jan', metric_val: null, row_count: 5, eligible_count: 0 },
    { x_val: '<Camera>', y_val: 'B & W', metric_val: 320, row_count: 3, eligible_count: 2 },
  ];
  const option = buildHeatmapEChartOption(cells, 'light', undefined, undefined, undefined, 'linear', 'avg_iso');
  const html = tooltip(option, { value: [1, 1, 320, 1], dataIndex: 0 });
  expect(html).toContain('&lt;Camera&gt; × B &amp; W');
  expect(html).toContain('2 of 3 photos measured');
  expect(html).not.toContain('0 of 5');
});

it('keeps country population notes separate from the numeric map key', () => {
  const config = { chartType: 'world_map', metric: 'avg_iso', media: 'videos' } as const;
  const rows = [{ ...reading, x_val: 'Japan', series_val: 'Total' }];
  const data = buildCountryMapData(config, rows, 'light');
  const option = buildCountryMapOption(data, 'light');
  expect(tooltip(option, { name: 'Japan', data: data.entries[0] })).toContain('2 of 3 videos measured');
  expect(data.formatScale(1)).toBe('320');
  expect(tooltip(option, { name: 'France' })).toBe('France: No data');
});

it('discloses the sample size behind a perfect pick rate on a trip', () => {
  const config = { chartType: 'hbar', xDim: 'shoot_name', breakdownDim: 'none', metric: 'pick_rate' } as const;
  const rows = [1, 12].map(n => ({ x_val: 'Trip ' + n, series_val: 'Total', metric_val: 100, row_count: n }));
  const option = buildSeriesOption(config, rows, 'light');
  for (const row of rows) {
    const html = tooltip(option, [{ axisValue: row.x_val, seriesName: 'Total', value: 100 }]);
    expect(html).toContain(row.row_count === 1 ? '1 photo' : '12 photos');
    expect(html).toContain('100%');
  }
});

it('puts short pick counts before each percentage in a lens pick rate stack', () => {
  const config = { chartType: 'stacked_hbar', xDim: 'lens', breakdownDim: 'year', metric: 'pick_rate' } as const;
  const lens = '50 mm';
  const rows = [
    { x_val: lens, series_val: '2023', row_count: 30, eligible_count: 8, denominator_count: 80, metric_val: 10 },
    { x_val: lens, series_val: '2024', row_count: 50, eligible_count: 12, denominator_count: 80, metric_val: 15 },
  ];
  const option = buildSeriesOption(config, rows, 'light');
  const html = tooltip(option, rows.map(row => ({
    axisValue: lens, seriesName: row.series_val, value: row.metric_val,
  })));
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  expect(text).toContain('2023 8 of 80 picked 10% 2024 12 of 80 picked 15%');
  expect(text).toContain('25% (20 of 80 photos)');
});

it.each([
  [9, 4, '4 s'], [240, 120, '2 min'], [14_500, 7200, '2 h'],
] as const)('chooses the unit for a duration axis with an extent of %s seconds', (extent, tick, label) => {
  const axis = editTimeAxis(extent);
  expect(axis.max).toBeGreaterThanOrEqual(extent);
  expect(axis.formatter(tick)).toBe(label);
});

it('shows elapsed time and estimated coverage when comparing shoots', () => {
  const config = { chartType: 'hbar', xDim: 'shoot_name', metric: 'total_edit_seconds' } as const;
  const rows = [
    { x_val: 'Night market', series_val: 'Total', row_count: 9, eligible_count: 7, metric_val: 7384.6 },
    { x_val: 'Waterfront', series_val: 'Total', row_count: 2, eligible_count: 0, metric_val: null },
  ];
  const option = buildSeriesOption(config, rows, 'light');
  expect(option.series).toMatchObject([{ data: ['-', 7384.6] }]);
  expect(option.xAxis).toMatchObject({ axisLabel: { showMinLabel: true, showMaxLabel: true, hideOverlap: true } });
  const html = tooltip(option, [{ axisValue: rows[0].x_val, seriesName: 'Total', value: rows[0].metric_val }]);
  expect(html).toContain('2h 3m 4.6s');
  expect(html).toContain('7 of 9 photos with an estimate');
  const unknown = tooltip(option, [{ axisValue: rows[1].x_val, seriesName: 'Total', value: '-' }]);
  expect(unknown).toContain('—');
  expect(unknown).not.toContain('0s');
});

it('reports a duration and its contribution to a 100% stack', () => {
  const config = { chartType: 'stacked_bar_100', xDim: 'year', metric: 'total_edit_seconds' } as const;
  const rows = [
    { ...reading, metric_val: 120 },
    { ...reading, series_val: 'A', metric_val: 0 },
    { ...reading, series_val: 'B', metric_val: null, eligible_count: 0 },
  ];
  const option = buildSeriesOption(config, rows, 'light');
  const html = tooltip(option, [
    { axisValue: reading.x_val, seriesName: reading.series_val, value: 100 },
    { axisValue: reading.x_val, seriesName: 'A', value: 0 },
    { axisValue: reading.x_val, seriesName: 'B', value: '-' },
  ]);
  expect(html).toContain('100% (2m)');
  expect(html).toContain('0% (0s)');
  expect(html).not.toContain('>B<');
});

it.each(['stacked_hbar', 'stacked_bar_100'] as const)('leaves a missing duration stack empty on %s', chartType => {
  const config = { chartType, xDim: 'year', metric: 'total_edit_seconds' } as const;
  const row = { ...reading, metric_val: null, eligible_count: 0 };
  const option = buildSeriesOption(config, [row], 'light');
  const html = tooltip(option, [{ axisValue: row.x_val, seriesName: row.series_val, value: '-' }]);
  expect(html).toContain('—');
  expect(html).not.toContain('0s');
});
