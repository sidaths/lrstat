import { describe, expect, it } from 'vitest';
import {
  applyResponsiveHeatmapGrid,
  applyResponsiveHorizontalGrid,
  buildActiveLegendPatch,
  buildActiveMedianPatch,
  buildActiveTooltipPatch,
  buildCountryMapData,
  buildHeatmapEChartOption,
  buildSeriesOption,
  CHART_PALETTE_DARK,
  CHART_PALETTE_LIGHT,
  computeAdaptiveHeatmapGamma,
  computeAreaMedian,
  computeHeatmapLeftLayout,
  computeLegendLayout,
  createSeriesColorResolver,
  deriveSeriesMedianColor,
  deriveSeriesMedianLabelColor,
  extractLegendNames,
  formatChartDataSummary,
  getThemeColors,
  hasInteractiveSeriesLegend,
  hasSeriesMedians,
  MAX_MULTI_SERIES_MEDIANS,
  MEDIAN_SERIES_ID_PREFIX,
  resolveResponsiveLegend,
  scaleAdaptiveHeatmapValue,
  unscaleAdaptiveHeatmapValue,
} from '../chartOptions';
import type { ExplorerRow, HeatmapCell } from '../duckdbEngine';
import { echarts } from '../echartsCore';

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = srgbToLinear(parseInt(clean.slice(0, 2), 16));
  const g = srgbToLinear(parseInt(clean.slice(2, 4), 16));
  const b = srgbToLinear(parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('chartOptions theming', () => {
  it.each(['dark', 'light'] as const)('keeps flag, label and brand colours tied to their names in %s mode', theme => {
    const flags = ['Picked', 'Unflagged', 'Rejected'];
    const flagRows = flags.map((name, i) => ({ x_val: name, series_val: 'Total', row_count: i + 1, metric_val: i + 1 }));
    const pie = buildSeriesOption({ chartType: 'pie', xDim: 'pick_label', metric: 'count' }, flagRows, theme);
    const slices = (pie.series as Array<{ data: Array<{ name: string; itemStyle: { color: string } }> }>)[0].data;
    const byFlag = Object.fromEntries(slices.map(slice => [slice.name, slice.itemStyle]));
    const stacked = buildSeriesOption({ chartType: 'stacked_hbar', xDim: 'collection', breakdownDim: 'pick_label', metric: 'count' },
      flagRows.slice(1).reverse().map(row => ({ ...row, x_val: 'Collection', series_val: row.x_val })), theme);
    expect(stacked.series).toMatchObject(['Unflagged', 'Rejected'].map(name => ({ name, itemStyle: byFlag[name] })));

    const labels = buildSeriesOption({ chartType: 'hbar', xDim: 'color_label', metric: 'count' },
      ['Green', 'Blue', 'Red'].map(x_val => ({ x_val, series_val: 'Total', metric_val: 2, row_count: 2 })), theme);
    const bars = (labels.series as Array<{ data: Array<{ value: number; itemStyle: { color: string } }> }>)[0].data;
    expect(new Set(bars.map(bar => bar.itemStyle.color)).size).toBe(3);
    expect(bars.map(bar => bar.value)).toEqual([2, 2, 2]);

    const brands = ['Fujifilm', 'Apple'].map((series_val, i) => ({ x_val: 'Camera', series_val, row_count: i + 1, metric_val: i + 1 }));
    const config = { chartType: 'stacked_bar', breakdownDim: 'camera_brand', metric: 'count' } as const;
    const first = buildSeriesOption(config, brands, theme);
    const second = buildSeriesOption({ ...config, seriesOrder: 'dim_desc' }, brands, theme);
    const colours = (option: typeof first) => Object.fromEntries((option.series as Array<{
      name: string; itemStyle: { color: string };
    }>).map(series => [series.name, series.itemStyle.color]));
    expect(colours(first)).toEqual(colours(second));
    expect(new Set(Object.values(colours(first))).size).toBe(2);
  });

  it.each(['dark', 'light'] as const)('selects readable text on every treemap colour in %s mode', theme => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ x_val: `City ${i}`, series_val: 'Total', metric_val: i + 1, row_count: i + 1 }));
    const chart = buildSeriesOption({ chartType: 'treemap', metric: 'count' }, rows, theme);
    const tiles = (chart.series as Array<{ data: Array<{ itemStyle: { color: string }; label: { color: string } }> }>)[0].data;
    for (const tile of tiles) {
      expect(contrastRatio(tile.itemStyle.color, tile.label.color)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('orders process versions numerically by default', () => {
    const config = { chartType: 'stacked_bar', metric: 'count', breakdownDim: 'process_version' } as const;
    const rows = ['15.4', '6.7', '11.0', '5.0', '5.7', '10.0'].map((series_val, i) => ({
      x_val: '2026', series_val, metric_val: i + 1, row_count: i + 1,
    }));
    expect(extractLegendNames(buildSeriesOption(config, rows, 'light'))).toEqual(['5.0', '5.7', '6.7', '10.0', '11.0', '15.4']);
  });

  it('reserves surviving and remainder colours before assigning newcomers', () => {
    const resolve = createSeriesColorResolver();
    const series = (names: string[], breakdownDim: 'keyword' | 'collection' = 'keyword') =>
      resolve(buildSeriesOption({ chartType: 'bar', metric: 'count', breakdownDim },
        names.map((series_val, i): ExplorerRow => ({
          series_val, series_is_remainder: i === names.length - 1 ? true : undefined,
          x_val: '2023', metric_val: 10 - i, row_count: 10 - i,
        })), 'light'));
    const [first, second, rest] = CHART_PALETTE_LIGHT;
    series(['A', 'B', 'Other']);
    series([]);
    const next = series(['Other', 'A', 'Remaining keywords']);
    expect(next.color).toEqual([second, first, rest]);
    expect(buildActiveTooltipPatch(next, 'A')).not.toBeNull();
    expect(series(['Other', 'A', 'Remaining collections'], 'collection').color)
      .toEqual(CHART_PALETTE_LIGHT);
  });

  it.each(['dark', 'light'] as const)('keeps 22 stack colors distinct and stable in %s mode', theme => {
    const resolve = createSeriesColorResolver();
    const rows = Array.from({ length: 22 }, (_, i) => ({
      x_val: '2026', series_val: `Camera ${i + 1}`, row_count: 22 - i, metric_val: 22 - i,
    }));
    const chart = (visible: ExplorerRow[]) => buildSeriesOption(
      { chartType: 'stacked_bar', metric: 'count', xDim: 'year', breakdownDim: 'camera' },
      visible, theme
    );
    const palette = getThemeColors(theme).palette;
    expect(chart(rows.slice(0, 12)).color).toEqual(palette);
    const all = resolve(chart(rows));
    const colors = (all.color as string[]).slice(0, 22);
    expect(new Set(colors).size).toBe(22);
    expect(colors.slice(0, 12)).toEqual(palette);
    expect(resolve(chart(rows.slice(17, 20))).color).toEqual(colors.slice(17, 20));
  });

  it('returns distinct theme color tokens for dark and light modes', () => {
    const dark = getThemeColors('dark');
    const light = getThemeColors('light');

    expect(dark.palette).toEqual(CHART_PALETTE_DARK);
    expect(light.palette).toEqual(CHART_PALETTE_LIGHT);
    expect(light.palette).not.toEqual(dark.palette);

    const darkSet = new Set(CHART_PALETTE_DARK.map((c) => c.toLowerCase()));
    for (const color of CHART_PALETTE_LIGHT) {
      expect(darkSet.has(color.toLowerCase())).toBe(false);
      const whiteContrast = contrastRatio(color, '#ffffff');
      expect(whiteContrast).toBeGreaterThanOrEqual(2.2);
      expect(whiteContrast).toBeLessThanOrEqual(4.0);
      expect(contrastRatio(color, light.treemapLabel)).toBeGreaterThanOrEqual(4.5);
    }

    const darkRampSet = new Set(
      [...dark.heatmapRange, ...dark.mapVisualRange, '#f59e0b', '#fbbf24', '#1e293b'].map((c) =>
        c.toLowerCase()
      )
    );
    for (const color of [...light.heatmapRange, ...light.mapVisualRange]) {
      expect(darkRampSet.has(color.toLowerCase())).toBe(false);
    }

    expect(light.surface).not.toBe(dark.surface);
    expect(light.tooltipBg).not.toBe(dark.tooltipBg);
    expect(light.heatmapRange).toHaveLength(6);
    expect(dark.heatmapRange).toHaveLength(6);
    expect(light.mapVisualRange).toHaveLength(6);
    expect(dark.mapVisualRange).toHaveLength(6);
    expect(light.heatmapRange).not.toEqual(dark.heatmapRange);
    expect(light.mapVisualRange).not.toEqual(dark.mapVisualRange);
    expect(light.mapEmphasisArea).not.toBe(dark.mapEmphasisArea);
    expect(light.gpsPoint).not.toBe(dark.gpsPoint);
    expect(dark.medianLine).not.toBe(dark.palette[0]);
    expect(light.medianLine).not.toBe(light.palette[0]);
    expect(dark.medianLine).not.toBe(light.medianLine);
    expect(contrastRatio(dark.medianLabelText, dark.medianLabelBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light.medianLabelText, light.medianLabelBg)).toBeGreaterThanOrEqual(4.5);
  });

  it('builds light-mode heatmap options without dark-mode slate fills', () => {
    const cells: HeatmapCell[] = [
      { x_val: '2024', y_val: 'Jan', metric_val: 12 },
      { x_val: '2024', y_val: 'Feb', metric_val: 45 },
    ];
    const lightColors = getThemeColors('light');
    const opt = buildHeatmapEChartOption(cells, 'light') as Record<string, unknown>;

    const visualMap = opt.visualMap as { inRange: { color: string[] }; textStyle: { color: string } };
    expect(visualMap.inRange.color).toEqual(lightColors.heatmapRange);
    expect(visualMap.inRange.color).not.toContain('#1e293b');
    expect(visualMap.textStyle.color).toBe(lightColors.text);

    const xAxis = opt.xAxis as {
      axisLine: { lineStyle: { color: string } };
      splitArea: { show: boolean; areaStyle: { color: string[] } };
      splitLine: { show: boolean };
    };
    expect(xAxis.axisLine.lineStyle.color).toBe(lightColors.axisLine);
    expect(xAxis.splitArea.show).toBe(true);
    expect(xAxis.splitArea.areaStyle.color).toEqual([lightColors.heatmapSplitArea]);
    expect(xAxis.splitLine.show).toBe(false);

    const yAxis = opt.yAxis as {
      splitArea: { show: boolean };
      splitLine: { show: boolean };
    };
    expect(yAxis.splitArea.show).toBe(false);
    expect(yAxis.splitLine.show).toBe(false);

    const series = opt.series as Array<{
      itemStyle: { borderColor: string };
      emphasis: { itemStyle: { shadowColor: string } };
    }>;
    expect(series[0].itemStyle.borderColor).toBe(lightColors.heatmapBorder);
    expect(series[0].emphasis.itemStyle.shadowColor).toBe(lightColors.heatmapEmphasisShadow);
  });

  it('adapts world_map, bar, pie, and treemap options for light and dark themes', () => {
    const rows: ExplorerRow[] = [
      { x_val: 'Japan', series_val: 'A7R V', metric_val: 120, row_count: 120 },
      { x_val: 'Italy', series_val: 'Z8', metric_val: 80, row_count: 80 },
    ];

    const light = getThemeColors('light');
    const dark = getThemeColors('dark');

    const mapOpt = buildSeriesOption({ chartType: 'world_map', metric: 'count' }, rows, 'light') as {
      backgroundColor: string;
      visualMap: { inRange: { color: string[] }; outOfRange: { color: string[] } };
      series: Array<{
        itemStyle: { areaColor: string; borderColor: string };
        emphasis: { label: { color: string }; itemStyle: { areaColor: string } };
      }>;
    };
    expect(mapOpt.backgroundColor).toBe(light.mapOcean);
    expect(mapOpt.visualMap.inRange.color).toEqual(light.mapVisualRange);
    expect(mapOpt.visualMap.inRange.color).not.toContain('#1e293b');
    expect(mapOpt.visualMap.outOfRange.color).toEqual([light.mapArea]);
    expect(mapOpt.series[0].itemStyle.areaColor).toBe(light.mapArea);
    expect(mapOpt.series[0].emphasis.itemStyle.areaColor).toBe(light.mapEmphasisArea);
    expect(mapOpt.series[0].emphasis.label.color).toBe(light.mapEmphasisLabel);

    const barLight = buildSeriesOption({ chartType: 'bar', metric: 'count' }, rows, 'light') as {
      color: string[];
      legend: { pageIconColor: string; pageIconInactiveColor: string; pageTextStyle: { color: string } };
    };
    const barDark = buildSeriesOption({ chartType: 'bar', metric: 'count' }, rows, 'dark') as {
      color: string[];
    };
    expect(barLight.color).toEqual(light.palette);
    expect(barDark.color).toEqual(dark.palette);
    expect(barLight.legend.pageIconColor).toBe(light.text);
    expect(barLight.legend.pageIconInactiveColor).toBe(light.muted);
    expect(barLight.legend.pageTextStyle.color).toBe(light.text);

    const pieLight = buildSeriesOption({ chartType: 'pie', metric: 'count' }, rows, 'light') as {
      color: string[];
      series: Array<{ itemStyle: { borderColor: string } }>;
    };
    expect(pieLight.color).toEqual(CHART_PALETTE_LIGHT);
    expect(pieLight.series[0].itemStyle.borderColor).toBe(light.surface);

    const treeLight = buildSeriesOption({ chartType: 'treemap', metric: 'count' }, rows, 'light') as {
      color: string[];
      series: Array<{
        itemStyle: { borderColor: string };
        label: { color: string; textShadowColor: string };
      }>;
    };
    expect(treeLight.color).toEqual(CHART_PALETTE_LIGHT);
    expect(treeLight.series[0].itemStyle.borderColor).toBe(light.surface);
    expect(treeLight.series[0].label.color).toBe(light.treemapLabel);
    expect(treeLight.series[0].label.textShadowColor).toBe(light.treemapLabelShadow);
  });

  it('keeps both years chronological and names their time bases for a late edit of an older photo', () => {
    const cells = [
      { x_val: '2010', y_val: '2010', metric_val: 3, row_count: 3 },
      { x_val: '2019', y_val: '2006', metric_val: 4, row_count: 4 },
    ];
    const chart = buildHeatmapEChartOption(cells, 'light', undefined, undefined, undefined, 'adaptive', 'develop_actions',
      { chartType: 'heatmap', metric: 'develop_actions', xDim: 'year', yDim: 'capture_year' });
    expect(chart.xAxis).toMatchObject({ data: ['2010', '2019'] });
    expect(chart.yAxis).toMatchObject({ data: ['2006', '2010'] });
    const { formatter } = chart.tooltip as { formatter: (point: unknown) => string };
    expect(formatter({ value: [1, 0, 4], dataIndex: 1 })).toBe(
      'Edit Year (UTC) · 2019<br>Capture Year · 2006<br>Develop Actions · <b>4</b>'
    );
  });

  it('leaves missing heatmap measurements blank and still plots measured zeroes', () => {
    const option = buildHeatmapEChartOption([
      { x_val: '2023', y_val: 'Jan', metric_val: null },
      { x_val: '2023', y_val: 'Feb', metric_val: 0 },
      { x_val: '2023', y_val: 'Mar', metric_val: 16.67 },
    ], 'dark') as {
      yAxis: { data: string[] };
      series: Array<{ data: number[][] }>;
      visualMap: { formatter: (v: number) => string };
    };
    expect(option.yAxis.data).toEqual(['Jan', 'Feb', 'Mar']);
    expect(option.series[0].data.map(point => point.slice(0, 3))).toEqual([
      [0, 1, 0], [0, 2, 16.67],
    ]);
    expect(option.visualMap.formatter(1)).toBe('16.67');
  });

  it.each(['pct', 'pick_rate', 'rated_3_plus_rate'] as const)('shares raw %s values, zeroes and missing countries across renderers', (metric) => {
    const config = { chartType: 'world_map', metric, colorScale: 'linear' } as const;
    const rows: ExplorerRow[] = [
      { x_val: 'France', series_val: 'Total', metric_val: null, row_count: 3 },
      { x_val: 'Italy', series_val: 'Total', metric_val: 0, row_count: 2 },
      { x_val: 'Spain', series_val: 'Total', metric_val: 12.5, row_count: 8 },
      { x_val: 'Japan', series_val: 'Total', metric_val: 25, row_count: 4 },
    ];
    const data = buildCountryMapData(config, rows, 'light');
    const ramp = getThemeColors('light').mapVisualRange;
    expect(data.entries).toEqual([
      { name: 'Italy', rawValue: 0, value: 0, color: echarts.color.lerp(0, ramp) },
      { name: 'Spain', rawValue: 12.5, value: 0.5, color: echarts.color.lerp(0.5, ramp) },
      { name: 'Japan', rawValue: 25, value: 1, color: echarts.color.lerp(1, ramp) },
    ]);
    expect(data.formatValue(12.5)).toBe('12.5%');
    expect(data.formatScale(1)).toBe('25%');
    expect(data.formatScale(0.5)).toBe('12.5%');
    const option = buildSeriesOption(config, rows, 'light') as {
      tooltip: { formatter: (params: unknown) => string };
      visualMap: { formatter: (v: number) => string };
    };
    expect(option.tooltip.formatter({ name: 'France', value: null })).toBe('France: No data');
    expect(option.tooltip.formatter({ name: 'Italy', data: data.entries[0] })).toBe('Italy: <b>0%</b>');
    expect(option.tooltip.formatter({ name: 'Spain', data: data.entries[1] })).toBe('Spain: <b>12.5%</b>');
    expect(option.visualMap.formatter(1)).toBe(data.formatScale(1));
  });

  it('labels fractional country maxima without rounding them up to one', () => {
    const data = buildCountryMapData(
      { chartType: 'world_map', metric: 'pick_rate' },
      [{ x_val: 'France', series_val: 'Total', metric_val: 0.75, row_count: 400 }],
      'light'
    );
    expect(data.entries[0].value).toBe(1);
    expect(data.formatScale(1)).toBe('0.75%');
  });

  it('uses distribution-adaptive power scaling for skewed world maps and heatmaps while showing raw tooltips', () => {
    const skewedRows = [
      { x_val: 'United Kingdom', series_val: 'Total', metric_val: 100000, row_count: 100000 },
      { x_val: 'Japan', series_val: 'Total', metric_val: 1000, row_count: 1000 },
      { x_val: 'Italy', series_val: 'Total', metric_val: 400, row_count: 400 },
      { x_val: 'France', series_val: 'Total', metric_val: 100, row_count: 100 },
      { x_val: 'Spain', series_val: 'Total', metric_val: 20, row_count: 20 },
    ];
    const mapGamma = computeAdaptiveHeatmapGamma(skewedRows.map((r) => r.metric_val));
    expect(mapGamma).toBeCloseTo(0.45, 6);

    const countries = buildCountryMapData({ chartType: 'world_map', metric: 'count' }, skewedRows, 'dark');
    const japan = countries.entries[1];
    expect(japan.value).toBeCloseTo(0.01 ** mapGamma, 6);
    expect(japan.color).toBe(echarts.color.lerp(japan.value, getThemeColors('dark').mapVisualRange));
    expect(countries.formatScale(japan.value)).toBe('1,000');
    expect(countries.formatValue(japan.rawValue)).toBe('1,000');

    const mapOpt = buildSeriesOption(
      { chartType: 'world_map', metric: 'count' },
      skewedRows,
      'dark'
    ) as {
      tooltip: { formatter: (params: unknown) => string };
      visualMap: {
        min: number;
        max: number;
        precision: number;
        formatter: (v: unknown) => string;
      };
      series: Array<{ data: Array<{ name: string; value: number; rawValue: number }> }>;
    };
    expect(mapOpt.visualMap.min).toBe(0);
    expect(mapOpt.visualMap.max).toBe(1);
    expect(mapOpt.visualMap.precision).toBe(4);
    expect(mapOpt.visualMap.formatter(1)).toBe('100,000');
    expect(mapOpt.series[0].data[1].rawValue).toBe(1000);
    expect(mapOpt.series[0].data[1].value).toBeCloseTo(
      scaleAdaptiveHeatmapValue(1000, 100000, mapGamma),
      6
    );
    expect(mapOpt.tooltip.formatter({ name: 'United Kingdom', data: { rawValue: 100000 } })).toContain(
      '100,000'
    );
    expect(mapOpt.tooltip.formatter({ name: 'Japan', value: mapOpt.series[0].data[1].value })).toContain(
      '1,000'
    );
    expect(mapOpt.tooltip.formatter({ name: 'Antarctica', value: Number.NaN })).toBe(
      'Antarctica: No data'
    );

    const cells: HeatmapCell[] = [
      { x_val: '2024', y_val: 'Jan', metric_val: 10 },
      { x_val: '2024', y_val: 'Feb', metric_val: 5000 },
    ];
    const hmOpt = buildHeatmapEChartOption(cells, 'dark') as {
      visualMap: { dimension: number; max: number; formatter: (v: unknown) => string };
      series: Array<{ data: Array<[number, number, number, number]> }>;
    };
    expect(hmOpt.visualMap.dimension).toBe(3);
    expect(hmOpt.visualMap.max).toBe(1);
    expect(hmOpt.series[0].data[0][2]).toBe(10);
    expect(hmOpt.series[0].data[0][3]).toBeCloseTo(
      scaleAdaptiveHeatmapValue(10, 5000, 1),
      6
    );
    expect(hmOpt.series[0].data[1][3]).toBeCloseTo(1, 6);
    expect(hmOpt.visualMap.formatter(1)).toBe('5,000');
  });

  it('uses distribution-adaptive power scaling and muted low stops for 2D heatmaps', () => {
    expect(computeAdaptiveHeatmapGamma([200, 300, 400, 500])).toBe(1);
    expect(computeAdaptiveHeatmapGamma([0, 0, 200, 300, 400, 500])).toBe(1);

    const modGamma = computeAdaptiveHeatmapGamma([10, 30, 60, 100, 150, 220, 350, 600, 1000]);
    expect(modGamma).toBeGreaterThan(0.5);
    expect(modGamma).toBeLessThan(0.85);

    const heavyGamma = computeAdaptiveHeatmapGamma([2, 5, 15, 30, 60, 150, 400, 1200, 5000]);
    expect(heavyGamma).toBeCloseTo(0.45, 6);

    const scaledLow = scaleAdaptiveHeatmapValue(60, 5000, heavyGamma);
    expect(scaledLow).toBeLessThan(0.2);
    expect(Math.round(unscaleAdaptiveHeatmapValue(scaledLow, 5000, heavyGamma))).toBe(60);
    expect(Math.round(unscaleAdaptiveHeatmapValue(0.5, 1000, modGamma))).toBeGreaterThan(250);

    const darkColors = getThemeColors('dark');
    expect(relativeLuminance(darkColors.heatmapRange[0])).toBeLessThan(
      relativeLuminance(darkColors.heatmapRange[darkColors.heatmapRange.length - 1])
    );
    expect(relativeLuminance(darkColors.mapVisualRange[0])).toBeLessThan(
      relativeLuminance(darkColors.mapVisualRange[darkColors.mapVisualRange.length - 1])
    );
    expect(darkColors.mapVisualRange[0].toLowerCase()).not.toBe(
      darkColors.mapArea.toLowerCase()
    );

    // Explicit linear colorScale mode disables adaptive power exponent for both heatmaps and choropleths
    const skewedCells: HeatmapCell[] = [
      { x_val: '2024', y_val: 'Jan', metric_val: 10 },
      { x_val: '2024', y_val: 'Feb', metric_val: 100 },
      { x_val: '2024', y_val: 'Mar', metric_val: 10000 },
    ];
    const adaptiveHm = buildHeatmapEChartOption(
      skewedCells,
      'dark',
      undefined,
      undefined,
      undefined,
      'adaptive'
    ) as {
      series: Array<{ data: Array<[number, number, number, number]> }>;
    };
    const linearHm = buildHeatmapEChartOption(
      skewedCells,
      'dark',
      undefined,
      undefined,
      undefined,
      'linear'
    ) as {
      visualMap: { formatter: (v: unknown) => string };
      series: Array<{ data: Array<[number, number, number, number]> }>;
    };
    expect(adaptiveHm.series[0].data[1][3]).toBeGreaterThan(0.1);
    expect(linearHm.series[0].data[1][3]).toBeCloseTo(0.01, 6);
    expect(linearHm.visualMap.formatter(0.5)).toBe('5,000');

    const skewedCountryRows: ExplorerRow[] = [
      { x_val: 'United Kingdom', series_val: 'Total', metric_val: 100000, row_count: 100000 },
      { x_val: 'Japan', series_val: 'Total', metric_val: 1000, row_count: 1000 },
      { x_val: 'Italy', series_val: 'Total', metric_val: 400, row_count: 400 },
    ];
    const linearMap = buildSeriesOption(
      { chartType: 'world_map', metric: 'count', colorScale: 'linear' },
      skewedCountryRows,
      'dark'
    ) as {
      visualMap: { formatter: (v: unknown) => string };
      series: Array<{ data: Array<{ name: string; value: number; rawValue: number }> }>;
    };
    expect(linearMap.series[0].data[1].value).toBeCloseTo(0.01, 6);
    expect(linearMap.visualMap.formatter(0.5)).toBe('50,000');
  });

  it('builds horizontal stacked and horizontal 100% stacked bar charts', () => {
    const rows: ExplorerRow[] = [
      { x_val: 'Japan', series_val: 'Sony A7 IV', metric_val: 60, row_count: 60 },
      { x_val: 'Japan', series_val: 'Fujifilm X-T5', metric_val: 40, row_count: 40 },
      { x_val: 'France', series_val: 'Sony A7 IV', metric_val: 30, row_count: 30 },
      { x_val: 'France', series_val: 'Fujifilm X-T5', metric_val: 70, row_count: 70 },
    ];

    const hStacked = buildSeriesOption(
      { chartType: 'stacked_hbar', metric: 'count' },
      rows,
      'dark'
    ) as {
      xAxis: { type: string; max?: number; axisLabel: { formatter?: string } };
      yAxis: { type: string; data: string[] };
      series: Array<{ type: string; stack?: string; data: number[] }>;
    };
    expect(hStacked.xAxis.type).toBe('value');
    expect(hStacked.xAxis.max).toBeUndefined();
    expect(hStacked.yAxis.type).toBe('category');
    expect(hStacked.yAxis.data).toEqual(['France', 'Japan']);
    expect(hStacked.series).toHaveLength(2);
    expect(hStacked.series.every((s) => s.type === 'bar' && s.stack === 'total')).toBe(true);
    expect(hStacked.series[0].data).toEqual([70, 40]);
    expect(hStacked.series[1].data).toEqual([30, 60]);

    const hStacked100 = buildSeriesOption(
      { chartType: 'stacked_hbar_100', metric: 'count' },
      rows,
      'light'
    ) as {
      xAxis: { type: string; max?: number; axisLabel: { formatter?: string } };
      yAxis: { type: string; data: string[] };
      series: Array<{ type: string; stack?: string; data: number[] }>;
    };
    expect(hStacked100.xAxis.type).toBe('value');
    expect(hStacked100.xAxis.max).toBe(100);
    expect(hStacked100.xAxis.axisLabel.formatter).toBe('{value}%');
    expect(hStacked100.yAxis.type).toBe('category');
    expect(hStacked100.yAxis.data).toEqual(['France', 'Japan']);
    expect(hStacked100.series.every((s) => s.type === 'bar' && s.stack === 'total')).toBe(true);
    expect(hStacked100.series[0].data).toEqual([70, 40]);
    expect(hStacked100.series[1].data).toEqual([30, 60]);
  });

  it('shortens pie labels only when all names are visible in the key', () => {
    const pie = (count: number) => buildSeriesOption(
      { chartType: 'pie', metric: 'count' },
      Array.from({ length: count }, (_, i) => ({
        x_val: `Model ${i}`, series_val: 'Total', metric_val: 1, row_count: 1,
      })), 'light'
    );
    const small = pie(3);
    expect(resolveResponsiveLegend(small, 300).option.series).toMatchObject([
      { label: { formatter: '{d}%' } },
    ]);
    expect(resolveResponsiveLegend(small, 700).option.series).toMatchObject([
      { label: { formatter: '{b}: {d}%' } },
    ]);
    const many = resolveResponsiveLegend(pie(20), 300);
    expect(many.totalPages).toBeGreaterThan(1);
    expect(many.option.series).toMatchObject([{ label: { formatter: '{b}: {d}%' } }]);
  });

  it('uses 1-row plain, balanced 2-row plain, or unified 2-row paged legends', () => {
    const shortNames = ['Sony A7 IV', 'Canon R5'];
    expect(computeLegendLayout(shortNames, 640)).toEqual({
      mode: 'single',
      rows: 1,
      bottomPadding: 46,
      pages: [[shortNames]],
    });

    const mediumNames = Array.from({ length: 8 }, (_, i) => `Lens Model ${i + 1}`);
    const mediumLayout = computeLegendLayout(mediumNames, 600);
    expect(mediumLayout.mode).toBe('two-row');
    expect(mediumLayout.rows).toBe(2);
    expect(mediumLayout.bottomPadding).toBe(70);
    expect(mediumLayout.pages).toHaveLength(1);
    expect(mediumLayout.pages[0]).toHaveLength(2);
    expect(mediumLayout.pages[0].flat()).toEqual(mediumNames);
    expect(mediumLayout.pages[0][0].length).toBeGreaterThanOrEqual(mediumLayout.pages[0][1].length);

    const manyNames = Array.from({ length: 25 }, (_, i) => `Custom Lens ${i + 1}`);
    const pagedLayout = computeLegendLayout(manyNames, 500);
    expect(pagedLayout.mode).toBe('paged');
    expect(pagedLayout.rows).toBe(2);
    expect(pagedLayout.bottomPadding).toBe(70);
    expect(pagedLayout.pages.length).toBeGreaterThan(1);
    expect(pagedLayout.pages.flat(2)).toEqual(manyNames);
    for (const p of pagedLayout.pages) {
      expect(p.length).toBeGreaterThanOrEqual(1);
      expect(p.length).toBeLessThanOrEqual(2);
    }

    const pieRows: ExplorerRow[] = mediumNames.map((n, i) => ({
      x_val: n,
      series_val: 'Total',
      metric_val: 100 - i * 5,
      row_count: 100 - i * 5,
    }));
    const pie2Rows = buildSeriesOption(
      { chartType: 'pie', metric: 'count' },
      pieRows,
      'dark',
      600
    ) as {
      legend: Array<{ type: string; left: string; bottom: number; data: string[] }>;
      series: Array<{ center: [string, string]; radius: [string, string] }>;
    };
    expect(Array.isArray(pie2Rows.legend)).toBe(true);
    expect(pie2Rows.legend).toHaveLength(2);
    expect(pie2Rows.legend[0]).toMatchObject({ type: 'plain', left: 'center', bottom: 24 });
    expect(pie2Rows.legend[1]).toMatchObject({ type: 'plain', left: 'center', bottom: 0 });
    expect(pie2Rows.series[0].center).toEqual(['50%', '41%']);
    expect(pie2Rows.series[0].radius).toEqual(['38%', '64%']);

    const tenSeriesRows: ExplorerRow[] = Array.from({ length: 10 }, (_, i) => ({
      x_val: '2025',
      series_val: `Series ${String(i + 1).padStart(2, '0')} X`,
      metric_val: 50 + i,
      row_count: 50 + i,
    }));
    const tenNames = [...tenSeriesRows]
      .sort((a, b) => b.row_count - a.row_count)
      .map((r) => r.series_val);
    const baseOpt = buildSeriesOption(
      { chartType: 'stacked_bar', metric: 'count' },
      tenSeriesRows,
      'dark',
      400
    );
    const narrowPage0Res = resolveResponsiveLegend(baseOpt, 400, 0);
    expect(narrowPage0Res.page).toBe(0);
    expect(narrowPage0Res.totalPages).toBeGreaterThan(1);
    const narrowPage0 = narrowPage0Res.option as {
      legend: Array<{ type: string; left: string; bottom: number; data: string[] }>;
      grid: { bottom: number };
    };
    expect(narrowPage0.legend).toHaveLength(2);
    expect(narrowPage0.legend[0]).toMatchObject({ type: 'plain', left: 'center', bottom: 24 });
    expect(narrowPage0.legend[1]).toMatchObject({ type: 'plain', left: 'center', bottom: 0 });
    expect(narrowPage0.grid.bottom).toBe(70);

    const hiddenFirst = { [tenNames[0]]: false };
    const narrowPage1Res = resolveResponsiveLegend(baseOpt, 400, 1, hiddenFirst);
    expect(narrowPage1Res.page).toBe(1);
    const narrowPage1Legend = narrowPage1Res.option.legend;
    const page1Rows = Array.isArray(narrowPage1Legend) ? narrowPage1Legend : [narrowPage1Legend];
    const page1Names = page1Rows.flatMap((row) => (row as { data: string[] }).data);
    const page0Count = narrowPage0.legend[0].data.length + narrowPage0.legend[1].data.length;
    expect(page1Names).toEqual(tenNames.slice(page0Count, page0Count + page1Names.length));
    for (const row of page1Rows) {
      expect((row as { selected?: Record<string, boolean> }).selected).toEqual(hiddenFirst);
    }

    const clampedOut = resolveResponsiveLegend(baseOpt, 400, 99);
    expect(clampedOut.page).toBe(narrowPage0Res.totalPages - 1);

    const mediumRes = resolveResponsiveLegend(baseOpt, 900);
    expect(mediumRes.totalPages).toBe(1);
    const medium = mediumRes.option as {
      legend: Array<{ type: string; left: string; bottom: number }>;
      grid: { bottom: number };
    };
    expect(medium.legend).toHaveLength(2);
    expect(medium.legend[0]).toMatchObject({ type: 'plain', left: 'center', bottom: 24 });
    expect(medium.legend[1]).toMatchObject({ type: 'plain', left: 'center', bottom: 0 });
    expect(medium.grid.bottom).toBe(70);

    const wideRes = resolveResponsiveLegend(baseOpt, 1800);
    expect(wideRes.totalPages).toBe(1);
    const wide = wideRes.option as {
      legend: { type: string; left: string; bottom: number };
      grid: { bottom: number };
    };
    expect(Array.isArray(wide.legend)).toBe(false);
    expect(wide.legend).toMatchObject({ type: 'plain', left: 'center', bottom: 0 });
    expect(wide.grid.bottom).toBe(46);

    const worldOpt = buildSeriesOption(
      { chartType: 'world_map', metric: 'count' },
      [{ x_val: 'Japan', series_val: 'Total', metric_val: 10, row_count: 10 }],
      'dark'
    );
    const world = resolveResponsiveLegend(worldOpt, 500);
    expect(world.option).toBe(worldOpt);
    expect(world).toEqual({
      option: worldOpt,
      page: 0,
      totalPages: 1,
    });
  });

  it('formats stacked and unstacked chart data summaries with singular/plural nouns', () => {
    const stackedRows: ExplorerRow[] = [];
    for (const yr of ['2024', '2025']) {
      for (let i = 1; i <= 30; i++) {
        stackedRows.push({
          x_val: yr,
          series_val: `Lens ${i}`,
          metric_val: 5,
          row_count: 5,
        });
      }
    }
    expect(
      formatChartDataSummary(
        { chartType: 'stacked_bar', xDim: 'year', yDim: 'hour', breakdownDim: 'lens' },
        stackedRows
      )
    ).toBe('2 years, stacked with 30 lenses');

    expect(
      formatChartDataSummary(
        { chartType: 'stacked_hbar_100', xDim: 'year', yDim: 'hour', breakdownDim: 'lens' },
        [{ x_val: '2025', series_val: 'FE 35mm', metric_val: 10, row_count: 10 }]
      )
    ).toBe('1 year, stacked with 1 lens');

    expect(
      formatChartDataSummary(
        { chartType: 'bar', xDim: 'year', yDim: 'hour', breakdownDim: 'camera' },
        [
          { x_val: '2024', series_val: 'Sony A7 IV', metric_val: 10, row_count: 10 },
          { x_val: '2024', series_val: 'Leica Q3', metric_val: 5, row_count: 5 },
          { x_val: '2025', series_val: 'Fujifilm X-T5', metric_val: 8, row_count: 8 },
        ]
      )
    ).toBe('2 years, broken down by 3 camera models');

    expect(
      formatChartDataSummary(
        { chartType: 'hbar', xDim: 'camera', yDim: 'hour', breakdownDim: 'none' },
        Array.from({ length: 5 }, (_, i) => ({
          x_val: `Cam ${i + 1}`,
          series_val: 'Total',
          metric_val: 10,
          row_count: 10,
        }))
      )
    ).toBe('5 camera models');

    const cells: HeatmapCell[] = Array.from({ length: 120 }, (_, i) => ({
      x_val: `D${(i % 7) + 1}`,
      y_val: String(i % 24),
      metric_val: i + 1,
    }));
    expect(
      formatChartDataSummary(
        { chartType: 'heatmap', xDim: 'day_of_week', yDim: 'hour', breakdownDim: 'none' },
        [],
        cells
      )
    ).toBe('7 days of week × 24 hours (120 cells)');
  });

  it('omits zero-valued series, escapes HTML, and appends a Total row in stacked tooltips', () => {
    const rows: ExplorerRow[] = [
      { x_val: '2024 & <New>', series_val: 'Lens A & <tag>', metric_val: 60, row_count: 60 },
      { x_val: '2024 & <New>', series_val: 'Zero Lens', metric_val: 0, row_count: 0 },
      { x_val: '2024 & <New>', series_val: 'Lens B', metric_val: 50, row_count: 50 },
    ];

    const stackedOpt = buildSeriesOption(
      { chartType: 'stacked_bar', metric: 'count' },
      rows,
      'dark'
    ) as {
      tooltip: { formatter?: (params: unknown) => string };
    };
    expect(typeof stackedOpt.tooltip.formatter).toBe('function');

    const html = stackedOpt.tooltip.formatter!([
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Zero Lens',
        marker: '<span class="m0"></span>',
        value: 0,
      },
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Lens B',
        marker: '<span class="m1"></span>',
        value: 50,
      },
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Lens A & <tag>',
        marker: '<span class="m2"></span>',
        value: 60,
      },
    ]);
    expect(html).not.toContain('Zero Lens');
    expect(html).toContain('2024 &amp; &lt;New&gt;');
    expect(html).toContain('Lens A &amp; &lt;tag&gt;');
    expect(html).not.toContain('<tag>');
    expect(html).toContain('<span class="m2"></span>');
    expect(html.indexOf('Lens A')).toBeLessThan(html.indexOf('Lens B'));
    expect(html).toContain('<span>Total</span>');
    expect(html).toContain('>110<');

    const hStackedOpt = buildSeriesOption(
      { chartType: 'stacked_hbar', metric: 'count' },
      rows,
      'light'
    ) as { tooltip: { formatter?: (params: unknown) => string } };
    const hHtml = hStackedOpt.tooltip.formatter!([
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Lens B',
        marker: '',
        value: 50,
      },
      {
        axisValueLabel: '2024 & <New>',
        axisValue: '2024 & <New>',
        seriesName: 'Lens A & <tag>',
        marker: '',
        value: 60,
      },
    ]);
    expect(hHtml).toContain('Total');
    expect(hHtml).toContain('>110<');

    const stacked100Rows: ExplorerRow[] = [
      { x_val: '2024', series_val: 'FE 35mm', metric_val: 23, row_count: 23 },
      { x_val: '2024', series_val: 'Other', series_is_remainder: true, metric_val: 87, row_count: 87 },
      { x_val: '2024', series_val: 'Unused', metric_val: 0, row_count: 0 },
    ];
    const stacked100Opt = buildSeriesOption(
      { chartType: 'stacked_bar_100', metric: 'count' },
      stacked100Rows,
      'dark'
    ) as { tooltip: { formatter: (params: unknown) => string }; series: { data: number[] }[] };
    expect(stacked100Opt.series.map(s => s.data[0])).toEqual([20.91, 0, 79.09]);
    const pctAllHtml = stacked100Opt.tooltip.formatter([
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'FE 35mm', marker: '', value: 20.91 },
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Other', marker: '', value: 79.09 },
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Unused', marker: '', value: 0 },
    ]);
    expect(pctAllHtml).not.toContain('Unused');
    expect(pctAllHtml).toContain('>79.09%<');
    expect(pctAllHtml).toContain('>20.91%<');
    expect(pctAllHtml).toContain('>100%<');
    expect(pctAllHtml).not.toContain('% (');

    const pctPartialHtml = stacked100Opt.tooltip.formatter([
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Other', marker: '', value: 79.09 },
    ]);
    expect(pctPartialHtml.match(/>79\.09%</g)).toHaveLength(2);
    expect(pctPartialHtml).not.toContain('100%');

    const barOpt = buildSeriesOption(
      { chartType: 'bar', metric: 'count' },
      rows,
      'dark'
    ) as { tooltip: { formatter?: (params: unknown) => string } };
    expect(typeof barOpt.tooltip.formatter).toBe('function');

    const singleBarOpt = buildSeriesOption(
      { chartType: 'bar', metric: 'count' },
      [{ x_val: '2024', series_val: 'Total', metric_val: 10, row_count: 10 }],
      'dark'
    ) as { tooltip: { formatter?: unknown } };
    expect(singleBarOpt.tooltip.formatter).toBeUndefined();
  });

  it('bounds the space taken by long rotated gear labels on a heatmap', () => {
    const chart = buildHeatmapEChartOption(Array.from({ length: 16 }, (_, i) => ({
      x_val: `Camera ${i} with a very long lens description`, y_val: 'Jan', metric_val: 1,
    })), 'dark');
    expect(chart.xAxis).toMatchObject({ axisLabel: { rotate: 30, width: 84, overflow: 'truncate' } });
    expect(chart.grid).toMatchObject({ bottom: 72 + 84 / 2 });
  });

  it('sizes heatmap left grid margin to Y-axis labels and caps long labels responsively', () => {
    const shortOpt = buildHeatmapEChartOption(
      [
        { x_val: '2024', y_val: 'Jan', metric_val: 10 },
        { x_val: '2024', y_val: 'Feb', metric_val: 20 },
        { x_val: '2024', y_val: 'Dec', metric_val: 30 },
      ],
      'dark'
    ) as {
      grid: { left: number };
      yAxis: { axisLabel: { width: number; overflow: string } };
    };
    expect(shortOpt.grid.left).toBeLessThan(50);
    expect(shortOpt.yAxis.axisLabel.overflow).toBe('truncate');

    const apertureOpt = buildHeatmapEChartOption(
      [
        { x_val: '35mm', y_val: '<=f/1.4', metric_val: 15 },
        { x_val: '35mm', y_val: 'f/2.2–2.8', metric_val: 25 },
      ],
      'dark'
    ) as { grid: { left: number } };
    expect(apertureOpt.grid.left).toBeGreaterThan(shortOpt.grid.left);
    expect(apertureOpt.grid.left).toBeLessThan(95);

    const longOpt = buildHeatmapEChartOption(
      [
        {
          x_val: '2024',
          y_val: 'FE 24-70mm F2.8 GM II Ultra Long Lens Name',
          metric_val: 40,
        },
      ],
      'light',
      undefined,
      undefined,
      900
    ) as {
      grid: { left: number };
      yAxis: { axisLabel: { width: number; overflow: string } };
    };
    expect(longOpt.grid.left).toBe(140);
    expect(longOpt.yAxis.axisLabel).toMatchObject({ width: 124, overflow: 'truncate' });

    const narrowAdapted = applyResponsiveHeatmapGrid(longOpt as never, 320) as {
      grid: { left: number };
      yAxis: { axisLabel: { width: number; overflow: string } };
    };
    expect(narrowAdapted.grid.left).toBe(96);
    expect(narrowAdapted.yAxis.axisLabel).toMatchObject({ width: 80, overflow: 'truncate' });

    const shortAtWide = applyResponsiveHeatmapGrid(shortOpt as never, 900);
    expect(shortAtWide).toBe(shortOpt);

    const layoutNarrow = computeHeatmapLeftLayout(['Jan', 'Feb'], 200);
    expect(layoutNarrow.left).toBeLessThan(50);

    const barOpt = buildSeriesOption(
      { chartType: 'bar', metric: 'count' },
      [{ x_val: '2024', series_val: 'Total', metric_val: 10, row_count: 10 }],
      'dark'
    );
    expect(applyResponsiveHeatmapGrid(barOpt, 320)).toBe(barOpt);
  });

  it('keeps shared-prefix and shared-suffix labels distinct and widens the axis on large plots', () => {
    const cities = [
      'An unusually long shared city name in the Highlands West with an equally long suffix',
      'An unusually long shared city name in the Highlands East with an equally long suffix',
      'An unusually long shared lens name 24–70mm G Mark I',
      'An unusually long shared lens name 24–70mm G Mark II',
    ];
    const config = { chartType: 'hbar', metric: 'count' } as const;
    const option = buildSeriesOption(config, cities.map(x_val => ({
      x_val, series_val: 'Total', row_count: 1, metric_val: 1,
    })), 'light');
    const responsive = (width: number) => applyResponsiveHorizontalGrid(option, width) as {
      grid: { left: number };
      yAxis: { data: string[]; axisLabel: { formatter: (value: string) => string } };
    };
    const narrow = responsive(380);
    const formatted = cities.map(narrow.yAxis.axisLabel.formatter);
    expect(new Set(formatted).size).toBe(cities.length);
    expect(formatted[0]).toContain('West');
    expect(formatted[1]).toContain('East');
    expect(formatted[2]).toMatch(/ I$/);
    expect(formatted[3]).toMatch(/ II$/);
    expect(narrow.yAxis.data).toEqual([...cities].reverse());
    expect(responsive(1280).grid.left).toBeGreaterThan(narrow.grid.left);
  });

  it('places exact local clock medians on sparse and reversed hourly axes', () => {
    expect(computeAreaMedian(['14:00'], [10], 'hour', 14 * 3600 + 60)).toEqual({
      xCoord: 0, label: '14:01', medianHour: 14 + 1 / 60,
    });
    expect(computeAreaMedian(['00:00'], [1], 'hour', 0)?.label).toBe('00:00');
    expect(computeAreaMedian(['23:00'], [1], 'hour', 86399.9)?.label).toBe('23:59');
    expect(computeAreaMedian(['14:00'], [10], 'hour')).toBeNull();
    expect(computeAreaMedian(['Unknown'], [3], 'hour')).toBeNull();
    const seconds = 11 * 3600 + 30 * 60;
    expect(computeAreaMedian(['10:00', '16:00'], [1, 1], 'hour', seconds)?.xCoord).toBe(0.25);
    expect(computeAreaMedian(['16:00', '10:00'], [1, 1], 'hour', seconds)?.xCoord).toBe(0.75);
  });

  it('computes fractional medians for general area series', () => {
    const monthMed = computeAreaMedian(['Jan', 'Feb', 'Mar'], [10, 80, 10], 'month');
    expect(monthMed).not.toBeNull();
    expect(monthMed!.label).toBe('Feb');
    expect(monthMed!.medianHour).toBeUndefined();
    expect(monthMed!.xCoord).toBeCloseTo(1, 6);

    const yearMed = computeAreaMedian(['2022', '2023', '2024'], [50, 0, 50], 'year');
    expect(yearMed).not.toBeNull();
    expect(yearMed!.label).toBe('≈ 2023-07-02');
    expect(yearMed!.xCoord).toBeCloseTo(1, 6);
  });

  it('positions exact time badges on area and line charts without affecting legends', () => {
    const dark = getThemeColors('dark');
    const hourRows: ExplorerRow[] = [
      { x_val: '08:00', series_val: 'Total', metric_val: 10, row_count: 10, x_median: 58200 },
      { x_val: '12:00', series_val: 'Total', metric_val: 30, row_count: 30 },
      { x_val: '16:00', series_val: 'Total', metric_val: 60, row_count: 60 },
    ];

    const areaOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'hour' },
      hourRows,
      'dark'
    ) as {
      grid: { top: number; right: number };
      xAxis: Array<{ type: string; min?: number; max?: number; show?: boolean; axisPointer?: { show?: boolean } }>;
      series: Array<{
        name: string;
        type: string;
        xAxisIndex?: number;
        silent?: boolean;
        markLine?: {
          data: Array<{
            xAxis: number;
            lineStyle: { color?: string; opacity?: number };
            label: { position: string; align?: string; formatter: string };
          }>;
        };
      }>;
    };

    expect(Array.isArray(areaOpt.xAxis)).toBe(true);
    expect(areaOpt.xAxis).toHaveLength(2);
    expect(areaOpt.xAxis[0].type).toBe('category');
    expect(areaOpt.xAxis[1]).toMatchObject({
      type: 'value',
      min: -0.5,
      max: 2.5,
      show: false,
      axisPointer: { show: false },
    });
    expect(areaOpt.grid.top).toBe(30);
    expect(areaOpt.grid.right).toBe(18);

    expect(areaOpt.series).toHaveLength(2);
    const helper = areaOpt.series[1];
    expect(helper.name).toBe('Total');
    expect(helper.xAxisIndex).toBe(1);
    expect(helper.silent).toBe(true);
    expect(helper.markLine?.data).toHaveLength(1);

    const [lineItem] = helper.markLine!.data;
    expect(lineItem.label.formatter).toBe('Median: 16:10');
    expect(lineItem.label.position).toBe('end');
    expect(lineItem.label.align).toBe('center'); // xCoord = 2.0417, normX = 0.847 <= 0.86
    expect(lineItem.lineStyle.color).toBe(dark.medianLine);
    expect(lineItem.xAxis).toBeGreaterThan(2);
    expect(lineItem.xAxis).toBeLessThanOrEqual(2.5);

    // Right-edge alignment check (normX > 0.86) and left-edge alignment check (normX < 0.14)
    const rightEdgeRows: ExplorerRow[] = [
      { x_val: '08:00', series_val: 'Total', metric_val: 5, row_count: 5, x_median: 60000 },
      { x_val: '12:00', series_val: 'Total', metric_val: 5, row_count: 5 },
      { x_val: '16:00', series_val: 'Total', metric_val: 90, row_count: 90 },
    ];
    const rightEdgeOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'hour' },
      rightEdgeRows,
      'dark'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { align?: string } }> } }>;
    };
    expect(rightEdgeOpt.series[1].markLine?.data[0].label.align).toBe('right');

    const leftEdgeRows: ExplorerRow[] = [
      { x_val: 'Jan', series_val: 'Total', metric_val: 90, row_count: 90 },
      { x_val: 'Feb', series_val: 'Total', metric_val: 3, row_count: 3 },
      { x_val: 'Mar', series_val: 'Total', metric_val: 3, row_count: 3 },
      { x_val: 'Apr', series_val: 'Total', metric_val: 2, row_count: 2 },
      { x_val: 'May', series_val: 'Total', metric_val: 2, row_count: 2 },
    ];
    const leftEdgeOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'month' },
      leftEdgeRows,
      'dark'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { align?: string } }> } }>;
    };
    expect(leftEdgeOpt.series[1].markLine?.data[0].label.align).toBe('left');

    const centerRows: ExplorerRow[] = [
      { x_val: '08:00', series_val: 'Total', metric_val: 20, row_count: 20, x_median: 45000 },
      { x_val: '12:00', series_val: 'Total', metric_val: 60, row_count: 60 },
      { x_val: '16:00', series_val: 'Total', metric_val: 20, row_count: 20 },
    ];
    const centerOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'hour' },
      centerRows,
      'dark'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { align?: string } }> } }>;
    };
    expect(centerOpt.series[1].markLine?.data[0].label.align).toBe('center');

    // Cumulative counts use the same capture timestamps as period counts
    const cumRows: ExplorerRow[] = [
      { x_val: '10:00', series_val: 'Total', metric_val: 80, row_count: 80, x_median: 38280 },
      { x_val: '11:00', series_val: 'Total', metric_val: 90, row_count: 10 },
      { x_val: '12:00', series_val: 'Total', metric_val: 100, row_count: 10 },
    ];
    const cumOpt = buildSeriesOption(
      { chartType: 'area', metric: 'cumulative', xDim: 'hour' },
      cumRows,
      'light'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { formatter: string } }> } }>;
    };
    expect(cumOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: 10:38');

    // Multi-series area chart keeps legend names clean and preserves top/right grid padding
    const multiRows: ExplorerRow[] = [
      { x_val: 'Jan', series_val: 'Sony A7 IV', metric_val: 50, row_count: 50 },
      { x_val: 'Feb', series_val: 'Sony A7 IV', metric_val: 20, row_count: 20 },
      { x_val: 'Jan', series_val: 'Leica Q3', metric_val: 10, row_count: 10 },
      { x_val: 'Feb', series_val: 'Leica Q3', metric_val: 40, row_count: 40 },
    ];
    const multiOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'month' },
      multiRows,
      'dark'
    );
    expect(extractLegendNames(multiOpt)).toEqual(['Sony A7 IV', 'Leica Q3']);
    const resolved = resolveResponsiveLegend(multiOpt, 600);
    expect(extractLegendNames(resolved.option)).toEqual(['Sony A7 IV', 'Leica Q3']);
    expect((resolved.option.grid as { top: number; right: number }).top).toBe(30);
    expect((resolved.option.grid as { top: number; right: number }).right).toBe(18);

    // Line charts also get a median markLine and dual xAxis, while bar charts do not
    const lineOpt = buildSeriesOption(
      { chartType: 'line', metric: 'count', xDim: 'hour' },
      hourRows,
      'dark'
    ) as {
      xAxis: unknown[];
      series: Array<{ markLine?: { data: Array<{ label: { formatter: string } }> } }>;
    };
    expect(Array.isArray(lineOpt.xAxis)).toBe(true);
    expect(lineOpt.xAxis).toHaveLength(2);
    expect(lineOpt.series).toHaveLength(2);
    expect(lineOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: 16:10');

    const barOpt = buildSeriesOption(
      { chartType: 'bar', metric: 'count', xDim: 'hour' },
      hourRows,
      'dark'
    ) as {
      xAxis: unknown;
      series: Array<{ markLine?: unknown }>;
    };
    expect(Array.isArray(barOpt.xAxis)).toBe(false);
    expect(barOpt.series).toHaveLength(1);
    expect(barOpt.series[0].markLine).toBeUndefined();
  });

  it.each(['focal_length_35mm_bucket', 'focal_length_bucket'] as const)(
    'places each exact %s median by value even if other cameras fill the bucket', dim => {
      const bins = ['25–34 mm', '35–49 mm', '50–69 mm'];
      const position = (weights: number[], mm: number) => computeAreaMedian(bins, weights, dim, mm)?.xCoord;
      // Values round to whole millimetres before bucketing. The second
      // bucket starts at 34.5, and its width is 15 mm.
      const first = position([2, 8, 1], 35);
      expect(first).toBeCloseTo(0.5 + 0.5 / 15);
      expect(position([1, 6, 4], 35)).toBe(first);
      expect(position([1, 0, 1], 35.1)).toBeCloseTo(0.5 + 0.6 / 15);
      expect(position([1, 0, 1], 39)).toBeCloseTo(0.8);
      expect(position([1, 0, 1], 34.5)).toBe(0.5);
      expect(position([1, 0, 1], 49.5)).toBe(1.5);
      expect(computeAreaMedian([...bins].reverse(), [1, 0, 1], dim, 39)?.xCoord).toBeCloseTo(1.2);
      expect(computeAreaMedian(['25–34 mm', '50–69 mm'], [1, 1], dim, 39)?.xCoord).toBe(0.5);
      expect(computeAreaMedian(['50–69 mm', '25–34 mm'], [1, 1], dim, 39)?.xCoord).toBe(0.5);
    }
  );

  it('mirrors an exact marker even with only one bucket to infer direction from', () => {
    const chart = buildSeriesOption(
      { chartType: 'line', metric: 'count', xDim: 'focal_length_bucket', sortOrder: 'dim_desc' },
      [{ x_val: '35–49 mm', series_val: 'Total', metric_val: 2, row_count: 2, x_median: 39 }],
      'light'
    ) as { series: Array<{ markLine?: { data: Array<{ xAxis: number }> } }> };
    expect(chart.series[1].markLine?.data[0].xAxis).toBeCloseTo(0.2);
  });

  it('uses the actual exposure thresholds and logarithmic scale within each stop', () => {
    for (const dim of ['aperture_bucket', 'aperture_35mm_bucket'] as const) {
      const group = ['f/1.8–2.0', 'f/2.2–2.8'];
      expect(computeAreaMedian(group, [1, 8], dim, 2.8)?.xCoord)
        .toBeCloseTo(0.5 + Math.log(2.8 / 2.1) / Math.log(3 / 2.1));
    }
    expect(computeAreaMedian(['>1/500–1/125s'], [4], 'shutter_bucket', 1 / 200)?.xCoord)
      .toBeCloseTo(-0.5 + Math.log(500 / 200) / Math.log(500 / 125));
    expect(computeAreaMedian(['125–200'], [4], 'iso_bucket', 120)?.xCoord)
      .toBeCloseTo(-0.5 + Math.log2(120 / 100));
  });

  it('centres open ends and never estimates a missing or invalid reading', () => {
    expect(computeAreaMedian(['301–400 mm', '400+ mm'], [4, 6], 'focal_length_bucket', 600))
      .toEqual({ label: '600 mm', xCoord: 1 });
    expect(computeAreaMedian(['<=100', '125–200'], [6, 4], 'iso_bucket', 64))
      .toEqual({ label: 'ISO 64', xCoord: 0 });
    for (const missing of [null, 0, -1, Number.NaN, Infinity]) {
      expect(computeAreaMedian(['125–200'], [4], 'iso_bucket', missing)).toBeNull();
    }
    expect(computeAreaMedian(['2024'], [10], 'year', Number.NaN)).toBeNull();
  });

  it('positions dates by their day within the actual calendar interval', () => {
    const leapDay = Date.UTC(2024, 1, 29) / 86_400_000;
    const bins = ['2024-01', '2024-02', '2024-03'];
    // Each date occupies one day centred on its integer epoch day. A
    // half-day between the last and first falls exactly on the boundary.
    expect(computeAreaMedian(bins, [1, 0, 1], 'year_month', leapDay)?.xCoord).toBeCloseTo(0.5 + 28.5 / 29);
    expect(computeAreaMedian(bins, [0, 10, 2], 'year_month', leapDay)?.xCoord).toBeCloseTo(0.5 + 28.5 / 29);
    expect(computeAreaMedian(bins, [0, 1, 1], 'year_month', leapDay + 0.5))
      .toEqual({ label: '2024-03-01', xCoord: 1.5 });
    expect(computeAreaMedian(['2025', '2024', '2023'], [1, 0, 1], 'year', leapDay)?.xCoord)
      .toBeCloseTo(1.5 - 59.5 / 366);
    const historical = Date.parse('0040-01-01T00:00:00Z') / 86_400_000;
    expect(computeAreaMedian(['40', '41'], [2, 1], 'year', historical)?.xCoord)
      .toBeCloseTo(-0.5 + 0.5 / 366);
  });

  it('keeps Unknown on the axis without counting it towards the median position', () => {
    expect(computeAreaMedian(['250–400', 'Unknown'], [1, 1], 'iso_bucket', 400))
      .toMatchObject({ label: 'ISO 400', xCoord: 0.5 });
    const day = Date.UTC(2024, 0, 12) / 86_400_000;
    const date = computeAreaMedian(['Unknown', '2024-01'], [9, 1], 'year_month', day);
    expect(date?.label).toBe('2024-01-12');
    expect(date?.xCoord).toBeCloseTo(0.5 + 11.5 / 31);
    expect(computeAreaMedian(['Unknown'], [5], 'year')).toBeNull();
  });

  it('places a split median using the measurements when other series fill the gap', () => {
    // The median of ISO 100 and 8000 is 4050, well beyond the middle axis ticks.
    const bins = ['<=100', '125–200', '250–400', '500–800', '1000–1600', '2000–3200', '4000–6400', '8000+'];
    const weights = [1, 0, 0, 0, 0, 0, 0, 1];
    const fraction = Math.log2(4050 / 3200);
    expect(computeAreaMedian(bins, weights, 'iso_bucket', 4050)?.xCoord).toBeCloseTo(5.5 + fraction);
    expect(computeAreaMedian([...bins].reverse(), weights, 'iso_bucket', 4050)?.xCoord).toBeCloseTo(1.5 - fraction);

    // The exact July median lands between the May and September ticks.
    const july = Date.UTC(2024, 6, 1) / 86_400_000;
    expect(computeAreaMedian(['2024-01', '2024-05', '2024-09', '2024-10', '2024-12'],
      [1, 0, 0, 0, 1], 'year_month', july)?.xCoord).toBe(1.5);
  });

  it('preserves the Other median badge and skips a series with no measurements', () => {
    const option = buildSeriesOption({ chartType: 'line', metric: 'count', xDim: 'iso_bucket' }, [
      { x_val: '250–400', series_val: 'Other', series_is_remainder: true, metric_val: 1, row_count: 1, x_median: 400 },
      { x_val: 'Unknown', series_val: 'Other', series_is_remainder: true, metric_val: 9, row_count: 9, x_median: 400 },
      { x_val: 'Unknown', series_val: 'A', metric_val: 20, row_count: 20, x_median: null },
    ], 'dark') as {
      series: Array<{ name: string; data: number[]; markLine?: { data: unknown[] } }>;
    };
    expect(option.series.slice(0, 2)).toMatchObject([{ name: 'A', data: [0, 20] }, { name: 'Other', data: [1, 9] }]);
    const markers = option.series.filter(s => s.markLine);
    expect(markers.map(s => s.name)).toEqual(['Other']);
    expect(markers[0].markLine?.data[0]).toMatchObject({
      xAxis: 0.5, label: { formatter: 'Median: ISO 400' },
    });
    // No measurement is different from precomputed charts with no median field.
    expect(computeAreaMedian(['250–400'], [1], 'iso_bucket', null)).toBeNull();
  });

  it('plots monthly average ISO without treating the ISO values as photo counts', () => {
    // Ten high-ISO photos in February used to pull the marker out of January.
    const chart = buildSeriesOption({ chartType: 'line', xDim: 'year_month', metric: 'avg_iso' }, [
      { x_val: '2025-01', series_val: 'Total', metric_val: 100, row_count: 1000 },
      { x_val: '2025-02', series_val: 'Total', metric_val: 6400, row_count: 10 },
    ], 'light');
    expect(chart.series).toMatchObject([{ data: [100, 6400] }]);
    expect(chart.xAxis).toMatchObject({ type: 'category' });
  });

  it('keeps camera median markers in place when counts become within-bucket percentages', () => {
    const rows: ExplorerRow[] = [
      { x_val: '250–400', series_val: 'A', metric_val: 10, row_count: 9, x_median: 400 },
      { x_val: '250–400', series_val: 'B', metric_val: 90, row_count: 81, x_median: 400 },
      { x_val: '500–800', series_val: 'A', metric_val: 100, row_count: 1, x_median: 400 },
    ];
    const markers = (metric: 'pct' | 'count') => {
      const data = metric === 'pct' ? rows : rows.map(r => ({ ...r, metric_val: r.row_count }));
      const option = buildSeriesOption({ chartType: 'area', metric, xDim: 'iso_bucket' }, data, 'light') as {
        series: Array<{ name: string; markLine?: { data: Array<{ xAxis: number }> } }>;
      };
      return option.series.flatMap(s => s.markLine ? [[s.name, s.markLine.data[0].xAxis]] : []);
    };
    const shares = markers('pct');
    expect(shares).toEqual(markers('count'));
    expect(shares.map(([name]) => name)).toEqual(['B', 'A']);
    expect(shares[1][1]).toBe(0.5);
  });

  it('displays exact numeric medians or interpolated numeric values for bucketed EXIF Area charts', () => {
    // Exact x_median supplied from DuckDB rows
    const focalRows: ExplorerRow[] = [
      { x_val: '15–24 mm', series_val: 'Total', metric_val: 20, row_count: 20, x_median: 35 },
      { x_val: '25–34 mm', series_val: 'Total', metric_val: 20, row_count: 20, x_median: 35 },
      { x_val: '35–49 mm', series_val: 'Total', metric_val: 40, row_count: 40, x_median: 35 },
      { x_val: '50–69 mm', series_val: 'Total', metric_val: 20, row_count: 20, x_median: 35 },
    ];
    const focalOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'focal_length_35mm_bucket' },
      focalRows,
      'dark'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { formatter: string } }> } }>;
    };
    expect(focalOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: 35 mm');

    const apertureRows: ExplorerRow[] = [
      { x_val: 'f/1.8–2.0', series_val: 'Total', metric_val: 30, row_count: 30, x_median: 2.8 },
      { x_val: 'f/2.2–2.8', series_val: 'Total', metric_val: 50, row_count: 50, x_median: 2.8 },
      { x_val: 'f/3.2–4.0', series_val: 'Total', metric_val: 20, row_count: 20, x_median: 2.8 },
    ];
    const apertureOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'aperture_bucket' },
      apertureRows,
      'light'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { formatter: string } }> } }>;
    };
    expect(apertureOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: f/2.8');

    const shutterRows: ExplorerRow[] = [
      { x_val: '>1/2000–1/500s', series_val: 'Total', metric_val: 20, row_count: 20, x_median: 0.005 },
      { x_val: '>1/500–1/125s', series_val: 'Total', metric_val: 60, row_count: 60, x_median: 0.005 },
      { x_val: '>1/125–1/30s', series_val: 'Total', metric_val: 20, row_count: 20, x_median: 0.005 },
    ];
    const shutterOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'shutter_bucket' },
      shutterRows,
      'dark'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { formatter: string } }> } }>;
    };
    expect(shutterOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: 1/200s');

    const isoRows: ExplorerRow[] = [
      { x_val: '125–200', series_val: 'Total', metric_val: 30, row_count: 30, x_median: 400 },
      { x_val: '250–400', series_val: 'Total', metric_val: 50, row_count: 50, x_median: 400 },
      { x_val: '500–800', series_val: 'Total', metric_val: 20, row_count: 20, x_median: 400 },
    ];
    const isoOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'iso_bucket' },
      isoRows,
      'dark'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { formatter: string } }> } }>;
    };
    expect(isoOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: ISO 400');

    // Open-ended bucket still displays exact numeric median when x_median is provided
    expect(
      computeAreaMedian(['301–400 mm', '400+ mm'], [10, 90], 'focal_length_35mm_bucket', 600)?.label
    ).toBe('600 mm');
    // Without x_median, open-ended bucket falls back gracefully to bucket label
    expect(
      computeAreaMedian(['301–400 mm', '400+ mm'], [10, 90], 'focal_length_35mm_bucket')?.label
    ).toBe('≈ 400+ mm');

    // Fallback interpolation when x_median is omitted
    const focalInterp = computeAreaMedian(
      ['25–34 mm', '35–49 mm', '50–69 mm'],
      [25, 50, 25],
      'focal_length_35mm_bucket'
    );
    // The midpoint of the 34.5–49.5 mm interval is 42 mm.
    expect(focalInterp?.label).toBe('≈ 42 mm');

    // Descending bucket order reverses interpolation fraction
    const focalDescInterp = computeAreaMedian(
      ['50–69 mm', '35–49 mm', '25–34 mm'],
      [20, 60, 20],
      'focal_length_35mm_bucket'
    );
    // half=50, cum=20 -> frac=(50-20)/60=0.5 -> t=1-0.5=0.5 -> 42 mm
    expect(focalDescInterp?.label).toBe('≈ 42 mm');
    const focalDescSkewed = computeAreaMedian(
      ['50–69 mm', '35–49 mm', '25–34 mm'],
      [10, 80, 10],
      'focal_length_35mm_bucket'
    );
    // half=50, cum=10 -> frac=0.5; check non-0.5 frac:
    const focalDescAsym = computeAreaMedian(
      ['50–69 mm', '35–49 mm', '25–34 mm'],
      [10, 40, 50],
      'focal_length_35mm_bucket'
    );
    // A tie between adjacent buckets gives their common boundary.
    expect(focalDescAsym?.label).toBe('≈ 34.5 mm');
    expect(focalDescSkewed?.label).toBe('≈ 42 mm');

    const apertureInterp = computeAreaMedian(
      ['f/1.8–2.0', 'f/2.2–2.8', 'f/3.2–4.0'],
      [25, 50, 25],
      'aperture_bucket'
    );
    expect(apertureInterp?.label).toBe('≈ f/2.5');

    const shutterInterp = computeAreaMedian(
      ['>1/2000–1/500s', '>1/500–1/125s', '>1/125–1/30s'],
      [25, 50, 25],
      'shutter_bucket'
    );
    expect(shutterInterp?.label).toBe('≈ 1/250s');

    const isoInterp = computeAreaMedian(
      ['125–200', '250–400', '500–800'],
      [25, 50, 25],
      'iso_bucket'
    );
    expect(isoInterp?.label).toBe('≈ ISO 283');
  });

  it('omits Area medians for unordered or metric-sorted series, treats Unrated as 0 stars, and prevents hover blur flicker', () => {
    // Unordered nominal dimensions return null from computeAreaMedian and omit markLine in buildSeriesOption
    for (const dim of ['country', 'city', 'camera', 'camera_brand', 'lens', 'keyword'] as const) {
      expect(computeAreaMedian(['A', 'B', 'C'], [10, 50, 40], dim)).toBeNull();

      const rows: ExplorerRow[] = [
        { x_val: 'Alpha', series_val: 'Total', metric_val: 50, row_count: 50 },
        { x_val: 'Beta', series_val: 'Total', metric_val: 30, row_count: 30 },
        { x_val: 'Gamma', series_val: 'Total', metric_val: 20, row_count: 20 },
      ];
      const opt = buildSeriesOption(
        { chartType: 'area', metric: 'count', xDim: dim, sortOrder: 'dim_asc' },
        rows,
        'dark'
      ) as {
        grid: { top: number };
        xAxis: unknown;
        series: Array<{ emphasis?: unknown; markLine?: unknown }>;
      };
      expect(Array.isArray(opt.xAxis)).toBe(false);
      expect(opt.grid.top).toBe(18);
      expect(opt.series).toHaveLength(1);
      expect(opt.series[0].markLine).toBeUndefined();
      expect(opt.series[0].emphasis).toBeUndefined();
    }

    // Metric-sorted Area charts suppress medians even on ordered dimensions
    const hourRows: ExplorerRow[] = [
      { x_val: '16:00', series_val: 'Total', metric_val: 60, row_count: 60 },
      { x_val: '12:00', series_val: 'Total', metric_val: 30, row_count: 30 },
      { x_val: '08:00', series_val: 'Total', metric_val: 10, row_count: 10 },
    ];
    for (const sortOrder of ['metric_desc', 'metric_asc'] as const) {
      const sortedOpt = buildSeriesOption(
        { chartType: 'area', metric: 'count', xDim: 'hour', sortOrder },
        hourRows,
        'dark'
      ) as {
        grid: { top: number };
        xAxis: unknown;
        series: Array<{ markLine?: unknown }>;
      };
      expect(Array.isArray(sortedOpt.xAxis)).toBe(false);
      expect(sortedOpt.grid.top).toBe(18);
      expect(sortedOpt.series).toHaveLength(1);
      expect(sortedOpt.series[0].markLine).toBeUndefined();
    }

    const focalRows: ExplorerRow[] = [
      { x_val: '35–49 mm', series_val: 'Total', metric_val: 60, row_count: 60, x_median: 40 },
      { x_val: '25–34 mm', series_val: 'Total', metric_val: 40, row_count: 40, x_median: 40 },
    ];
    const focalMetricSorted = buildSeriesOption(
      {
        chartType: 'area',
        metric: 'count',
        xDim: 'focal_length_35mm_bucket',
        sortOrder: 'metric_desc',
      },
      focalRows,
      'light'
    ) as {
      xAxis: unknown;
      series: Array<{ markLine?: unknown }>;
    };
    expect(Array.isArray(focalMetricSorted.xAxis)).toBe(false);
    expect(focalMetricSorted.series).toHaveLength(1);
    expect(focalMetricSorted.series[0].markLine).toBeUndefined();

    // Star Rating treats Unrated as 0 ★ and formats ties cleanly
    const unratedHeavy = computeAreaMedian(
      ['Unrated', '1 ★', '2 ★', '3 ★', '4 ★', '5 ★'],
      [70, 10, 5, 5, 5, 5],
      'rating'
    );
    expect(unratedHeavy).not.toBeNull();
    expect(unratedHeavy!.label).toBe('0 ★');

    const unratedTie = computeAreaMedian(
      ['Unrated', '1 ★', '2 ★'],
      [50, 50, 0],
      'rating'
    );
    expect(unratedTie).not.toBeNull();
    expect(unratedTie!.label).toBe('0.5 ★');

    const ratedOpt = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'rating', sortOrder: 'dim_asc' },
      [
        { x_val: 'Unrated', series_val: 'Total', metric_val: 20, row_count: 20 },
        { x_val: '1 ★', series_val: 'Total', metric_val: 10, row_count: 10 },
        { x_val: '2 ★', series_val: 'Total', metric_val: 10, row_count: 10 },
        { x_val: '3 ★', series_val: 'Total', metric_val: 40, row_count: 40 },
        { x_val: '4 ★', series_val: 'Total', metric_val: 10, row_count: 10 },
        { x_val: '5 ★', series_val: 'Total', metric_val: 10, row_count: 10 },
      ],
      'dark'
    ) as {
      series: Array<{
        emphasis?: unknown;
        markLine?: {
          blur?: { lineStyle?: { opacity?: number }; label?: { opacity?: number } };
          data: Array<{
            blur?: { lineStyle?: { opacity?: number }; label?: { opacity?: number } };
            label: { formatter: string };
          }>;
        };
      }>;
    };
    expect(ratedOpt.series[0].emphasis).toBeUndefined();
    expect(ratedOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: 3 ★');
    expect(ratedOpt.series[1].markLine?.blur).toEqual({
      lineStyle: { opacity: 1 },
      label: { opacity: 1 },
    });
    expect(ratedOpt.series[1].markLine?.data[0].blur).toEqual({
      lineStyle: { opacity: 1 },
      label: { opacity: 1 },
    });

    // Multi-series Area keeps emphasis focus on data series while idling median badges hidden
    const multiAreaRaw = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'month', sortOrder: 'dim_asc' },
      [
        { x_val: 'Jan', series_val: 'Sony A7 IV', metric_val: 50, row_count: 50 },
        { x_val: 'Feb', series_val: 'Sony A7 IV', metric_val: 20, row_count: 20 },
        { x_val: 'Jan', series_val: 'Leica Q3', metric_val: 10, row_count: 10 },
        { x_val: 'Feb', series_val: 'Leica Q3', metric_val: 40, row_count: 40 },
      ],
      'dark'
    );
    expect(hasSeriesMedians(multiAreaRaw)).toBe(true);
    const multiAreaOpt = multiAreaRaw as {
      series: Array<{
        emphasis?: { focus?: string; lineStyle?: { width?: string } };
        triggerEvent?: boolean;
        markLine?: {
          blur?: { lineStyle?: { opacity?: number }; label?: { opacity?: number } };
          data: Array<{
            blur?: { lineStyle?: { opacity?: number }; label?: { opacity?: number } };
          }>;
        };
      }>;
    };
    expect(multiAreaOpt.series[0].emphasis).toEqual({ focus: 'series', lineStyle: { width: 'bolder' } });
    expect(multiAreaOpt.series[1].emphasis).toEqual({ focus: 'series', lineStyle: { width: 'bolder' } });
    expect(multiAreaOpt.series[0].triggerEvent).toBe(true);
    expect(multiAreaOpt.series[1].triggerEvent).toBe(true);
    expect(multiAreaOpt.series[2].markLine?.blur).toEqual({
      lineStyle: { opacity: 1 },
      label: { opacity: 0 },
    });
    expect(multiAreaOpt.series[2].markLine?.data[0].blur).toEqual({
      lineStyle: { opacity: 1 },
      label: { opacity: 0 },
    });
  });

  it('displays YYYY-MM-DD dates for Year and Year-Month Area charts including cumulative photo counts', () => {
    const MS_PER_DAY = 86_400_000;
    const medianEpochDay = Date.UTC(2017, 6, 15) / MS_PER_DAY; // 2017-07-15

    const cumYearRows: ExplorerRow[] = [
      { x_val: '2016', series_val: 'Total', metric_val: 40, row_count: 40, x_median: medianEpochDay },
      { x_val: '2017', series_val: 'Total', metric_val: 90, row_count: 50, x_median: medianEpochDay },
      { x_val: '2018', series_val: 'Total', metric_val: 100, row_count: 10, x_median: medianEpochDay },
    ];
    const cumYearOpt = buildSeriesOption(
      { chartType: 'area', metric: 'cumulative', xDim: 'year', sortOrder: 'dim_asc' },
      cumYearRows,
      'dark'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { formatter: string } }> } }>;
    };
    expect(cumYearOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: 2017-07-15');

    // Exact pre-1970 negative epoch day is still honored
    const pre1970EpochDay = Date.UTC(1969, 11, 20) / MS_PER_DAY; // 1969-12-20
    expect(
      computeAreaMedian(['1969', '1970'], [80, 20], 'year', pre1970EpochDay)?.label
    ).toBe('1969-12-20');

    // Year-Month exact x_median
    const ymRows: ExplorerRow[] = [
      { x_val: '2017-06', series_val: 'Total', metric_val: 30, row_count: 30, x_median: medianEpochDay },
      { x_val: '2017-07', series_val: 'Total', metric_val: 50, row_count: 20, x_median: medianEpochDay },
      { x_val: '2017-08', series_val: 'Total', metric_val: 70, row_count: 20, x_median: medianEpochDay },
    ];
    const ymOpt = buildSeriesOption(
      { chartType: 'area', metric: 'cumulative', xDim: 'year_month', sortOrder: 'dim_asc' },
      ymRows,
      'light'
    ) as {
      series: Array<{ markLine?: { data: Array<{ label: { formatter: string } }> } }>;
    };
    expect(ymOpt.series[1].markLine?.data[0].label.formatter).toBe('Median: 2017-07-15');

    // Fallback calendar interpolation when x_median is omitted (ascending & descending)
    const yearAscInterp = computeAreaMedian(['2023', '2024', '2025'], [25, 50, 25], 'year');
    // half=50, cum=25 -> frac=0.5 in 2024 (366 days) -> offset 183 -> 2024-07-02
    expect(yearAscInterp?.label).toBe('≈ 2024-07-02');

    const yearDescInterp = computeAreaMedian(['2025', '2024', '2023'], [10, 80, 10], 'year');
    expect(yearDescInterp?.label).toBe('≈ 2024-07-02');

    const ymLeapInterp = computeAreaMedian(
      ['2020-01', '2020-02', '2020-03'],
      [25, 50, 25],
      'year_month'
    );
    // half=50, cum=25 -> frac=0.5 in 2020-02 (29 days) -> offset 14 -> 2020-02-15
    expect(ymLeapInterp?.label).toBe('≈ 2020-02-15');
  });

  it('derives accessible series-linked median colors and draws dotted per-series medians (up to 10) on Line and Area charts', () => {
    const dark = getThemeColors('dark');
    const light = getThemeColors('light');

    for (const c of dark.palette) {
      const lineColor = deriveSeriesMedianColor(c, 'dark');
      const labelColor = deriveSeriesMedianLabelColor(c, 'dark');
      expect(lineColor.toLowerCase()).not.toBe(c.toLowerCase());
      expect(contrastRatio(labelColor, dark.tooltipBg)).toBeGreaterThanOrEqual(4.5);
    }
    for (const c of light.palette) {
      const lineColor = deriveSeriesMedianColor(c, 'light');
      const labelColor = deriveSeriesMedianLabelColor(c, 'light');
      expect(lineColor.toLowerCase()).not.toBe(c.toLowerCase());
      expect(contrastRatio(labelColor, light.tooltipBg)).toBeGreaterThanOrEqual(4.5);
    }

    const multiFocalRows: ExplorerRow[] = [
      { x_val: '25–34 mm', series_val: 'Sony A7 IV', metric_val: 70, row_count: 70, x_median: 28 },
      { x_val: '35–49 mm', series_val: 'Sony A7 IV', metric_val: 30, row_count: 30, x_median: 28 },
      { x_val: '25–34 mm', series_val: 'Leica Q3', metric_val: 20, row_count: 20, x_median: 42 },
      { x_val: '35–49 mm', series_val: 'Leica Q3', metric_val: 80, row_count: 80, x_median: 42 },
    ];

    const singleHourRaw = buildSeriesOption(
      { chartType: 'area', metric: 'count', xDim: 'hour', sortOrder: 'dim_asc' },
      [
        { x_val: '12:00', series_val: 'Total', metric_val: 50, row_count: 50, x_median: 46800 },
        { x_val: '13:00', series_val: 'Total', metric_val: 50, row_count: 50 },
      ],
      'dark'
    );
    const singleMedianSeries = (singleHourRaw as {
      series: Array<{ silent?: boolean; markLine?: { silent?: boolean } }>;
    }).series[1];
    expect(singleMedianSeries.silent).toBe(true);
    expect(singleMedianSeries.markLine?.silent).toBe(true);
    expect(hasSeriesMedians(singleHourRaw)).toBe(true);
    expect(singleHourRaw.series).toMatchObject([
      { triggerEvent: true },
      { markLine: { data: [{ lineStyle: { opacity: 1 }, label: { show: true } }] } },
    ]);
    expect(buildActiveMedianPatch(singleHourRaw, null)?.series).toMatchObject([
      { markLine: { data: [{ label: { show: true, formatter: 'Median: 13:00' } }] } },
    ]);

    for (const chartType of ['line', 'area'] as const) {
      const rawOpt = buildSeriesOption(
        { chartType, metric: 'count', xDim: 'focal_length_35mm_bucket', sortOrder: 'dim_asc' },
        multiFocalRows,
        'dark'
      );
      expect(hasSeriesMedians(rawOpt)).toBe(true);
      const opt = rawOpt as {
        grid: { top: number };
        xAxis: unknown[];
        series: Array<{
          id?: string;
          name: string;
          xAxisIndex?: number;
          silent?: boolean;
          tooltip?: { show?: boolean };
          emphasis?: { disabled?: boolean };
          triggerEvent?: boolean;
          markLine?: {
            silent?: boolean;
            z?: number;
            tooltip?: { show?: boolean };
            emphasis?: { disabled?: boolean };
            blur?: { lineStyle?: { opacity?: number }; label?: { opacity?: number } };
            data: Array<{
              emphasis?: { disabled?: boolean };
              lineStyle: { color: string; type: string; opacity?: number };
              label: { formatter: string; color: string; show: boolean; opacity?: number };
              blur?: { lineStyle?: { opacity?: number }; label?: { opacity?: number } };
            }>;
          };
        }>;
      };

      expect(Array.isArray(opt.xAxis)).toBe(true);
      expect(opt.xAxis).toHaveLength(2);
      expect(opt.grid.top).toBe(30);
      expect(opt.series).toHaveLength(4);
      expect(opt.series[0].triggerEvent).toBe(true);
      expect(opt.series[1].triggerEvent).toBe(true);
      expect(extractLegendNames(rawOpt)).toEqual(['Sony A7 IV', 'Leica Q3']);
      expect(extractLegendNames(resolveResponsiveLegend(rawOpt, 600).option)).toEqual([
        'Sony A7 IV',
        'Leica Q3',
      ]);

      const helper0 = opt.series[2];
      const helper1 = opt.series[3];
      expect(helper0.id).toBe(`${MEDIAN_SERIES_ID_PREFIX}Sony A7 IV`);
      expect(helper1.id).toBe(`${MEDIAN_SERIES_ID_PREFIX}Leica Q3`);
      expect(helper0.name).toBe('Sony A7 IV');
      expect(helper1.name).toBe('Leica Q3');
      expect(helper0.xAxisIndex).toBe(1);
      expect(helper1.xAxisIndex).toBe(1);
      expect(helper0.silent).toBe(true);
      expect(helper1.silent).toBe(true);
      expect(helper0.tooltip).toEqual({ show: false });
      expect(helper0.emphasis).toEqual({ disabled: true });
      expect(helper0.markLine?.silent).toBe(true);
      expect(helper0.markLine?.tooltip).toEqual({ show: false });
      expect(helper0.markLine?.emphasis).toEqual({ disabled: true });
      expect(helper0.markLine?.data[0].emphasis).toEqual({ disabled: true });

      expect(helper0.markLine?.data[0].lineStyle).toMatchObject({
        color: deriveSeriesMedianColor(dark.palette[0], 'dark'),
        type: 'dotted',
        opacity: 1,
      });
      expect(helper0.markLine?.data[0].label).toMatchObject({
        formatter: 'Median: 28 mm',
        show: false,
        opacity: 0,
      });
      expect(helper1.markLine?.data[0].lineStyle).toMatchObject({
        color: deriveSeriesMedianColor(dark.palette[1], 'dark'),
        type: 'dotted',
        opacity: 1,
      });
      expect(helper1.markLine?.data[0].label).toMatchObject({
        formatter: 'Median: 42 mm',
        show: false,
        opacity: 0,
      });
      expect(helper0.markLine?.blur).toEqual({
        lineStyle: { opacity: 1 },
        label: { opacity: 0 },
      });
      expect(helper1.markLine?.data[0].blur).toEqual({
        lineStyle: { opacity: 1 },
        label: { opacity: 0 },
      });

      // Activating Sony A7 IV reveals only its badge and fades Leica Q3's median line to 0.1
      const activePatch = buildActiveMedianPatch(rawOpt, 'Sony A7 IV') as {
        series: Array<{
          id: string;
          markLine: {
            z: number;
            blur: { lineStyle: { opacity: number }; label: { opacity: number } };
            data: Array<{
              lineStyle: { opacity: number };
              label: { show: boolean; opacity: number; formatter: string };
              blur: { lineStyle: { opacity: number }; label: { opacity: number } };
            }>;
          };
        }>;
      };
      expect(activePatch.series).toHaveLength(2);
      expect(activePatch.series[0].id).toBe(`${MEDIAN_SERIES_ID_PREFIX}Sony A7 IV`);
      expect(activePatch.series[0].markLine.z).toBe(12);
      expect(activePatch.series[0].markLine.data[0].lineStyle.opacity).toBe(1);
      expect(activePatch.series[0].markLine.data[0].label).toMatchObject({
        show: true,
        opacity: 1,
        formatter: 'Median: 28 mm',
        fontWeight: 'normal',
      });
      expect(activePatch.series[0].markLine.blur).toEqual({
        lineStyle: { opacity: 1 },
        label: { opacity: 1 },
      });
      expect(activePatch.series[1].id).toBe(`${MEDIAN_SERIES_ID_PREFIX}Leica Q3`);
      expect(activePatch.series[1].markLine.z).toBe(6);
      expect(activePatch.series[1].markLine.data[0].lineStyle.opacity).toBe(0.1);
      expect(activePatch.series[1].markLine.data[0].label).toMatchObject({
        show: false,
        opacity: 0,
      });
      expect(activePatch.series[1].markLine.blur).toEqual({
        lineStyle: { opacity: 0.1 },
        label: { opacity: 0 },
      });

      // Clearing active series restores all lines to opacity 1 and hides all badges
      const resetPatch = buildActiveMedianPatch(rawOpt, null) as {
        series: Array<{
          markLine: {
            z: number;
            data: Array<{ lineStyle: { opacity: number }; label: { show: boolean; opacity: number } }>;
          };
        }>;
      };
      for (const s of resetPatch.series) {
        expect(s.markLine.z).toBe(6);
        expect(s.markLine.data[0].lineStyle.opacity).toBe(1);
        expect(s.markLine.data[0].label.show).toBe(false);
        expect(s.markLine.data[0].label.opacity).toBe(0);
      }
    }

    // Cap at MAX_MULTI_SERIES_MEDIANS (10), prioritizing top-volume non-'Other' series,
    // hiding all badges when idle, and fading all medians when an uncapped series is active
    const manySeriesRows: ExplorerRow[] = [];
    for (let s = 1; s <= 12; s++) {
      const weight = 130 - s * 5;
      manySeriesRows.push({
        x_val: '2022',
        series_val: `Cam ${s}`,
        metric_val: weight,
        row_count: weight,
      });
      manySeriesRows.push({
        x_val: '2023',
        series_val: `Cam ${s}`,
        metric_val: weight,
        row_count: weight,
      });
    }
    manySeriesRows.push({ x_val: '2022', series_val: 'Other', series_is_remainder: true, metric_val: 500, row_count: 500 });
    manySeriesRows.push({ x_val: '2023', series_val: 'Other', series_is_remainder: true, metric_val: 500, row_count: 500 });

    const cappedRaw = buildSeriesOption(
      { chartType: 'line', metric: 'count', xDim: 'year', sortOrder: 'dim_asc' },
      manySeriesRows,
      'light',
      600
    );
    const cappedOpt = cappedRaw as {
      grid: { top: number };
      series: Array<{
        name: string;
        markLine?: {
          data: Array<{
            label: { show: boolean };
          }>;
        };
      }>;
    };

    const dataSeries = cappedOpt.series.filter((s) => !s.markLine);
    const medianSeries = cappedOpt.series.filter((s) => Boolean(s.markLine));
    expect(dataSeries).toHaveLength(13);
    expect(medianSeries).toHaveLength(MAX_MULTI_SERIES_MEDIANS);
    expect(medianSeries.some((s) => s.name === 'Other')).toBe(false);
    expect(medianSeries.map((s) => s.name)).toEqual(
      Array.from({ length: 10 }, (_, i) => `Cam ${i + 1}`)
    );
    expect(cappedOpt.grid.top).toBe(30);
    expect(medianSeries.every((s) => s.markLine!.data[0].label.show === false)).toBe(true);

    const cam1ActivePatch = buildActiveMedianPatch(cappedRaw, 'Cam 1') as {
      series: Array<{
        id: string;
        markLine: {
          data: Array<{ lineStyle: { opacity: number }; label: { show: boolean; opacity: number } }>;
        };
      }>;
    };
    expect(cam1ActivePatch.series[0].markLine.data[0].lineStyle.opacity).toBe(1);
    expect(cam1ActivePatch.series[0].markLine.data[0].label).toMatchObject({ show: true, opacity: 1 });
    for (const s of cam1ActivePatch.series.slice(1)) {
      expect(s.markLine.data[0].lineStyle.opacity).toBe(0.1);
      expect(s.markLine.data[0].label).toMatchObject({ show: false, opacity: 0 });
    }

    const cam11ActivePatch = buildActiveMedianPatch(cappedRaw, 'Cam 11') as {
      series: Array<{
        markLine: {
          data: Array<{ lineStyle: { opacity: number }; label: { show: boolean; opacity: number } }>;
        };
      }>;
    };
    for (const s of cam11ActivePatch.series) {
      expect(s.markLine.data[0].lineStyle.opacity).toBe(0.1);
      expect(s.markLine.data[0].label).toMatchObject({ show: false, opacity: 0 });
    }
  });

  it('fades non-active legend items on multi-series charts across 1-row and 2-row layouts', () => {
    const singleBar = buildSeriesOption(
      { chartType: 'bar', metric: 'count', xDim: 'year' },
      [
        { x_val: '2023', series_val: 'Total', metric_val: 10, row_count: 10 },
        { x_val: '2024', series_val: 'Total', metric_val: 20, row_count: 20 },
      ],
      'dark'
    );
    expect(hasInteractiveSeriesLegend(singleBar)).toBe(false);
    expect(buildActiveLegendPatch(singleBar, 640, 0, 'Total')).toBeNull();

    const pieChart = buildSeriesOption(
      { chartType: 'pie', metric: 'count', xDim: 'camera' },
      [
        { x_val: 'Sony A7 IV', series_val: 'Total', metric_val: 50, row_count: 50 },
        { x_val: 'Leica Q3', series_val: 'Total', metric_val: 30, row_count: 30 },
      ],
      'dark'
    );
    expect(hasInteractiveSeriesLegend(pieChart)).toBe(false);
    expect(buildActiveLegendPatch(pieChart, 640, 0, 'Sony A7 IV')).toBeNull();

    const multiBar = buildSeriesOption(
      { chartType: 'stacked_bar', metric: 'count', xDim: 'year' },
      [
        { x_val: '2023', series_val: 'Sony A7 IV', metric_val: 40, row_count: 40 },
        { x_val: '2023', series_val: 'Leica Q3', metric_val: 20, row_count: 20 },
        { x_val: '2024', series_val: 'Ricoh GR III', metric_val: 15, row_count: 15 },
      ],
      'dark'
    );
    expect(hasInteractiveSeriesLegend(multiBar)).toBe(true);

    // Wide container -> single-row legend object
    const oneRowPatch = buildActiveLegendPatch(
      multiBar,
      900,
      0,
      'Leica Q3',
      { 'Ricoh GR III': false }
    ) as {
      legend: {
        data: Array<{
          name: string;
          itemStyle: { opacity: number };
          lineStyle: { opacity: number };
          textStyle: { opacity: number };
        }>;
        selected?: Record<string, boolean>;
      };
    };
    expect(Array.isArray(oneRowPatch.legend)).toBe(false);
    expect(oneRowPatch.legend.selected).toEqual({ 'Ricoh GR III': false });
    expect(oneRowPatch.legend.data).toEqual([
      {
        name: 'Sony A7 IV',
        itemStyle: { opacity: 0.25 },
        lineStyle: { opacity: 0.25 },
        textStyle: { opacity: 0.25 },
      },
      {
        name: 'Leica Q3',
        itemStyle: { opacity: 1 },
        lineStyle: { opacity: 1 },
        textStyle: { opacity: 1 },
      },
      {
        name: 'Ricoh GR III',
        itemStyle: { opacity: 0.25 },
        lineStyle: { opacity: 0.25 },
        textStyle: { opacity: 0.25 },
      },
    ]);

    // Clearing restores plain string legend items
    const clearedOneRow = buildActiveLegendPatch(multiBar, 900, 0, null) as {
      legend: { data: string[] };
    };
    expect(clearedOneRow.legend.data).toEqual(['Sony A7 IV', 'Leica Q3', 'Ricoh GR III']);

    // Narrow container -> 2-row legend array `[row0, row1]`
    const twoRowPatch = buildActiveLegendPatch(multiBar, 240, 0, 'Sony A7 IV') as {
      legend: Array<{
        data: Array<{
          name: string;
          itemStyle: { opacity: number };
          lineStyle: { opacity: number };
          textStyle: { opacity: number };
        }>;
      }>;
    };
    expect(Array.isArray(twoRowPatch.legend)).toBe(true);
    expect(twoRowPatch.legend).toHaveLength(2);
    const flatItems = twoRowPatch.legend.flatMap((row) => row.data);
    expect(flatItems.find((item) => item.name === 'Sony A7 IV')?.textStyle.opacity).toBe(1);
    expect(flatItems.find((item) => item.name === 'Leica Q3')?.textStyle.opacity).toBe(0.25);
    expect(flatItems.find((item) => item.name === 'Ricoh GR III')?.lineStyle.opacity).toBe(0.25);
  });

  it('sorts multi-series chart series and legends descending by frequency while keeping Other last', () => {
    const rows: ExplorerRow[] = [
      { x_val: '2022', series_val: 'Small Cam', metric_val: 10, row_count: 10 },
      { x_val: '2022', series_val: 'Other', series_is_remainder: true, metric_val: 200, row_count: 200 },
      { x_val: '2023', series_val: 'Tie A', metric_val: 25, row_count: 25 },
      { x_val: '2023', series_val: 'Tie B', metric_val: 25, row_count: 25 },
      { x_val: '2024', series_val: 'Main Cam', metric_val: 90, row_count: 90 },
      { x_val: '2024', series_val: 'Small Cam', metric_val: 5, row_count: 5 },
    ];
    const expectedOrder = ['Main Cam', 'Tie A', 'Tie B', 'Small Cam', 'Other'];

    for (const chartType of [
      'stacked_bar',
      'stacked_bar_100',
      'bar',
      'hbar',
      'stacked_hbar',
      'stacked_hbar_100',
    ] as const) {
      const opt = buildSeriesOption({ chartType, metric: 'count' }, rows, 'dark') as {
        series: Array<{ name: string }>;
      };
      expect(opt.series.map((s) => s.name)).toEqual(expectedOrder);
      expect(extractLegendNames(opt)).toEqual(expectedOrder);
    }

    // Falls back to finite positive metric_val totals when all row_count values are 0
    const metricOnlyRows: ExplorerRow[] = [
      { x_val: '2023', series_val: 'Low', metric_val: 12, row_count: 0 },
      { x_val: '2024', series_val: 'High', metric_val: 80, row_count: 0 },
      { x_val: '2024', series_val: 'Other', series_is_remainder: true, metric_val: 500, row_count: 0 },
      { x_val: '2024', series_val: 'Mid', metric_val: 40, row_count: 0 },
    ];
    const metricOnlyOpt = buildSeriesOption(
      { chartType: 'bar', metric: 'avg_iso' },
      metricOnlyRows,
      'light'
    );
    expect(extractLegendNames(metricOnlyOpt)).toEqual(['High', 'Mid', 'Low', 'Other']);

    // Line and area charts also sort descending by frequency while keeping Other last
    for (const chartType of ['line', 'area'] as const) {
      const rawOpt = buildSeriesOption({ chartType, metric: 'count' }, rows, 'dark');
      const opt = rawOpt as {
        series: Array<{ name: string; markLine?: unknown }>;
      };
      const dataSeries = opt.series.filter((s) => !s.markLine);
      expect(dataSeries.map((s) => s.name)).toEqual(expectedOrder);
      expect(extractLegendNames(rawOpt)).toEqual(expectedOrder);
    }
  });

  it('orders capture-year stacks numerically, preserving colours through a filter change', () => {
    const resolve = createSeriesColorResolver();
    const rows: ExplorerRow[] = [
      { x_val: 'travel', series_val: 'Other', series_is_remainder: true, metric_val: 90, row_count: 90 },
      { x_val: 'travel', series_val: '2001', metric_val: 70, row_count: 70 },
      { x_val: 'travel', series_val: 'Unknown', metric_val: 40, row_count: 40 },
      { x_val: 'travel', series_val: '99', metric_val: 10, row_count: 10 },
    ];
    const option = (visible: ExplorerRow[]) => resolve(buildSeriesOption(
      { chartType: 'stacked_hbar', metric: 'count', xDim: 'keyword', breakdownDim: 'year' },
      visible, 'light'
    ));
    const all = option(rows);
    expect(extractLegendNames(all)).toEqual(['99', '2001', 'Unknown', 'Other']);
    expect(all.series).toMatchObject([
      { name: '99', data: [10] }, { name: '2001', data: [70] },
      { name: 'Unknown', data: [40] }, { name: 'Other', data: [90] },
    ]);

    const filtered = option(rows.filter(row => row.series_val !== '99'));
    expect(extractLegendNames(filtered)).toEqual(['2001', 'Unknown', 'Other']);
    expect(filtered.color).toEqual(CHART_PALETTE_LIGHT.slice(1, 4));
  });

  it.each([
    ['year_month', '2024-12', '2025-01'],
    ['month', 'Feb', 'Aug'],
    ['day_of_week', 'Mon', 'Sun'],
    ['hour', '07:00', '15:00'],
    ['focal_length_bucket', '35–49 mm', '100–150 mm'],
    ['lens_focal_class', 'Wide (24–<35mm)', 'Portrait (70–<135mm)'],
    ['lens_focal_coverage', 'Standard (35–<70mm)', 'Super-Telephoto (300mm+)'],
    ['lens_speed_class', 'Fast (≤f/1.8)', 'Slow (>f/4)'],
    ['aperture_bucket', 'f/6.3–8.0', 'f/9–11'],
    ['aperture_35mm_bucket', 'f/9–11', 'f/13–16'],
    ['iso_bucket', '500–800', '1000–1600'],
    ['shutter_bucket', '>1/2000–1/500s', '>1/4–1s'],
  ] as const)('orders %s breakdowns by their time or measurement', (breakdownDim, earlier, later) => {
    const rows: ExplorerRow[] = [
      { x_val: 'Camera', series_val: 'Other', series_is_remainder: true, metric_val: 90, row_count: 90 },
      { x_val: 'Camera', series_val: later, metric_val: 50, row_count: 50 },
      { x_val: 'Camera', series_val: 'Unknown', metric_val: 30, row_count: 30 },
      { x_val: 'Camera', series_val: earlier, metric_val: 10, row_count: 10 },
    ];
    const option = buildSeriesOption({ chartType: 'bar', xDim: 'camera', breakdownDim, metric: 'count' }, rows, 'light');
    expect(extractLegendNames(option)).toEqual([earlier, later, 'Unknown', 'Other']);
  });

  it.each([undefined, 'frequency'] as const)('keeps %s camera order consistent in every stack and tooltip', seriesOrder => {
    const rows: ExplorerRow[] = [
      { x_val: '2025', series_val: 'A', metric_val: 1, row_count: 1 },
      { x_val: '2025', series_val: 'B', metric_val: 10, row_count: 10 },
      { x_val: '2026', series_val: 'A', metric_val: 20, row_count: 20 },
    ];
    const option = buildSeriesOption({
      chartType: 'stacked_bar', metric: 'count', xDim: 'year', breakdownDim: 'camera', seriesOrder,
    }, rows, 'light');
    expect(extractLegendNames(option)).toEqual(['A', 'B']);
    const tooltip = option.tooltip as { formatter: (params: unknown) => string };
    const html = tooltip.formatter(rows.slice(0, 2).reverse().map(row => ({
      axisValue: row.x_val, seriesName: row.series_val, value: row.metric_val,
    })));
    expect(html.match(/>[AB]</g)).toEqual(['>A<', '>B<']);
  });

  it.each([
    [undefined, ['35–49 mm', '100–150 mm', 'Other', 'Unknown', 'Remaining ranges']],
    ['dim_asc', ['35–49 mm', '100–150 mm', 'Other', 'Unknown', 'Remaining ranges']],
    ['dim_desc', ['100–150 mm', '35–49 mm', 'Other', 'Unknown', 'Remaining ranges']],
    ['frequency', ['Other', '100–150 mm', 'Unknown', '35–49 mm', 'Remaining ranges']],
  ] as const)('applies %s focal-length order to the percent stack, legend and tooltip', (seriesOrder, order) => {
    const rows: ExplorerRow[] = [
      { x_val: 'Camera', series_val: '100–150 mm', metric_val: 30, row_count: 60 },
      { x_val: 'Camera', series_val: 'Remaining ranges', series_is_remainder: true, metric_val: 15, row_count: 30 },
      { x_val: 'Camera', series_val: 'Unknown', metric_val: 10, row_count: 20 },
      { x_val: 'Camera', series_val: '35–49 mm', metric_val: 5, row_count: 10 },
      { x_val: 'Camera', series_val: 'Other', metric_val: 40, row_count: 80 },
    ];
    const option = buildSeriesOption({
      chartType: 'stacked_hbar_100', metric: 'pct', xDim: 'camera', breakdownDim: 'focal_length_35mm_bucket', seriesOrder,
    }, rows, 'light');
    const percentages = new Map(rows.map(row => [row.series_val, row.metric_val]));
    expect(extractLegendNames(option)).toEqual(order);
    expect(option.series).toMatchObject(order.map(name => ({ name, data: [percentages.get(name)] })));

    const tooltip = option.tooltip as { formatter: (params: unknown) => string };
    const html = tooltip.formatter(rows.map(row => ({ axisValue: row.x_val, seriesName: row.series_val, value: row.metric_val })));
    expect(html.match(/35–49 mm|100–150 mm|Other|Unknown|Remaining ranges/g)).toEqual(order);
  });

  it.each([
    ['camera', 'Camera 2', 'Camera 10'],
    ['rating', 'Unrated', '2 ★'],
    ['crop_factor', '1.15×', '1.2×'],
    ['lens_focal_coverage', 'Ultra-Wide (<24mm)', 'Portrait (70–<135mm)'],
  ] as const)('uses natural labels for explicit %s breakdown ordering', (breakdownDim, earlier, later) => {
    const rows: ExplorerRow[] = [
      { x_val: 'Jan', series_val: later, metric_val: 40, row_count: 40 },
      { x_val: 'Jan', series_val: earlier, metric_val: 10, row_count: 10 },
    ];
    const config = { chartType: 'line', metric: 'count', xDim: 'month', breakdownDim } as const;
    const order = (seriesOrder: 'dim_asc' | 'dim_desc') =>
      extractLegendNames(buildSeriesOption({ ...config, seriesOrder }, rows, 'light'));
    expect(order('dim_asc')).toEqual([earlier, later]);
    expect(order('dim_desc')).toEqual([later, earlier]);
  });

  it.each([
    ['pick_label', ['Picked', 'Unflagged', 'Rejected']],
    ['edit_state', ['Adjusted', 'Reset', 'Untouched']],
    ['location_source', [
      'Included in Lightroom', 'GPS polygon match', 'GPS coastal estimate', 'Filled by LRStat', 'No Location Name',
    ]],
    ['process_version', ['9', '15.10', '15.4']],
  ] as const)('respects the primary dimension value order for a %s breakdown', (breakdownDim, labels) => {
    const rows = labels.map((series_val, i) => ({ x_val: '2025', series_val, metric_val: i + 1, row_count: i + 1 }));
    const config = { chartType: 'stacked_bar', metric: 'count', xDim: 'year', breakdownDim } as const;
    expect(extractLegendNames(buildSeriesOption({ ...config, seriesOrder: 'dim_asc' }, rows, 'light'))).toEqual(labels);
    expect(extractLegendNames(buildSeriesOption({ ...config, seriesOrder: 'dim_desc' }, rows, 'light'))).toEqual([...labels].reverse());
    expect(extractLegendNames(buildSeriesOption({ ...config, seriesOrder: 'frequency' }, rows, 'light')))
      .toEqual([...labels].reverse());
  });

  it.each(['UNKNOWN', 'Unknown', 'Video (extension unavailable)'])('keeps file format %s after names and before the generated remainder', missing => {
    const rows: ExplorerRow[] = [
      { x_val: '2025', series_val: missing, metric_val: 10, row_count: 10 },
      { x_val: '2025', series_val: 'Other', series_is_remainder: true, metric_val: 9, row_count: 9 },
      { x_val: '2025', series_val: 'X3F', metric_val: 5, row_count: 5 },
      { x_val: '2025', series_val: 'RAW', metric_val: 3, row_count: 3 },
    ];
    const config = { chartType: 'stacked_bar', metric: 'count', xDim: 'year', breakdownDim: 'file_format' } as const;
    expect(extractLegendNames(buildSeriesOption({ ...config, seriesOrder: 'dim_asc' }, rows, 'light')))
      .toEqual(['RAW', 'X3F', missing, 'Other']);
    expect(extractLegendNames(buildSeriesOption({ ...config, seriesOrder: 'dim_desc' }, rows, 'light')))
      .toEqual(['X3F', 'RAW', missing, 'Other']);
    expect(extractLegendNames(buildSeriesOption(config, rows, 'light')))
      .toEqual([missing, 'X3F', 'RAW', 'Other']);
  });

  it('scales recorded sizes on narrow horizontal axes without changing the MB values', () => {
    const config = { chartType: 'hbar', metric: 'total_file_size_mb', xDim: 'file_extension' } as const;
    const rows = [{ x_val: 'DNG', series_val: 'Total', metric_val: 210000, row_count: 3000 }];
    const chart = buildSeriesOption(config, rows, 'light', 320);
    expect(chart.xAxis).toMatchObject({ type: 'value', axisLabel: { hideOverlap: true } });
    const { formatter } = (chart.xAxis as { axisLabel: { formatter: (value: number) => string } }).axisLabel;
    expect([0, 0.25, 300, 210000, 2000000].map(formatter)).toEqual(['0', '250 kB', '300 MB', '210 GB', '2 TB']);
    expect(chart.series).toMatchObject([{ data: [210000] }]);
    const tooltip = chart.tooltip as { valueFormatter: (value: number | string) => string };
    expect(tooltip.valueFormatter(210000)).toBe('210 GB');
    expect(tooltip.valueFormatter('-')).toBe('—');
    const brokenDown = buildSeriesOption({ ...config, breakdownDim: 'year' }, [
      ...rows, { ...rows[0], series_val: '2024', metric_val: 2_000_000 },
    ], 'light');
    const { formatter: formatGroups } = brokenDown.tooltip as { formatter: (points: unknown) => string };
    expect(formatGroups([{ name: 'DNG', seriesName: '2024', value: 2_000_000 }])).toContain('2 TB');
  });

  it('formats recorded sizes in heatmaps and country maps while keeping raw scale values', () => {
    const row = { x_val: 'USA', y_val: '2026', series_val: 'Total', metric_val: 2_000_000, row_count: 3000 };
    const metric = 'total_file_size_mb';
    const heatmap = buildHeatmapEChartOption([row], 'light', undefined, undefined, 640, 'linear', metric);
    expect(heatmap.series).toMatchObject([{ data: [[0, 0, 2_000_000, 1]] }]);
    expect(heatmap.visualMap).toMatchObject({ text: ['2 TB', '0 B'] });
    const { formatter } = heatmap.tooltip as { formatter: (point: unknown) => string };
    expect(formatter({ value: [0, 0, 2_000_000], dataIndex: 0 })).toContain('2 TB');
    const map = buildCountryMapData({ chartType: 'world_map', metric }, [row], 'light');
    expect(map.entries[0].rawValue).toBe(2_000_000);
    expect(map.formatValue(2_000_000)).toBe('2 TB');
    expect(map.formatScale(1)).toBe('2 TB');
  });

  it('hides overlapping count ticks only on horizontal value axes', () => {
    const rows: ExplorerRow[] = [
      { x_val: 'travel', series_val: '2025', metric_val: 300, row_count: 300 },
    ];
    const base = { metric: 'count', xDim: 'keyword', breakdownDim: 'year' } as const;
    const horizontal = buildSeriesOption({ ...base, chartType: 'stacked_hbar' }, rows, 'light', 320);
    expect(horizontal.xAxis).toMatchObject({ type: 'value', minInterval: 1, axisLabel: { hideOverlap: true } });
    expect(horizontal.yAxis).not.toHaveProperty('axisLabel.hideOverlap');

    const vertical = buildSeriesOption({ ...base, chartType: 'stacked_bar' }, rows, 'light', 320);
    expect(vertical.yAxis).toMatchObject({ type: 'value', minInterval: 1, axisLabel: { hideOverlap: false } });
    expect(vertical.xAxis).not.toHaveProperty('axisLabel.hideOverlap');
  });

  it('uses an evenly spaced whole-count scale for horizontal colour label bars', () => {
    const chart = buildSeriesOption({ chartType: 'hbar', metric: 'count', xDim: 'color_label' }, [
      { x_val: 'Red', series_val: 'Total', metric_val: 2000, row_count: 2000 },
    ], 'dark', 320);
    expect(chart.xAxis).toMatchObject({ minInterval: 1, splitNumber: 3, axisLabel: { hideOverlap: false } });
  });

  it('retains all 24 clock hours around one populated shooting hour', () => {
    const chart = buildSeriesOption({ chartType: 'area', metric: 'count', xDim: 'hour', fillClockHours: true }, [
      { x_val: '14:00', series_val: 'Total', metric_val: 1, row_count: 1 },
    ], 'light');
    const axis = Array.isArray(chart.xAxis) ? chart.xAxis[0] : chart.xAxis;
    const labels = axis?.type === 'category' ? axis.data : undefined;
    expect(labels).toHaveLength(24);
    expect(labels?.[0]).toBe('00:00');
    expect(labels?.[23]).toBe('23:00');
    const series = Array.isArray(chart.series) ? chart.series[0] : chart.series;
    expect(series?.data).toEqual(Array.from({ length: 24 }, (_, i) => i === 14 ? 1 : 0));
  });

  it.each([['pick_rate', 'Pick rate'], ['rated_3_plus_rate', '3★+ rate']] as const)(
    'labels %s tooltips and does not curve percentage lines outside their values', (metric, name) => {
      const chart = buildSeriesOption({ chartType: 'line', metric, xDim: 'year' }, [
        { x_val: '2026', series_val: 'Total', metric_val: 29.52, row_count: 100 },
      ], 'dark');
      const { formatter } = chart.tooltip as { formatter: (event: unknown) => string };
      const html = formatter([{ axisValue: '2026', seriesName: 'Total', value: 29.52 }]);
      expect(html).toContain(`${name}</span>`);
      expect(html).toContain('29.52%');
      expect(html).not.toContain('>Total<');
      expect(chart.series).toMatchObject([{ smooth: undefined }]);
    },
  );

  it.each(['count', 'pct'] as const)('hides overlapping percentage ticks on a horizontal %s stack', metric => {
    const rows = [{ x_val: 'travel', series_val: '2025', metric_val: metric === 'count' ? 300 : 100, row_count: 300 }];
    const option = buildSeriesOption({ chartType: 'stacked_hbar_100', metric }, rows, 'light', 320);
    expect(option.xAxis).toMatchObject({ type: 'value', axisLabel: { hideOverlap: true } });
  });

  it.each(['stacked_bar', 'line'] as const)('keeps the highlighted %s row in the series list in chart order', chartType => {
    const names = Array.from({ length: 12 }, (_, index) => `Camera ${index + 1}`);
    const rows = names.map((series_val, index) => ({
      x_val: '2024', series_val, metric_val: index + 1, row_count: index + 1,
    }));
    const option = buildSeriesOption({
      chartType, metric: 'count', xDim: 'year', breakdownDim: 'camera', seriesOrder: 'dim_asc',
    }, rows, 'light');
    const { formatter } = buildActiveTooltipPatch(option, 'Camera 10')!.tooltip as {
      formatter: (params: unknown) => string;
    };
    const html = formatter(rows.map(row => ({
      axisValue: row.x_val, seriesName: row.series_val, value: row.metric_val,
    })).reverse());
    expect(html.match(/Camera \d+/g)).toEqual(names);
    expect(html).toContain('>2024</div><div data-tooltip-series role="region" tabindex="0" aria-label="Series values"');
    expect(html.indexOf('<div data-tooltip-series')).toBeLessThan(html.indexOf('<span data-active-series>Camera 10'));
    if (chartType === 'stacked_bar') {
      expect(html).toMatch(/<\/span><\/div><\/div><div [^>]*><span>Total<\/span>/);
    }
  });

  it('highlights the active series row in multi-series axis tooltips across themes', () => {
    const sampleParams = [
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Sony A7 IV', marker: '', value: 60 },
      { axisValueLabel: '2024', axisValue: '2024', seriesName: 'Leica Q3', marker: '', value: 40 },
    ];

    const multiRows: ExplorerRow[] = [
      { x_val: '2024', series_val: 'Sony A7 IV', metric_val: 60, row_count: 60 },
      { x_val: '2024', series_val: 'Leica Q3', metric_val: 40, row_count: 40 },
    ];

    for (const theme of ['dark', 'light'] as const) {
      const tc = getThemeColors(theme);
      const option = buildSeriesOption({ chartType: 'stacked_bar', metric: 'count', xDim: 'year' }, multiRows, theme);
      const tooltip = (name: string | null) => (buildActiveTooltipPatch(option, name)!.tooltip as {
        formatter: (params: unknown) => string;
      }).formatter(sampleParams);
      const activeHtml = tooltip('Leica Q3');
      const baseRowStyle =
        'display:flex;align-items:center;justify-content:space-between;gap:16px;line-height:1.5;border-radius:4px;padding:1px 6px;margin:0 -6px';
      expect(activeHtml).toContain(
        `<div style="${baseRowStyle};color:${tc.tooltipActiveText};background:${tc.tooltipActiveBg};box-shadow:inset 0 0 0 1px ${tc.tooltipActiveBorder}">`
      );
      expect(activeHtml).toContain(`<div style="${baseRowStyle};opacity:0.7">`);
      expect(activeHtml).toContain('font-weight:500">40<');
      expect(activeHtml).toContain('font-weight:500">60<');
      expect(activeHtml).not.toContain('font-weight:700;color:');
      expect(activeHtml).not.toContain('font-weight:700">40<');

      // null or absent activeSeriesName leaves all rows unhighlighted with identical geometry
      for (const inactiveName of [null, 'Missing Camera'] as const) {
        const plainHtml = tooltip(inactiveName);
        expect(plainHtml).toContain(`<div style="${baseRowStyle}">`);
        expect(plainHtml).not.toContain(tc.tooltipActiveBg);
        expect(plainHtml).not.toContain(tc.tooltipActiveBorder);
        expect(plainHtml).not.toContain('opacity:0.7');
        expect(plainHtml).toContain('font-weight:500">60<');
        expect(plainHtml).toContain('font-weight:500">40<');
      }
    }

    // All multi-series axis chart types support buildActiveTooltipPatch
    for (const chartType of [
      'stacked_bar',
      'stacked_bar_100',
      'bar',
      'hbar',
      'stacked_hbar',
      'stacked_hbar_100',
      'line',
      'area',
    ] as const) {
      const opt = buildSeriesOption({ chartType, metric: 'count' }, multiRows, 'dark');
      const patch = buildActiveTooltipPatch(opt, 'Sony A7 IV') as {
        tooltip: { formatter: (params: unknown) => string };
      } | null;
      expect(patch).not.toBeNull();
      const dark = getThemeColors('dark');
      const html = patch!.tooltip.formatter(sampleParams);
      expect(html).toContain(dark.tooltipActiveText);
      expect(html).toContain(dark.tooltipActiveBg);
      expect(html).toContain('opacity:0.7');

      const resetPatch = buildActiveTooltipPatch(opt, null) as {
        tooltip: { formatter: (params: unknown) => string };
      };
      const resetHtml = resetPatch.tooltip.formatter(sampleParams);
      expect(resetHtml).not.toContain(dark.tooltipActiveBg);
      expect(resetHtml).not.toContain('opacity:0.7');
    }

    // Non-axis / single-item charts return null
    for (const chartType of ['pie', 'treemap'] as const) {
      const nonAxisOpt = buildSeriesOption({ chartType, metric: 'count' }, multiRows, 'dark');
      expect(buildActiveTooltipPatch(nonAxisOpt, 'Sony A7 IV')).toBeNull();
    }
    const heatmapOpt = buildHeatmapEChartOption(
      [{ x_val: '2024', y_val: 'Jan', metric_val: 10, row_count: 10 }],
      'dark'
    );
    expect(buildActiveTooltipPatch(heatmapOpt, 'Sony A7 IV')).toBeNull();

    // Single-series chart returns null
    const singleOpt = buildSeriesOption(
      { chartType: 'bar', metric: 'count' },
      [{ x_val: '2024', series_val: 'Total', metric_val: 10, row_count: 10 }],
      'light'
    );
    expect(buildActiveTooltipPatch(singleOpt, 'Total')).toBeNull();
  });
});
