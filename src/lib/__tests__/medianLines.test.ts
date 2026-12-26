import { expect, it } from 'vitest';
import { SVGRenderer } from 'echarts/renderers';
import {
  buildActiveMedianPatch, buildSeriesOption, computeAreaMedian, resolveResponsiveLegend,
  seriesMedianLabels,
} from '../chartOptions';
import type { ExplorerRow } from '../duckdbEngine';
import { echarts } from '../echartsCore';

echarts.use([SVGRenderer]);

const line = { chartType: 'line', xDim: 'year_month', metric: 'avg_iso', median: 'y' } as const;
const january: ExplorerRow = {
  x_val: '2025-01', series_val: 'Total', row_count: 3, metric_val: 566.7, y_median: 800,
};

it('places a half-hour median halfway between the actual hourly ticks', () => {
  const rows = Array.from({ length: 24 }, (_, hour) => ({
    x_val: `${String(hour).padStart(2, '0')}:00`, series_val: 'Total',
    metric_val: 1, row_count: 1, x_median: 15.5 * 3600,
  }));
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 550, height: 320 });
  try {
    for (const chartType of ['area', 'line'] as const) {
      const option = buildSeriesOption({ chartType, xDim: 'hour', metric: 'count' }, rows, 'light');
      chart.setOption(option, { notMerge: true });
      // Converting category values to pixels alone misses the half-band
      // offset ECharts normally applies to physical tick marks.
      const axis = (chart as unknown as {
        getModel(): { getComponent(type: 'xAxis', index: number): { axis: {
          getTicksCoords(): Array<{ coord: number }>;
          toGlobalCoord(coord: number): number;
        } } };
      }).getModel().getComponent('xAxis', 0).axis;
      const ticks = axis.getTicksCoords().map(t => axis.toGlobalCoord(t.coord));
      expect(ticks).toHaveLength(24);
      expect(ticks[16]).toBeCloseTo(chart.convertToPixel({ xAxisIndex: 0 }, '16:00'));
      const marker = chart.convertToPixel({ xAxisIndex: 1 }, 15.5);
      expect(marker).toBeCloseTo((ticks[15] + ticks[16]) / 2);
      expect(option.series).toMatchObject([{}, { markLine: { data: [{ xAxis: 15.5 }] } }]);
      expect(chart.renderToSVGString()).toContain('Median: 15:30');
    }
  } finally {
    chart.dispose();
  }
});

it('positions an activity median by UTC time in an unplotted month in both date orders', () => {
  const time = Date.parse('2024-02-10T23:30:00Z');
  const ticks = [Date.parse('2024-01-16T12:00:00Z'), Date.parse('2024-06-16T00:00:00Z')];
  const fraction = (time - ticks[0]) / (ticks[1] - ticks[0]);
  const data = ['2024-01', '2024-06'].map(x_val => ({
    x_val, series_val: 'Total', row_count: 1, metric_val: 1, x_median: time / 86_400_000,
  }));
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 550, height: 320 });
  try {
    for (const [sortOrder, rows, expected] of [
      ['dim_asc', data, fraction], ['dim_desc', [...data].reverse(), 1 - fraction],
    ] as const) {
      const options = buildSeriesOption({ ...line, metric: 'export_events', median: 'x', sortOrder }, rows, 'light');
      chart.setOption(options, { notMerge: true });
      expect(options.series).toMatchObject([
        {}, { markLine: { data: [{ xAxis: expect.closeTo(expected), label: { formatter: 'Median: 2024-02-10 UTC' } }] } },
      ]);
      expect(chart.renderToSVGString()).toContain('Median: 2024-02-10 UTC');
    }
  } finally {
    chart.dispose();
  }
});

it('requires a measured activity median and keeps it separate for each plotted series', () => {
  const config = { chartType: 'area', xDim: 'year_month', metric: 'develop_actions' } as const;
  const { y_median, ...period } = january;
  const rows = [
    { ...period, series_val: 'Exposure', x_median: Date.parse('2025-01-04') / 86_400_000 },
    { ...period, series_val: 'Crop', x_median: Date.parse('2025-01-15') / 86_400_000 },
    { ...period, series_val: 'Zero', x_median: null },
    { ...period, series_val: 'No reading' },
  ];
  expect(seriesMedianLabels(buildSeriesOption(config, rows, 'light'))).toEqual([
    { name: 'Exposure', label: 'Median: 2025-01-04 UTC · Exposure' },
    { name: 'Crop', label: 'Median: 2025-01-15 UTC · Crop' },
  ]);
  expect(seriesMedianLabels(buildSeriesOption({ ...config, median: 'off' }, rows, 'light'))).toEqual([]);
});

it('keeps quieter activity series inspectable while limiting simultaneous vertical lines', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({
    x_val: '2025-01', series_val: 'Tool ' + i, metric_val: 12 - i, row_count: 12 - i,
    x_median: Date.UTC(2025, 0, i + 1) / 86_400_000,
  }));
  const option = buildSeriesOption({ chartType: 'line', xDim: 'year_month', metric: 'develop_actions' }, rows, 'light');
  expect(seriesMedianLabels(option)).toHaveLength(12);
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 820, height: 400 });
  try {
    chart.setOption(option);
    const visible = () => (chart.getOption().series as Array<{
      markLine?: { data: Array<{ lineStyle: { opacity: number } }> };
    }>).filter(s => s.markLine && s.markLine.data[0].lineStyle.opacity > 0);
    expect(visible()).toHaveLength(10);
    chart.setOption(buildActiveMedianPatch(option, 'Tool 11')!);
    expect(visible()).toHaveLength(10);
    expect(chart.renderToSVGString()).toContain('Median: 2025-01-12 UTC');
    const selected = Object.fromEntries(rows.slice(0, -1).map(row => [row.series_val, false]));
    chart.setOption(buildActiveMedianPatch(option, null, { selected })!);
    expect(visible()).toHaveLength(1);
    expect(chart.renderToSVGString()).toContain('Median: 2025-01-12 UTC');
  } finally {
    chart.dispose();
  }
});

it('uses the same fractional ISO and aperture labels on both axes', () => {
  expect(computeAreaMedian(['125–200'], [2], 'iso_bucket', 125.5)?.label).toBe('ISO 125.5');
  expect(computeAreaMedian(['f/4.5–5.6'], [2], 'aperture_bucket', 4.25)?.label).toBe('f/4.25');
});

it('includes a photo median above every plotted monthly average on the same Y scale', () => {
  // ISO 100, 800 and 800. ECharts ignores markLine when computing the extent.
  const chart = buildSeriesOption(line, [january], 'light');
  expect(chart.xAxis).toMatchObject({ type: 'category' });
  expect(chart.series).toMatchObject([
    { data: [566.7], triggerEvent: true },
    { markLine: { data: [{
      yAxis: 800, lineStyle: { opacity: 1 },
      label: { formatter: 'Median photo ISO: 800', show: true, fontWeight: 'normal' },
    }] } },
  ]);
});

it('keeps the last visible series labelled after a legend change and resize', () => {
  const option = buildSeriesOption(line, [
    { ...january, series_val: 'B', metric_val: 1600, y_median: 1600 },
    { ...january, series_val: 'A' },
  ], 'light');
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 840, height: 420 });
  try {
    chart.setOption(option);
    expect(chart.renderToSVGString()).not.toContain('Median photo ISO');
    chart.dispatchAction({ type: 'legendUnSelect', name: 'B' });
    chart.setOption(buildActiveMedianPatch(option, null, { selected: { B: false } })!);
    expect(chart.renderToSVGString()).toContain('Median photo ISO: 800<');
    chart.resize({ width: 420, height: 420 });
    chart.setOption(resolveResponsiveLegend(option, 420, 0, { B: false }).option, { notMerge: true });
    expect(chart.renderToSVGString()).toContain('Median photo ISO: 800<');
  } finally {
    chart.dispose();
  }
});

it.each([
  ['median_iso', 125.5, 'Median photo ISO: 125.5'],
  ['avg_focal_length', 50, 'Median photo focal length: 50 mm'],
  ['avg_focal_length_35mm', 35.1, 'Median photo focal length (35mm): 35.1 mm'],
  ['avg_aperture', 2.8, 'Median photo aperture: f/2.8'],
  ['avg_aperture_35mm', 4.25, 'Median photo aperture (35mm eq.): f/4.25'],
  ['avg_crop_factor', 1.53, 'Median photo crop factor: 1.53×'],
] as const)('labels %s even when X is nominal and sorted by metric', (metric, value, label) => {
  const chart = buildSeriesOption(
    { ...line, metric, xDim: 'camera', sortOrder: 'metric_desc' },
    [{ ...january, x_val: 'A', metric_val: value, y_median: value }], 'dark'
  );
  expect(chart.series).toMatchObject([
    { data: [value] },
    { markLine: { data: [{ yAxis: value, label: { formatter: label } }] } },
  ]);
});

it('leaves missing readings blank and ignores stale marker values when disabled', () => {
  for (const y_median of [null, undefined, NaN]) {
    const rows = [{ ...january, metric_val: null, y_median }];
    expect(buildSeriesOption(line, rows, 'light').series).toMatchObject([{ data: ['-'] }]);
  }
  for (const metric of ['count', 'avg_iso'] as const) {
    const rows = [{ ...january, x_median: 20090 }];
    expect(buildSeriesOption({ ...line, metric, median: 'off' }, rows, 'light').series).toHaveLength(1);
  }
});

it('omits the highlighted camera from the box but retains it in announcements', () => {
  const option = buildSeriesOption({ ...line, chartType: 'area', metric: 'avg_focal_length_35mm' }, [
    { ...january, series_val: 'Canon EOS 5D Mark IV', metric_val: 55, y_median: 50 },
    { ...january, series_val: 'Nikon Z 7', metric_val: 30, y_median: 35 },
  ], 'light');
  const active = buildActiveMedianPatch(option, 'Nikon Z 7', { containerWidth: 286 });
  expect(active?.series).toMatchObject([
    { markLine: { data: [{ label: { show: false } }] } },
    { markLine: { data: [{ label: { show: true, formatter: 'Photo median: 35 mm' } }] } },
  ]);
  expect(seriesMedianLabels(option)[1].label)
    .toBe('Median photo focal length (35mm): 35 mm · Nikon Z 7');
});

it('keeps the last horizontal line on exit and shows a box only during inspection', () => {
  const chart = buildSeriesOption({ ...line, chartType: 'area' }, [
    { ...january, series_val: 'A' },
    { ...january, series_val: 'B', metric_val: null, y_median: null },
    { ...january, series_val: 'Other', metric_val: 400, y_median: 250 },
  ], 'dark');
  const visible = (option: typeof chart | null) => {
    const series = option?.series as Array<{ markLine?: { data: Array<{
      yAxis: number; label: { show: boolean; formatter: string }; lineStyle: { opacity: number };
    }> } }>;
    return series.flatMap(s => {
      const marker = s.markLine?.data[0];
      if (!marker) return [];
      if (marker.label.show) expect(marker.lineStyle.opacity).toBe(1);
      if (!marker.lineStyle.opacity) return [];
      return [{ value: marker.yAxis, label: marker.label.show ? marker.label.formatter : null }];
    });
  };
  expect(visible(chart)).toEqual([{ value: 800, label: null }]);
  // B has no marker but is still a second visible series.
  expect(visible(buildActiveMedianPatch(chart, null, { selected: { Other: false } })))
    .toEqual([{ value: 800, label: null }]);
  expect(visible(buildActiveMedianPatch(chart, null, { selected: { B: false, Other: false } })))
    .toEqual([{ value: 800, label: 'Median photo ISO: 800' }]);
  expect(visible(buildActiveMedianPatch(chart, 'Other')))
    .toEqual([{ value: 250, label: 'Median photo ISO: 250' }]);
  expect(visible(buildActiveMedianPatch(chart, 'B'))).toEqual([]);
  expect(visible(buildActiveMedianPatch(chart, null, { previous: 'Other' })))
    .toEqual([{ value: 250, label: null }]);
  expect(visible(buildActiveMedianPatch(chart, null, { selected: { Other: false }, previous: 'Other' })))
    .toEqual([{ value: 800, label: null }]);
});
